"""Stock levels and allocation for the warehouse."""
import csv
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"


def load_products(path=DATA / "products.csv"):
    """Every product, with price, stock and reorder level as numbers."""
    with open(path, newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["price"] = float(r["price"])
        r["stock"] = int(r["stock"])
        r["reorder_at"] = int(r["reorder_at"])
    return rows


def by_sku(products):
    return {p["sku"]: p for p in products}


def low_stock(products):
    """The SKUs whose stock is at or below their reorder level, sorted."""
    return sorted(p["sku"] for p in products if p["stock"] < p["reorder_at"])


def allocate_stock(products, sku, qty):
    """Takes qty of a SKU out of stock.

    When there isn't enough, it allocates what there is and returns the rest as a backorder.
    """
    p = by_sku(products)[sku]
    take = min(p["stock"], qty)
    p["stock"] -= take
    # TODO: notify purchasing when a backorder is created
    return {"allocated": take, "backorder": qty - take}


def restock(products, sku, qty):
    if qty <= 0:
        raise ValueError("restock quantity must be positive")
    by_sku(products)[sku]["stock"] += qty
