"""Run only in the disposable course-space browser harness; no real Google or data."""
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import json
import os

from playwright.sync_api import expect, sync_playwright

base = os.environ["PROOF_BASE_URL"]
origin = urlsplit(base)
assert origin.scheme == "http" and origin.hostname == "127.0.0.1" and origin.port
assert base == f"http://127.0.0.1:{origin.port}"
assert os.environ["COURSE_SPACE_APP_SHA"] == "8a0f14865ba6a910835108514ce5a1eb488f2a56"
assert not os.environ.get("RENDER") and not os.environ.get("PAYLOAD_RENDER_STAGING")
fixture = json.loads(Path(os.environ["COURSE_SPACE_FIXTURE_FILE"]).read_text())
for role in ("admin", "a", "b"):
    person = fixture[role]
    assert person["email"].endswith("@example.invalid") and person["password"]
for person, count in ((fixture["a"], 2), (fixture["b"], 1)):
    assert len(person["lessonIds"]) == count
    assert all(type(i) is int and 0 < i <= 2147483647 for i in [person["courseId"], *person["lessonIds"]])
a, b = fixture["a"], fixture["b"]
assert a["courseId"] != b["courseId"]
home_a, home_b = (f"/c/{person['courseId']}" for person in (a, b))
lesson_a1, lesson_a2 = (f"{home_a}/{i}" for i in a["lessonIds"])
lesson_b1 = f"{home_b}/{b['lessonIds'][0]}"

def mark(part):
    print(datetime.now(timezone.utc).isoformat(), "COURSE_SPACE_BROWSER", part,
          "app=" + os.environ["COURSE_SPACE_APP_SHA"],
          "fixture=" + os.environ["COURSE_SPACE_FIXTURE_SHA"], flush=True)

def check_route(page, path, marker):
    page.wait_for_url(lambda value: (urlsplit(value).scheme, urlsplit(value).netloc,
                                   urlsplit(value).path) == (origin.scheme, origin.netloc, path),
                       wait_until="commit", timeout=45000)
    expect(marker).to_be_visible(timeout=25000)
    direct = page.request.get(base + path, max_redirects=0, timeout=20000)
    assert direct.status == 200

def go(page, path):
    reply = page.goto(base + path, wait_until="domcontentloaded", timeout=60000)
    assert reply is None or reply.status < 400

def fill(page, person):
    page.locator('input[name="email"]').fill(person["email"])
    page.locator('input[name="password"]').fill(person["password"])

def learner_signin(page, target, identity, title):
    go(page, target)
    page.wait_for_url(lambda value: urlsplit(value).netloc == origin.netloc
                      and urlsplit(value).path == "/login", timeout=45000)
    assert parse_qs(urlsplit(page.url).query).get("next") == [target]
    fill(page, identity)
    sign_in = page.get_by_role("button", name="כניסה לאזור הלימוד")
    expect(sign_in).to_be_enabled()
    sign_in.click()
    check_route(page, target, page.get_by_role("heading", name=title, exact=True))

def brand(page, name, cover=None):
    expect(page.locator(f'svg[data-course-mark="{name}"]')).to_have_count(1)
    if cover:
        expect(page.locator(f'svg[data-course-cover="{cover}"]')).to_have_count(1)
    else:
        expect(page.locator("svg[data-course-cover]")).to_have_count(0)

def rtl(page):
    expect(page.locator("html")).to_have_attribute("dir", "rtl")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(page.locator("iframe")).to_have_count(0)

