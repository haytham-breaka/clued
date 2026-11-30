"""Small helpers."""

import functools
import time


def retry(times=3, on=(Exception,), wait=0.2):
    """Calls the function again, up to `times` tries in all, when it raises one of `on`,
    waiting `wait` seconds, then twice as long, between tries. The last error is raised."""

    def deco(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            delay = wait
            for attempt in range(times):
                try:
                    return fn(*args, **kwargs)
                except on:
                    if attempt == times - 1:
                        raise
                    time.sleep(delay)
                    delay *= 2

        return wrapper

    return deco


def calc_tot(items):
    """The sum of price * qty over the items, in cents."""
    return sum(i["price"] * i["qty"] for i in items)
