"""Create a second instance of the retail schema without modifying the saved database."""

import sqlite3
from contextlib import closing
from pathlib import Path
from random import Random

from .data.config import ROOT, load_settings
from .data.database import add_orders, read_only
from .query import DB

SEED = 16077


def alternate(path: Path) -> None:
    """Keep names and identifiers. Resample locations, prices, orders and line items."""
    if path.exists():
        raise FileExistsError(path)
    rng = Random(SEED)
    cfg = load_settings()
    with closing(read_only(DB)) as src, closing(sqlite3.connect(path)) as db, db:
        db.executescript((ROOT / "data/schema.sql").read_text())
        clients = src.execute(
            "SELECT customer_id,name,city,state FROM customers ORDER BY customer_id"
        ).fetchall()
        cities = [row[2:] for row in clients]
        rng.shuffle(cities)
        db.executemany(
            "INSERT INTO customers VALUES(?,?,?,?)",
            [(r[0], r[1], *c) for r, c in zip(clients, cities, strict=True)],
        )
        products = src.execute(
            "SELECT product_id,name,category,price_cents FROM products ORDER BY product_id"
        )
        db.executemany(
            "INSERT INTO products VALUES(?,?,?,?)",
            [(a, b, c, max(1, d * rng.randint(71, 131) // 100)) for a, b, c, d in products],
        )
        add_orders(db, cfg, rng)
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("Inconsistent store variant.")
