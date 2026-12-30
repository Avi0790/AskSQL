"""Run guarded SQL. SQLite itself checks every read again, so one parser bug is not enough."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from .catalog import Access, Catalog, Policy
from .guard import Guarded

Value = str | int | float | None
FUNCTIONS = frozenset(
    "count sum avg min max round abs coalesce ifnull nullif lower upper length substr substring "
    "strftime date datetime total like row_number rank dense_rank".split()
)
MASK = "•••"
KEEP = "_keep"


def _canonical(rows: Iterable[tuple[Value, ...]], truncated: bool) -> bytes:
    """Compare values and duplicates. Row order and column names are presentation."""

    def plain(v: Value) -> Value:
        if isinstance(v, float):
            v = round(v, 6)
            return int(v) if v.is_integer() else v
        return v

    lines = sorted(json.dumps([plain(v) for v in row]) for row in rows)
    return json.dumps([lines, truncated]).encode()


class QueryTimeout(TimeoutError):
    pass


@dataclass(frozen=True)
class Rows:
    columns: tuple[str, ...]
    rows: tuple[tuple[Value, ...], ...]
    truncated: bool
    ms: float
    key: str  # compares unmasked rows inside one process. Never store or show it.

    def digest(self) -> str:
        """A repeatable hash of what the reader sees, for receipts."""
        return hashlib.sha256(_canonical(self.rows, self.truncated)).hexdigest()[:16]


class Sandbox:
    """One read-only connection for one question."""

    def __init__(self, path: Path, catalog: Catalog, policy: Policy) -> None:
        self.path, self.catalog, self.policy = path, catalog, policy
        self.db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        self.db.execute(f"CREATE TEMP TABLE {KEEP}(k INTEGER PRIMARY KEY)")
        self.db.execute("PRAGMA trusted_schema=OFF")
        for name, size in {
            sqlite3.SQLITE_LIMIT_SQL_LENGTH: 32768,
            sqlite3.SQLITE_LIMIT_LENGTH: 262144,
            sqlite3.SQLITE_LIMIT_COLUMN: 64,
            sqlite3.SQLITE_LIMIT_COMPOUND_SELECT: 8,
            sqlite3.SQLITE_LIMIT_EXPR_DEPTH: 80,
            sqlite3.SQLITE_LIMIT_ATTACHED: 0,
        }.items():
            self.db.setlimit(name, size)
        self.runs = 0
        self._salt = secrets.token_bytes(16)  # stops guessing masked values from a hash

    def close(self) -> None:
        self.db.close()

    def _authorize(
        self, action: int, first: str | None, second: str | None, schema: str | None, _: str | None
    ) -> int:
        if action == sqlite3.SQLITE_SELECT:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_FUNCTION and (second or "").lower() in FUNCTIONS:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_READ and first is not None:
            if first == KEEP and schema == "temp":
                return sqlite3.SQLITE_OK
            table = self.catalog.table(first)
            if table is None or schema not in ("main", None):
                return sqlite3.SQLITE_DENY
            # An empty name means that only the row's existence is read.
            if not second or self.policy.access(first, second) is not Access.DENY:
                return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    @contextmanager
    def _locked(self, deadline: float) -> Iterator[None]:
        self.db.execute("PRAGMA query_only=ON")
        self.db.set_authorizer(self._authorize)
        self.db.set_progress_handler(lambda: int(time.monotonic() >= deadline), 1000)
        try:
            yield
        finally:
            self.db.set_progress_handler(None, 0)
            self.db.set_authorizer(None)
            self.db.execute("PRAGMA query_only=OFF")

    def run(self, query: Guarded, timeout_ms: int | None = None) -> Rows:
        self.runs += 1
        start = time.monotonic()
        budget = min(timeout_ms or self.policy.timeout_ms, self.policy.timeout_ms)
        cap = self.policy.max_rows
        with self._locked(start + budget / 1000):
            cursor = self.db.cursor()
            try:
                cursor.execute(query.sql)
                rows = cursor.fetchmany(cap + 1)
                names = tuple(str(c[0]) for c in cursor.description)
            except sqlite3.OperationalError as err:
                if err.sqlite_errorcode == sqlite3.SQLITE_INTERRUPT:
                    raise QueryTimeout(f"Stopped after {budget} ms.") from err
                raise
            finally:
                cursor.close()
        shown = tuple(
            tuple(
                MASK if hide and v is not None else v
                for v, hide in zip(row, query.masked, strict=True)
            )
            for row in rows[:cap]
        )
        more = len(rows) > cap
        key = hmac.new(self._salt, _canonical(rows[:cap], more), hashlib.sha256).hexdigest()
        return Rows(names, shown, more, (time.monotonic() - start) * 1000, key)

    def keys(self, query: Guarded, cap: int = 200_000) -> list[int]:
        """Read entity keys for the witness search. These never reach the reader directly."""
        text = query.sql.rsplit(" LIMIT ", 1)[0]
        with self._locked(time.monotonic() + self.policy.timeout_ms / 1000):
            return [int(k) for (k,) in self.db.execute(text).fetchmany(cap)]

    def keep(self, keys: list[int]) -> None:
        """Limit the next witness runs to these entities. Host code only."""
        with self.db:
            self.db.execute(f"DELETE FROM {KEEP}")
            self.db.executemany(f"INSERT INTO {KEEP} VALUES (?)", [(k,) for k in keys])
