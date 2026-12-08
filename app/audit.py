"""Tamper-evident audit log for break-glass access to emergency health cards.

Each entry stores the SHA-256 hash of the previous entry, like a mini blockchain.
If anyone edits an old entry, every hash after it stops matching and verify() catches it.
"""
import hashlib
import json
from datetime import datetime, timezone

GENESIS = "0" * 64


def _hash(entry):
    body = {k: v for k, v in entry.items() if k != "hash"}
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()


class AuditChain:
    def __init__(self):
        self.entries = []

    def add(self, **fields):
        entry = {
            "index": len(self.entries),
            "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            **fields,
            "prev_hash": self.entries[-1]["hash"] if self.entries else GENESIS,
        }
        entry["hash"] = _hash(entry)
        self.entries.append(entry)
        return entry

    def verify(self):
        prev = GENESIS
        for e in self.entries:
            if e["prev_hash"] != prev or _hash(e) != e["hash"]:
                return {"valid": False, "broken_at": e["index"]}
            prev = e["hash"]
        return {"valid": True, "broken_at": None}
