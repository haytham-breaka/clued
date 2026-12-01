import unittest

from shop.orders import Order
from shop import shipping


class OrderTest(unittest.TestCase):
    def test_order_total_includes_shipping(self):
        o = Order("C001", "GB")
        o.add("TO-105", 1, 20.0)
        self.assertEqual(o.total(), round(24.0 + shipping.DEFAULT_RATE, 2))

    def test_rejects_zero_quantity(self):
        with self.assertRaises(ValueError):
            Order("C001", "GB").add("TO-105", 0, 1.0)


if __name__ == "__main__":
    unittest.main()
