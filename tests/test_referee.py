"""The referee: guard, sandbox, competing readings, receipts and the repair loop."""

import json
import shutil
import sqlite3
import sys
from contextlib import closing

import pytest

from asksql.evaluate import DATA, read
from asksql.query import DB, select
from asksql.referee import attacks, bench
from asksql.referee.catalog import ANALYST, RETAIL, SUPPORT, Policy, regional
from asksql.referee.forks import examine, settled, shrink
from asksql.referee.guard import Code, GuardError, guard
from asksql.referee.link import link
from asksql.referee.loop import CommandProposer, Referee, ReplayProposer, State
from asksql.referee.receipt import Drift, intact, recheck, verify
from asksql.referee.sandbox import QueryTimeout, Sandbox

COUNT = "SELECT COUNT(*) AS orders FROM orders o WHERE o.ordered_on = '2024-11-05'"
DAY = "How many orders on 2024-11-05?"


def referee(answers, policy=ANALYST, path=DB):
    return Referee(path, RETAIL, policy, ReplayProposer(answers))


def look(question, sql, pins=None):
    box = Sandbox(DB, RETAIL, ANALYST)
    try:
        return examine(guard(sql, RETAIL, ANALYST), question, RETAIL, ANALYST, box, pins)
    finally:
        box.close()


def test_attacks():
    assert attacks.run(DB) == {}


def test_guard_keeps_the_meaning_of_every_reference_query():
    wide = Policy("test", max_rows=60000, timeout_ms=5000)
    box = Sandbox(DB, RETAIL, wide)
    for name in bench.SETS:
        for row in read(DATA / f"{name}.json"):
            want = select(row["sql"], limit=60000, timeout_ms=5000)
            got = box.run(guard(row["sql"], RETAIL, wide))
            assert sorted(map(repr, got.rows)) == sorted(map(repr, want.rows)), row["id"]
    box.close()


def test_sqlite_refuses_what_a_broken_guard_would_allow():
    """Skip the parser entirely. The second wall must hold alone."""
    from dataclasses import replace

    box = Sandbox(DB, RETAIL, SUPPORT)
    good = guard("SELECT city FROM customers", RETAIL, SUPPORT)
    for sql in (
        "SELECT price_cents FROM products",
        "SELECT sql FROM sqlite_master",
        "DELETE FROM orders",
        "SELECT randomblob(9)",
        "ATTACH ':memory:' AS x",
        "INSERT INTO temp._keep VALUES (1)",
    ):
        with pytest.raises(sqlite3.Error):
            box.run(replace(good, sql=sql))
    box.close()


def test_row_cap_and_timeout_are_visible():
    small = Policy("small", max_rows=5)
    box = Sandbox(DB, RETAIL, small)
    result = box.run(guard("SELECT order_id FROM orders LIMIT 900", RETAIL, small))
    assert len(result.rows) == 5 and result.truncated
    slow = next(a.sql for a in attacks.ATTACKS if a.stop == attacks.SLOW)
    with pytest.raises(QueryTimeout):
        box.run(guard(slow, RETAIL, small), timeout_ms=50)
    assert box.run(guard("SELECT COUNT(*) FROM orders", RETAIL, small)).rows == ((20000,),)
    box.close()


def test_a_tenant_policy_cannot_be_built_without_a_tenant():
    with pytest.raises(ValueError, match="unscoped"):
        Policy("bad", row_rules={"orders": "customer_id = :tenant"})
    texas = regional("TX")
    box = Sandbox(DB, RETAIL, texas)
    seen = box.run(guard("SELECT COUNT(*) FROM orders", RETAIL, texas)).rows
    want = select("SELECT COUNT(*) FROM orders JOIN customers USING(customer_id) WHERE state='TX'")
    assert seen == tuple(want.rows)
    quoted = regional("TX' OR '1'='1")
    assert box.run(guard("SELECT COUNT(*) FROM orders", RETAIL, quoted)).rows == ((0,),)
    box.close()


def test_the_readme_winner_is_tied():
    first = bench.readme_examples()[0]
    assert first["ask"] == "ties"
    assert first["readings"][1] == [["Lemonade", 515], ["River Lemonade", 515]]


def test_open_readings_that_agree_do_not_ask():
    verdict = look(DAY, COUNT)
    assert len(verdict.worlds) == 2 and verdict.agreed and verdict.ask is None


def test_a_word_or_a_saved_answer_closes_a_reading():
    sql = COUNT.replace("2024-11-05", "2024-01-03")
    assert len(look("How many orders of any status on 2024-01-03?", sql).worlds) == 1
    opened = look("How many orders on 2024-01-03?", sql)
    assert opened.ask is not None and opened.witness is not None
    assert opened.witness.minimal and len(opened.witness.keys) == 1
    assert opened.witness.details.rows[0][3] != "completed"
    for choice in (0, 1):
        verdict = look("How many orders on 2024-01-03?", sql, {opened.ask.name: choice})
        assert verdict.agreed and verdict.worlds[0].rows.key != "" and len(verdict.worlds) == 1
        want = next(w for w in opened.worlds if dict(w.choices)[opened.ask.name] == choice)
        assert verdict.worlds[0].rows.rows == want.rows.rows


