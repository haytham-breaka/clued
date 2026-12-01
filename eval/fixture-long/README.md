# warehouse-shop

A small shop backend: products and stock (`shop/inventory.py`), prices and tax (`shop/pricing.py`),
shipping (`shop/shipping.py`), orders (`shop/orders.py`), customers (`shop/customers.py`) and
reports (`shop/reports.py`). Data lives in `data/` as CSV; server settings in `config/`.

Run the tests with:

    python3 -m unittest discover -s tests -v
