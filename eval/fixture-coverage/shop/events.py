"""The event queue between the API and the worker (an in-memory list here; Redis in production)."""

QUEUE = []


def publish(kind, payload):
    QUEUE.append((kind, payload))


def drain():
    out = list(QUEUE)
    QUEUE.clear()
    return out
