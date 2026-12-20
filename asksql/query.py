"""Execute just one bounded SELECT against the four retail tables."""

import re
import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from asksql.data.config import ROOT
from asksql.data.database import read_only

TABLES = {"orders", "order_items", "products", "customers"}
FUNCTIONS = {
    "count",
    "sum",
    "min",
    "max",
    "avg",
    "round",
    "strftime",
    "coalesce",
    "lower",
    "upper",
    "substr",
    "ifnull",
    "nullif",
    "date",
    "length",
    "like",
    "abs",
    "total",
}
DB = ROOT / "data/retail.db"


@dataclass
class Result:
    columns: list[str]
    rows: list[tuple[Any, ...]]
    truncated: bool = False


def authorize(
    action: int, table: str | None, detail: str | None, schema: str | None, source: str | None
) -> int:
    if action == sqlite3.SQLITE_SELECT:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_READ and table in TABLES and schema in ("main", None):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and (detail or "").lower() in FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def select(sql: str, *, path: Path = DB, limit: int = 100, timeout_ms: int = 1000) -> Result:
    if limit <= 0 or timeout_ms <= 0:
        raise ValueError("A positive row and time limit are required.")
    if not re.match(r"\s*SELECT\b", sql, re.I) or "\x00" in sql or len(sql.encode()) > 8192:
        raise ValueError("Expected one SELECT of at most 8192 bytes.")
    with closing(read_only(path)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute(f"PRAGMA busy_timeout={int(timeout_ms)}")
        db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 8192)
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 262144)
        db.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 64)
        db.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 8)
        db.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 60)
        db.set_authorizer(authorize)
        deadline = time.monotonic() + timeout_ms / 1000
        db.set_progress_handler(lambda: int(time.monotonic() >= deadline), 1000)
        try:
            cursor = db.execute(sql)  # execute rejects a second statement
            rows = cursor.fetchmany(limit + 1)
        except sqlite3.Error as exc:
            if getattr(exc, "sqlite_errorcode", None) == sqlite3.SQLITE_INTERRUPT:
                raise TimeoutError("The query exceeded the time limit.") from exc
            raise
        return Result([str(c[0]) for c in cursor.description], rows[:limit], len(rows) > limit)
