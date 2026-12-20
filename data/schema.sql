PRAGMA foreign_keys = ON;

CREATE TABLE customers (
    customer_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL CHECK (length(state) = 2)
);

CREATE TABLE products (
    product_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0)
);

CREATE TABLE orders (
    order_id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers(customer_id),
    ordered_on TEXT NOT NULL CHECK (ordered_on IS date(ordered_on, '+0 days')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'cancelled'))
);

CREATE TABLE order_items (
    order_id INTEGER NOT NULL REFERENCES orders(order_id),
    product_id INTEGER NOT NULL REFERENCES products(product_id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
    PRIMARY KEY (order_id, product_id)
);

-- The primary key already covers looking up the items for one order.
CREATE INDEX orders_by_status_date ON orders(status, ordered_on, customer_id);
CREATE INDEX orders_by_customer ON orders(customer_id, status, ordered_on);
CREATE INDEX items_by_product ON order_items(product_id, order_id);
CREATE INDEX customers_by_state ON customers(state, city);
CREATE INDEX products_by_category ON products(category, price_cents);
-- In this fictional store each name identifies one customer.
CREATE UNIQUE INDEX customers_by_name ON customers(name);
CREATE INDEX orders_by_date ON orders(ordered_on, status);
