"""Customer emails, sent by the worker when an order changes state."""

TEMPLATES = {
    "paid": "Thanks! We got your payment for order {id}.",
    "shipped": "Order {id} is on its way.",
    "delivered": "Order {id} was delivered.",
    "refunded": "We refunded order {id}.",
}


def email_for(change):
    t = TEMPLATES.get(change["to"])
    return t.format(id=change["id"]) if t else None
