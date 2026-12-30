"""Replay saved predictions through the referee. No planner or model runs here.

Set A shaped the rules in duties.py. Sets B and Challenge were scored once, after
the rules were fixed. All 260 questions are AI-written, for one fictional store.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from math import sqrt
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

from asksql.evaluate import DATA, OUT, digest, read, same
from asksql.query import DB, select
from asksql.variant import alternate

from . import attacks
from .catalog import ANALYST, RETAIL, Policy
from .duties import duties
from .forks import examine
from .guard import guard
from .loop import Referee, ReplayProposer, State
from .sandbox import Rows, Sandbox

SETS = {"previous": "development", "fresh": "held out", "challenge": "held out"}
SYSTEMS = ("guided", "v3", "v4")
WIDE = Policy("benchmark", max_rows=60000, timeout_ms=3000)
TARGET = OUT / "referee.json"
Json = dict[str, Any]


def predictions() -> list[Json]:
    review = read(OUT / "review.json")
    jobs: list[Json] = []
    for name in SETS:
        saved = {c["id"]: c["methods"] for c in read(OUT / f"{name}.json")["cases"]}
        for row in json.loads((DATA / f"{name}.json").read_text()):
            tries = {**saved[row["id"]], "v4": review[name]["cases"][row["id"]]}
            for system in SYSTEMS:
                job = {"set": name, "system": system, "id": row["id"], "gold": row["sql"]}
                guess = tries[system]
                jobs.append(
                    {
                        **job,
                        "question": row["question"],
                        "sql": guess["sql"],
                        "right": guess["both"],
                    }
                )
    return jobs


def _match(rows: Rows, gold: str, path: Path) -> bool:
    want = select(gold, path=path, limit=60000, timeout_ms=3000)
    got = type(want)(list(rows.columns), [tuple(r) for r in rows.rows], rows.truncated)
    return same(want, got, gold)


def _fastest(sql: str, runs: int = 5) -> float:
    best = float("inf")
    for _ in range(runs):
        start = time.perf_counter()
        select(sql, limit=60000, timeout_ms=3000)
        best = min(best, time.perf_counter() - start)
    return best


_REFEREE: Referee | None = None


def score(work: tuple[Json, str]) -> Json:
    global _REFEREE
    job, other = work
    out = {k: job[k] for k in ("set", "system", "id", "right")}
    if not job["sql"]:
        return {**out, "state": "declined", "ms": None}
    if _REFEREE is None:
        _REFEREE = Referee(DB, RETAIL, WIDE, ReplayProposer({}))
    _REFEREE.proposer = ReplayProposer({job["question"]: [job["sql"]]})
    start = time.perf_counter()
    result = _REFEREE.ask(job["question"])
    out |= {"state": str(result.state), "ms": (time.perf_counter() - start) * 1000}
    out["unmet"] = [f"{d.span}: {d.need}" for d in result.duties if not d.met]
    if result.verdict is not None:
        out["worlds"] = len(result.verdict.worlds)
        out["ask"] = result.verdict.ask.name if result.verdict.ask else None
        if result.state is State.ASK:  # could any answer to the question lead to the reference?
            hits = [w for w in result.verdict.worlds if _match(w.rows, job["gold"], DB)]
            alt = Sandbox(Path(other), RETAIL, WIDE)
            out["reachable"] = any(_match(alt.run(w.query), job["gold"], Path(other)) for w in hits)
            alt.close()
    if job["right"]:
        out["speed"] = sqrt(_fastest(job["gold"]) / _fastest(job["sql"]))
    return out


def summarize(rows: Sequence[Json]) -> Json:
    issued = [r for r in rows if r["state"] != "declined"]
    answered = [r for r in issued if r["state"] == "answer"]
    asked = [r for r in issued if r["state"] == "ask"]
    refused = [r for r in issued if r["state"] == "refuse"]

    def wrong(items: Sequence[Json]) -> int:
        return sum(not r["right"] for r in items)

    return {
        "questions": len(rows),
        "before": {"answered": len(issued), "right": len(issued) - wrong(issued),
                   "wrong": wrong(issued)},
        "after": {"answered": len(answered), "right": len(answered) - wrong(answered),
                  "wrong": wrong(answered)},
        "asked": {"n": len(asked), "was_right": len(asked) - wrong(asked),
                  "was_wrong": wrong(asked),
                  "reference_reachable": sum(bool(r.get("reachable")) for r in asked)},
        "refused": {"n": len(refused), "was_right": len(refused) - wrong(refused),
                    "was_wrong": wrong(refused)},
    }  # fmt: skip


def p95(values: Sequence[float]) -> float:
    return round(statistics.quantiles(values, n=20)[-1], 1)


def gold_check() -> Json:
    """How often do the duties wrongly reject the reference SQL itself?"""
    out: Json = {}
    referee = Referee(DB, RETAIL, WIDE, ReplayProposer({}))
    for name in SETS:
        rows = json.loads((DATA / f"{name}.json").read_text())
        flagged = [
            r["id"]
            for r in rows
            if any(
                not d.met
                for d in duties(
                    r["question"], guard(r["sql"], RETAIL, WIDE).tree, RETAIL, referee._lookup
                )
            )
        ]
        out[name] = {"n": len(rows), "flagged": flagged}
    return out


def readme_examples() -> list[Json]:
    """The headline questions from the README, exactly as the shipped planner answers them."""
    questions = {
        "Which product sells the most?": "SELECT name, units FROM (SELECT p.category, p.name, "
        "SUM(i.quantity) AS units, ROW_NUMBER() OVER (ORDER BY SUM(i.quantity) DESC, p.name) AS "
        "place FROM orders o JOIN customers c USING (customer_id) JOIN order_items i USING "
        "(order_id) JOIN products p USING (product_id) WHERE o.status = 'completed' GROUP BY "
        "p.category, p.product_id, p.name) WHERE place <= 1 ORDER BY place;",
        "How many orders over $500?": "SELECT COUNT(*) AS orders FROM (SELECT o.order_id, "
        "o.ordered_on, SUM(i.quantity * i.unit_price_cents) / 100.0 AS total_usd FROM orders o "
        "JOIN customers c USING (customer_id) JOIN order_items i USING (order_id) WHERE o.status "
        "= 'completed' GROUP BY o.order_id, o.ordered_on HAVING SUM(i.quantity * "
        "i.unit_price_cents) > 50000);",
    }
    out = []
    for question, sql in questions.items():
        box = Sandbox(DB, RETAIL, ANALYST)
        verdict = examine(guard(sql, RETAIL, ANALYST), question, RETAIL, ANALYST, box)
        out.append(
            {
                "question": question,
                "ask": verdict.ask.name if verdict.ask else None,
                "readings": [[list(r) for r in w.rows.rows] for w in verdict.worlds],
                "witness": list(verdict.witness.keys) if verdict.witness else None,
            }
        )
        box.close()
    return out


def run(workers: int = 4) -> tuple[Json, Json]:
    jobs = predictions()
    with TemporaryDirectory() as tmp:
        other = Path(tmp) / "variant.db"
        alternate(other)
        with ProcessPoolExecutor(workers) as pool:
            rows = list(pool.map(score, [(j, str(other)) for j in jobs], chunksize=8))
    report: Json = {
        "inputs": {f"{n}.json": digest(DATA / f"{n}.json") for n in SETS},
        "splits": SETS,
        "results": {},
        "gold_flagged": gold_check(),
        "attacks": {"n": attacks.TOTAL, "got_through": attacks.run(DB)},
        "readme": readme_examples(),
        "cases": [
            {k: v for k, v in r.items() if k not in ("ms", "speed")}
            for r in rows
            if r["state"] != "declined"
        ],
    }
    timing: Json = {}
    for system in SYSTEMS:
        mine = [r for r in rows if r["system"] == system]
        report["results"][system] = {
            split: summarize([r for r in mine if SETS[r["set"]] == split])
            for split in ("development", "held out")
        }
        times = [r["ms"] for r in mine if r["ms"] is not None]
        timing[system] = {
            "referee_p50_ms": round(statistics.median(times), 1),
            "referee_p95_ms": p95(times),
            # BIRD's valid efficiency score: wrong or missing answers add zero.
            "ves_before": round(100 * sum(r.get("speed", 0.0) for r in mine) / len(mine), 1),
        }
    return report, timing


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare with the saved report")
    args = parser.parse_args(argv)
    report, timing = run()
    print(json.dumps({"results": report["results"], "attacks": report["attacks"],
                      "timing": timing}, indent=2))  # fmt: skip
    if args.check:
        saved = read(TARGET)
        saved.pop("timing")
        if json.loads(json.dumps(report)) != saved:
            print("The replay no longer matches reports/referee.json", file=sys.stderr)
            return 1
        return 0
    TARGET.write_text(json.dumps({**report, "timing": timing}, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
