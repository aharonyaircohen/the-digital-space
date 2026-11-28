"""Local Chromium: actual cookie transport and Payload identity via a synthetic provider page."""
import os
import sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base, owner, learner = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
with sync_playwright() as playwright:
    args = ["--no-sandbox"] if os.environ.get("COURSE_CHROMIUM_NO_SANDBOX") == "1" else []
    options = {"headless": True, "args": args}
    if os.environ.get("COURSE_CHROMIUM"):
        options["executable_path"] = os.environ["COURSE_CHROMIUM"]
    browser = playwright.chromium.launch(**options)
    context = browser.new_context()
    context.route("**/*", lambda route: route.continue_() if urlsplit(route.request.url).netloc == urlsplit(base).netloc else route.abort())
    page = context.new_page()
    assert context.request.get(base+"/__fixture/learner").status == 204

    def me(path):
        return page.evaluate("async path => (await (await fetch(path)).json()).user", path)

    page.goto(base+"/admin/login")
    assert me("/admin/api/users/me")["id"] == learner
    page.get_by_role("button", name="Google owner fixture").click()
    expect(page).to_have_url(base+"/admin")
    expect(page.get_by_role("heading", name="Owner admin fixture")).to_be_visible()
    assert me("/admin/api/users/me")["id"] == owner
    assert me("/api/users/me")["id"] == learner
    admin_cookies = [c for c in context.cookies() if c["name"] == "__Secure-tds-google-admin"]
    assert len(admin_cookies) == 1 and admin_cookies[0]["path"] == "/admin" and admin_cookies[0]["secure"]
    page.get_by_role("button", name="Exit admin fixture").click()
    expect(page).to_have_url(base+"/admin/login")
    assert me("/admin/api/users/me")["id"] == learner
    assert me("/api/users/me")["id"] == learner
    browser.close()
print("PASS Chromium synthetic owner login via real auth controller, admin cookie path, learner API isolation and independent logout")
