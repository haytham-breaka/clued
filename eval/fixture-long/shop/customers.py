"""Customers and their tiers."""
import csv
from collections import Counter
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
TIER_DISCOUNT = {"gold": 10, "silver": 5, "bronze": 0}


def load_customers(path=DATA / "customers.csv"):
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def by_country(customers):
    return Counter(c["country"] for c in customers)


def tier_discount(customer):
    # TODO: platinum tier for customers over 50k a year
    return TIER_DISCOUNT.get(customer["tier"], 0)
