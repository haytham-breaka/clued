"""The HTTP API: POST /orders creates an order, POST /orders/<id>/pay pays it."""

import os

from shop import orders, payments, pricing

PORT = int(os.environ.get("SHOP_PORT", "8081"))
HOST = os.environ.get("SHOP_HOST", "0.0.0.0")

DB = {}


def create_order(order_id, items, code=None):
    order = {"id": order_id, "items": items, "state": "created", "total": pricing.total(items, code)}
    DB[order_id] = order
    return order


def pay_order(order_id, gateway):
    order = DB[order_id]
    payments.charge(order, gateway)
    return orders.apply(order, "pay")
