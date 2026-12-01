"""Reports for the weekly stock meeting."""
from collections import defaultdict


def stock_value_by_category(products):
    """price x stock, summed per category, rounded to cents."""
    out = defaultdict(float)
    for p in products:
        out[p["category"]] += p["price"] * p["stock"]
    return {k: round(v, 2) for k, v in sorted(out.items())}


def top_sellers(orders, n=5):
    # TODO: rank by revenue, not by quantity
    counts = defaultdict(int)
    for o in orders:
        for sku, qty, _ in o.lines:
            counts[sku] += qty
    return sorted(counts, key=counts.get, reverse=True)[:n]
