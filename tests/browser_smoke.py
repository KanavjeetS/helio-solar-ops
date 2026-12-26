"""Exercise the actual dashboard on a disposable ledger. See docs/RELEASE.md."""
import os
import hashlib
import json
import sqlite3
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def seed_scoped_pages(path):
    # This writes only the disposable fixture after the web server initialized
    # its schema. Historical records sit on an unrelated day, not the live case.
    compact = lambda obj: json.dumps(obj, separators=(",", ":"))
    digest = lambda txt: hashlib.sha256(txt.encode()).hexdigest()
    previous = "0" * 64
    with sqlite3.connect(path) as db:
        for seq in range(1, 54):
            token = digest(f"A-seed-{seq}")
            payload = compact(dict(previous=previous, at="2020-06-01T00:00:00.000Z", site="A", day="2020-06-06", role="operator", actor="fixture", action="request", status="pending", note="Private fixture note", assets=[], review="synthetic"))
            previous = digest(compact(["A", seq, token, payload]))
            db.execute("INSERT INTO events VALUES(?,?,?,?,?)", ("A", seq, token, payload, previous))


def exercise(origin, out):
    with sync_playwright() as browser_engine:
        browser = browser_engine.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH") or None,
            headless=True,
        )
        errors = []
        page = browser.new_page(viewport={"width": 1440, "height": 940})
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(10000)
        page.goto(origin, wait_until="networkidle")
        expect(page.locator("#detail h2")).to_contain_text("B-02")
        if out:
            page.screenshot(path=out, full_page=True, animations="disabled")
        page.locator('input[name="question"]').fill("What happened at Plant B at 10:15?")
        page.locator('input[name="question"]').press("Enter")
        expect(page.locator(".answer")).to_contain_text("14,145.56 kW")
        page.locator('[data-do="ref"]').first.click()
        expect(page.locator("#monitorDetails")).to_contain_text("10:15")
        page.locator('[data-do="incoming"]').click()
        expect(page.locator("#monitorDetails")).to_contain_text("No source is connected")
        page.keyboard.press("Escape")

        def ask(question):
            box = page.locator('#workspace input[name="question"]')
            box.fill(question)
            box.press("Enter")

        ask("Plant A at 10:15 on June 7")
        page.locator('[data-do="ref"]').first.click()
        expect(page.locator(".hourly-check")).to_contain_text("14,865.95 kWh")
        page.locator(".loss-simulation summary").click()
        expect(page.locator(".loss-simulation")).to_contain_text("11,892.76 kWh")
        expect(page.locator(".loss-simulation")).to_contain_text("Review signal")
        expect(page.locator("#monitorDetails")).to_contain_text("10:15 IST")
        page.keyboard.press("Escape")

        ask("How much energy did Plant B generate on June 6?")
        expect(page.locator(".answer")).to_contain_text("128,782.96 kWh")
        page.locator(".sources summary").click()
        page.locator('[data-do="ref"]').first.click()
        expect(page.locator("dialog pre")).to_contain_text("2020-06-06")
        page.keyboard.press("Escape")
        ask("Plant B at 12:30 on June 2")
        expect(page.locator(".answer")).to_contain_text("All 22 inverters reported zero")
        page.locator('[data-do="ref"]').first.click()
        expect(page.locator("#monitorDetails")).to_contain_text("2 Jun 2020")
        expect(page.locator("#monitorDetails")).to_contain_text("12:30")
        page.keyboard.press("Escape")
        page.locator("#day").select_option("2020-06-02")
        page.locator(".plantNotice summary").click()
        page.locator('[data-do="plantCheck"]').first.click()
        expect(page.locator("#monitorDetails")).to_contain_text("All 22")
        page.keyboard.press("Escape")
        with page.expect_response(lambda r: "/api/view" in r.url):
            page.locator("#day").select_option("2020-06-07")
        expect(page.locator("#detail h2")).to_contain_text("B-02")

        def role(value):
            with page.expect_response(lambda r: "/api/view" in r.url) as event:
                page.locator("#role").select_option(value)
            assert event.value.status == 200
            expect(page.locator("#role")).to_have_value(value)

        def decision(action, status):
            page.locator('[data-do="review"]').first.click()
            page.locator("#note").fill("Verify the shared plant event.")
            if action == "close":
                page.locator("#outcome").select_option("Inconclusive")
            page.locator('button[value="'+action+'"]').click()
            expect(page.locator("#detail .tag").first).to_have_text(status)

        decision("request", "Awaiting approval")
        role("supervisor")
        decision("approve", "Approved")
        role("technician")
        decision("close", "Closed")
        role("viewer")
        expect(page.locator("#detail h2")).to_contain_text("A-")
        expect(page.locator("#workspace")).not_to_contain_text("B-02")
        page.locator('header [data-do="activity"]').click()
        expect(page.locator("dialog .item")).to_have_count(50)
        expect(page.locator("dialog .item").first).to_contain_text("#53 ")
        page.get_by_role("button", name="Older activity").click()
        expect(page.locator("dialog .item")).to_have_count(3)
        expect(page.locator("dialog .item").last).to_contain_text("#1 ")
        expect(page.locator("dialog")).not_to_contain_text("Private fixture note")
        page.get_by_role("button", name="Newest activity").click()
        expect(page.locator("dialog .item").first).to_contain_text("#53 ")
        expect(page.locator("dialog")).not_to_contain_text("Verify the shared plant event.")
        page.keyboard.press("Escape")
        page.set_viewport_size({"width": 390, "height": 844})
        page.reload(wait_until="networkidle")
        expect(page.locator("#detail h2")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()
        print("Desktop, citation, disconnected feed, approval, restricted view and mobile passed.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="helio-browser-") as tmp:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        url = "http://127.0.0.1:" + str(port)
        env = dict(os.environ, MODE="demo", PORT=str(port), HOST="127.0.0.1",
                   DB_FILE=str(Path(tmp)/"browser.sqlite"), MODEL_URL="", FEED_KEYS="")
        child = subprocess.Popen(["node","src/server.mjs"], env=env)
        try:
            for _ in range(100):
                try:
                    with urllib.request.urlopen(url+"/readyz", timeout=2) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError("No ready service")
            seed_scoped_pages(env["DB_FILE"])
            exercise(url, os.getenv("HELIO_SCREENSHOT"))
        finally:
            child.terminate()
            child.wait(timeout=10)
