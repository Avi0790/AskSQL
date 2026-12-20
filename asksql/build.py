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
    # These four modules use named exports only. Keeping the same source in both
    # runtimes avoids maintaining a second browser implementation of the model.
    engine = ""
    for name in ["network", "grounding", "compiler", "planner"]:
        code = text(WEB / f"{name}.mjs")
        code = re.sub(r"^import .*?;$", "", code, flags=re.M)
        engine += re.sub(r"^export (?=function )", "", code, flags=re.M) + "\n"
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
    chunks = {
        "ENGINE": engine,
        "APP": text(WEB / "ui.js"),
        "SQLJS": text(VENDOR / "sql-wasm.js"),
        "LICENSE": html.escape("\n".join(text(VENDOR / file) for file in ("LICENSE", "AUTHORS"))),
        "SCORES": encode(
            {
                name: json.loads(text(reports / f"{name}.json"))
                for name in ["challenge", "fresh", "previous"]
            }
        ),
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
