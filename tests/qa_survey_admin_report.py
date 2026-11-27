"""Synthetic-only report in the real English CMS, on/off, disposable loopback."""
import json, os, subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect, Error as PlaywrightError

base = os.environ["PROOF_BASE_URL"]
u = urlsplit(base)
assert u.scheme == "http" and u.port and base == f"http://127.0.0.1:{u.port}"
fixture = json.loads(Path(os.environ["SURVEY_FIXTURE_FILE"]).read_text())
mode = os.environ["SURVEY_BROWSER_MODE"]
assert mode in ("on", "off")
db = urlsplit(os.environ["DATABASE_URL"])
assert db.scheme == "postgres" and db.hostname == "127.0.0.1" and db.port
assert db.path.startswith("/course_survey_qa_") and db.path.removeprefix("/course_survey_qa_").isalnum()
assert not db.query and not db.fragment
assert not os.environ.get("RENDER") and not os.environ.get("PAYLOAD_RENDER_STAGING")
def sql(query):
    return subprocess.run(
        [str(Path(os.environ["PG_BIN"]) / "psql"), "--no-psqlrc", "-Atq", "-v", "ON_ERROR_STOP=1",
         "-h", "127.0.0.1", "-p", str(db.port), "-U", db.username, "-d", db.path[1:], "-c", query],
        capture_output=True, text=True, check=True, timeout=12,
    ).stdout.strip()
assert sql("SELECT current_database() || ':' || host(inet_server_addr())") == db.path[1:] + ":127.0.0.1"
distractor = fixture["distractor"]
assert type(distractor) is int and 0 < distractor <= 2147483647

def mark(event):
    print(datetime.now(timezone.utc).isoformat(), "SURVEY_REPORT_BROWSER", event, mode,
          "app=" + os.environ["SURVEY_APP_SHA"], "fixture=" + os.environ["SURVEY_FIXTURE_SHA"], flush=True)

def prove_terminal(page, path, marker, visible, visible_timeout=10000):
    def matches(url):
        target = urlsplit(url)
        return (target.scheme, target.netloc, target.path) == (u.scheme, u.netloc, path)

    try:
        page.wait_for_url(matches, wait_until="commit", timeout=15000)
        expect(visible).to_be_visible(timeout=visible_timeout)
    except (PlaywrightError, AssertionError):
        raise AssertionError(f"{marker} terminal route or visible marker not reached") from None
    assert matches(page.url), f"{marker} left the expected same-origin terminal route"
    # A client-side redirect may use Flight rather than a document response.
    # Independently verify the terminal HTTP resource with the same cookies, without following redirects.
    try:
        response = page.request.get(page.url, max_redirects=0, timeout=10000)
    except PlaywrightError:
        raise AssertionError(f"{marker} terminal HTTP request failed") from None
    print(f"{marker} terminal_http={response.status} visible=true", flush=True)
    assert response.status == 200 and matches(response.url), f"{marker} terminal HTTP mismatch"

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
    def context():
        c = browser.new_context(locale="en-US", viewport={"width": 1280, "height": 900}, service_workers="block")
        c.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
        return c

    title = "Synthetic survey report"
    email_selector = 'input[name="email"]'
    mark("START")
    try:
        guest = context().new_page()
        initial = guest.goto(base + "/admin", wait_until="domcontentloaded", timeout=20000)
        assert initial is None or initial.status < 400, "REPORT_GUEST initial HTTP error"
        prove_terminal(guest, "/admin/login", "REPORT_GUEST", guest.locator(email_selector))
        expect(guest.get_by_role("heading", name=title)).to_have_count(0)
        print("REPORT_GUEST login=200 form=visible report=absent", flush=True)

        learner = context()
        learner_login = learner.request.post(base + "/api/users/login", data={"email":fixture["email"], "password":fixture["password"]})
        assert learner_login.ok and learner_login.json()["user"]["role"] == "learner"
        learner_page = learner.new_page()
        initial = learner_page.goto(base + "/admin", wait_until="domcontentloaded", timeout=20000)
        assert initial is None or initial.status < 400, "REPORT_LEARNER_ADMIN_DENIAL initial HTTP error"
        prove_terminal(learner_page, "/admin/unauthorized", "REPORT_LEARNER_ADMIN_DENIAL",
                       learner_page.get_by_role("heading", name="אין לך הרשאת ניהול", exact=True))
        expect(learner_page.get_by_role("heading", name=title)).to_have_count(0)
        course_path = f"/learn/{fixture['course']}"
        initial = learner_page.goto(base + course_path, wait_until="domcontentloaded", timeout=20000)
        assert initial is None or initial.status < 400, "REPORT_LEARNER_COURSE initial HTTP error"
        prove_terminal(learner_page, course_path, "REPORT_LEARNER_COURSE",
                       learner_page.get_by_role("heading", name="Synthetic survey course", exact=True))
        expect(learner_page.get_by_role("region", name="התקדמות בקורס", exact=True)).to_have_count(0)
        print("REPORT_LEARNER unauthorized=visible course=200 progress=absent", flush=True)

        page = context().new_page()
        initial = page.goto(base + "/admin/login", wait_until="domcontentloaded", timeout=20000)
        assert initial is None or initial.status < 400, "REPORT_FRESH_ADMIN initial HTTP error"
        prove_terminal(page, "/admin/login", "REPORT_FRESH_ADMIN", page.locator(email_selector))
        page.locator(email_selector).fill(fixture["admin"])
        page.locator('input[name="password"]').fill(fixture["password"])
        page.locator('button[type="submit"]').click()
        prove_terminal(page, "/admin", "REPORT_ADMIN_DASHBOARD",
                       page.get_by_text("Courses", exact=True).first, visible_timeout=25000)
        view = page.get_by_role("region", name=title)
        if mode == "on":
            expect(view.get_by_role("row",name="Before 2/2 3")).to_be_visible(timeout=20000)
            expect(view.get_by_role("row",name="After 1/2 5")).to_be_visible()
            expect(view.get_by_text("Matched pairs: 1",exact=True)).to_be_visible()
            expect(view.get_by_text("Mean change for matched pairs: 3",exact=True)).to_be_visible()
            expect(view.get_by_text(fixture["email"])).to_have_count(0)
            expect(view.get_by_text(fixture["outsider"])).to_have_count(0)
            expect(view.get_by_role("link")).to_have_count(0)
            expect(view.get_by_role("button")).to_have_count(0)
            # Exact same fixture keys on a second course must conceal all aggregates.
            sql(f"UPDATE public.courses SET title='Synthetic survey course' WHERE id={distractor}")
            initial = page.reload(wait_until="domcontentloaded", timeout=20000)
            assert initial is None or initial.status < 400, "REPORT_ADMIN_AMBIGUITY initial HTTP error"
            prove_terminal(page, "/admin", "REPORT_ADMIN_AMBIGUITY",
                           page.get_by_text("Courses", exact=True).first, visible_timeout=25000)
            expect(view).to_have_count(0)
        else:
            expect(view).to_have_count(0)
    except BaseException:
        mark("FAIL")
        raise
    else:
        mark("PASS")
    finally:
        browser.close()
