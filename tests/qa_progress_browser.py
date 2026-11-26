"""Exact synthetic test of the real course page, server action and disposable PG."""
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
import json
import os
import subprocess

from playwright.sync_api import sync_playwright, expect

base = os.environ["PROOF_BASE_URL"]
origin = urlsplit(base)
assert origin.scheme == "http" and origin.hostname == "127.0.0.1" and origin.port
assert base == f"http://127.0.0.1:{origin.port}"
db = urlsplit(os.environ["DATABASE_URL"])
assert db.scheme == "postgres" and db.hostname == "127.0.0.1" and db.port
assert db.path.startswith("/course_progress_qa_") and db.path.removeprefix("/course_progress_qa_").isalnum()
assert not db.query and not db.fragment
assert not os.environ.get("RENDER") and not os.environ.get("PAYLOAD_RENDER_STAGING")
fixture = json.loads(Path(os.environ["PROGRESS_FIXTURE_FILE"]).read_text())
suite = fixture["a"]
course, user, enrollment = suite["id"], fixture["alice"]["id"], fixture["grant"]
assert all(type(i) is int and 0 < i <= 2147483647 for i in (course, user, enrollment, suite["first"], suite["later"]))
dest = f"/learn/{course}"
mode = os.environ["PROGRESS_BROWSER_MODE"]
assert mode in ("on", "off")

def sql(query):
    return subprocess.run(
        [str(Path(os.environ["PG_BIN"]) / "psql"), "--no-psqlrc", "-Atq", "-v", "ON_ERROR_STOP=1",
         "-h", "127.0.0.1", "-p", str(db.port), "-U", db.username, "-d", db.path[1:], "-c", query],
        capture_output=True, text=True, check=True, timeout=12
    ).stdout.strip()

assert sql("SELECT current_database() || ':' || host(inet_server_addr())") == db.path[1:] + ":127.0.0.1"

def marker(stage):
    print(datetime.now(timezone.utc).isoformat(), "PROGRESS_BROWSER", stage, mode,
          "app=" + os.environ["PROGRESS_APP_SHA"], "fixture=" + os.environ["PROGRESS_FIXTURE_SHA"], flush=True)

def signin(context, email, path=dest, title='Synthetic Progress A'):
    page = context.new_page()
    page.goto(base + path, wait_until="domcontentloaded")
    page.wait_for_url("**/login?next=**")
    page.locator("[name=email]").fill(email)
    page.locator("[name=password]").fill(fixture["password"])
    page.get_by_role("button", name="כניסה לאזור הלימוד").click()
    page.wait_for_url(base + path, wait_until="domcontentloaded", timeout=55000)
    expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible(timeout=30000)
    return page


heading = "התקדמות בקורס"
completed = "השיעור סומן כהושלם."
undone = "הסימון הוסר."
unavailable = "ההתקדמות אינה זמינה כרגע."
first = "Synthetic first"
later = "Synthetic later"

def section(page):
    return page.get_by_role("region", name=heading, exact=True)

def count(page, number):
    expect(section(page).get_by_text(f"הושלמו {number} מתוך 2 שיעורים", exact=True)).to_be_visible(timeout=20000)

def change(page, title, undo=False):
    action = "ביטול השלמה" if undo else "סימון כהושלם"
    section(page).get_by_role("button", name=f"{action}: {title}", exact=True).click()

def outcome(page, message):
    expect(section(page).get_by_role("status")).to_have_text(message, timeout=15000)

def target(page, lesson):
    link = section(page).get_by_role("link", name="לשיעור הבא שטרם הושלם", exact=True)
    if lesson is None:
        expect(link).to_have_count(0)
    else:
        expect(link).to_have_attribute("href", f"{dest}/{lesson}")

