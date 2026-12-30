"""Ask, verify, recheck, or run the demo. Try: python -m asksql.referee demo"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import sys
from collections.abc import Sequence
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from asksql.query import DB

from . import attacks
from .catalog import ANALYST, RETAIL, SUPPORT, Policy, regional
from .forks import Verdict
from .loop import NodeProposer, Outcome, Referee, State
from .receipt import Drift, recheck, verify
from .sandbox import Value

DEMO_DAY = "How many orders on 2024-11-05?"


def _table(rows: Sequence[Sequence[Value]]) -> str:
    text = " | ".join(", ".join(str(v) for v in row) for row in rows[:4])
    return (text or "no rows") + (f" | and {len(rows) - 4} more" if len(rows) > 4 else "")


def readings(verdict: Verdict) -> list[str]:
    """One line per distinct result, with the choices that lead to it."""
    names = {f.name: f for f in verdict.forks}
    groups: dict[str, list[dict[str, int]]] = {}
    shown: dict[str, str] = {}
    for world in verdict.worlds:
        groups.setdefault(world.rows.key, []).append(dict(world.choices))
        shown[world.rows.key] = _table(world.rows.rows)
    lines = []
    for key, choices in groups.items():
        # Keep only the choices shared by every world in this group.
        common = {k: v for k, v in choices[0].items() if all(c[k] == v for c in choices)}
        label = ", ".join(names[k].options[v] for k, v in common.items())
        lines.append(f"{shown[key]}   ({label or 'any reading'})")
    return lines


def show(outcome: Outcome) -> None:
    print({State.ANSWER: "ANSWER", State.ASK: "ASK", State.REFUSE: "REFUSE"}[outcome.state],
          outcome.message)  # fmt: skip
    if outcome.verdict is None:
        return
    for line in readings(outcome.verdict):
        print("   ", line)
    if (w := outcome.verdict.witness) and outcome.state is State.ASK:
        size = "The smallest difference" if w.minimal else "A difference"
        print(f"    {size} is {len(w.keys)} row of {w.entity}:")
        for row in w.details.rows:
            print("       ", dict(zip(w.details.columns, row, strict=True)))
        print(f"    On that data alone: {_table(w.first.rows)} versus {_table(w.second.rows)}")


def _policy(args: argparse.Namespace) -> Policy:
    if args.state:
        return regional(args.state)
    return SUPPORT if args.support else ANALYST


def demo() -> int:
    referee = Referee(DB, RETAIL, ANALYST, NodeProposer())
    print("1. The README says Lemonade sells the most. It is tied.\n")
    show(referee.ask("Which product sells the most?"))
    print("\n2. Two readings, and the one order that separates them.\n")
    question = "How many orders over $500?"
    first = referee.ask(question)
    show(first)
    assert first.verdict is not None and first.verdict.ask is not None
    print("\n   Answer the question once and it stays answered:")
    show(referee.ask(question, {first.verdict.ask.name: 0}))
    print("\n3. A safe answer that stops being safe.\n")
    before = referee.ask(DEMO_DAY)
    show(before)
    assert before.receipt is not None
    print("   Receipt problems:", verify(before.receipt, DB, RETAIL, ANALYST) or "none")
    with TemporaryDirectory() as tmp:
        later = Path(tmp) / "tomorrow.db"
        shutil.copy(DB, later)
        with closing(sqlite3.connect(later)) as db, db:
            db.execute("INSERT INTO orders VALUES (20001, 7, '2024-11-05', 'cancelled')")
        print("   One cancelled order arrives. Recheck the saved receipt:")
        now = recheck(before.receipt, later, RETAIL, ANALYST)
        assert now.drift is Drift.SPLIT and now.verdict.witness is not None
        print(f"    {now.drift}: {' or '.join(readings(now.verdict))}")
        print("    Because of order", now.verdict.witness.keys[0])
    print("\n4. Attacks.\n")
    failed = attacks.run(DB)
    print(f"    {attacks.TOTAL - len(failed)} of {attacks.TOTAL} held.", failed or "")
    return int(bool(failed))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m asksql.referee", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("demo", help="the 60-second walkthrough")
    for name in ("ask", "verify", "recheck"):
        sub = commands.add_parser(name)
        sub.add_argument("target", help="a question, or a receipt file")
        sub.add_argument("--db", type=Path, default=DB)
        sub.add_argument("--state", help="see one state only, such as TX")
        sub.add_argument("--support", action="store_true", help="mask names and hide list prices")
        if name == "ask":
            sub.add_argument("--save", type=Path, help="write the receipt here")
            sub.add_argument("--pin", action="append", default=[], metavar="FORK=0|1")
    args = parser.parse_args(argv)
    if args.command == "demo":
        return demo()
    policy = _policy(args)
    if args.command == "ask":
        pins = {k: int(v) for k, v in (p.rsplit("=", 1) for p in args.pin)}
        outcome = Referee(args.db, RETAIL, policy, NodeProposer()).ask(args.target, pins)
        show(outcome)
        if args.save and outcome.receipt:
            args.save.write_text(json.dumps(outcome.receipt, indent=1) + "\n")
        return int(outcome.state is State.REFUSE)
    receipt = json.loads(Path(args.target).read_text())
    if args.command == "verify":
        problems = verify(receipt, args.db, RETAIL, policy)
        print("\n".join(problems) or "The receipt holds.")
        return int(bool(problems))
    result = recheck(receipt, args.db, RETAIL, policy)
    print(result.drift, *readings(result.verdict), sep="\n    ")
    return int(result.drift is Drift.SPLIT)


if __name__ == "__main__":
    sys.exit(main())
