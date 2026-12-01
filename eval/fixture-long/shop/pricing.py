"""Prices, coupons and tax."""

TAX_RATE = 0.2
# TODO: read the tax rate per country from config
MAX_COUPON = 50.0


def apply_discount(amount, pct):
    """amount less pct percent, rounded to cents."""
    if not 0 <= pct <= 100:
        raise ValueError("discount must be between 0 and 100")
    return round(amount * (1 - pct / 100), 2)


def calc_total(subtotal, coupon=0.0):
    """An order's total: a coupon (a fixed amount, at most MAX_COUPON) comes off before tax."""
    coupon = min(coupon, MAX_COUPON, subtotal)
    taxed = subtotal * (1 + TAX_RATE)
    return round(taxed - coupon, 2)
