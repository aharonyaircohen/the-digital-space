"""Synthetic focused #8/#9 QA. Run only through the disposable loopback runner."""
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from qa_http import Client, lexical, minimal_pdf

BASE = os.environ["PROOF_BASE_URL"]
assert re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", BASE)
CHROME = os.environ["COURSE_CHROMIUM"]
FAIL_ONCE = Path(os.environ["PROOF_LESSON_FAIL_ONCE"])
assert FAIL_ONCE.parent.name.startswith("tds-b3d-fault-")
PASSWORD = "Test-" + uuid4().hex
PDF = minimal_pdf(b"qa document fixture")

def response(res, status):
    assert res.status == status, (res.status, status)
    return res.json()

def login(ctx, email):
    response(ctx.request.post(BASE + "/api/users/login", data={"email": email, "password": PASSWORD}), 200)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
    auth = Client(BASE)
    admin_email = "admin@example.invalid"
    auth.json("/api/users/first-register", {"email":admin_email,"password":PASSWORD})
    admin = browser.new_context()
    login(admin, admin_email)

    def create(path, data):
        return response(admin.request.post(BASE + path, data=data), 201)["doc"]

    owner = create("/api/users", {"email":"owner@example.invalid","password":PASSWORD,"role":"learner"})
    partner = create("/api/users", {"email":"other@example.invalid","password":PASSWORD,"role":"learner"})
    course = create("/api/courses", {"title":"Synthetic document course","format":"document","state":"draft"})
    asset = response(admin.request.post(BASE + "/api/media", multipart={
        "_payload":json.dumps({"course":course["id"]}),
        "file":{"name":"fixture.pdf","mimeType":"application/pdf","buffer":PDF},
    }), 201)["doc"]
    lesson = create("/api/lessons", {"title":"Synthetic lesson","course":course["id"],
        "body":lexical("Synthetic teaching material"),"attachment":asset["id"]})
    response(admin.request.patch(f"{BASE}/api/courses/{course['id']}", data={"state":"published"}), 200)
    create("/api/enrollments", {"course":course["id"],"user":owner["id"]})

    course_path = f"/learn/{course['id']}"
    lesson_path = f"{course_path}/{lesson['id']}"
    file_path = urlsplit(asset["url"]).path
    guest = browser.new_context()
    outsider = browser.new_context()
    login(outsider, partner["email"])
    for ctx in [guest, outsider]:
        assert ctx.request.get(BASE + file_path).status in (401,403,404)
    inaccessible = outsider.request.get(BASE + course_path)
    assert inaccessible.status == 404 and course["title"] not in inaccessible.text()

    def guard(route):
        if route.request.url.startswith(BASE + "/"):
            route.continue_()
        else:
            route.abort()

    for width in [360,1280]:
        ctx = browser.new_context(viewport={"width":width,"height":850},accept_downloads=True,service_workers="block")
        ctx.route("**/*", guard)
        login(ctx, owner["email"])
        page = ctx.new_page()
        page.goto(BASE + "/learn", wait_until="networkidle",timeout=55000)
        expect(page.locator("html")).to_have_attribute("dir","rtl")
        assert page.evaluate("document.documentElement.scrollWidth") <= width+1
        link = page.get_by_role("link",name=re.compile("^(כניסה|המשך) לקורס: Synthetic document course$"))
        assert link.get_attribute("href") == course_path
        if width == 360:
            with ctx.expect_page() as tab:
                link.click(modifiers=["Control"])
            new_tab = tab.value
            expect(new_tab).to_have_url(BASE + course_path,timeout=45000)
            expect(new_tab.get_by_role("heading",name=course["title"],exact=True)).to_be_visible()
            assert urlsplit(page.url).path == "/learn"
            new_tab.close()
            held = []
            def hold(route):
                if route.request.url.startswith(BASE + course_path + "?") and route.request.headers.get("rsc") == "1":
                    held.append(route)
                else:
                    guard(route)
            page.route("**/*", hold)
            link.focus()
            link.press("Enter", no_wait_after=True)
            expect(link.get_by_role("status")).to_have_text("טוען…",timeout=15000)
            assert held and urlsplit(page.url).path == "/learn"
            expect(link).to_be_focused()
            for route in held:
                route.continue_()
            expect(page).to_have_url(BASE + course_path,timeout=45000)
            expect(page.get_by_role("heading",name=course["title"],exact=True)).to_be_visible()
            expect(page.get_by_text("טוען…",exact=True)).to_have_count(0)
        page.goto(BASE + lesson_path,timeout=55000)
        if width == 1280:
            bookmark = BASE + lesson_path + "?bookmark=synthetic"
            FAIL_ONCE.touch(exist_ok=False)
            page.goto(bookmark,timeout=55000)
            expect(page.get_by_role("heading", name="לא הצלחנו לטעון את אזור הלימוד")).to_be_visible(timeout=25000)
            assert not FAIL_ONCE.exists() and "SYNTHETIC_LESSON_READ_FAILURE" not in page.locator("body").inner_text()
            page.get_by_role("button",name="לנסות שוב").click()
            expect(page).to_have_url(bookmark,timeout=45000)
            expect(page.get_by_role("heading",name=lesson["title"],exact=True)).to_be_visible(timeout=45000)
            FAIL_ONCE.touch(exist_ok=False)
            page.goto(bookmark,timeout=55000)
            expect(page.get_by_role("heading", name="לא הצלחנו לטעון את אזור הלימוד")).to_be_visible(timeout=25000)
            assert not FAIL_ONCE.exists()
            page.get_by_role("link",name="לקורסים שלי").click()
            expect(page).to_have_url(BASE + "/learn",timeout=45000)
            page.goto(bookmark,timeout=55000)
            expect(page.get_by_role("heading",name=lesson["title"],exact=True)).to_be_visible(timeout=45000)
        download = page.get_by_role("link",name="הורדת קובץ PDF")
        download.focus()
        expect(download).to_be_focused()
        box = download.bounding_box()
        assert box and box["width"] >= 44 and box["height"] >= 44, box
        with page.expect_download() as downloaded:
            download.press("Enter")
        assert downloaded.value.path().read_bytes() == PDF
        missing = ctx.request.get(BASE + "/learn/99999")
        assert missing.status == 404 and course["title"] not in missing.text()
        assert ctx.request.get(BASE + file_path).body() == PDF
        ctx.close()

    page = outsider.new_page()
    page.goto(BASE + "/learn?notice=no_access",timeout=55000)
    page.get_by_role("button",name="יציאה וחזרה לכניסה").click()
    expect(page).to_have_url(BASE + "/login",timeout=45000)
    assert outsider.request.get(BASE+course_path,max_redirects=0).status == 307
    browser.close()
print("PASS local synthetic modified new-tab, pending, bookmark recovery, library return, PDF, safe 404 and sign-out")
