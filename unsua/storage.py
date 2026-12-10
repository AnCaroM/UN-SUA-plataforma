"""Acquisition error, stored-sample decoding and exclusive collector lock."""
from contextlib import contextmanager
from pathlib import Path
import fcntl
import json

class AcquisitionError(Exception):
    pass

def stored_sample(payload, enrich):
    """Re-decode a stored row from its original frame.

    Returns None when the row no longer validates (unreadable JSON or a frame the
    current decoder rejects), so one bad row is treated as a missing sample
    instead of failing every query that covers it.
    """
    try:
        return enrich(json.loads(payload))
    except (AcquisitionError, json.JSONDecodeError):
        return None

@contextmanager
def collector_lock(path):
    lock_path = Path(str(path) + ".collector.lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("Ya hay un recolector activo para esta base de datos") from exc
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)