def assert_healthy_next():
    log = Path(os.environ["PROGRESS_NEXT_LOG"]).read_text(errors="replace")
    assert "__webpack_modules__[moduleId] is not a function" not in log, "Next webpack module error reproduced"
    assert "uncaughtException" not in log, "Uncaught server error in Next output"

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
    requests = []
    def context(width):
        c = browser.new_context(viewport={"width":width, "height":820}, service_workers="block")
        def request(route):
            if route.request.url.startswith(base + "/"):
                route.continue_()
            else:
                requests.append(route.request.url)
                route.abort()
        c.route("**/*",request)
        return c
    marker("PREWARM")
    began = False
    try:
        # Complete cold compile in one loopback request sequence before opening interactive tabs.
        # This is separate from the browser sign-in below, which still starts signed out.
        warm = context(360)
        try:
            landing = warm.request.get(base + "/login", timeout=45000)
            assert landing.status == 200
            native = warm.request.post(base + "/api/users/login", data={
                "email": fixture["alice"]["email"], "password": fixture["password"],
            }, timeout=45000)
            assert native.status == 200 and native.json()["user"]["role"] == "learner"
            warmed_route = warm.request.get(base + dest, timeout=65000)
            assert warmed_route.status == 200 and "Synthetic Progress A" in warmed_route.text()
            assert_healthy_next()
        finally:
            warm.close()
        print("PASS isolated route warmup and native session; interactive scenario follows", flush=True)
        marker("START")
        began = True
        guest = context(360)
        response = guest.request.get(base + dest, max_redirects=0)
        assert response.status in (303,307,308) and response.headers["location"].startswith("/login?next=")
        mobile, desktop, other = context(360), context(1280), context(360)
        page = signin(mobile,fixture["alice"]["email"])
        expect(page.get_by_role("region", name="שאלון משוב לקורס", exact=True)).to_have_count(0)
        if mode == "off":
            expect(section(page)).to_have_count(0)
            assert sql("SELECT count(*) FROM learner_progress_qa.completion") == "0"
        else:
            second = signin(desktop,fixture["alice"]["email"])
            bob = signin(other,fixture["bob"]["email"])
            count(page,0)
            target(page,suite["first"])
            count(second,0)
            count(bob,0)
            assert page.locator("iframe").count() == 0
            assert sql("SELECT count(*) FROM learner_progress_qa.completion") == "0"
            assert page.locator("html").get_attribute("dir") == "rtl"
            control = section(page).get_by_role("button", name=f"סימון כהושלם: {first}", exact=True)
            assert control.bounding_box()["height"] >= 44
            control.focus()
            expect(control).to_be_focused()
            control.press("Enter")
            outcome(page,completed)
            count(page,1)
            target(page,suite["later"])
            # The separate account remains unchanged; a new browser session for the same learner reads the DB.
            second.reload()
            count(second,1)
            bob.reload()
            count(bob,0)
            separate = fixture["b"]
            second.goto(f"{base}/learn/{separate['id']}")
            count(second,0)
            second.goto(base+dest)
            count(second,1)
            change(second,later)
            outcome(second,completed)
            count(second,2)
            target(second,None)
            change(second,later,undo=True)
            outcome(second,undone)
            count(second,1)
            target(second,suite["later"])
            assert sql("SELECT count(*) FROM learner_progress_qa.completion") == "1"
            sql(f"DELETE FROM public.enrollments WHERE id={enrollment}")
            change(page,later)
            outcome(page,unavailable)
            assert sql("SELECT count(*) FROM learner_progress_qa.completion") == "1"
            replacement = int(sql(f"INSERT INTO public.enrollments(course_id,user_id,created_at,updated_at) "
                                  f"VALUES ({course},{user},now(),now()) RETURNING id"))
            assert replacement != enrollment
            change(second,later)
            outcome(second,unavailable)
            assert sql("SELECT count(*) FROM learner_progress_qa.completion") == "1"
            page.reload()
            count(page,0)
            target(page,suite["first"])
            assert not requests
        assert_healthy_next()
    except BaseException:
        marker("FAIL" if began else "WARMUP_FAIL")
        raise
    else:
        marker("PASS")
    finally:
        browser.close()
