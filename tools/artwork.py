"""Render the repository cover and 1200 × 630 social card with the project's own visual assets."""
from pathlib import Path
from base64 import b64encode
from os import getenv
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
def uri(asset, mime):
    return "data:" + mime + ";base64," + b64encode((ROOT / "web" / asset).read_bytes()).decode()

def render(browser, social):
    w, h = (1200,630) if social else (1540,426)
    page=browser.new_page(viewport=dict(width=w,height=h),device_scale_factor=1 if social else 1.5)
    page.set_content("""<!doctype html><html><meta charset="utf-8"><style>
    @font-face{font-family:Inter;src:url('FONT');font-weight:100 900}
    body{margin:0;background:#090a0c url('SUN') 70% 61% /cover no-repeat;color:white;font-family:Inter,sans-serif}
    main{box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;height:100vh;padding:0 74px;background:linear-gradient(90deg,#0c0e11 0%,#100f11ee 16%,#120f10bb 31%,transparent 70%),linear-gradient(0deg,#0b0b0e88,transparent 31%)}
    .top{font-size:15px;font-weight:610;letter-spacing:.2em;color:#ffae79;display:flex;align-items:center;gap:16px}
    .top i{background:#ff9851;width:26px;height:2px}
    .name{display:flex;align-items:center;gap:22px;line-height:1.12;font-weight:610;font-size:114px;letter-spacing:-.069em;margin:22px 0 12px -5px}
    img{width:102px}
    h2{font-size:34px;letter-spacing:-.04em;font-weight:480;margin:0;color:#f3f0ef}
    footer{margin-top:46px;font-size:17px;font-weight:450;color:#c1bdbe;display:flex;align-items:center;gap:14px}
    b{display:inline-block;width:4px;height:4px;border-radius:50%;background:#ff9754}
    @media(max-width:1300px){
    main{padding:70px;justify-content:flex-end;background:linear-gradient(90deg,#090b0fef,#100f1199 41%,transparent 82%),linear-gradient(0deg,#0b0c10df 0%,transparent 65%)}
    .name{font-size:148px;gap:21px;margin-top:35px}
    img{width:121px}
    .top{font-size:18px}
    h2{font-size:46px}
    footer{font-size:22px;margin-top:110px}}
    </style><main><div class="top"><i></i> SOLAR OPERATIONS</div>
    <div class="name"><img src="LOGO"/>Helio</div>
    <h2>From power drop to inspection</h2>
    <footer>Kanav Jeet Singh<b></b>Built with OpenFoundry</footer></main></html>""".replace("FONT",uri("inter.woff2","font/woff2")).replace("SUN",uri("horizon.webp","image/webp")).replace("LOGO",uri("sun.svg","image/svg+xml")))
    page.evaluate("document.fonts.ready")
    page.screenshot(path=ROOT/("web/preview.jpg" if social else "docs/helio.jpg"),type="jpeg",quality=95)
    page.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=getenv("CHROMIUM_PATH") or None,headless=True)
        for size in (False,True):
            render(browser,size)
        browser.close()
