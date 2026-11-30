import unittest

from shop import events, orders


class OrdersTest(unittest.TestCase):
    def test_happy_path(self):
        o = {"id": "o1", "state": "created"}
        for e in ["pay", "pack", "ship", "deliver"]:
            orders.apply(o, e)
        self.assertEqual(o["state"], "delivered")
        self.assertEqual(len(events.drain()), 4)

    def test_bad(self):
        with self.assertRaises(orders.BadTransition):
            orders.apply({"id": "o2", "state": "created"}, "ship")


if __name__ == "__main__":
    unittest.main()
