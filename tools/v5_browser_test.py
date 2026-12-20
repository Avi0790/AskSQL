"""Check the v5 user journey on desktop and narrow viewports with no network."""

import argparse
import json
from pathlib import Path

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
    p.goto(url + "#evaluation")
    p.wait_for_selector("#fileBars")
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
    print("V5 demo, controls, follow-ups, dashboard, clarification and comparison passed offline.")
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium")
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=args.chromium) as browser:
            run(browser, args.preview)
