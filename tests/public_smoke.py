"""Check the static Vercel output with two tabs, no customer service, and no external requests."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def exercise(url):
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None,headless=True)
        ctx = browser.new_context(viewport={"width":1320,"height":860}, reduced_motion="reduce")
        errors, requests = [], []
        ctx.on("request",lambda r: requests.append((r.url, r.method)))
        ctx.on("page",lambda page: page.on("pageerror", lambda exc: errors.append(str(exc))))
        page,other = ctx.new_page(),ctx.new_page()
        def click(action, scope=page):
            scope.locator('[data-do="'+action+'"]').first.click(timeout=5000)
        def close():
            page.keyboard.press("Escape")
            expect(page.locator("#panel")).not_to_be_visible()
        for tab in [page,other]:
            tab.set_default_timeout(6000)
            tab.goto(url,wait_until="networkidle")
            expect(tab.locator("#detail h2")).to_contain_text("B-02")
        click("find")
        page.fill("#filter","B-14")
        expect(page.locator(".list-entry")).to_have_count(1)
        click("pick")
        expect(page.locator("#detail h2")).to_contain_text("B-14")
        click("find")
        page.select_option("#order","unit")
        expect(page.locator(".list-entry").first).to_contain_text("A-")
        click("peer")
        expect(page.locator(".plot")).to_have_class("plot hide-peer")
        click("peer")
        page.locator('[data-do="inspectHour"]').nth(5).press("Enter")
        expect(page.locator("#monitorDetails")).to_contain_text("10:00 IST")
        close()
        click("trend")
        expect(page.locator(".day-row")).to_have_count(7)
        click("dayJump")
        expect(page.locator("#day")).to_have_value("2020-06-01")
        page.select_option("#day","2020-06-07")
        expect(page.locator("#detail h2")).to_contain_text("B-02")
        click("ontology")
        expect(page.locator(".relations .node")).to_have_count(6)
        page.locator(".relations .node").nth(1).click()
        expect(page.locator("dialog pre")).to_contain_text("B-02")
        close()
        page.keyboard.press("/")
        page.locator("dialog input").fill("What happened at Plant B at 10:15?")
        page.locator("dialog input").press("Enter")
        expect(page.locator(".answer")).to_contain_text("14,145.56 kW")
        click("ref")
        expect(page.locator("#monitorDetails")).to_contain_text("10:15 IST")
        close()
        click("playSite")
        expect(page.locator('[data-do="play"]')).to_contain_text("Pause")
        close()
        click("scenario")
        page.locator('button[data-do="apply"][data-i="50"]').click()
        expect(page.locator(".scenario-info")).to_contain_text("50%")
        click("review")
        expect(page.locator("#decision")).to_have_count(0)
        close()
        click("reset")
        expect(page.locator(".scenario-info")).to_have_count(0)
        for role,action,label in [("operator","request","Awaiting approval"),("supervisor","approve","Approved"),("technician","close","Closed")]:
            if role!="operator":
                page.select_option("#role",role)
                expect(page.locator(".avatar")).to_have_text(role[:2].upper())
            click("review")
            page.locator("#note").fill("Private to the first tab only")
            if action=="close":
                page.select_option("#outcome","Inconclusive")
            page.locator('button[value="'+action+'"]').click()
            expect(page.locator("#detail .tag")).to_have_text(label)
        click("activity",other)
        expect(other.locator("dialog")).to_contain_text("No actions yet")
        page.select_option("#role","viewer")
        expect(page.locator("#detail h2")).to_contain_text("A-")
        expect(page.locator("#workspace")).not_to_contain_text("B-02")
        page.reload(wait_until="networkidle")
        click("activity")
        expect(page.locator("dialog")).to_contain_text("No actions yet")
        close()
        for w in [320,375,390,600,795,860,1024,1366,1920]:
            page.set_viewport_size(dict(width=w,height=812))
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
            click("ontology")
            expect(page.locator("dialog .relations")).to_be_visible()
            assert page.evaluate("document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth"), w
            close()
        assert not errors, errors
        assert all(method=="GET" and link.startswith(url + "/") and "/api/" not in link for link,method in requests), requests
        browser.close()
        print("Passed two-tab isolation, chart, navigation, dates, query, scenario, role workflow and 9 widths. Only local GET requests.")


if __name__=="__main__":
    assert Path("dist/public.js").is_file(), "Run npm run build first"
    with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory="dist")) as http:
        threading.Thread(target=http.serve_forever,daemon=True).start()
        try:
            exercise("http://127.0.0.1:"+str(http.server_port))
        finally:
            http.shutdown()
