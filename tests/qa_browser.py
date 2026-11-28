"""Real Chromium local admin / 360 CSS-px Hebrew learner acceptance."""
from argparse import ArgumentParser
import json
import os
import re
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from qa_http import Client, lexical, minimal_pdf, upload

PASSWORD = "QA-temp-" + uuid4().hex
COURSE_NAME = "דממה חיה · קורס בדיקה"
OTHER_NAME = "קורס אחר שאינו משויך"
LESSON_NAME = "דף פתיחה ותרגול"
DUMMY = "תוכן סינתטי לבדיקת מערכת בלבד"
FILENAME = "practice-handout.pdf"
PDF_BYTES = minimal_pdf(b"Course acceptance fixture")


def json_response(response, allowed):
    assert response.status in allowed, (response.url, response.status, response.text()[:650])
    return response.json()


def rtl_mobile(page):
    expect(page.locator("html")).to_have_attribute("dir", "rtl")
    expect(page.locator("html")).to_have_attribute("lang", "he")
    assert page.evaluate("document.documentElement.clientWidth") == 360, page.viewport_size
    assert page.evaluate("document.documentElement.scrollWidth") <= 361, page.viewport_size


def denied(ctx, url):
    res = ctx.request.get(url)
    assert res.status in (401, 403, 404), (url, res.status, res.headers)


def login_learner(page, href, email):
    page.goto(href + "/login", wait_until="domcontentloaded", timeout=45000)
    page.wait_for_function("!!window.next", timeout=30000)
    rtl_mobile(page)
    page.get_by_label("כתובת אימייל").fill(email)
    page.get_by_label("סיסמה").fill(PASSWORD)
    with page.expect_response(lambda r: r.url.endswith("/api/users/login") and r.request.method == "POST", timeout=30000) as response:
        page.get_by_role("button", name="כניסה לאזור הלימוד").click()
    assert response.value.ok, (response.value.status, response.value.url)
    expect(page).to_have_url(re.compile("/learn$"), timeout=45000)
    rtl_mobile(page)


def run(browser, base):
    suffix = uuid4().hex[:8]
    email = f"pilot-browser-admin-{suffix}@example.invalid"
    c = Client(base)
    first = c.json("/api/users/first-register", {"email": email, "password": PASSWORD})
    assert first["token"]
    admin_ctx = browser.new_context()
    admin = admin_ctx.new_page()
    admin.goto(base + "/admin/login")
    admin.locator('input[name="email"]').fill(email)
    admin.locator('input[name="password"]').fill(PASSWORD)
    admin.locator('button[type="submit"]').click()
    expect(admin).to_have_url(re.compile("/admin/?$"))
    expect(admin.get_by_role("link", name="Courses", exact=True)).to_be_visible()
    print("PASS real Chromium login and Payload admin dashboard")

    create = admin_ctx.request.post
    user_one = f"learner-{suffix}@example.invalid"
    user_two = f"outsider-{suffix}@example.invalid"
    member = json_response(create(base + "/api/users", data={"email":user_one,"name":"Enrolled learner","password":PASSWORD,"role":"learner"}), [201])["doc"]
    json_response(create(base + "/api/users", data={"email":user_two,"name":"Unenrolled learner","password":PASSWORD,"role":"learner"}), [201])
    course = json_response(create(base + "/api/courses", data={"title":COURSE_NAME,"description":DUMMY,"state":"draft"}), [201])["doc"]
    json_response(create(base + "/api/courses", data={"title":OTHER_NAME,"state":"draft"}), [201])
    asset = json_response(create(base + "/api/media", multipart={
        "_payload": json.dumps({"course":course["id"]}),
        "file":{"name":FILENAME,"mimeType":"application/pdf","buffer":PDF_BYTES},
    }), [201])["doc"]
    lesson = json_response(create(base + "/api/lessons", data={"title":LESSON_NAME,"course":course["id"],
                           "body":lexical(DUMMY),"attachment":asset["id"]}), [201])["doc"]
    json_response(admin_ctx.request.patch(f"{base}/api/courses/{course['id']}", data={"state":"published"}), [200])
    lesson_route = f"/learn/{course['id']}/{lesson['id']}"
    media_url = asset["url"]

    def mobile():
        return browser.new_context(viewport={"width":360,"height":800}, device_scale_factor=2,
                                   is_mobile=True, has_touch=True, accept_downloads=True)

    learner, outsider, anonymous = mobile(), mobile(), mobile()
    student = learner.new_page()
    stranger = outsider.new_page()
    errors = []
    student.on("pageerror", lambda error: errors.append(str(error)))
    stranger.on("pageerror", lambda error: errors.append(str(error)))
    login_learner(student, base, user_one)
    login_learner(stranger, base, user_two)
    expect(student.get_by_role("link", name=COURSE_NAME)).to_have_count(0)
    expect(student.get_by_text("עדיין אין קורסים פתוחים עבורך", exact=False)).to_be_visible()
    for context in (learner, outsider, anonymous):
        denied(context, base + media_url)
    unavailable = learner.request.get(base + lesson_route)
    assert unavailable.status < 500 and LESSON_NAME not in unavailable.text(), unavailable.status
    json_response(create(base + "/api/enrollments", data={"course":course["id"],"user":member["id"]}), [201])
    student.reload(wait_until="domcontentloaded")
    rtl_mobile(student)
    expect(student.get_by_role("link", name=OTHER_NAME)).to_have_count(0)
    student.get_by_role("link", name=COURSE_NAME).click()
    rtl_mobile(student)
    student.get_by_role("link", name=LESSON_NAME).click()
    expect(student.get_by_role("heading", name=LESSON_NAME)).to_be_visible()
    expect(student.get_by_text(DUMMY, exact=True)).to_be_visible()
    rtl_mobile(student)
    if path := os.environ.get("PROOF_LESSON_SCREENSHOT"):
        student.screenshot(path=path, full_page=True)
    with student.expect_download() as download:
        student.get_by_role("link", name="הורדת קובץ PDF").click()
    assert download.value.suggested_filename.endswith(".pdf")
    assert download.value.path().read_bytes() == PDF_BYTES
    denied(outsider, base + media_url)
    denied(anonymous, base + media_url)
    unavailable = outsider.request.get(base + lesson_route)
    assert unavailable.status < 500 and LESSON_NAME not in unavailable.text(), unavailable.status
    student.get_by_role("button", name="יציאה").click()
    expect(student).to_have_url(re.compile("/login$"))
    denied(learner, base + media_url)
    assert not errors, errors
    print("PASS real Chromium 360 CSS px: Hebrew RTL, no horizontal overflow, login/enrollment, lesson, exact-byte PDF download, logout and denied direct URL")


