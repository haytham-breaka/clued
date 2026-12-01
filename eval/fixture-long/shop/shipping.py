"""Shipping rates."""

DEFAULT_RATE = 4.99
FREE_OVER = 75.0
EU = {"DE", "FR", "NL", "ES", "IT", "IE"}
EU_SURCHARGE = 2.50


def rate_for(subtotal, country):
    """Shipping for an order: free from FREE_OVER up, else the default rate (plus the EU surcharge)."""
    if subtotal > FREE_OVER:
        return 0.0
    rate = DEFAULT_RATE
    if country in EU:
        rate += EU_SURCHARGE
    # TODO: weight-based rates for garden furniture
    return round(rate, 2)
