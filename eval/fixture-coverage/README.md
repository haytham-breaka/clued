# shop

A small order service. `shop/api.py` takes orders over HTTP, `shop/orders.py` moves each order
through its states, `shop/payments.py` charges the card through the payment gateway, and
`worker.py` reads the event queue and sends the customer emails (`shop/notify.py`).

Run the tests with `python3 -m unittest discover -s tests`.
