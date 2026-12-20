"""Generate a reproducible store using only Python and SQLite."""

import calendar
import sqlite3
from contextlib import closing
from datetime import date
from itertools import product
from pathlib import Path
from random import Random

from .catalog import BRANDS, CATALOG, FIRST, LAST, LOCATIONS
from .config import ROOT, Settings


def read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def add_customers(db: sqlite3.Connection, count: int, rng: Random) -> None:
    names = rng.sample(list(product(FIRST, LAST)), count)
    cities = [(city, code) for code, _, group in LOCATIONS for city in group]
    for customer_id, (first, last) in enumerate(names, start=1):
        city, state = rng.choice(cities)
        db.execute(
            "INSERT INTO customers VALUES (?, ?, ?, ?)",
            (customer_id, f"{first} {last}", city, state),
        )


def add_products(db: sqlite3.Connection, count: int) -> None:
    products = []
    for brand, percent in BRANDS.items():
        for category, items in CATALOG.items():
            for name, cents in items.items():
                label = f"{brand} {name}".strip()
                products.append((label, category, cents * percent // 100))
    if not sum(map(len, CATALOG.values())) <= count <= len(products):
        raise ValueError("Choose at least one full catalog and at most all brands.")
    db.executemany(
        "INSERT INTO products(name, category, price_cents) VALUES (?, ?, ?)", products[:count]
    )


def promotion_orders(cfg: Settings) -> list[tuple[int, str, int]]:
    """Each tuple is a buyer, a product and a quantity for a real order row."""
    promo = cfg.promotion
    events = [(1, "Grid Notebook", promo.bulk_units)]
    events += [(2, "Cold Brew", 1)] * promo.repeat_orders
    events += [(buyer, "Canvas Tote", 1) for buyer in range(3, promo.different_buyers + 3)]
    return events


def add_orders(db: sqlite3.Connection, cfg: Settings, rng: Random) -> None:
    catalog = db.execute("SELECT product_id, name, price_cents FROM products ORDER BY product_id")
    products = {name: (pid, cents) for pid, name, cents in catalog}
    names = list(products)
    events = promotion_orders(cfg)
    event_month = date.fromisoformat(cfg.promotion.month + "-01")
    event_days = calendar.monthrange(event_month.year, event_month.month)[1]
    active = int(cfg.customers * (1 - cfg.inactive_fraction))
    if active < cfg.promotion.different_buyers + 2 or len(events) > cfg.orders:
        raise ValueError("Increase customers or orders to accommodate the promotion.")
    if not cfg.first_year <= event_month.year <= cfg.last_year:
        raise ValueError("The promotion must fall inside the simulated calendar.")

    statuses = list(cfg.status_weights)
    for order_id in range(1, cfg.orders + 1):
        if order_id <= len(events):
            buyer, item, quantity = events[order_id - 1]
            day = event_month.replace(day=(order_id - 1) % event_days + 1)
            status = "completed"
            basket = [(item, quantity)]
        else:
            buyer = rng.randint(1, active)
            year = rng.randint(cfg.first_year, cfg.last_year)
            month = rng.choices(range(1, 13), cfg.month_weights)[0]
            days = calendar.monthrange(year, month)[1]
            day = date(year, month, rng.randint(1, days))
            status = rng.choices(statuses, list(cfg.status_weights.values()))[0]
            items = rng.sample(names, rng.randint(1, cfg.max_lines))
            basket = [(item, rng.randint(1, cfg.max_quantity)) for item in items]

        db.execute(
            "INSERT INTO orders VALUES (?, ?, ?, ?)", (order_id, buyer, day.isoformat(), status)
        )
        for name, quantity in basket:
            pid, price = products[name]
            # An occasional discount means the catalog cannot reconstruct sales.
            paid = price * rng.choice(cfg.checkout_percentages) // 100
            db.execute(
                "INSERT INTO order_items VALUES (?, ?, ?, ?)", (order_id, pid, quantity, paid)
            )


def build_database(path: Path, cfg: Settings) -> None:
    rng = Random(cfg.seed)
    schema = (ROOT / "data/schema.sql").read_text(encoding="utf-8")
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(schema)
        add_customers(db, cfg.customers, rng)
        add_products(db, cfg.products)
        add_orders(db, cfg, rng)
