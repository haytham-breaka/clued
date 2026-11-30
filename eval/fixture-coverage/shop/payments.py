"""Charges cards through the payment gateway (https://gateway.example in production)."""

from shop.util import retry


class GatewayDown(Exception):
    pass


@retry(times=3, on=(GatewayDown,))
def charge(order, gateway):
    """Asks the gateway to charge the order's total; returns the gateway's charge id."""
    return gateway.charge(amount=order["total"], currency=order.get("currency", "EUR"), ref=order["id"])
