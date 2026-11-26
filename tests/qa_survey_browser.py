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
assert db.path.startswith("/course_survey_qa_") and db.path.removeprefix("/course_survey_qa_").isalnum()
assert not db.query and not db.fragment
assert not os.environ.get("RENDER") and not os.environ.get("PAYLOAD_RENDER_STAGING")
fixture = json.loads(Path(os.environ["SURVEY_FIXTURE_FILE"]).read_text())
course, user, enrollment, before, after = (fixture[key] for key in ("course", "user", "enrollment", "before", "after"))
assert all(type(i) is int and 0 < i <= 2147483647 for i in (course, user, enrollment, before, after))
dest = f"/learn/{course}"
mode = os.environ["SURVEY_BROWSER_MODE"]
assert mode in ("on", "off")

def sql(query):
    return subprocess.run(
        [str(Path(os.environ["PG_BIN"]) / "psql"), "--no-psqlrc", "-Atq", "-v", "ON_ERROR_STOP=1",
         "-h", "127.0.0.1", "-p", str(db.port), "-U", db.username, "-d", db.path[1:], "-c", query],
        capture_output=True, text=True, check=True, timeout=12
    ).stdout.strip()

assert sql("SELECT current_database() || ':' || host(inet_server_addr())") == db.path[1:] + ":127.0.0.1"

def marker(stage):
    print(datetime.now(timezone.utc).isoformat(), "SURVEY_BROWSER", stage, mode,
          "app=" + os.environ["SURVEY_APP_SHA"], "fixture=" + os.environ["SURVEY_FIXTURE_SHA"], flush=True)

def signin(context, email):
    page = context.new_page()
    page.goto(base + dest, wait_until="domcontentloaded")
    page.wait_for_url("**/login?next=**")
    page.locator("[name=email]").fill(email)
    page.locator("[name=password]").fill(fixture["password"])
    page.get_by_role("button", name="כניסה לאזור הלימוד").click()
    page.wait_for_url(base + dest)
    expect(page.get_by_role("heading", name="Synthetic survey course", exact=True)).to_be_visible(timeout=30000)
    return page

def section(page):
    return page.get_by_role("region", name="שאלון משוב לקורס", exact=True)

def form(page, phase):
    heading = "לפני הקורס" if phase == 0 else "אחרי הקורס"
    return section(page).get_by_role("heading", name=heading, exact=True).locator("..").locator("form")

def send(form_node, number):
    form_node.get_by_role("radio", name=str(number), exact=True).check()
    form_node.get_by_role("button", name="שליחת תשובה").click()

def status(page, value):
    expect(section(page).get_by_text(value, exact=True)).to_be_visible(timeout=15000)

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
    def context():
        c = browser.new_context(viewport={"width": 360, "height": 780}, service_workers="block")
        c.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
        return c
    marker("START")
    try:
        guest = context()
        response = guest.request.get(base + dest, max_redirects=0)
        assert response.status in (303, 307, 308) and response.headers["location"].startswith("/login?next=")
        outsider = context()
        other = signin(outsider, fixture["outsider"])
        expect(section(other)).to_have_count(0)
        learner = context()
        page = signin(learner, fixture["email"])
        expect(page.get_by_role("region", name="התקדמות בקורס", exact=True)).to_have_count(0)
        if mode == "off":
            expect(section(page)).to_have_count(0)
            assert sql("SELECT count(*) FROM survey_pilot_qa.answer") == "0"
        else:
            expect(section(page).get_by_role("heading", name="לפני הקורס")).to_be_visible()
            expect(section(page).get_by_role("heading", name="אחרי הקורס")).to_be_visible()
            stale = learner.new_page()
            stale.goto(base + dest)
            revoked = learner.new_page()
            revoked.goto(base + dest)

            # Assignments are ordered before then after by the existing adapter.
            current = form(page, 0)
            current.get_by_role("radio", name="2", exact=True).check()
            current.evaluate("""n => {
              const duplicate = document.createElement('input');
              duplicate.type = 'hidden'; duplicate.name = 'score'; duplicate.value = '3';
              n.append(duplicate);
            }""")
            current.get_by_role("button", name="שליחת תשובה").click()
            status(page, "יש לבחור תשובה אחת בין 1 ל־5.")
            assert sql("SELECT count(*) FROM survey_pilot_qa.answer") == "0"
            current.locator("input[type=hidden][name=score]").evaluate("n => n.remove()")
            send(current, 2)
            status(page, "התשובה התקבלה")

            send(form(stale, 0), 3)
            status(stale, "תשובה כבר התקבלה")
            page.reload()
            status(page, "התשובה התקבלה")
            sql(f"UPDATE survey_pilot_qa.assignment SET is_open=false WHERE id={after}")
            send(form(stale, 1), 4)
            status(stale, "הסקר לא זמין כרגע. אפשר לחזור לקורס.")
            sql(f"UPDATE survey_pilot_qa.assignment SET is_open=true WHERE id={after}")
            send(form(page, 1), 4)
            expect(section(page).get_by_text("התשובה התקבלה", exact=True)).to_have_count(2, timeout=15000)
            page.reload()
            expect(section(page).get_by_text("התשובה התקבלה", exact=True)).to_have_count(2, timeout=15000)
            assert sql("SELECT a.phase || ':' || x.score FROM survey_pilot_qa.answer x JOIN survey_pilot_qa.assignment a ON a.id=x.assignment_id ORDER BY a.phase DESC") == "before:2\nafter:4"

            replacement = int(sql(f"DELETE FROM public.enrollments WHERE id={enrollment}; "
                                  f"INSERT INTO public.enrollments(course_id,user_id,created_at,updated_at) "
                                  f"VALUES ({course},{user},now(),now()) RETURNING id"))
            assert replacement != enrollment
            send(form(revoked, 1), 5)
            status(revoked, "הסקר לא זמין כרגע. אפשר לחזור לקורס.")
            page.reload()
            expect(section(page)).to_have_count(0)
            assert sql("SELECT count(*) FROM survey_pilot_qa.answer") == "2"
    except BaseException:
        marker("FAIL")
        raise
    else:
        marker("PASS")
    finally:
        browser.close()