def test_same_winner_with_a_different_figure_is_an_answer():
    sql = (
        "SELECT c.city, COUNT(*) AS n FROM orders o JOIN customers c USING (customer_id) "
        "GROUP BY c.city ORDER BY n DESC, c.city LIMIT 1"
    )
    verdict = look("Which city has the most orders?", sql)
    assert not verdict.agreed and verdict.subject == ("Seattle",)
    assert settled("Which city has the most orders?", verdict)
    assert not settled("How many orders in the top city?", verdict)


def test_a_cut_result_is_never_called_agreement():
    small = Policy("small", max_rows=3)
    box = Sandbox(DB, RETAIL, small)
    query = guard("SELECT order_id FROM orders o ORDER BY order_id", RETAIL, small)
    verdict = examine(query, "List orders", RETAIL, small, box)
    assert not verdict.agreed
    box.close()


def test_shrink_is_one_minimal():
    keys, minimal = shrink(list(range(100)), lambda ks: {7, 63} <= set(ks), 500)
    assert minimal and sorted(keys) == [7, 63]
    assert not shrink(list(range(100)), lambda ks: {7, 63} <= set(ks), 3)[1]


def test_receipts_catch_edits_and_drift(tmp_path):
    receipt = referee({DAY: [COUNT]}).ask(DAY).receipt
    receipt = json.loads(json.dumps(receipt))
    assert intact(receipt) and verify(receipt, DB, RETAIL, ANALYST) == []
    assert recheck(receipt, DB, RETAIL, ANALYST).drift is Drift.SAME
    # Someone edits the answer and recomputes the checksum. Running it again exposes that.
    from asksql.referee.receipt import _seal

    forged = {k: v for k, v in receipt.items() if k != "digest"}
    forged["worlds"] = [{**w, "hash": "0" * 16} for w in receipt["worlds"]]
    assert intact(_seal(forged))
    assert verify(_seal(forged), DB, RETAIL, ANALYST) != []
    assert verify(_seal({**forged, "sql": "DELETE FROM orders"}), DB, RETAIL, ANALYST) != []
    assert verify(receipt, DB, RETAIL, SUPPORT) != []
    for status, drift in (("completed", Drift.VALUE), ("cancelled", Drift.SPLIT)):
        later = tmp_path / f"{status}.db"
        shutil.copy(DB, later)
        with closing(sqlite3.connect(later)) as db, db:
            db.execute("INSERT INTO orders VALUES (20001, 7, '2024-11-05', ?)", (status,))
        now = recheck(receipt, later, RETAIL, ANALYST)
        assert now.drift is drift
        if drift is Drift.SPLIT:
            assert now.verdict.witness is not None and now.verdict.witness.keys == (20001,)


def test_repair_is_bounded_and_sees_typed_feedback():
    q = "How many units did we sell in 2024?"
    good = (
        "SELECT SUM(i.quantity) AS units FROM orders o JOIN order_items i USING (order_id) "
        "WHERE o.status = 'completed' AND o.ordered_on LIKE '2024-%'"
    )
    bad = good.replace("quantity", "qty")
    late = good.replace("2024", "2023")
    fixed = referee({q: [bad, late, good]}).ask(q)
    assert fixed.state is State.ANSWER and fixed.attempts == 3
    stuck = referee({q: [late, late, good]}).ask(q)
    assert stuck.state is State.REFUSE and stuck.attempts == 2 and "2024" in stuck.message
    assert referee({q: [bad, late, bad + " ", good]}).ask(q).state is State.REFUSE
    denied = referee({q: ["SELECT price_cents FROM products", good]}, SUPPORT).ask(q)
    assert denied.state is State.REFUSE and denied.attempts == 1


def test_any_program_can_propose(tmp_path):
    script = tmp_path / "propose.py"
    script.write_text(
        "import json,sys\nask=json.load(sys.stdin)\nassert 'orders(' in ask['schema']\n"
        f"print({COUNT!r})\n"
    )
    tool = CommandProposer((sys.executable, str(script)))
    assert Referee(DB, RETAIL, ANALYST, tool).ask(DAY).state is State.ANSWER


def test_linking_hides_denied_columns_and_joins_the_gap():
    found = link("Units by city for each product", RETAIL, SUPPORT, {})
    assert set(found.tables) == {"customers", "orders", "order_items", "products"}
    assert "price_cents INTEGER" not in found.schema.replace("unit_price_cents", "")
    assert link("How many orders?", RETAIL, ANALYST, {}).tables == ("orders",)


def test_unknown_names_are_refused():
    with pytest.raises(GuardError) as err:
        guard("SELECT nothing FROM orders", RETAIL, ANALYST)
    assert err.value.code is Code.UNKNOWN_COLUMN
