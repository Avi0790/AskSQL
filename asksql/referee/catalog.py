"""What the database means: columns, joins, access rules and rival readings.

Everything the referee knows about a schema is declared here. The other modules
hold no retail names, except for the question vocabulary in `Catalog.words`.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from enum import StrEnum


class Access(StrEnum):
    ALLOW = "allow"
    MASK = "mask"
    DENY = "deny"


@dataclass(frozen=True)
class Column:
    name: str
    kind: str
    words: tuple[str, ...] = ()
    pii: bool = False
    lookup: bool = False  # distinct values can be matched against the question


@dataclass(frozen=True)
class Table:
    name: str
    key: str
    columns: tuple[Column, ...]
    words: tuple[str, ...] = ()

    def column(self, name: str) -> Column | None:
        return next((c for c in self.columns if c.name == name), None)


@dataclass(frozen=True)
class Join:
    left: str
    right: str
    column: str


@dataclass(frozen=True)
class DefaultScope:
    """A filter people often assume without saying so."""

    table: str
    column: str
    value: str
    pins: tuple[str, ...]
    keep: str
    drop: str


@dataclass(frozen=True)
class MeasureRival:
    """Two aggregates that one noun can plausibly mean."""

    noun: str
    first: str
    second: str
    pins: tuple[str, ...]
    first_label: str
    second_label: str


@dataclass(frozen=True)
class Population:
    """Counting entities seen in events versus every entity on file."""

    event_table: str
    entity_table: str
    key: str
    noun: str
    pins: tuple[str, ...]
    seen: str
    listed: str


@dataclass(frozen=True)
class Catalog:
    name: str
    tables: tuple[Table, ...]
    joins: tuple[Join, ...]
    scopes: tuple[DefaultScope, ...] = ()
    measures: tuple[MeasureRival, ...] = ()
    populations: tuple[Population, ...] = ()

    def table(self, name: str) -> Table | None:
        return next((t for t in self.tables if t.name == name), None)

    def schema(self) -> dict[str, dict[str, str]]:
        return {t.name: {c.name: c.kind for c in t.columns} for t in self.tables}

    def digest(self) -> str:
        text = json.dumps(asdict(self), sort_keys=True)
        return hashlib.sha256(text.encode()).hexdigest()


@dataclass(frozen=True)
class Policy:
    """Who is asking. `row_rules` map a table to a SQL predicate using :tenant."""

    role: str
    columns: Mapping[tuple[str, str], Access] = field(default_factory=dict)
    row_rules: Mapping[str, str] = field(default_factory=dict)
    tenant: str | None = None
    max_rows: int = 1000
    timeout_ms: int = 1000

    def __post_init__(self) -> None:
        if self.row_rules and self.tenant is None:
            raise ValueError("Row rules need a tenant. Refusing to run unscoped.")
        if self.max_rows < 1 or self.timeout_ms < 1:
            raise ValueError("Use positive row and time limits.")

    def access(self, table: str, column: str) -> Access:
        return self.columns.get((table, column), Access.ALLOW)


def values(db: sqlite3.Connection, catalog: Catalog, cap: int = 5000) -> dict[str, tuple[str, str]]:
    """Map each lowercase lookup value to its table and column. Drop shared values."""
    found: dict[str, tuple[str, str]] = {}
    shared: set[str] = set()
    for table in catalog.tables:
        for column in table.columns:
            if not column.lookup:
                continue
            rows = db.execute(f'SELECT DISTINCT "{column.name}" FROM "{table.name}" LIMIT {cap}')
            for (value,) in rows:
                key = str(value).lower()
                place = (table.name, column.name)
                if found.setdefault(key, place) != place:
                    shared.add(key)
    return {k: v for k, v in found.items() if k not in shared}


RETAIL = Catalog(
    name="retail",
    tables=(
        Table(
            "customers",
            "customer_id",
            (
                Column("customer_id", "INTEGER", ("customer id",)),
                Column("name", "TEXT", ("customer name",), pii=True, lookup=True),
                Column("city", "TEXT", ("city", "cities", "town"), lookup=True),
                Column("state", "TEXT", ("state", "states")),
            ),
            ("customer", "customers", "buyer", "buyers", "shopper", "shoppers", "people", "who"),
        ),
        Table(
            "products",
            "product_id",
            (
                Column("product_id", "INTEGER", ("product id",)),
                Column("name", "TEXT", ("product name",), lookup=True),
                Column("category", "TEXT", ("category", "categories", "department"), lookup=True),
                Column("price_cents", "INTEGER", ("list price", "catalog price", "sticker")),
            ),
            ("product", "products", "catalog", "item", "items"),
        ),
        Table(
            "orders",
            "order_id",
            (
                Column("order_id", "INTEGER", ("order id", "order number")),
                Column("customer_id", "INTEGER"),
                Column("ordered_on", "TEXT", ("date", "dates", "day", "days", "month", "year")),
                Column("status", "TEXT", ("status", "statuses"), lookup=True),
            ),
            ("order", "orders", "purchase", "purchases"),
        ),
        Table(
            "order_items",
            "order_id",
            (
                Column("order_id", "INTEGER"),
                Column("product_id", "INTEGER"),
                Column("quantity", "INTEGER", ("units", "quantity", "copies", "sold")),
                Column(
                    "unit_price_cents",
                    "INTEGER",
                    ("revenue", "sales", "spend", "spent", "spending", "paid"),
                ),
            ),
            ("receipt", "basket", "line", "lines"),
        ),
    ),
    joins=(
        Join("customers", "orders", "customer_id"),
        Join("orders", "order_items", "order_id"),
        Join("order_items", "products", "product_id"),
    ),
    scopes=(
        DefaultScope(
            "orders",
            "status",
            "completed",
            (
                r"\b(?:completed?|cancel\w*|pending|status(?:es)?|unfulfilled|open orders)\b",
                r"\b(?:revenue|sales|sold|sell\w*|spen[dt]\w*|bought|paid)\b",
            ),
            "completed orders only",
            "every order status",
        ),
    ),
    measures=(
        MeasureRival(
            "products",
            "COUNT(DISTINCT order_items.product_id)",
            "SUM(order_items.quantity)",
            (r"\b(?:distinct|different|unique|variety|units?|quantit\w+|individual|pieces)\b",),
            "different products",
            "units, counting repeats",
        ),
    ),
    populations=(
        Population(
            "orders",
            "customers",
            "customer_id",
            "customers",
            (
                r"\b(?:bought|buy\w*|order\w*|purchas\w*|placed|shopp\w+|paid|spen[dt]\w*)\b",
                r"\b(?:registered|directory|on file|live|living|signed up|accounts?)\b",
            ),
            "customers with an order",
            "every customer on file",
        ),
    ),
)

ANALYST = Policy("analyst")
SUPPORT = Policy(
    "support",
    columns={("customers", "name"): Access.MASK, ("products", "price_cents"): Access.DENY},
    max_rows=100,
)


def regional(state: str) -> Policy:
    """A manager who can only see customers, orders and lines from one state."""
    people = "SELECT customer_id FROM customers WHERE state = :tenant"
    return Policy(
        "regional manager",
        columns={("customers", "name"): Access.MASK},
        row_rules={
            "customers": "state = :tenant",
            "orders": f"customer_id IN ({people})",
            "order_items": (
                f"order_id IN (SELECT order_id FROM orders WHERE customer_id IN ({people}))"
            ),
        },
        tenant=state,
        max_rows=100,
    )
