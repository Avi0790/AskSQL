"""Evaluate v4 on known questions without rewriting any of the v3 reports."""

import argparse
import json
import subprocess
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from .controls import SETS
from .evaluate import DATA, DB, OUT, ROOT, alternate, digest, grade, query, read, verify


def batch(questions):
    proc = subprocess.run(
        ["node", "tools/query.mjs", "--batch"],
        cwd=ROOT,
        text=True,
        input=json.dumps(questions),
        capture_output=True,
        check=True,
        timeout=240,
    )
    return json.loads(proc.stdout)


def evaluate(rows, other):
    answers = batch([example["question"] for example in rows])
    paths = [DB, other]
    entries, topics = {}, {}

    def counts():
        return {k: 0 for k in ("n", "issued", "valid", "match", "both")}

    totals = counts()
    for row, prediction in zip(rows, answers, strict=True):
        refs = [query(row["sql"], p) for p in paths]
        result = grade(prediction, row["sql"], paths, refs)
        entries[row["id"]] = result
        topic = topics.setdefault(row["topic"], counts())
        for c in (totals, topic):
            for k in c:
                c[k] += 1 if k == "n" else int(result[k])
    return {
        "summary": totals,
        "topics": topics,
        "cases": entries,
        "paths": dict(Counter(p["route"] for p in answers)),
    }


def run():
    verify()
    report = {
        "files": {
            p: digest(ROOT / p)
            for p in (
                "web/retail.mjs",
                "web/scope.mjs",
                "tools/query.mjs",
                "asksql/review.py",
                "reports/frozen.json",
                "data/challenge.json",
                "data/fresh.json",
                "data/previous.json",
            )
        }
    }
    with TemporaryDirectory() as tmp:
        other = Path(tmp) / "other.db"
        alternate(other)
        for group in SETS:
            report[group] = evaluate(read(DATA / (group + ".json")), other)
            print(group, report[group]["summary"], flush=True)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    path = OUT / "review.json"
    # Normalize tuple previews and stored JSON arrays using the same serialization.
    payload = json.dumps(run(), separators=(",", ":"), ensure_ascii=False) + "\n"
    if args.check:
        if payload != path.read_text(encoding="utf-8"):
            raise ValueError("v4 results changed")
    else:
        path.write_text(payload, encoding="utf-8")