def run_authorized(browser, base):
    # Minimal follow-up: seed via the real service; exercise the remaining learner UI in Chromium.
    suffix = uuid4().hex[:8]
    owner = f"pilot-followup-admin-{suffix}@example.invalid"
    member = f"pilot-followup-learner-{suffix}@example.invalid"
    client = Client(base)
    client.json("/api/users/first-register", {"email": owner, "password": PASSWORD})
    client.login(owner, PASSWORD)
    student = client.signup(member, PASSWORD)
    course = client.json("/api/courses", {"title": COURSE_NAME, "state": "draft"})["doc"]
    media = upload(client, course["id"], PDF_BYTES, FILENAME)
    client.json("/api/lessons", {"title": LESSON_NAME, "course": course["id"],
                                "body": lexical(DUMMY), "attachment": media["id"]})
    client.json(f"/api/courses/{course['id']}", {"state":"published"}, method="PATCH")
    client.json("/api/enrollments", {"course": course["id"], "user": student["id"]})
    ctx = browser.new_context(viewport={"width": 360, "height": 800}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, accept_downloads=True)
    page = ctx.new_page()
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    login_learner(page, base, member)
    page.get_by_role("link", name=COURSE_NAME).click()
    rtl_mobile(page)
    page.get_by_role("link", name=LESSON_NAME).click()
    expect(page.get_by_role("heading", name=LESSON_NAME)).to_be_visible(timeout=30000)
    expect(page.get_by_text(DUMMY, exact=True)).to_be_visible()
    rtl_mobile(page)
    if path := os.environ.get("PROOF_LESSON_SCREENSHOT"):
        page.screenshot(path=path, full_page=True)
    with page.expect_download(timeout=30000) as download:
        page.get_by_role("link", name="הורדת קובץ PDF").click()
    assert download.value.suggested_filename == FILENAME
    assert download.value.path().read_bytes() == PDF_BYTES
    assert not errors, errors
    print("PASS real Chromium 360 CSS px: enrolled learner opened course and lesson, saw Hebrew RTL without overflow, downloaded exact PDF bytes")


if __name__ == "__main__":
    p = ArgumentParser(description=__doc__)
    p.add_argument("base")
    p.add_argument("--bootstrap-empty", action="store_true", required=True)
    p.add_argument("--confirm-disposable-test-db", action="store_true", required=True)
    a = p.parse_args()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}", a.base), a.base
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
        try:
            (run_authorized if os.environ.get("PROOF_AUTHORIZED_ONLY") else run)(browser, a.base)
        finally:
            browser.close()
