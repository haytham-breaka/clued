"""Orders: lines, totals and shipping."""
from .pricing import calc_total
from .shipping import rate_for


class Order:
    def __init__(self, customer_id, country, coupon=0.0):
        self.customer_id = customer_id
        self.country = country
        self.coupon = coupon
        self.lines = []

    def add(self, sku, qty, price):
        if qty <= 0:
            raise ValueError("quantity must be positive")
        self.lines.append((sku, qty, price))

    def subtotal(self):
        return round(sum(qty * price for _, qty, price in self.lines), 2)

    def total(self):
        sub = self.subtotal()
        return round(calc_total(sub, self.coupon) + rate_for(sub, self.country), 2)
