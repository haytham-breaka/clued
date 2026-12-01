import unittest

from shop import shipping


class ShippingTest(unittest.TestCase):
    def test_domestic_rate(self):
        self.assertEqual(shipping.rate_for(20.0, "GB"), shipping.DEFAULT_RATE)

    def test_eu_surcharge(self):
        self.assertEqual(shipping.rate_for(20.0, "DE"), round(shipping.DEFAULT_RATE + shipping.EU_SURCHARGE, 2))

    def test_free_shipping_at_threshold(self):
        self.assertEqual(shipping.rate_for(shipping.FREE_OVER, "GB"), 0.0)


if __name__ == "__main__":
    unittest.main()