with sync_playwright() as pw:
    binary = os.environ["PROOF_BROWSER"]
    browser = pw.chromium.launch(executable_path=binary, args=["--no-proxy-server"])
    def context(width):
        ctx = browser.new_context(viewport={"width": width, "height": 900}, locale="en-US",
                                  service_workers="block")
        ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
        return ctx
    mark("START")
    try:
        guest_ctx = context(360)
        guest = guest_ctx.request.get(base + lesson_a1, max_redirects=0, timeout=60000)
        assert guest.status in (303, 307, 308) and 'Synthetic Lesson A1' not in guest.text() and 'Synthetic Course A' not in guest.text()
        location = urlsplit(guest.headers["location"])
        assert not location.netloc and location.path == "/login"
        assert parse_qs(location.query).get("next") == [lesson_a1]

        mobile, desktop = context(360), context(1280)
        page_a, page_b = mobile.new_page(), desktop.new_page()
        learner_signin(page_a, lesson_a1, a, "Synthetic Lesson A1")
        expect(page_a).to_have_title("Synthetic Lesson A1 | Synthetic Course A")
        rtl(page_a)
        brand(page_a, "platform")
        next_lesson = page_a.get_by_role("link", name="לשיעור הבא")
        expect(next_lesson).to_have_attribute("href", lesson_a2)
        next_lesson.click()
        check_route(page_a, lesson_a2, page_a.get_by_role("heading", name="Synthetic Lesson A2", exact=True))
        mobile_nav = page_a.get_by_role("button", name="ניווט הקורס", exact=True)
        expect(mobile_nav).to_be_enabled()
        mobile_nav.click()
        menu = page_a.get_by_role("dialog", name="ניווט הקורס")
        expect(menu.get_by_role("link", name="דף הקורס")).to_have_attribute("href", home_a)
        expect(menu.get_by_role("link", name="דף הקורס")).not_to_have_attribute("aria-current", "page")
        page_a.keyboard.press("Escape")
        expect(menu).to_have_count(0)
        page_a.get_by_role("link", name="חזרה לדף הקורס").click()
        check_route(page_a, home_a, page_a.get_by_role("heading", name="Synthetic Course A", exact=True))
        expect(page_a).to_have_title("Synthetic Course A")
        expect(page_a.locator('meta[name="robots"]')).to_have_attribute("content", "noindex, nofollow")
        expect(page_a.get_by_role("link", name="להתחיל ללמוד")).to_have_attribute("href", lesson_a1)
        brand(page_a, "platform")
        rtl(page_a)

        learner_signin(page_b, home_b, b, "Synthetic Course B")
        expect(page_b).to_have_title("Synthetic Course B")
        brand(page_b, "linework", "abstract-geometry")
        rtl(page_b)
        desktop_nav = page_b.get_by_role("navigation", name="ניווט הקורס")
        expect(desktop_nav.get_by_role("link", name="דף הקורס")).to_have_attribute("aria-current", "page")
        denied_pairs = [(page_a, home_b, "Synthetic Course B"), (page_a, lesson_b1, "Synthetic Lesson B1"),
                        (page_b, home_a, "Synthetic Course A"), (page_b, lesson_a1, "Synthetic Lesson A1")]
        for page, path, secret_title in denied_pairs:
            denied = page.request.get(base + path, max_redirects=0, timeout=30000)
            assert denied.status == 404 and secret_title not in denied.text()
            assert "Synthetic Course A" not in denied.text() and "Synthetic Course B" not in denied.text()

        legacy = f"/learn/{a['courseId']}/{a['lessonIds'][0]}"
        go(page_a, legacy)
        check_route(page_a, legacy, page_a.get_by_role("heading", name="Synthetic Lesson A1", exact=True))
        expect(page_a.locator("svg[data-course-mark]")).to_have_count(0)

        admin = context(1280).new_page()
        go(admin, "/admin/login")
        fill(admin, fixture["admin"])
        admin.locator('button[type="submit"]').click()
        check_route(admin, "/admin", admin.get_by_text("Courses", exact=True).first)
        course_editor = f"/admin/collections/courses/{a['courseId']}"
        go(admin, course_editor)
        selector = admin.locator("#field-spaceBrandPreset")
        expect(selector.get_by_text("Course space brand preset", exact=True)).to_be_visible()
        selector.get_by_role("combobox").click()
        admin.get_by_role("option", name="Deep green ripple", exact=True).click()
        admin.get_by_role("button", name="Save", exact=True).click()
        api_path = f"/api/courses/{a['courseId']}?depth=0"
        for _ in range(10):
            saved = admin.request.get(base + api_path, max_redirects=0, timeout=10000)
            assert saved.status == 200
            if saved.json().get("spaceBrandPreset") == "deep-green-ripple":
                break
            admin.wait_for_timeout(200)
        else:
            raise AssertionError("Native admin preset did not persist")

        go(page_a, home_a)
        check_route(page_a, home_a, page_a.get_by_role("heading", name="Synthetic Course A", exact=True))
        brand(page_a, "ripple", "horizon-ripple")
        rtl(page_a)
        go(page_a, lesson_a1)
        check_route(page_a, lesson_a1, page_a.get_by_role("heading", name="Synthetic Lesson A1", exact=True))
        brand(page_a, "ripple")
        page_b.reload(wait_until="domcontentloaded", timeout=45000)
        check_route(page_b, home_b, page_b.get_by_role("heading", name="Synthetic Course B", exact=True))
        brand(page_b, "linework", "abstract-geometry")
    except BaseException:
        mark("FAIL")
        raise
    else:
        mark("PASS")
    finally:
        browser.close()
