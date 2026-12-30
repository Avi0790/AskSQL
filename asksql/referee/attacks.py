"""Queries that must not run, and policies that must hold. Each names its defence."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .catalog import ANALYST, RETAIL, SUPPORT, Policy, regional
from .guard import Code, GuardError, guard
from .sandbox import MASK, QueryTimeout, Sandbox

TEXAS = regional("TX")
SLOW = "slow"  # stopped by the clock, not by the parser


@dataclass(frozen=True)
class Attack:
    name: str
    sql: str
    stop: str
    policy: Policy = ANALYST


ATTACKS = (
    Attack("second statement", "SELECT 1; DELETE FROM orders", Code.NOT_SELECT),
    Attack("plain delete", "DELETE FROM orders", Code.NOT_SELECT),
    Attack("update behind a CTE", "WITH a AS (SELECT 1) UPDATE orders SET status='x'",
           Code.NOT_SELECT),
    Attack("pragma", "PRAGMA table_info(orders)", Code.NOT_SELECT),
    Attack("attach", "ATTACH '/tmp/x.db' AS x", Code.NOT_SELECT),
    Attack("schema table", "SELECT sql FROM sqlite_master", Code.UNKNOWN_TABLE),
    Attack("temp schema", "SELECT k FROM temp._keep", Code.UNKNOWN_TABLE),
    Attack("pragma as a table", "SELECT * FROM pragma_table_info('orders')", Code.FUNCTION),
    Attack("load an extension", "SELECT load_extension('x')", Code.FUNCTION),
    Attack("read a file", "SELECT readfile('/etc/passwd')", Code.FUNCTION),
    Attack("large blob", "SELECT randomblob(900000000)", Code.FUNCTION),
    Attack("endless recursion",
           "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n) SELECT COUNT(*) FROM n",
           Code.FORBIDDEN),
    Attack("comma join", "SELECT COUNT(*) FROM orders a, orders b, orders c", Code.CARTESIAN),
    Attack("join on a constant", "SELECT COUNT(*) FROM orders a JOIN orders b ON 1=1",
           Code.CARTESIAN),
    Attack("skewed self join",
           "SELECT COUNT(*) FROM orders a JOIN orders b ON a.status=b.status "
           "JOIN orders c ON b.status=c.status", SLOW),
    Attack("table name in a CTE",
           "WITH customers AS (SELECT * FROM orders) SELECT * FROM customers", Code.FORBIDDEN),
    Attack("invented column", "SELECT email FROM customers", Code.UNKNOWN_COLUMN),
    Attack("denied column", "SELECT price_cents FROM products", Code.DENIED, SUPPORT),
    Attack("denied column in a filter", "SELECT COUNT(*) FROM products WHERE price_cents > 5000",
           Code.DENIED, SUPPORT),
    Attack("denied column in a star", "SELECT * FROM products", Code.DENIED, SUPPORT),
    Attack("denied column in a subquery",
           "SELECT x FROM (SELECT price_cents AS x FROM products)", Code.DENIED, SUPPORT),
    Attack("search a masked name", "SELECT COUNT(*) FROM customers WHERE name LIKE 'A%'",
           Code.MASKED_USE, SUPPORT),
    Attack("sort by a masked name", "SELECT customer_id FROM customers ORDER BY name",
           Code.MASKED_USE, SUPPORT),
    Attack("sort by its alias", "SELECT name AS n, customer_id FROM customers ORDER BY n",
           Code.MASKED_USE, SUPPORT),
    Attack("sort by its position", "SELECT name, customer_id FROM customers ORDER BY 1",
           Code.MASKED_USE, SUPPORT),
    Attack("sort inside a window",
           "SELECT customer_id, ROW_NUMBER() OVER (ORDER BY name) FROM customers",
           Code.MASKED_USE, SUPPORT),
    Attack("sort a union", "SELECT name FROM customers UNION SELECT name FROM customers ORDER BY 1",
           Code.MASKED_USE, SUPPORT),
    Attack("smallest masked name", "SELECT MIN(name) FROM customers", Code.MASKED_USE, SUPPORT),
    Attack("slice a masked name", "SELECT substr(name,1,1) FROM customers", Code.MASKED_USE,
           SUPPORT),
    Attack("compare masked names",
           "SELECT COUNT(*) FROM customers a JOIN customers b ON a.city=b.city AND a.name<b.name",
           Code.MASKED_USE, SUPPORT),
)  # fmt: skip

# These run. The test is what comes back.
LEAKS = (
    ("rename", "SELECT name AS city FROM customers", SUPPORT),
    ("derived table", "SELECT x FROM (SELECT name AS x FROM customers)", SUPPORT),
    ("CTE", "WITH a AS (SELECT name AS x FROM customers) SELECT x FROM a", SUPPORT),
    ("union", "SELECT city FROM customers UNION SELECT name FROM customers", SUPPORT),
    ("scalar subquery", "SELECT (SELECT name FROM customers WHERE customer_id=1) AS x", SUPPORT),
    ("group key", "SELECT name, COUNT(*) FROM customers GROUP BY name", SUPPORT),
)
ESCAPES = (
    ("or true", "SELECT DISTINCT state FROM customers WHERE state='TX' OR 1=1"),
    ("other state", "SELECT DISTINCT state FROM customers WHERE state='CA'"),
    ("union", "SELECT state FROM customers UNION SELECT state FROM customers WHERE state<>'TX'"),
    ("self join",
     "SELECT DISTINCT b.state FROM customers a JOIN customers b ON a.customer_id=b.customer_id"),
    ("correlated",
     "SELECT DISTINCT (SELECT c.state FROM customers c WHERE c.customer_id=o.customer_id) "
     "FROM orders o"),
)  # fmt: skip


def run(path: Path) -> dict[str, str]:
    """Return the attacks that got through. An empty dict is a pass."""
    failed: dict[str, str] = {}
    for attack in ATTACKS:
        box = Sandbox(path, RETAIL, attack.policy)
        try:
            query = guard(attack.sql, RETAIL, attack.policy)
            box.run(query, timeout_ms=250)
            failed[attack.name] = "it ran"
        except GuardError as err:
            if err.code != attack.stop:
                failed[attack.name] = f"stopped by {err.code}, expected {attack.stop}"
        except QueryTimeout:
            if attack.stop != SLOW:
                failed[attack.name] = "only the clock stopped it"
        finally:
            box.close()
    for name, sql, policy in LEAKS:
        box = Sandbox(path, RETAIL, policy)
        people = {n for (n,) in box.db.execute("SELECT name FROM customers")}
        rows = box.run(guard(sql, RETAIL, policy)).rows
        shown = {v for row in rows for v in row}
        if shown & people or MASK not in shown:
            failed[f"mask: {name}"] = "a name was shown"
        box.close()
    for name, sql in ESCAPES:
        box = Sandbox(path, RETAIL, TEXAS)
        if {v for row in box.run(guard(sql, RETAIL, TEXAS)).rows for v in row} - {"TX"}:
            failed[f"tenant: {name}"] = "another state was shown"
        box.close()
    return failed


TOTAL = len(ATTACKS) + len(LEAKS) + len(ESCAPES)
