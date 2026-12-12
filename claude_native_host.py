"""Receive minimal quota/subscription dates via local Native Messaging."""

import json
import struct
import sys

from claude_usage import write_usage
from subscriptions import write_subscription, subscription_failed

LENGTH = struct.Struct("=I")
MAX_BYTES = 4096


def handle(incoming, outgoing):
    success = False
    try:
        (size,) = LENGTH.unpack(incoming.read(LENGTH.size))
        if 0 < size <= MAX_BYTES:
            message = incoming.read(size)
            if len(message) == size:
                payload = json.loads(message)
                if isinstance(payload, dict) and payload.get("type") == "subscription":
                    success = bool(write_subscription(payload.get("provider"), payload.get("event"), payload.get("date")))
                elif isinstance(payload, dict) and payload.get("type") == "subscription_error":
                    subscription_failed(payload.get("provider"))
                    success = True
                elif isinstance(payload, dict):
                    success = bool(write_usage(payload, source="web"))
    except (OSError, TypeError, ValueError, struct.error):
        pass
    response = json.dumps({"ok": success}).encode()
    outgoing.write(LENGTH.pack(len(response)) + response)
    outgoing.flush()


if __name__ == "__main__":
    handle(sys.stdin.buffer, sys.stdout.buffer)
