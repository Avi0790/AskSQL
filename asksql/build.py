"""Assemble the self-contained page from source and checked-in weights, offline."""

import argparse
import base64
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
VENDOR = WEB / "vendor"


def data(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode("ascii")


def text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def encode(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def build() -> str:
    # These modules use named exports only. Keeping the same source in both
    # runtimes avoids maintaining a second browser implementation of the model.
    engine = ""
    for name in [
        "network",
        "grounding",
        "compiler",
        "planner",
        "scope",
        "retail",
        "files",
        "table",
        "intent",
        "adapt",
        "ties",
        "example",
    ]:
        code = text(WEB / f"{name}.mjs")
        code = re.sub(r"^import .*?;$", "", code, flags=re.M)
        engine += re.sub(r"^export (?=(?:async )?function )", "", code, flags=re.M) + "\n"
    if re.search(r"^(import |export )", engine, re.M):
        raise ValueError("Unsupported module syntax")
    reports = ROOT / "reports"
    table = ""
    for dataset, label in [
        ("test_wording", "Reworded requests"),
        ("test_structure", "Four earlier gaps"),
    ]:
        d = json.loads(text(reports / f"{dataset}.json"))
        a, b = [d["summary"][m]["match"] for m in ["guided", "v3"]]
        table += f"<tr><td>{label}</td><td>{d['n']:,}</td><td>{a:,}</td><td>{b:,}</td></tr>"
    scores = {}
    review = json.loads(text(reports / "review.json"))
    controls = json.loads(text(reports / "controls.json"))
    control_rows = ""
    for name in ("challenge", "fresh", "previous"):
        scores[name] = d = json.loads(text(reports / f"{name}.json"))
        rd = review[name]
        d["summary"]["v4"] = rd["summary"]
        for key, group in d["topics"].items():
            group["v4"] = rd["topics"][key]
        for case in d["cases"]:
            case["methods"]["v4"] = rd["cases"][case["id"]]
    for key, label in [
        ("trained", "Trained predictions"),
        ("fixed", "Same prediction every time"),
        ("least", "Least likely predictions"),
    ]:
        cells = "".join(
            f"<td>{controls[set_name][key]['correct']} / {controls[set_name]['n']}</td>"
            for set_name in ("previous", "fresh", "challenge")
        )
        control_rows += f"<tr><td>{label}</td>{cells}</tr>"
    chunks = {
        "INTENT": encode(json.loads(text(ROOT / "models/intent.json"))),
        "TRANSFER": encode(json.loads(text(reports / "transfer.json"))),
        "FILE_STUDY": encode(json.loads(text(reports / "files_v5.json"))),
        "FILE_PILOT": encode(json.loads(text(reports / "files_pilot.json"))["results"]),
        "CONTROL_ROWS": control_rows,
        "ENGINE": engine,
        "APP": text(WEB / "ui.js"),
        "SQLJS": text(VENDOR / "sql-wasm.js"),
        "LICENSE": html.escape("\n".join(text(VENDOR / file) for file in ("LICENSE", "AUTHORS"))),
        "SCORES": encode(scores),
        "SPEC": encode(json.loads(text(ROOT / "models/guided.json"))),
        "COMPOSER": encode(json.loads(text(ROOT / "models/composer.json"))),
        "DB": data(ROOT / "data/retail.db"),
        "WASM": data(VENDOR / "sql-wasm.wasm"),
        "PREVIOUS_SPLITS": table,
    }
    page = text(WEB / "page.html")
    for key, content in chunks.items():
        marker = "__" + key + "__"
        if page.count(marker) != 1 or "</script" in content.lower():
            raise ValueError(key)
        page = page.replace(marker, content)
    return page


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "index.html")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    payload = build().encode("utf-8")
    if args.check:
        if args.out.read_bytes() != payload:
            raise ValueError("Rebuild the offline page.")
    else:
        args.out.write_bytes(payload)
    print(args.out.name, len(payload), "bytes")
