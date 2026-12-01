import unittest

from shop.inventory import load_products
from shop.reports import stock_value_by_category


class ReportsTest(unittest.TestCase):
    def test_categories(self):
        self.assertEqual(sorted(stock_value_by_category(load_products())), ["garden", "kitchen", "paint", "tools"])


if __name__ == "__main__":
    unittest.main()
