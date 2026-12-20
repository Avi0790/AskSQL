"""Independent row, model, artifact and release checks."""

import json
import sqlite3
import subprocess
from collections import Counter
from pathlib import Path

import pytest

from asksql.build import build
from asksql.evaluate import OUT, ROOT, predict, read, same, verify
from asksql.query import Result, select
from asksql.variant import alternate


def test_manifest_and_html():
    verify()
    assert (ROOT / "index.html").read_text() == build()


def test_both_transformers():
    subprocess.run(["node", "tools/probe.mjs"], cwd=ROOT, check=True)
    assert read(ROOT / "models/training.json")["parameters"] == 89490


def test_two_stores(tmp_path: Path):
    alt = tmp_path / "other.db"
    alternate(alt)
    for t, count in [("orders", 20000), ("products", 300), ("customers", 2000)]:
        sql = f"SELECT COUNT(*) FROM {t}"
        assert select(sql, path=alt).rows == select(sql).rows == [(count,)]
    sales = "SELECT SUM(quantity * unit_price_cents) FROM order_items"
    assert select(sales, path=alt).rows != select(sales).rows
    assert select("SELECT COUNT(*) FROM order_items").rows == [(59702,)]


def test_score_duplicates_order_and_truncation():
    a = Result(["x"], [(1,), (1,), (2,)])
    b = Result(["y"], [(2,), (1,), (1,)])
    assert same(a, b, "SELECT n FROM t")
    assert not same(a, b, "SELECT n FROM t ORDER BY n")
    assert not same(a, Result(["x"], [(1,), (2,)]), "SELECT n FROM t")
    assert not same(a, Result(["x"], a.rows, True), "SELECT n FROM t")


@pytest.mark.parametrize(
    "command",
    [
        "SELECT 1; DELETE FROM orders",
        "DELETE FROM orders",
        "SELECT * FROM sqlite_master",
        "PRAGMA table_info(products)",
    ],
)
def test_only_retail_selects(command):
    with pytest.raises((ValueError, sqlite3.Error)):
        select(command)


@pytest.mark.parametrize(
    ("q", "winner"),
    [
        ("Which product ranked first by orders in March 2025?", ("Cold Brew", 26)),
        ("Which product ranked first by units in March 2025?", ("Grid Notebook", 54)),
        ("Which product ranked first by customers in March 2025?", ("Canvas Tote", 22)),
        ("What were the top 5 dates for Garden revenue in 2024?", ("2024-06-10", 418.44)),
        ("Show monthly sales for Audio in Indiana in 2024.", ("2024-01", 824.9)),
        ("How much did Emma O'Neil spend in 2023?", (367.53,)),
        (
            "Show customer name, date and status for order #902.",
            ("Amir Davis", "2022-08-19", "cancelled"),
        ),
    ],
)
def test_live_examples(q, winner):
    assert select(predict([q])[0]["sql"]).rows[0] == winner


@pytest.mark.parametrize("name", ["previous", "fresh", "challenge"])
def test_all_predictions(name):
    report = read(OUT / (name + ".json"))
    cases = report["cases"]
    assert len({r["question"] for r in cases}) == report["n"]
    for method in ["guided", "v3"]:
        results = [r["methods"][method] for r in cases]
        live = predict([r["question"] for r in cases], method == "guided")
        assert [pred["sql"] for pred in results] == [pred["sql"] for pred in live]
        assert report["summary"][method] == {
            k: sum(row[k] for row in results) for k in ["both", "match", "valid", "issued"]
        }
    if name == "challenge":
        assert Counter(x["topic"] for x in cases)["Withheld combinations"] == 24
        assert report["summary"]["v3"]["both"] == 45
        assert report["summary"]["guided"]["both"] == 6


def test_no_training_labels_for_withheld_pairs():
    pytest.importorskip("torch")
    from random import Random

    from asksql.train import HELD, LABELS, SEED, example

    rng = Random(SEED)
    training = json.loads((ROOT / "models/training.json").read_text())
    assert sorted(HELD) == [tuple(x) for x in training["excluded_pairs"]]
    for _ in range(training["sampled_questions"]):
        _, (m, g, _) = example(rng, True)
        if m != -100 and g != -100:
            assert (LABELS[1][g], LABELS[0][m]) not in HELD
