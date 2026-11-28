"""Mock Google GIS before any network access; exercise the real learner button in Chromium."""
import os
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = f"http://127.0.0.1:{int(sys.argv[1])}"
gis = "https://accounts.google.com/gsi/client?hl=he"
button = "המשך עם Google (בדיקה)"
mock_script = """
window.google={accounts:{id:{
  initialize(o){if(o.nonce!=='synthetic-nonce'||!o.login_uri.endsWith('/auth/google/callback')) throw Error('bad mock configuration')},
  renderButton(target){const b=document.createElement('button');b.textContent='המשך עם Google (בדיקה)';target.append(b)}
}}}
"""

with sync_playwright() as p:
    args=["--no-sandbox"] if os.getenv("COURSE_CHROMIUM_NO_SANDBOX")=="1" else []
    options={"headless":True, "args":args}
    if os.getenv("COURSE_CHROMIUM"):
        options["executable_path"]=os.environ["COURSE_CHROMIUM"]
    browser=p.chromium.launch(**options)
    context=browser.new_context(viewport={"width":360,"height":800})
    page=context.new_page()
    page.clock.install()
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    script_requests = []
    pending = []
    def intercept(route):
        url=route.request.url
        if url==gis:
            script_requests.append(url)
            if len(script_requests) == 1:
                pending.append(route)
                return None  # Stall without contacting Google.
            return route.fulfill(status=200,content_type="application/javascript",body=mock_script)
        if urlsplit(url).netloc==urlsplit(base).netloc:
            return route.continue_()
        return route.abort()
    context.route("**/*",intercept)
    page.goto(f"{base}/login",wait_until="domcontentloaded")
    expect(page.get_by_role("progressbar")).to_be_visible()
    page.clock.run_for(13_000)
    expect(page.get_by_role("alert")).to_contain_text("הכניסה עם Google אינה זמינה",timeout=16000)
    expect(page.get_by_role("progressbar")).to_have_count(0)
    assert len(pending) == 1
    pending.pop().fulfill(status=200,content_type="application/javascript",body=mock_script)
    expect(page.get_by_role("alert")).to_be_visible()
    expect(page.get_by_role("button",name=button)).to_have_count(0)
    page.get_by_role("button",name="ניסיון נוסף").click(no_wait_after=True)
    expect(page.get_by_role("button",name=button)).to_be_visible(timeout=10000)
    expect(page.get_by_role("progressbar")).to_have_count(0)
    assert page.url == f"{base}/login"
    assert not page_errors, page_errors
    browser.close()
    print("Google-only Chromium PASS: wait timeout, retry, rendered Google mock")
