"""Loopback Chromium acceptance for video-course behavior, using an intercepted fake player."""
import argparse
import os
import re
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from qa_browser import PASSWORD, login_learner, rtl_mobile
from qa_http import Client, lexical, minimal_pdf, upload

VIDEO = "קורס וידאו · בדיקה סינתטית"
SECOND_VIDEO = "קורס וידאו נוסף · בדיקה סינתטית"
PDF = "קורס מסמך · בדיקת רגרסיה"
PDF_LESSON = "שיעור מסמך לדוגמה"
TITLES = ["פתיחת קורס וידאו", "שיעור וידאו שני", "שיעור וידאו שלישי"]
VIDEO_IDS = ["Aa000000001", "Bb000000002", "Cc000000003"]
PDF_BYTES = minimal_pdf(b"Local PDF regression data")
PRIVATE_TEXT = "תוכן מסמך דמה מקומי"
PLAYER_NOTE = "Local frame stub. No real video."


def fixture(base):
    nonce = uuid4().hex[:8]
    admin_email = f"qa-video-owner-{nonce}@example.invalid"
    c = Client(base)
    c.json("/api/users/first-register", {"email": admin_email, "password": PASSWORD})
    c.login(admin_email, PASSWORD)
    accounts = [f"qa-video-{i}-{nonce}@example.invalid" for i in range(3)]
    users = [c.signup(email, PASSWORD)["id"] for email in accounts]

    def course(title, mode):
        return c.json("/api/courses", {"title": title, "format": mode,
                 "state": "draft"})["doc"]["id"]

    doc_course = course(PDF, "document")
    course_one = course(VIDEO, "video")
    course_two = course(SECOND_VIDEO, "video")
    # Use different source formats accepted by the CMS; do not request actual external content.
    urls = [f"https://www.youtube.com/watch?v={VIDEO_IDS[0]}",
            f"https://youtu.be/{VIDEO_IDS[1]}",
            f"https://www.youtube.com/watch?v={VIDEO_IDS[2]}"]
    ids = []
    for i, (title, url) in enumerate(zip(TITLES, urls), 1):
        lesson = c.json("/api/lessons", {"title": title, "course": course_one,
              "position": i * 10, "youtubeUrl": url})["doc"]
        ids.append(lesson["id"])
    for index, url in enumerate(urls, 1):
        c.json("/api/lessons", {"title": f"וידאו נוסף {index}", "course": course_two,
               "position": index * 10, "youtubeUrl": url})
    pdf = upload(c, doc_course, PDF_BYTES, "regression.pdf")
    c.json("/api/lessons", {"title": PDF_LESSON, "course": doc_course, "position": 10,
                            "body": lexical(PRIVATE_TEXT), "attachment": pdf["id"]})
    for ready in (doc_course, course_one, course_two):
        c.json(f"/api/courses/{ready}", {"state": "published"}, method="PATCH")
    for enrolled in users[:2]:
        for course_id in (course_one, course_two, doc_course):
            c.json("/api/enrollments", {"course": course_id, "user": enrolled})
    if os.environ.get("PROOF_LIBRARY_LONG") == "1":
        long_title="כותרת ארוכה לדוגמה עם הרצאות, משימות לשבוע הבא, עבודה בקבוצה ותרגול יומי בקצב אישי"
        long_text="תיאור קורס ארוך בעברית עם שורה חדשה ומונח לועזי קיים. " * 6
        token="פריטבדיקתתוכןארוך" * 27
        wrapped=c.json("/api/courses",{"title":long_title,"format":"document","state":"draft","description":long_text.strip()})["doc"]["id"]
        unbroken=c.json("/api/courses",{"title":"פריט בדיקה ללא רווחים","format":"document","state":"draft","description":token})["doc"]["id"]
        for extra in (wrapped,unbroken):
            c.json("/api/lessons", {"title": "שיעור מלאי מקומי", "course": extra, "body": lexical(PRIVATE_TEXT)})
            c.json(f"/api/courses/{extra}", {"state": "published"}, method="PATCH")
            c.json("/api/enrollments",{"course":extra,"user":users[0]})
    return accounts, course_one, course_two, ids


