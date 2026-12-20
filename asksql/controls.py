"""Re-run the frozen v3 output intervention and report paired outcomes."""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from .evaluate import DATA, DB, OUT, ROOT, alternate, grade, query, read, verify

SETS = ("previous", "fresh", "challenge")


def run():
    verify()
    groups = {key: read(DATA / (key + ".json")) for key in SETS}
    questions = [r["question"] for cases in groups.values() for r in cases]
    result = subprocess.run(
        ["node", "tools/controls.mjs"],
        cwd=ROOT,
        input=json.dumps(questions),
        capture_output=True,
        check=True,
        text=True,
        timeout=240,
    )
    pred = json.loads(result.stdout)
    assert all(len(values) == len(questions) for values in pred.values())
    index, report = 0, {}
    with TemporaryDirectory() as tmp:
        paths = [DB, Path(tmp) / "variant.db"]
        alternate(paths[1])
        for name, rows in groups.items():
            reference = read(OUT / (name + ".json"))["cases"]
            summary = {
                key: {"correct": 0, "changed_sql": [], "gained": [], "lost": []} for key in pred
            }
            for row, saved in zip(rows, reference, strict=True):
                live = pred["trained"][index]["sql"]
                old = saved["methods"]["v3"]
                assert live == old["sql"] and row["question"] == saved["question"]
                refs = [query(row["sql"], path) for path in paths]
                cache = {}
                for key, items in pred.items():
                    item = items[index]
                    if key == "fixed" and item.get("axes"):
                        assert item["axes"] == ["revenue", "month", "normal"]
                    sql = item["sql"]
                    if sql not in cache:
                        cache[sql] = grade(item, row["sql"], paths, refs)["both"]
                    matched = cache[sql]
                    if key == "trained":
                        assert matched == old["both"]
                    summary[key]["correct"] += int(matched)
                    if sql != live:
                        summary[key]["changed_sql"].append(row["id"])
                    if matched != old["both"]:
                        summary[key]["gained" if matched else "lost"].append(row["id"])
                index += 1
            report[name] = {"n": len(rows), **summary}
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    target = OUT / "controls.json"
    actual = run()
    print(json.dumps(actual, indent=2))
    if args.check:
        if actual != read(target):
            raise ValueError("Intervention results changed")
    else:
        target.write_text(json.dumps(actual, indent=2) + "\n")
