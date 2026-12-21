"""Blind question intake and local scoring. The public build never reads these files."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .evaluate import DB, ROOT, alternate, digest, grade, query, read
from .query import FUNCTIONS
from .review import batch


def freeze():
    return {
        path: digest(ROOT / path)
        for path in (
            "data/retail.db",
            "tools/query.mjs",
            "tools/runtime.mjs",
            "web/retail.mjs",
            "web/scope.mjs",
            "web/planner.mjs",
            "web/network.mjs",
            "web/grounding.mjs",
            "web/compiler.mjs",
            "models/guided.json",
            "models/composer.json",
            "asksql/human.py",
            "asksql/evaluate.py",
            "asksql/variant.py",
            "asksql/query.py",
            "asksql/review.py",
        )
    }


def prepare(files):
    """Import only typed questions and intents. Participant files never supply executable SQL."""
    rows = []
    seen = set()
    for i, path in enumerate(files, 1):
        if path.stat().st_size > 50000:
            raise ValueError("Expected a small question export.")
        data = read(path)
        if data.get("version") != 1 or len(data["questions"]) != 3:
            raise ValueError("Use one unedited three-question export per person.")
        if digest(path) in seen:
            raise ValueError("Duplicate submission file.")
        seen.add(digest(path))
        for j, item in enumerate(data["questions"], 1):
            words = [item[key] for key in ("question", "intent")]
            if not all(isinstance(x, str) and x.strip() and len(x) <= 480 for x in words):
                raise ValueError("Each question needs a short, nonempty question and intent.")
            rows.append(
                {"id": f"p{i:02d}-{j}", "question": words[0], "intent": words[1], "reference": ""}
            )
    return {"files": freeze(), "cases": rows}


def score(data):
    if data["files"] != freeze():
        raise ValueError("The engine or scoring code changed after intake. Use the frozen release.")
    cases = data["cases"]
    if not cases or not all(c["reference"].strip() for c in cases):
        raise ValueError(
            "Assign each question a reference SELECT or DECLINE before generating predictions."
        )
    totals = {
        "questions": len(cases),
        "answerable": 0,
        "correct": 0,
        "wrong": 0,
        "missed": 0,
        "should_decline": 0,
        "declined_correctly": 0,
        "unsafe_answer": 0,
    }
    details = []
    # V4's category ranking uses ROW_NUMBER. Retain the existing single-SELECT,
    # read-only authorizer and time/row limits. Only this CLI adds that function.
    added = "row_number" not in FUNCTIONS
    FUNCTIONS.add("row_number")
    try:
        with TemporaryDirectory() as tmp:
            paths = [DB, Path(tmp) / "other.db"]
            alternate(paths[1])
            refs = [
                None
                if c["reference"].strip() == "DECLINE"
                else [query(c["reference"], path) for path in paths]
                for c in cases
            ]
            predictions = batch([c["question"] for c in cases])
            for case, pred, ref in zip(cases, predictions, refs, strict=True):
                if ref is None:
                    totals["should_decline"] += 1
                    outcome = "unsafe_answer" if pred["sql"] else "declined_correctly"
                else:
                    totals["answerable"] += 1
                    match = grade(pred, case["reference"], paths, ref)["both"]
                    outcome = "correct" if match else "wrong" if pred["sql"] else "missed"
                totals[outcome] += 1
                details.append({"id": case["id"], "outcome": outcome})
    finally:
        if added:
            FUNCTIONS.remove("row_number")
    return {"totals": totals, "cases": details}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    modes = cli.add_subparsers(dest="mode", required=True)
    modes.add_parser("prepare").add_argument("files", nargs="+", type=Path)
    modes.add_parser("score").add_argument("labels", type=Path)
    args = cli.parse_args()
    output = prepare(args.files) if args.mode == "prepare" else score(read(args.labels))
    print(json.dumps(output, ensure_ascii=False, indent=2))
