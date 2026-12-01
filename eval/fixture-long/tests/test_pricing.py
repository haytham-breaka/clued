import unittest

from shop.pricing import apply_discount, calc_total


class PricingTest(unittest.TestCase):
    def test_discount(self):
        self.assertEqual(apply_discount(80.0, 25), 60.0)

    def test_total_with_tax(self):
        self.assertEqual(calc_total(50.0), 60.0)

    def test_coupon_comes_off_before_tax(self):
        self.assertEqual(calc_total(100.0, coupon=10.0), 108.0)

    def test_coupon_capped(self):
        self.assertEqual(calc_total(200.0, coupon=80.0), 180.0)


if __name__ == "__main__":
    unittest.main()
