import unittest

from shop import pricing

ITEMS = [{"price": 1000, "qty": 2}, {"price": 500, "qty": 1}]  # 2500 cents


class TotalTest(unittest.TestCase):
    def test_no_code(self):
        self.assertEqual(pricing.total(ITEMS), 3000)

    def test_unknown_code(self):
        with self.assertRaises(ValueError):
            pricing.total(ITEMS, "NOPE")


if __name__ == "__main__":
    unittest.main()
