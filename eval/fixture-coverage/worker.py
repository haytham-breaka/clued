"""Reads the event queue and sends the customer emails."""

from shop import events, notify


def run_once(send):
    for kind, change in events.drain():
        if kind == "order.changed":
            text = notify.email_for(change)
            if text:
                send(change["id"], text)
