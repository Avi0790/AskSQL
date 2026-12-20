"""Exercise local imports, the builder, privacy and blind question export offline."""

import argparse
import csv
import datetime
import io
import json
from pathlib import Path

from openpyxl import Workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def workbook():
    b = Workbook()
    sheet = b.active
    sheet.title = "Sales"
    sheet.append(["Region", "Order Date", "Amount"])
    sheet.append(["South", datetime.date(2024, 1, 1), 120])
    sheet.append(["East", datetime.date(2024, 1, 2), 20])
    sheet.append(["South", datetime.date(2024, 7, 1), 15.5])
    second = b.create_sheet("Staff")
    second.append(["Team", "ID"])
    second.append(["Marketing", "0005"])
    third = b.create_sheet("Unverified")
    third.append(["Total"])
    third.append(["=1+2"])
    b.create_sheet("Hidden").sheet_state = "hidden"
    out = io.BytesIO()
    b.save(out)
    return out.getvalue()


def run(browser, preview):
    context = browser.new_context(offline=True, viewport={"width": 1280, "height": 850})
    page = context.new_page()
    page.set_default_timeout(4500)
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda request: requests.append(request.url[:50]))
    url = (ROOT / "index.html").as_uri()
    page.goto(url)
    page.wait_for_selector("#inside")

    def load(name, data):
        page.set_input_files(
            "#file", {"name": name, "mimeType": "application/octet-stream", "buffer": data}
        )
        page.wait_for_function('!document.getElementById("open").disabled')
        if page.is_visible("#fileError"):
            raise AssertionError(page.inner_text("#fileError"))
        assert page.text_content("#sourceName") == name
        assert page.is_visible("#fileInfo")
        assert page.is_visible("#output"), page.inner_text("#warning")

    def ask(q):
        page.fill("#question", q)
        page.press("#question", "Enter")
        assert page.is_visible("#output"), page.inner_text("#warning")
        return page.inner_text("#results")

    def picture(name):
        if preview:
            page.screenshot(path=preview / (name + ".png"), full_page=True)

    with page.expect_download() as d:
        page.click("#sample")
    data = d.value.path().read_bytes()
    load("Demo.csv", data)
    for button in page.locator("#examples button").all():
        button.click()
        assert page.is_visible("#output"), (button.inner_text(), page.inner_text("#warning"))
    page.select_option("#group", label="Region")
    page.click("#buildQuery")
    assert "280" in page.inner_text("#results") and "380" in page.inner_text("#results")
    assert "file" in page.text_content("#origin").lower()
    assert not page.is_visible("#neural")
    picture("uploaded")
    assert "150" in ask("Sum Sales where Region = East and Product = Planter")
    assert "810" in ask("Total Sales")
    page.fill("#question", "Total Sales where Region = East except cancelled orders")
    page.press("#question", "Enter")
    assert page.is_visible("#warning") and not page.is_visible("#output")
    load("Workbook.xlsx", workbook())
    assert page.locator("#sheet option").count() == 3
    assert "2024-01-01" in page.inner_text("#results")
    assert "140" in ask("Monthly Amount")
    page.select_option("#sheet", label="Staff")
    page.wait_for_function('document.getElementById("results").innerText.includes("0005")')
    page.select_option("#sheet", label="Unverified")
    page.wait_for_selector("#fileError")
    assert "formulas" in page.inner_text("#fileError")
    assert page.input_value("#sheet") == "1" and "0005" in page.inner_text("#results")
    load("Example.tsv", b"Name\tValue\n<img src=x onerror=alert(1)>\t7\n=2+1\t9")
    assert page.locator("#results img").count() == 0
    assert "<img" in page.inner_text("#results")
    with page.expect_download() as d:
        page.click("#csv")
    rows = list(csv.reader(io.StringIO(d.value.path().read_text())))
    assert rows[2][0] == "'=2+1"
    page.set_input_files(
        "#file", {"name": "bad.csv", "mimeType": "text/csv", "buffer": b"a,a\n1,2"}
    )
    page.wait_for_selector("#fileError")
    assert page.text_content("#sourceName") == "Example.tsv" and "16" in ask("sum value")
    load("Demo.csv", data)
    for width in [768, 390, 320]:
        page.set_viewport_size({"width": width, "height": 850})
        page.locator("#columns").evaluate("n=>n.open=true")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        if width == 390:
            picture("mobilefile")
    page.click("#remove")
    assert not page.is_visible("#fileInfo")
    assert page.evaluate("activeFile===null")
    assert "Region" not in page.text_content("#schema")
    assert "Grid Notebook" in ask("Which product ranked first by units in March 2025?")
    assert "units" in ask("Best selling product in each category").lower()
    page.goto("about:blank")
    page.goto(url + "#questions")
    page.wait_for_selector("#volunteers")
    assert not page.is_visible("#lab")
    for i in range(1, 4):
        page.fill("#question" + str(i), f"Test only {i}")
        page.fill("#intent" + str(i), "Synthetic test")
    with page.expect_download() as d:
        page.click("#survey button")
    assert len(json.loads(d.value.path().read_text())["questions"]) == 3
    page.click("#labTab")
    assert page.is_visible("#lab")
    assert not errors, errors
    assert all(r.startswith("file:") for r in requests), requests
    print("File, worksheet, export, responsive layout and volunteer tests passed offline.")
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium")
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=args.chromium) as browser:
            run(browser, args.preview)
