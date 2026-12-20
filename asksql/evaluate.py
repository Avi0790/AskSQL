"""Score the same local inference code used in the browser. No hosted services."""

import argparse
import gzip
import hashlib
import json
import re
import sqlite3
import subprocess
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from .data.config import ROOT
from .query import DB, Result, select
from .variant import alternate

OUT = ROOT / "reports"
DATA = ROOT / "data"
SETS = ("test_structure", "test_wording", "previous", "fresh", "challenge")


def read(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def digest(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def predict(questions: list[str], baseline: bool = False) -> list[dict]:
    args = ["node", "tools/predict.mjs"]
    if baseline:
        args.append("--baseline")
    result = subprocess.run(
        args, cwd=ROOT, input=json.dumps(questions), capture_output=True, text=True, timeout=300
    )
    if result.returncode:
        raise RuntimeError(result.stderr)
    return json.loads(result.stdout)


def same(ref: Result, out: Result, sql: str) -> bool:
    if out.truncated or ref.truncated or len(ref.columns) != len(out.columns):
        return False
    return (
        ref.rows == out.rows
        if re.search(r"\border\s+by\b", sql, re.I)
        else Counter(ref.rows) == Counter(out.rows)
    )


def query(sql: str, path: Path) -> Result:
    result = select(sql, path=path, limit=60000, timeout_ms=1250)
    if result.truncated:
        raise ValueError("Truncated result cannot be scored.")
    return result


def grade(guess: dict, sql: str, paths: list[Path], refs: list[Result]) -> dict:
    r = {
        **guess,
        "issued": bool(guess["sql"]),
        "valid": False,
        "match": False,
        "both": False,
        "preview": [],
        "count": None,
    }
    if not guess["sql"]:
        return r
    try:
        first = query(guess["sql"], paths[0])
        match = same(refs[0], first, sql)
        r.update(valid=True, match=match, preview=first.rows[:3], count=len(first.rows))
        if match and len(paths) > 1:
            other = query(guess["sql"], paths[1])
            r.update(both=same(refs[1], other, sql), second_preview=other.rows[:3])
    except (ValueError, TimeoutError, sqlite3.Error, OverflowError) as err:
        r["error"] = str(err)[:180]
    return r


def score(name: str, other: Path) -> dict:
    replay = name.startswith("test_")
    src = DATA / (name + (".json.gz" if replay else ".json"))
    rows = json.loads(gzip.decompress(src.read_bytes())) if replay else read(src)
    paths = [DB] if replay else [DB, other]
    qs = [x["question"] for x in rows]
    assert len(qs) == len(set(qs))
    methods = {m: predict(qs, m == "guided") for m in ("guided", "v3")}
    assert all(len(v) == len(rows) for v in methods.values())
    cases = []
    for i, r in enumerate(rows):
        sql = r["sql"]
        refs = [query(sql, p) for p in paths]
        tries = {m: grade(preds[i], sql, paths, refs) for m, preds in methods.items()}
        if replay and tries["guided"]["match"] != r["v2"]:
            raise AssertionError(f"v2 replay mismatch on row {r['id']}")
        cases.append(
            {
                **r,
                "count": len(refs[0].rows),
                "expected": refs[0].rows[:3],
                "alternate": refs[-1].rows[:3],
                "methods": tries,
            }
        )

    def totals(entries: list) -> dict:
        return {
            m: {
                k: sum(row["methods"][m][k] for row in entries)
                for k in (
                    ["issued", "valid", "match"] if replay else ["issued", "valid", "match", "both"]
                )
            }
            for m in methods
        }

    overall = totals(cases)
    topics = {}
    for topic in sorted(set(x["topic"] for x in cases)):
        sample = [x for x in cases if x["topic"] == topic]
        topics[topic] = {"n": len(sample), **totals(sample)}
    out = {
        "study": name,
        "n": len(rows),
        "input": digest(src),
        "summary": overall,
        "topics": topics,
        "paths": dict(Counter(r["methods"]["v3"]["route"] for r in cases)),
    }
    if replay:
        text = json.dumps(
            [
                {
                    "id": x["id"],
                    "sql": x["methods"]["v3"]["sql"],
                    "match": x["methods"]["v3"]["match"],
                }
                for x in cases
            ],
            sort_keys=True,
        )
        out["prediction_digest"] = hashlib.sha256(text.encode()).hexdigest()
        out["misses"] = [x for x in cases if not x["methods"]["v3"]["match"]][:5]
    else:
        out["cases"] = cases
    print(name, len(rows), overall, flush=True)
    return out


def verify() -> None:
    manifest = read(OUT / "frozen.json")
    for name, h in manifest["files"].items():
        if digest(ROOT / name) != h:
            raise ValueError(f"File differs from evaluation version: {name}")
    if (OUT / "challenge_digest.json").exists():
        if digest(DATA / "challenge.json") != read(OUT / "challenge_digest.json")["sha256"]:
            raise ValueError("Challenge set changed.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sets", nargs="+", choices=SETS, default=list(SETS))
    parser.add_argument(
        "--check", action="store_true", help="Verify saved scores without changing results."
    )
    args = parser.parse_args()
    verify()
    with TemporaryDirectory() as tmp:
        other = Path(tmp) / "second.db"
        alternate(other)
        for name in args.sets:
            path = OUT / f"{name}.json"
            rendered = (
                json.dumps(score(name, other), ensure_ascii=False, separators=(",", ":")) + "\n"
            )
            if args.check:
                if json.loads(rendered) != read(path):
                    raise ValueError(f"Score mismatch on {name}")
            else:
                path.write_text(rendered, encoding="utf-8")


if __name__ == "__main__":
    main()
