"""Synthetic-only report in the real English CMS, on/off, disposable loopback."""
import json, os, subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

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

def mark(event):
    print(datetime.now(timezone.utc).isoformat(), "SURVEY_REPORT_BROWSER", event, mode,
          "app=" + os.environ["SURVEY_APP_SHA"], "fixture=" + os.environ["SURVEY_FIXTURE_SHA"], flush=True)

# Explicit diagnostic only; normal report acceptance below remains unchanged.
def original_vs_fresh_admin():
    is_built = os.environ.get("SURVEY_ADMIN_PRODUCTION_DIAGNOSTIC") == "1"
    refs = ["HEAD^^", "HEAD^^^"] if is_built else ["HEAD^", "HEAD^^"]
    revision = subprocess.check_output(["git", "rev-parse", *refs], text=True).splitlines()
    assert revision == ["6cee45d245d610b39f53fcb436b5c7fa77efe541", "41dc7b1d5ba55b5a783ef029df7a8f61eb22e124"]
    assert mode == "off", "Original #44 failure scope is report OFF"
    print("ADMIN_TRANSITION_SERVER " + ("production-build-pilots-off" if is_built else "next-dev"), flush=True)
    print("ADMIN_TRANSITION_DIAGNOSTIC app=" + revision[1] + " baseline=" + revision[0] +
          " fixture=" + os.environ["SURVEY_FIXTURE_SHA"], flush=True)

    def record(label, status, form=None):
        stamp = datetime.now(timezone.utc).isoformat()
        print(f"{stamp} ADMIN_TRANSITION {label} status={status} form={form}", flush=True)

    with sync_playwright() as w:
        browser = w.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])

        def context():
            ctx = browser.new_context(locale="en-US", viewport={"width":1280,"height":900}, service_workers="block")
            ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
            return ctx

        def status_at(page, path, label, wait_until="domcontentloaded"):
            response = page.goto(base + path, wait_until=wait_until, timeout=55000)
            status = response.status if response else None
            record(label, status)
            return status

        def native_form(page, label):
            status = status_at(page, "/admin/login", label)
            form = False
            if status == 200:
                try:
                    for field in ("email","password"):
                        expect(page.locator(f'input[name="{field}"]')).to_be_visible(timeout=7000)
                    form = True
                except AssertionError:
                    pass
            record(label + "-form", status, form)
            return status, form

        original, fresh = (None, False), (None, False)
        try:
            ctx = context()
            page = ctx.new_page()
            assert status_at(page,"/admin","original-guest","load") == 200
            page.wait_for_url("**/admin/login**")
            expect(page.get_by_role("heading",name="Synthetic survey report")).to_have_count(0)
            login = ctx.request.post(base + "/api/users/login",data={
                "email":fixture["email"],"password":fixture["password"],
            })
            record("original-learner-login",login.status)
            assert login.ok and login.json()["user"]["role"] == "learner"
            assert status_at(page,"/admin","original-learner-admin") == 200
            expect(page).to_have_url(base + "/admin/unauthorized")
            expect(page.get_by_role("heading",name="Synthetic survey report")).to_have_count(0)
            assert status_at(page,f"/learn/{fixture['course']}","original-learner-course","load") == 200
            expect(page.get_by_role("region",name="התקדמות בקורס",exact=True)).to_have_count(0)
            ctx.clear_cookies()  # preserve #44 ordering in the same page and context
            original = native_form(page,"original-after-clear")
        except Exception as exc:
            print("ADMIN_TRANSITION original incomplete: " + type(exc).__name__, flush=True)
        try:
            new_context = context()
            fresh = native_form(new_context.new_page(),"fresh-comparison")
            new_context.close()
        except Exception as exc:
            print("ADMIN_TRANSITION fresh incomplete: " + type(exc).__name__, flush=True)
        finally:
            browser.close()

    if original == (200,True) and fresh == (200,True):
        print("ADMIN_TRANSITION_COMPARISON no-failure-observed; not proof of root cause or report acceptance", flush=True)
        return 0
    if original[0] == 500 and fresh == (200,True):
        print("ADMIN_TRANSITION_COMPARISON same-context 500 with fresh success; order/context-dependent signal", flush=True)
    elif original[0] == fresh[0] == 500:
        print("ADMIN_TRANSITION_COMPARISON both 500; not specific to retained browser context", flush=True)
    else:
        print("ADMIN_TRANSITION_COMPARISON incomplete-or-other-failure; inspect statuses and logs", flush=True)
    return 1

if os.environ.get("SURVEY_ADMIN_TRANSITION_DIAGNOSTIC") == "1":
    course = fixture["course"]
    assert type(course) is int and 0 < course <= 2147483647
    assert isinstance(fixture["email"],str) and fixture["email"].endswith("@example.invalid")
    assert isinstance(fixture["password"],str) and fixture["password"]
    raise SystemExit(original_vs_fresh_admin())

distractor = fixture["distractor"]
assert type(distractor) is int and 0 < distractor <= 2147483647

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
    ctx = browser.new_context(locale="en-US", viewport={"width": 1280, "height": 900}, service_workers="block")
    ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    page = ctx.new_page()
    title = "Synthetic survey report"
    mark("START")
    try:
        page.goto(base + "/admin")
        page.wait_for_url("**/admin/login**")
        expect(page.get_by_role("heading", name=title)).to_have_count(0)
        learner_login = ctx.request.post(base + "/api/users/login", data={"email":fixture["email"], "password":fixture["password"]})
        assert learner_login.ok and learner_login.json()["user"]["role"] == "learner"
        page.goto(base + "/admin", wait_until="domcontentloaded")
        expect(page.get_by_role("heading", name=title)).to_have_count(0)
        page.goto(base + f"/learn/{fixture['course']}")
        expect(page.get_by_role("region", name="התקדמות בקורס", exact=True)).to_have_count(0)
        ctx.clear_cookies()
        page.goto(base + "/admin/login")
        page.locator('input[name="email"]').fill(fixture["admin"])
        page.locator('input[name="password"]').fill(fixture["password"])
        page.locator('button[type="submit"]').click()
        page.wait_for_url(base + "/admin")
        expect(page.get_by_text("Courses", exact=True).first).to_be_visible(timeout=25000)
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
            page.reload()
            expect(page.get_by_text("Courses", exact=True).first).to_be_visible(timeout=25000)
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
