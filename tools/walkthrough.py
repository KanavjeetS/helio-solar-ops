"""Capture the working public demo. Requires Playwright, Chromium and ffmpeg."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import subprocess
import tempfile
import threading
from playwright.sync_api import sync_playwright

def capture(url, directory):
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None,headless=True)
        page=browser.new_page(viewport=dict(width=1250,height=854))
        page.set_default_timeout(8500)
        page.goto(url,wait_until="networkidle")
        page.locator("#detail h2").wait_for()
        page.evaluate("document.fonts.ready")
        def click(k):
            page.locator(f'[data-do="{k}"]').first.click()
        count=0
        def hold(n=1):
            nonlocal count
            data=page.screenshot()
            for _ in range(n):
                (directory/f"{count:04}.png").write_bytes(data)
                count+=1
        def reveal():
            page.locator("dialog .dbody").wait_for()
            for step in [35,85,155,280,400]:
                page.evaluate("""ms=>document.getAnimations().filter(a=>a.effect?.target?.closest("dialog")).forEach(a=>{a.pause();a.currentTime=ms})""",step)
                hold()
            page.evaluate("""()=>document.getAnimations().forEach(a=>a.finish())""")
        def close():
            page.keyboard.press("Escape")
            page.locator("dialog").wait_for(state="hidden")
            page.mouse.move(4,4)
            hold(6)
        page.wait_for_timeout(820)
        hold(10)
        for hour in [3,4,5,6,7]:
            page.locator("[data-tip]").nth(hour).hover()
            page.wait_for_timeout(180)
            hold(3 if hour!=7 else 8)
        click("monitor")
        page.locator("#scrub").wait_for()
        reveal()
        for i in [38,39,40,41,42,43,44]:
            page.locator("#scrub").fill(str(i))
            page.locator("dialog").evaluate("element=>element.scrollTop=0")
            hold(3 if i!=44 else 10)
        close()
        click("ontology")
        page.locator(".relations").wait_for()
        reveal()
        hold(14)
        page.locator(".node").nth(4).hover()
        page.wait_for_timeout(270)
        hold(6)
        close()
        page.locator("#workspace [name=question]").fill("What happened at Plant B at 10:15?")
        hold(6)
        page.locator("#workspace [name=question]").press("Enter")
        page.locator(".answer").wait_for()
        reveal()
        hold(23)
        close()
        click("review")
        page.locator("#decision").wait_for()
        reveal()
        hold(16)
        close()
        browser.close()
        print("Captured",count,"frames")

if __name__=="__main__":
    assert Path("dist/public.js").exists(), "Run npm run build before capturing the walkthrough"
    with tempfile.TemporaryDirectory() as tmp:
        frames=Path(tmp)
        with ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory="dist")) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                capture(f"http://127.0.0.1:{server.server_port}/",frames)
            finally:
                server.shutdown()
        subprocess.run(["ffmpeg","-v","error","-y","-framerate","10","-i",str(frames/"%04d.png"),
                        "-filter_complex","scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
                        "-loop","0","docs/walkthrough.gif"],check=True)