def run(browser, base):
    accounts, first, second, lesson_ids = fixture(base)
    origin = urlsplit(base).netloc
    embeds = []

    def context():
        ctx = browser.new_context(viewport={"width": 360, "height": 800},
                                   is_mobile=True, has_touch=True, accept_downloads=True)

        def loopback(route):
            url = urlsplit(route.request.url)
            if url.netloc == origin:
                return route.continue_()
            if (url.scheme == "https" and url.hostname == "www.youtube-nocookie.com"
                    and re.fullmatch(r"/embed/[A-Za-z0-9_-]{11}", url.path)):
                embeds.append(url.geturl())
                return route.fulfill(status=200, content_type="text/html", body=f"<p>{PLAYER_NOTE}</p>")
            route.abort()

        ctx.route("**/*", loopback)
        return ctx

    ctx = context()
    page = ctx.new_page()
    page.set_default_timeout(25000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    course_url = base + f"/learn/{first}"
    second_url = base + f"/learn/{second}"

    def course_link(title, resume=False):
        action = "המשך לקורס" if resume else "כניסה לקורס"
        page.get_by_role("link", name=f"{action}: {title}", exact=True).click()

    def confirm_player(video, address, expected_title, activate=True):
        seen = len(embeds)
        choices = page.get_by_role("list", name="שיעורי הווידאו")
        expect(choices.get_by_role("button", name=expected_title, exact=True)).to_have_attribute("aria-pressed","true")
        expect(page.get_by_role("heading", name=expected_title, exact=True)).to_be_visible()
        if activate:
            expect(page.locator("iframe")).to_have_count(0)
            assert len(embeds) == seen, "external player requested before pressing load"
            watch = page.get_by_role("button", name="לצפייה בשיעור דרך YouTube", exact=True)
            expect(watch).to_be_enabled()
            assert watch.get_attribute("aria-describedby") is None
            expect(page.get_by_text("בלחיצה ייטען נגן חיצוני של YouTube.", exact=True)).to_have_count(0)
            watch.focus()
            expect(watch).to_be_focused()
            watch.press("Enter")
        else:
            expect(page.get_by_role("button", name="לצפייה בשיעור דרך YouTube", exact=True)).to_have_count(0)
        expect(page).to_have_url(address)
        rtl_mobile(page)
        player = page.locator("iframe")
        expect(player).to_have_count(1)
        expect(player).to_be_visible()
        expect(player).to_have_attribute("title", re.compile(".+"))
        expect(player).to_have_attribute("src", re.compile(
            r"^https://www\.youtube-nocookie\.com/embed/" + video + r"(?:[?]|$)"))
        bound = player.bounding_box()
        assert bound is not None and bound["x"] >= -1 and bound["x"] + bound["width"] <= 361, bound
        assert bound["width"] >= 200 and bound["height"] >= 200, bound
        expect(page.get_by_role("link", name="פתיחה ב־YouTube (לשונית חדשה)", exact=True)
               ).to_have_attribute("href", f"https://www.youtube.com/watch?v={video}")
        expect(player.content_frame.get_by_text(PLAYER_NOTE)).to_be_visible()
        if activate:
            assert len(embeds) == seen + 1, "expected exactly one embed load"

    page.goto(base+"/login",wait_until="networkidle",timeout=90000)
    expect(page.get_by_role("link",name="לראש העמוד",exact=True)).to_have_count(0)
    expect(page.locator("#learner-main")).to_have_count(1)
    login_learner(page, base, accounts[0])
    expect(page.get_by_text("סביבת פיילוט", exact=False)).to_have_count(0)
    expect(page.locator("footer").get_by_role("link",name="לקורסים שלי")).to_have_count(0)
    course_link(VIDEO)
    back = page.get_by_role("navigation",name="חזרה",exact=True).get_by_role("link",name="לקורסים שלי",exact=True)
    expect(back).to_have_attribute("href","/learn")
    assert back.bounding_box()["height"] >= 44
    expect(page.get_by_role("button", name="לצפייה בשיעור דרך YouTube", exact=True)).to_be_enabled()
    if os.environ.get("PROOF_UX_SCREENSHOTS"):
        page.screenshot(path=os.path.join(os.environ["PROOF_UX_SCREENSHOTS"],"course-mobile.png"),full_page=True)
    resume_label = page.get_by_text("השיעור האחרון שנבחר בדפדפן הזה", exact=True)
    next_lesson = page.get_by_role("button", name="לשיעור הבא", exact=True)
    expect(resume_label).to_have_count(0)
    expect(next_lesson).to_have_accessible_description(TITLES[1])
    confirm_player(VIDEO_IDS[0], course_url + "?lesson=" + str(lesson_ids[0]), TITLES[0])
    next_lesson.click()
    confirm_player(VIDEO_IDS[1], course_url + "?lesson=" + str(lesson_ids[1]), TITLES[1], activate=False)
    page.reload(wait_until="domcontentloaded")
    expect(resume_label).to_have_count(0)
    expect(page.get_by_role("heading", name=TITLES[1], exact=True)).to_be_visible()
    expect(next_lesson).to_have_accessible_description(TITLES[2])
    expect(page.locator("iframe")).to_have_count(0)
    next_lesson.click()
    expect(page).to_have_url(course_url + "?lesson=" + str(lesson_ids[2]))
    expect(page.get_by_role("heading", name=TITLES[2], exact=True)).to_be_focused()
    expect(next_lesson).to_have_count(0)
    expect(page.locator("iframe")).to_have_count(0)
    page.get_by_role("button", name=re.compile(TITLES[1])).click()
    confirm_player(VIDEO_IDS[1], course_url + "?lesson=" + str(lesson_ids[1]), TITLES[1])
    print("PASS discoverable resume and next lesson with URL change, before and after explicit playback activation")
    # Return to the normal entry point: the CTA now advertises resume.
    page.goto(base + "/learn", wait_until="domcontentloaded")
    course_link(VIDEO, resume=True)
    confirm_player(VIDEO_IDS[1], course_url + "?lesson=" + str(lesson_ids[1]), TITLES[1])
    # Opening another course must not inherit the first course's selection.
    page.goto(second_url, wait_until="domcontentloaded")
    confirm_player(VIDEO_IDS[0], second_url + "?lesson=" + str(lesson_ids[0]), "וידאו נוסף 1")
    direct = course_url + "/" + str(lesson_ids[2])
    expected = course_url + "?lesson=" + str(lesson_ids[2])
    seen = len(embeds)
    page.goto(direct, wait_until="domcontentloaded")
    expect(page).to_have_url(expected)
    expect(page.get_by_role("heading", name=TITLES[2], exact=True)).to_be_visible()
    expect(page.locator("iframe")).to_have_count(0)
    assert len(embeds) == seen
    page.goto(course_url, wait_until="domcontentloaded")
    expect(page.get_by_role("heading", name=TITLES[1], exact=True)).to_be_visible()
    reply = ctx.request.get(course_url + "?lesson=900000000000000")
    assert reply.status == 404 and TITLES[0] not in reply.text()
    print("PASS Chromium 360px RTL: one bounded allowed embed after activation only, lesson switch with URL change, reload state, old bookmark redirected, course isolation")

    # Model an unpublished/deleted lesson in this synthetic browser's local resume state.
    page.evaluate("""(course) => {
      const key = Object.keys(localStorage).find(k =>
        k.startsWith('course-hub:video-selection:v1:') && k.endsWith(':' + course));
      if (!key) throw Error('Expected prior selection key');
      localStorage.setItem(key, '900000000000000');
    }""", first)
    page.goto(base + "/learn", wait_until="domcontentloaded")
    course_link(VIDEO)
    confirm_player(VIDEO_IDS[0], course_url + "?lesson=" + str(lesson_ids[0]), TITLES[0])
    print("PASS a stale stored lesson displays entry CTA and falls back to the first available lesson")

    # Keep localStorage intact on sign-out: state from the first account must not appear for the second.
    page.locator("summary").filter(has_text="תפריט ניווט").click()
    page.get_by_role("button", name="יציאה").click()
    expect(page).to_have_url(base + "/login")
    login_learner(page, base, accounts[1])
    course_link(VIDEO)
    confirm_player(VIDEO_IDS[0], course_url + "?lesson=" + str(lesson_ids[0]), TITLES[0])
    print("PASS different learner on same browser receives first lesson, not prior learner's selection")

    page.goto(base + "/learn", wait_until="domcontentloaded")
    course_link(PDF)
    page.get_by_role("link", name=PDF_LESSON, exact=True).click()
    expect(page.get_by_text(PRIVATE_TEXT, exact=True)).to_be_visible()
    expect(page.get_by_role("navigation", name="חזרה",exact=True).get_by_role("link",name="לשיעורי הקורס",exact=True)).to_be_visible()
    expect(page.locator("iframe")).to_have_count(0)
    rtl_mobile(page)
    with page.expect_download() as download:
        page.get_by_role("link", name="הורדת קובץ PDF").click()
    assert download.value.path().read_bytes() == PDF_BYTES

    unauthenticated = context()
    reply = unauthenticated.request.get(course_url)
    assert "/login" in reply.url and TITLES[0] not in reply.text()
    direct_login = unauthenticated.new_page()
    direct_login.goto(direct, wait_until="domcontentloaded", timeout=45000)
    expect(direct_login).to_have_url(re.compile(r"/login\?next="))
    direct_login.get_by_label("כתובת אימייל").fill(accounts[0])
    direct_login.get_by_label("סיסמה").fill(PASSWORD)
    submit = direct_login.get_by_role("button", name="כניסה לאזור הלימוד")
    expect(submit).to_be_enabled()
    seen = len(embeds)
    submit.click()
    expect(direct_login).to_have_url(expected, timeout=45000)
    expect(direct_login.get_by_role("heading", name=TITLES[2], exact=True)).to_be_visible()
    expect(direct_login.locator("iframe")).to_have_count(0)
    assert len(embeds) == seen
    direct_login.close()
    outsider = context()
    outsider_page = outsider.new_page()
    login_learner(outsider_page, base, accounts[2])
    expect(outsider_page.get_by_role("link", name=re.compile(re.escape(VIDEO)))).to_have_count(0)
    reply = outsider.request.get(course_url)
    assert reply.status < 500 and TITLES[0] not in reply.text() and VIDEO_IDS[0] not in reply.text()
    denied_direct = outsider.request.get(direct)
    assert denied_direct.status == 404 and TITLES[2] not in denied_direct.text()
    expect(outsider_page.get_by_role("heading", name="עדיין אין לך קורסים פתוחים", exact=True)).to_be_visible()
    desk = browser.new_context(viewport={"width":1280,"height":900},storage_state=ctx.storage_state())
    desk.route("**/*", lambda route: route.continue_() if urlsplit(route.request.url).netloc == origin else route.abort())
    wide=desk.new_page()
    wide.goto(course_url,wait_until="networkidle",timeout=90000)
    expect(wide.locator("html")).to_have_attribute("dir","rtl")
    expect(wide.get_by_role("navigation",name="חזרה",exact=True).get_by_role("link",name="לקורסים שלי",exact=True)).to_be_visible()
    assert wide.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth+1")
    expect(wide.locator("iframe")).to_have_count(0)
    expect(wide.get_by_role("button", name="לצפייה בשיעור דרך YouTube", exact=True)).to_be_enabled()
    if os.environ.get("PROOF_UX_SCREENSHOTS"):
        wide.screenshot(path=os.path.join(os.environ["PROOF_UX_SCREENSHOTS"],"course-desktop.png"),full_page=True)
    desk.close()
    assert embeds and not errors, errors
    print("PASS legacy PDF lesson exact bytes and no iframe; anonymous and unenrolled cannot read video lesson data. No real YouTube playback tested.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base")
    p.add_argument("--confirm-disposable-test-db", action="store_true", required=True)
    a = p.parse_args()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}", a.base), a.base
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server", "--renderer-process-limit=1"])
        try:
            run(browser, a.base)
        finally:
            browser.close()
