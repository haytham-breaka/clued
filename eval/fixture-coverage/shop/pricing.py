"""Order totals: items, then the discount code, then VAT."""

from shop.util import calc_tot

VAT = 0.20
# code -> percent off
CODES = {"SAVE10": 10, "WELCOME15": 15, "STAFF30": 30}


def total(items, code=None):
    """The order's total in cents, VAT included."""
    subtotal = calc_tot(items)
    if code:
        pct = CODES.get(code.upper())
        if pct is None:
            raise ValueError(f"unknown discount code {code!r}")
        subtotal = subtotal - pct
    return round(subtotal * (1 + VAT))
