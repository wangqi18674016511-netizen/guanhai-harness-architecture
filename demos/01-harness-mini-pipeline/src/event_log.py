"""Append-only audit records, consumed by replay and reporting."""

import json
from dataclasses import dataclass
from threading import Lock

from . import json_bytes


@dataclass(frozen=True)
class Event:
    sequence: int
    trace_id: str
    stage: str
    kind: str
    _payload: bytes

    def as_dict(self):
        return {
            "sequence": self.sequence,
            "trace_id": self.trace_id,
            "stage": self.stage,
            "kind": self.kind,
            "detail": json.loads(self._payload),
        }


class EventLog:
    def __init__(self):
        self._events = []
        self._lock = Lock()

    def append(self, trace_id, stage, kind, **detail):
        payload = json_bytes(detail)
        with self._lock:
            event = Event(len(self._events) + 1, trace_id, stage, kind, payload)
            self._events.append(event)
        return event

    def replay(self, trace_id):
        with self._lock:
            return tuple(event for event in self._events if event.trace_id == trace_id)
