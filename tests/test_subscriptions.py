import io
import json
import struct
import tempfile
import time
import unittest
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from preferences import read_preferences, set_preference, set_subscription
from subscriptions import read_synced_subscription, write_subscription, subscription_failed
from claude_native_host import handle
from dashboard import subscription_label


class SubscriptionSyncTests(unittest.TestCase):
    def test_web_snapshot_overrides_manual_date_without_touching_other_preferences(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / 'cache'
            prefs = Path(root) / 'preferences.json'
            prefs.write_text(json.dumps({'brightness': 60, 'custom_setting': 'keep',
                'chatgpt_subscription': {'event': 'renews', 'date': '2026-02-03'}}))
            write_subscription('chatgpt', 'renews', '2027-02-08', directory)
            write_subscription('claude', 'ends', '2027-02-05', directory)
            state = read_preferences(prefs, directory)
            self.assertEqual(state.chatgpt_subscription.date, '2027-02-08')
            self.assertEqual(state.claude_subscription.date, '2027-02-05')
            self.assertIsNotNone(state.chatgpt_subscription.synced_at)
            set_preference('brightness', '80', prefs)
            raw = json.loads(prefs.read_text())
            self.assertEqual(raw['custom_setting'], 'keep')
            self.assertEqual(raw['chatgpt_subscription']['date'], '2026-02-03')
            self.assertEqual(read_preferences(prefs, directory).brightness, 80)
            self.assertEqual((directory / 'claude.json').stat().st_mode & 0o777, 0o600)
            self.assertEqual(set(json.loads((directory / 'claude.json').read_text())),
                             {'event', 'date', 'received_at'})

    def test_failures_keep_previous_date_and_flag_stale_then_recover(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            write_subscription('claude', 'ends', '2027-02-05', directory)
            subscription_failed('claude', directory)
            cached = read_synced_subscription('claude', directory)
            self.assertEqual(cached['date'], '2027-02-05')
            self.assertTrue(cached['stale'])
            state = read_preferences(directory / 'prefs', directory)
            now = datetime.now(timezone.utc)
            self.assertIn('STALE', subscription_label(state.claude_subscription, now)[0])
            write_subscription('claude', 'renews', '2027-03-05', directory)
            self.assertFalse(read_synced_subscription('claude', directory)['stale'])

    def test_age_and_malformed_data_do_not_become_fresh_subscription_dates(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            with patch('subscriptions.time.time', return_value=time.time()-90000):
                write_subscription('claude', 'ends', '2027-02-05', directory)
            state = read_preferences(directory / 'prefs', directory)
            self.assertIn('STALE', subscription_label(state.claude_subscription, datetime.now(timezone.utc))[0])
            (directory / 'claude.json').write_text('{"event":"ends","date":"2027-02-30","received_at":1}')
            self.assertIsNone(read_synced_subscription('claude', directory))
            for provider, event, day in [('other','ends','2027-02-05'), ('claude','charge','2027-02-05'),
                                          ('claude','ends','2027-02-30')]:
                with self.assertRaises(ValueError): write_subscription(provider, event, day, directory)

    def test_native_protocol_routes_dates_without_sending_them_to_quota_cache(self):
        def framed(payload):
            data = json.dumps(payload).encode()
            return io.BytesIO(struct.pack('=I', len(data)) + data)
        with patch('claude_native_host.write_subscription', return_value={'ok': True}) as write, \
             patch('claude_native_host.write_usage') as quota:
            outgoing = io.BytesIO()
            handle(framed({'type':'subscription','provider':'chatgpt','event':'renews','date':'2027-02-08',
                           'email':'must-not-be-retained','payment_card':'must-not-be-retained'}), outgoing)
            write.assert_called_once_with('chatgpt', 'renews', '2027-02-08')
            quota.assert_not_called()
            self.assertEqual(json.loads(outgoing.getvalue()[4:]), {'ok': True})
        with patch('claude_native_host.subscription_failed') as failed:
            handle(framed({'type':'subscription_error','provider':'claude'}), io.BytesIO())
            failed.assert_called_once_with('claude')
