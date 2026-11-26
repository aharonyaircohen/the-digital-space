"""Exact protected synthetic journey, on a disposable loopback app only."""
import os
import sys
from urllib.parse import quote, urlsplit
from playwright.sync_api import expect, sync_playwright
from qa_browser import login_learner, PASSWORD
from qa_http import Client, lexical

base = sys.argv[1]
origin = urlsplit(base).netloc
assert origin.startswith("127.0.0.1:") and "--confirm-disposable-test-db" in sys.argv
home = "/learn/preview"
overview = home + "/dmama-haya"
lesson = overview + "?step=lesson"
marker = "תצוגת דוגמה · נתונים סינתטיים"
title = "פתיחה לקורס"
admin_email = "preview-admin@example.invalid"
learner_email = "preview-learner@example.invalid"
c = Client(base)
c.json("/api/users/first-register", {"email": admin_email, "password": PASSWORD})
admin = c.login(admin_email, PASSWORD)
c.signup(learner_email, PASSWORD)
name = "Synthetic protected course unrelated to the sample"
ordinary_course = c.json("/api/courses", {"title":name,"format":"document","state":"draft"})["doc"]
ordinary_lesson = c.json("/api/lessons", {"title":"Synthetic private caption","course":ordinary_course["id"],"body":lexical("Private synthetic body")})["doc"]
ordinary_target = f"/learn/{ordinary_course['id']}/{ordinary_lesson['id']}"

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["COURSE_CHROMIUM"], args=["--no-sandbox"])
    probe = browser.new_context()
    for path in (home, overview, lesson):
        guest = probe.request.get(base + path, max_redirects=0)
        assert guest.status == 307 and guest.headers["location"] == "/login"
        manager = probe.request.get(base + path, headers={"Cookie": "payload-token=" + admin["token"]}, max_redirects=0)
        assert manager.status == 307 and manager.headers["location"] == "/admin"
        host = probe.request.get(base + path, headers={"Host": "outside.example.invalid"}, max_redirects=0)
        assert host.status == 404 and marker not in host.text()
    public = probe.request.get(base + "/courses/dmama-haya", headers={"Host":"outside.example.invalid"},max_redirects=0)
    assert public.status == 404 and marker not in public.text()
    ordinary = probe.request.get(base + ordinary_target,max_redirects=0)
    assert ordinary.status == 307 and ordinary.headers["location"] == "/login?next=" + quote(ordinary_target,safe="")
    assert name not in ordinary.text()
    assert probe.request.get(base + "/admin/login", max_redirects=0).status == 200
    probe.close()

    for scheme in ("light", "dark"):
        for width in (360, 1280):
            ctx = browser.new_context(viewport={"width": 360, "height": 760}, color_scheme=scheme)
            external = []
            def local(route):
                if urlsplit(route.request.url).netloc == origin:
                    return route.continue_()
                external.append(route.request.url)
                route.abort()
            ctx.route("**/*", local)
            page = ctx.new_page()
            login_learner(page, base, learner_email)
            page.set_viewport_size({"width": width, "height": 760})
            page.goto(base + home, wait_until="domcontentloaded")
            expect(page.get_by_text(marker, exact=True)).to_have_count(1)
            expect(page.locator("[data-storyboard-art=hero]")).to_have_count(1)
            page.get_by_role("link", name="לסקירת הקורס").click()
            expect(page.get_by_text(marker, exact=True)).to_have_count(1)
            expect(page.locator("[data-storyboard-art=crop]")).to_have_count(1)
            page.get_by_role("link", name="להתחלת שיעור הדוגמה").click()
            expect(page).to_have_url(base + lesson)
            expect(page.get_by_text(marker, exact=True)).to_have_count(1)
            expect(page.get_by_role("heading", name=title, level=1)).to_be_visible()
            expect(page.locator("html")).to_have_attribute("dir", "rtl")
            if width == 360:
                trigger = page.get_by_role("button", name="שיעורים", exact=True)
                expect(trigger).to_be_enabled()
                trigger.press("Enter")
                modal = page.get_by_role("dialog", name="שיעורי הקורס")
                expect(modal).to_be_visible()
                page.wait_for_function("""() => {
                  const d=document.querySelector('[role=dialog]');
                  return d && Math.abs(d.getBoundingClientRect().right-innerWidth)<1.5;
                }""")
                close = modal.get_by_role("button", name="סגירת שיעורים")
                expect(close).to_be_focused()
                close.press("Escape")
                expect(modal).to_have_count(0)
                expect(trigger).to_be_focused()
                trigger.press("Enter")
                modal.get_by_role("button", name="שיעור וידאו שני", exact=True).press("Enter")
                expect(modal).to_have_count(0)
                expect(page.get_by_role("heading", name="שיעור וידאו שני", level=1)).to_be_focused()
            else:
                nav = page.get_by_role("navigation", name="שיעורי הקורס", exact=True)
                expect(nav).to_be_visible()
                assert nav.bounding_box()["x"] > page.locator("[data-storyboard-watch=wide]").bounding_box()["x"]
                expect(page.get_by_role("button", name="שיעורים", exact=True)).to_have_count(0)
            page.get_by_role("button", name="לשיעור הבא", exact=True).click()
            expected = "שיעור וידאו שלישי" if width == 360 else "שיעור וידאו שני"
            expect(page.get_by_role("heading", name=expected, level=1)).to_be_focused()
            expect(page.locator("iframe")).to_have_count(0)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
            assert not external
            page.get_by_role("link", name="לסקירת הקורס").click()
            expect(page).to_have_url(base + overview)
            wrong = page.request.get(base + "/learn/99999")
            assert wrong.status == 404 and marker not in wrong.text()
            assert name not in page.locator("body").inner_text()
            print(f"PASS {scheme} {width}px protected preview journey and independent course denial", flush=True)
            ctx.close()
    browser.close()
