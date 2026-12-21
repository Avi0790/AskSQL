"""Optional end-to-end offline test of both screens, SQL outputs, and CSV export."""

import argparse
import csv
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--chromium")
parser.add_argument("--preview", type=Path)
args = parser.parse_args()


def picture(name):
    if args.preview:
        p.screenshot(path=str(args.preview / (name + ".png")), full_page=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium)
    c = browser.new_context(offline=True, viewport={"width": 1330, "height": 900})
    p = c.new_page()
    errors = []
    requests = []
    p.on("pageerror", lambda e: (errors.append(str(e)), print("Browser error", e, flush=True)))
    p.on("request", lambda r: requests.append(r.url[:100]))
    p.goto((root / "index.html").as_uri())
    p.wait_for_selector("#inside", timeout=8000)
    picture("home")
    print("Loaded", p.locator("#results").inner_text(), flush=True)
    assert "418.44" in p.locator("#results").inner_text()
    with p.expect_download() as d:
        p.click("#csv")
    with open(d.value.path(), encoding="utf-8") as f:
        rows = list(csv.reader(f))
        assert len(rows) == 6 and rows[1] == ["2024-06-10", "418.44"]
    p.click("#inside summary")
    picture("explain")
    for i in range(6):
        p.locator("#examples button").nth(i).click()
        assert p.is_visible("#output")
        print(i, p.locator("#results").inner_text()[:60], flush=True)
        assert p.is_visible("#neural") == (i != 3)
        if i != 3:
            assert p.locator("#attention tbody tr").count() == 4
    for q in [
        "DROP TABLE orders;",
        "How many completed orders on 2023-02-29?",
        "What is your inventory?",
    ]:
        p.fill("#question", q)
        p.press("#question", "Enter")
        assert p.is_visible("#warning") and not p.is_visible("#output")
    p.fill("#question", "How much revenue did we earn in 2024?")
    p.press("#question", "Enter")
    assert "1,118,738.67" in p.locator("#results").inner_text()
    p.click("#benchTab")
    p.select_option("#study", "challenge")
    p.select_option("#filter", "both")
    assert p.locator("#case option").count() == 57
    p.select_option("#method", "v3")
    p.select_option("#filter", "wrong")
    assert p.locator("#case option").count() == 7
    p.click("#next")
    p.click("#prev")
    picture("results")
    p.select_option("#filter", "skip")
    assert p.locator("#case option").count() == 8
    p.select_option("#filter", "invalid")
    assert not p.is_visible("#inspect")
    p.select_option("#method", "guided")
    p.select_option("#filter", "both")
    assert p.locator("#case option").count() == 6
    p.select_option("#study", "previous")
    p.select_option("#method", "v3")
    assert p.locator("#case option").count() == 53
    p.select_option("#study", "fresh")
    assert p.locator("#case option").count() == 93
    p.click("#load")
    assert p.is_visible("#output")
    p.click("#examples button")
    for width in (1050, 850, 768, 600, 390, 320):
        p.set_viewport_size({"width": width, "height": 870})
        for tab in ["labTab", "benchTab"]:
            p.click("#" + tab)
            if tab == "benchTab":
                p.select_option("#study", "challenge")
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), (tab, width)
            if width == 390:
                picture("mobile" + tab)
    cases = sum(
        [
            json.loads((root / f"reports/{name}.json").read_text())["cases"]
            for name in ["challenge", "fresh", "previous"]
        ],
        [],
    )
    actual = p.evaluate(
        """qs=>qs.map(q=>{let a;try{a=predict(q)}catch(e){return ['',[]]}const r=readRows(a.sql);return [a.sql,r.rows.slice(0,3)]})""",
        [x["question"] for x in cases],
    )
    report = json.loads((root / "reports/review.json").read_text())
    refs = {
        k: v
        for name in ("challenge", "fresh", "previous")
        for k, v in report[name]["cases"].items()
    }
    diffs = []
    for case, (sql, preview) in zip(cases, actual, strict=True):
        ref = refs[case["id"]]
        if sql != ref["sql"] or preview != ref["preview"]:
            diffs.append((case["id"], preview, ref["preview"]))
    print(
        "SQL and preview agreement", len(cases) - len(diffs), "/", len(cases), diffs[:3], flush=True
    )
    assert not diffs and len(cases) == 260
    # The original short prompt should produce answers in both modes.
    p.click("#labTab")
    p.fill("#question", "MOST SALE IN 2025")
    p.press("#question", "Enter")
    cards = p.locator("#salesAnswers button")
    assert cards.count() == 6 and not p.is_visible("#warning")
    expected = [
        ("Order #7778", "$1,837.24"),
        ("Atlas Record Player", "$32,162.13"),
        ("December 2025", "$148,724.40"),
        ("Pruning Shears", "171 units"),
        ("IN", "$104,779.73"),
        ("Total sales", "$1,158,744.21"),
    ]
    for i, (name, amount) in enumerate(expected):
        assert name in cards.nth(i).inner_text() and amount in cards.nth(i).inner_text()
        cards.nth(i).click()
        assert p.is_visible("#output") and amount in p.inner_text("#results")
        assert "2025-01-01" in p.inner_text("#sql") and "2026-01-01" in p.inner_text("#sql")
        p.click("#backToSales button")
        assert p.input_value("#question") == "MOST SALE IN 2025"
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    p.fill("#question", "What was the largest order in 2025?")
    assert not p.is_visible("#salesAnswers")
    p.press("#question", "Enter")
    assert "Order #7778" in p.inner_text("#results")
    p.goto((root / "index.html").as_uri() + "#sales-2025")
    p.wait_for_selector("#salesAnswers")
    assert "Atlas Record Player" in p.inner_text("#salesAnswers")
    p.click("#instant")
    p.wait_for_selector("#overview")
    p.fill("#question", "Most sale in 2025")
    p.press("#question", "Enter")
    assert "260" in p.inner_text("#salesAnswers") and "Planter" in p.inner_text("#salesAnswers")
    assert "Order #7778" not in p.inner_text("#salesAnswers")
    p.fill("#question", "Most sales in 2024")
    p.press("#question", "Enter")
    assert "No matching sales" in p.inner_text("#salesAnswers") and cards.count() == 0
    p.click("#remove")
    assert not p.is_visible("#salesAnswers")

    assert not errors and all(r.startswith("file:") for r in requests)
    print("Offline browser checks passed.", flush=True)
    browser.close()
