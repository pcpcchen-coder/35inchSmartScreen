"""Minimal local cache for dates read from the official subscription pages."""

import json
import math
import os
import tempfile
import time
from datetime import date
from pathlib import Path

DIRECTORY = Path.home() / "Library/Caches/35inchSmartScreen/subscriptions"
PROVIDERS = {"chatgpt", "claude"}


def validated(event, day):
    if event not in {"ends", "renews"} or not isinstance(day, str):
        raise ValueError("Invalid subscription event or date")
    if date.fromisoformat(day).isoformat() != day:
        raise ValueError("Expected YYYY-MM-DD")
    return {"event": event, "date": day}


def _read(path):
    try:
        raw = json.loads(path.read_text())
        return raw if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix="subscription-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(raw, stream)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def read_synced_subscription(provider, directory=DIRECTORY):
    if provider not in PROVIDERS:
        return None
    raw = _read(directory / f"{provider}.json")
    try:
        result = validated(raw.get("event"), raw.get("date"))
        stamp = raw.get("received_at")
        if type(stamp) not in {int, float} or not math.isfinite(stamp) or not 0 < stamp <= time.time() + 300:
            return None
        error_at = raw.get("error_at", 0)
        result.update(synced_at=stamp, stale=type(error_at) in {int, float} and error_at > stamp)
        return result
    except (TypeError, ValueError):
        return None


def write_subscription(provider, event, day, directory=DIRECTORY):
    if provider not in PROVIDERS:
        raise ValueError("Unknown subscription provider")
    entry = {**validated(event, day), "received_at": time.time()}
    _write(directory / f"{provider}.json", entry)
    return entry


def subscription_failed(provider, directory=DIRECTORY):
    if provider not in PROVIDERS:
        raise ValueError("Unknown subscription provider")
    path = directory / f"{provider}.json"
    # Only retain previously validated dates; never store page or error text.
    previous = read_synced_subscription(provider, directory)
    entry = ({"event": previous["event"], "date": previous["date"],
              "received_at": previous["synced_at"]} if previous else {})
    entry["error_at"] = time.time()
    _write(path, entry)
