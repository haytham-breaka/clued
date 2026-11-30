"""Order states and the events that move an order between them."""

from shop import events

# state -> {event: next state}
TRANSITIONS = {
    "created": {"pay": "paid", "cancel": "cancelled"},
    "paid": {"pack": "packed", "cancel": "refunding", "fail_payment": "created"},
    "packed": {"ship": "shipped", "cancel": "refunding"},
    "shipped": {"deliver": "delivered", "lose": "refunding"},
    "delivered": {"return": "refunding"},
    "refunding": {"refund": "refunded"},
    "cancelled": {},
    "refunded": {},
}


class BadTransition(Exception):
    pass


def apply(order, event):
    """Moves `order` (a dict with a "state") on `event`, and publishes the change."""
    nxt = TRANSITIONS[order["state"]].get(event)
    if nxt is None:
        raise BadTransition(f"{event!r} is not allowed from {order['state']!r}")
    before = order["state"]
    order["state"] = nxt
    events.publish("order.changed", {"id": order["id"], "from": before, "to": nxt})
    return order
