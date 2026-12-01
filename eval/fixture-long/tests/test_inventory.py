import unittest

from shop.inventory import allocate_stock, load_products, low_stock, restock


class InventoryTest(unittest.TestCase):
    def setUp(self):
        self.products = load_products()

    def test_load_products(self):
        self.assertEqual(len(self.products), 36)

    def test_low_stock_includes_reorder_level(self):
        # A SKU exactly at its reorder level must be reordered too.
        products = [{"sku": "X-1", "stock": 5, "reorder_at": 5}, {"sku": "X-2", "stock": 9, "reorder_at": 5}]
        self.assertEqual(low_stock(products), ["X-1"])

    def test_allocate_backorder(self):
        products = [{"sku": "X-1", "stock": 3, "reorder_at": 1}]
        self.assertEqual(allocate_stock(products, "X-1", 5), {"allocated": 3, "backorder": 2})

    def test_restock_rejects_zero(self):
        with self.assertRaises(ValueError):
            restock(self.products, self.products[0]["sku"], 0)


if __name__ == "__main__":
    unittest.main()
