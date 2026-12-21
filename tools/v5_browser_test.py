"""Check the v5 user journey on desktop and narrow viewports with no network."""

import argparse
import datetime
import io
import json
from pathlib import Path

from openpyxl import Workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def run(browser, preview):
    context = browser.new_context(offline=True, viewport={"width": 1280, "height": 850})
    p = context.new_page()
    p.set_default_timeout(5000)
    errors, requests = [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("request", lambda request: requests.append(request.url[:50]))
    url = (ROOT / "index.html").as_uri()

    def picture(name):
        if preview:
            p.screenshot(path=preview / (name + ".png"), full_page=True)

    def fits():
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def ask(q, success=True):
        p.fill("#question", q)
        p.press("#question", "Enter")
        assert p.is_visible("#output") == success, (q, p.text_content("#warning"))
        assert p.is_visible("#warning") != success
        return p.inner_text("#results") if success else p.inner_text("#warning")

    p.goto(url + "#sample")
    p.wait_for_selector("#methodBadge")
    assert "Transformer" in p.inner_text("#methodBadge")
    assert "West" in p.inner_text("#results") and "380" in p.inner_text("#results")
    assert "SUM" in p.inner_text("#sql") and "LIMIT 1" in p.inner_text("#sql")
    assert "810" in p.inner_text("#kpis") and "135" in p.inner_text("#kpis")
    assert "West" in p.inner_text("#finding")
    picture("sample5")
    p.uncheck("#modelOn")
    assert "model is off" in p.inner_text("#warning")
    assert not p.is_visible("#output")
    p.check("#modelOn")
    assert "380" in p.inner_text("#results")
    p.click("#inside summary")
    assert p.is_visible("#neural") and "0.82" in p.inner_text("#plan")
    picture("model5")
    p.click("#inside summary")
    assert "810" in ask("Sum Sales")
    assert "420" in ask("By Product")
    west = ask("What about West?")
    assert "260" in west and "120" in west and "Follow-up" in p.inner_text("#methodBadge")
    east = ask("What about East?")
    assert "130" in east and "150" in east
    assert "390" in ask("Clear filters")
    assert "clarification" in ask("Tell me about Sales", False)
    assert p.locator("#warning button").count() == 3
    p.locator("#warning button").first.click()
    assert "810" in p.inner_text("#results")
    p.select_option("#breakPick", label="Month · Order Date")
    assert "2025-03" in p.inner_text("#overviewChart")
    assert "-40" in p.inner_text("#finding")
    p.locator("#overviewChart button").last.click()
    assert "2025-03-19" in p.inner_text("#results")
    assert "2025-02" not in p.inner_text("#results")
    p.click("#chartQuery")
    assert "350" in p.inner_text("#results")
    p.select_option("#measurePick", label="Row count")
    p.select_option("#breakPick", label="Product")
    assert "Planter" in p.inner_text("#finding")
    p.click("#chartQuery")
    assert "Planter" in p.inner_text("#results") and "4" in p.inner_text("#results")
    p.click("#remove")
    assert not p.is_visible("#overview")
    p.set_input_files(
        "#file",
        {
            "name": "pets.csv",
            "mimeType": "text/csv",
            "buffer": b"Animal,Name\nCat,Kitty\nDog,Puppy\nCat,Daisy\n",
        },
    )
    p.wait_for_selector("#overview")
    assert "Cat" in p.inner_text("#finding")
    assert p.locator("#measurePick option").count() == 1
    assert "previous result" in ask("What about Cat?", False)
    assert "2" in ask("How many different Animals did we have?")
    p.click("#remove")
    assert "Kitty" not in p.inner_text("#lab")
    p.click("#instant")
    p.wait_for_selector("#methodBadge")
    for w in (320, 390, 768):
        p.set_viewport_size({"width": w, "height": 844})
        fits()
        if w == 390:
            picture("phone5")
        p.click("#benchTab")
        fits()
        p.click("#labTab")
    p.goto("about:blank")
    p.goto(url + "#orders")
    p.wait_for_selector("#methodBadge")
    assert p.inner_text("#results").split()[0] == "2"
    assert "ROUND" in p.inner_text("#sql")
    assert "Order ID" in p.inner_text("#note")
    picture("orders51")
    p.get_by_role("button", name="Inspect totals by ID").click()
    lines = p.inner_text("#results").split()
    assert lines[-8:] == ["A-02", "550", "A-03", "500", "A-04", "720", "A-05", "350"], lines
    p.get_by_role("button", name="Previous calculation").click()
    assert p.inner_text("#results").split()[0] == "2"
    assert "total per ID" in ask("By Region", False)
    for name, value in [
        ("Count orders", "4"),
        ("Average order", "530"),
        ("By region", "850"),
        ("Top product", "Lamp"),
    ]:
        p.locator("#examples").get_by_role("button", name=name, exact=True).click()
        assert value in p.inner_text("#results").split(), (name, p.inner_text("#results"))
    for w in (320, 390, 768):
        p.set_viewport_size({"width": w, "height": 844})
        p.locator("#examples button").nth(1).click()
        fits()
        if w == 390:
            picture("phone51")
        p.get_by_role("button", name="Inspect totals by ID").click()
        fits()
        p.click("#benchTab")
        fits()
        p.click("#labTab")
    p.set_viewport_size({"width": 1280, "height": 850})
    p.click("#remove")
    book = Workbook()
    sheet = book.active
    sheet.append(["Order Date", "Ship Date", "Dept", "Gross Sales", "Net Sales"])
    sheet.append([datetime.date(2024, 2, 29), datetime.date(2024, 3, 2), "IT", 503, 491])
    sheet.append([datetime.date(2024, 2, 28), datetime.date(2024, 2, 29), "IT", 200, 182])
    sheet.append([datetime.date(2024, 2, 20), datetime.date(2024, 2, 25), "Ops", 200, 154])
    stream = io.BytesIO()
    book.save(stream)
    p.set_input_files(
        "#file",
        {
            "name": "february.xlsx",
            "mimeType": "application/octet-stream",
            "buffer": stream.getvalue(),
        },
    )
    p.wait_for_selector("#overview")
    assert "Which date column" in ask(
        "Total revenue in February 2024 by department where dept = IT", False
    )
    p.locator("#warning button").filter(has_text="Ship Date").click()
    assert p.locator("#warning button").count() == 2
    p.locator("#warning button").filter(has_text="Net Sales").click()
    assert p.inner_text("#results").split()[:2] == ["IT", "182"]
    assert "491" not in p.inner_text("#results")
    p.click("#remove")
    p.set_input_files(
        "#file",
        {
            "name": "sales.tsv",
            "mimeType": "text/tab-separated-values",
            "buffer": b"order_id\tQty\tTerritory\n1\t2\tEast\n1\t1\tEast\n2\t5\tWest\n",
        },
    )
    p.wait_for_selector("#overview")
    assert ask("How many orders?").split()[0] == "2"
    assert ask("Total units by region").split()[-4:] == ["East", "3", "West", "5"]
    assert "date column" in ask("Sum units in February 2024", False)
    p.set_input_files(
        "#file",
        {
            "name": "tied.csv",
            "mimeType": "text/csv",
            "buffer": b"Region,Sales\nEast,1250.5\nWest,1250.5\nNorth,40\n",
        },
    )
    p.wait_for_function("document.querySelector('#sourceName').textContent.includes('tied')")
    assert "East" in ask("Which Region has the highest Sales?")
    assert p.inner_text("#ties") == "Tied at 1,250.5: West has the same sum of Sales."
    ask("Sum Sales by Region")
    assert not p.is_visible("#ties")
    p.set_input_files(
        "#file",
        {
            "name": "spelling.csv",
            "mimeType": "text/csv",
            "buffer": b"Region,Sales\nWest,125\nwest,50\nEast,90\n",
        },
    )
    p.wait_for_function("document.querySelector('#sourceName').textContent.includes('spelling')")
    assert p.locator("#overviewChart .seriesRow").count() == 2
    assert "175" in p.inner_text("#overviewChart")
    assert "175" in ask("Sum Sales by Region")
    assert "count as one, such as “West” and “west”" in p.inner_text("#note")
    picture("spelling")
    p.click("#remove")
    for question, answer, scope in [
        ("How many orders over $500?", "2,984", "Includes every order status"),
        ("How many completed orders over $500?", "2,552", "Includes completed orders only."),
        ("Orders by month in 2025", "346", "Includes every order status"),
    ]:
        assert answer in ask(question)
        assert scope in p.inner_text("#note")
        picture("scope-" + answer)
    assert "Lemonade" in ask("Which product sells the most?")
    assert p.inner_text("#ties") == "Tied at 515: River Lemonade has the same units."
    picture("ties")
    p.set_viewport_size({"width": 390, "height": 844})
    fits()
    picture("ties-phone")
    p.set_viewport_size({"width": 1280, "height": 850})
    p.fill("#question", "Most sales")
    p.press("#question", "Enter")
    assert "River Lemonade" in p.inner_text("#salesAnswers")
    picture("ties-choices")
    p.goto("about:blank")
    p.goto(url + "#evaluation")
    p.wait_for_selector("#fileBars")
    bars = p.inner_text("#fileBars")
    assert "7/40" in bars and "32/40" in bars and bars.count("40/40") == 2, bars
    assert p.locator("#fileMethod option").count() == 4
    assert p.locator("#fileCase option").count() == 56
    assert p.inner_text("#fileExpected") == p.inner_text("#fileActual")
    assert "COUNT(DISTINCT" in p.inner_text("#fileSql")
    p.select_option("#fileMethod", value="v5")
    assert "No rows issued" in p.inner_text("#fileActual")
    p.select_option("#fileMethod", value="v51")
    p.select_option("#fileCase", value="55")
    assert "Correctly declined" in p.inner_text("#fileVerdict")
    p.select_option("#study", value="files")
    assert "46/48" in p.inner_text("#fileBars")
    assert "44/48" in p.inner_text("#firstRun")
    assert p.locator("#fileCase option").count() == 60
    assert p.locator("#fileMethod option").count() == 6
    p.select_option("#fileMethod", value="off")
    assert "No rows issued" in p.inner_text("#fileActual")
    p.select_option("#fileMethod", value="keywords")
    assert p.inner_text("#fileExpected") == p.inner_text("#fileActual")
    p.goto("about:blank")
    p.goto(url + "#sheet-questions")
    p.wait_for_selector("#filePrompt")
    assert not p.is_visible("#storePrompt") and not p.is_visible("#lab")
    assert p.locator("#blindRows tbody tr").count() == 6
    fits()
    picture("form5")
    for i in range(1, 4):
        p.fill("#question" + str(i), "Sample " + str(i))
        p.fill("#intent" + str(i), "Test only")
    with p.expect_download() as d:
        p.click("#survey button")
    payload = json.loads(d.value.path().read_text())
    assert payload["study"] == "sheet-v5" and len(payload["questions"]) == 3
    p.click("#labTab")
    assert p.is_visible("#lab")
    assert not errors, errors
    assert all(r.startswith("file:") for r in requests), requests
    print(
        "V5 and v5.1 demos, imports, drill-down, follow-ups, clarification and comparisons passed offline."
    )
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium")
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=args.chromium) as browser:
            run(browser, args.preview)
