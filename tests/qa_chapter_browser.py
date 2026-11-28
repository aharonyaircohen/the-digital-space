"""Real Chromium acceptance for a synthetic three-lesson ordered chapter, depth/ACL and PDFs."""
import argparse
import os
from pathlib import Path
import re
from urllib.parse import urljoin
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from qa_browser import PASSWORD, login_learner, rtl_mobile
from qa_http import Client, lexical, minimal_pdf, upload


CHAPTER = "דממה חיה · פרק הדגמה"
LESSONS = {
    10: ("היכרות עם פרק הנשימה", "תוכן דמה לבדיקת פתיחת פרק בלבד."),
    20: ("קריאה והקשבה", "תוכן דמה לבדיקת מעבר בין שיעורים בלבד."),
    30: ("סיום הפרק", "תוכן דמה לבדיקת סוף פרק בלבד."),
}


def file_denied(context, url):
    response = context.request.get(url)
    assert response.status in [401, 403, 404], (url, response.status)


def run(browser, base, outdir):
    suffix = uuid4().hex[:8]
    admin = Client(base)
    address = f"chapter-admin-{suffix}@example.invalid"
    admin.json("/api/users/first-register", {"email": address, "password": PASSWORD})
    admin.login(address, PASSWORD)
    chapter = admin.json("/api/courses", {"title": CHAPTER, "state": "draft"})["doc"]
    # Deliberately create out of display order.
    lessons = {}
    for position in (30, 10, 20):
        title, text = LESSONS[position]
        filename = f"chapter-test-{position}.pdf"
        pdf = minimal_pdf(f"Synthetic chapter lesson {position}".encode())
        upload_doc = upload(admin, chapter["id"], pdf, filename)
        doc = admin.json("/api/lessons", {"title": title, "position": position, "body": lexical(text),
                           "course": chapter["id"], "attachment": upload_doc["id"]})["doc"]
        assert doc["position"] == position, doc["position"]
        lessons[position] = (doc["id"], urljoin(base, upload_doc["url"]), filename, pdf)
    # Regression: another published course's lesson must not become a next/previous candidate.
    unrelated = admin.json("/api/courses", {"title": "קורס אחר לצורכי בדיקה", "state": "draft"})["doc"]
    admin.json("/api/lessons", {"title": "שיעור מקורס אחר", "position": 15,
               "body": lexical("טקסט בדיקה"), "course": unrelated["id"]})
    for fixture in (chapter, unrelated):
        admin.json(f"/api/courses/{fixture['id']}", {"state": "published"}, method="PATCH")
    student_email = f"chapter-member-{suffix}@example.invalid"
    outsider_email = f"chapter-outsider-{suffix}@example.invalid"
    member = admin.signup(student_email, PASSWORD)
    admin.signup(outsider_email, PASSWORD)
    admin.json("/api/enrollments", {"course": chapter["id"], "user": member["id"]})
    single_ids = []
    for length in (1, 36):
        single = admin.json("/api/courses", {"title": f"קורס שיעור יחיד {length}", "state": "draft"})["doc"]["id"]
        body = lexical("תוכן סינתטי יחיד לבדיקת ניווט. " * 6)
        body["root"]["children"] *= length
        single_lesson = admin.json("/api/lessons", {
            "title": f"שיעור יחיד {length}", "body": body, "course": single
        })["doc"]["id"]
        admin.json(f"/api/courses/{single}", {"state": "published"}, method="PATCH")
        admin.json("/api/enrollments", {"course": single, "user": member["id"]})
        single_ids.append((single, single_lesson, length))


    def mobile():
        return browser.new_context(viewport={"width": 360, "height": 800}, is_mobile=True,
                                   has_touch=True, device_scale_factor=2, accept_downloads=True)

    learner_ctx = mobile()
    learner = learner_ctx.new_page()
    learner.set_default_timeout(20000)
    errors = []
    learner.on("pageerror", lambda error: errors.append(str(error)))
    login_learner(learner, base, student_email)
    learner.get_by_role("link", name=f"כניסה לקורס: {CHAPTER}", exact=True).click()
    overview = learner.get_by_role("list", name="סדר השיעורים")
    expect(overview).to_be_visible(timeout=20000)
    expect(overview.get_by_role("link")).to_have_text([LESSONS[i][0] for i in sorted(LESSONS)])
    rtl_mobile(learner)
    if outdir:
        learner.screenshot(path=outdir / "chapter-overview-360.png", full_page=True)
    print("PASS actual Chromium at 360 CSS px: 3 lessons in exact 10/20/30 order despite 30/10/20 creation", flush=True)

    def inspect_lesson(pos):
        title, text = LESSONS[pos]
        expect(learner.get_by_role("heading", name=title, exact=True)).to_be_visible(timeout=20000)
        expect(learner.get_by_text(text, exact=True)).to_be_visible()
        expect(learner.get_by_text(f"שיעור {pos // 10} מתוך 3", exact=True)).to_be_visible()
        rtl_mobile(learner)
        nav = learner.get_by_role("navigation", name="מעבר בין שיעורים")
        expect(nav).to_be_visible()
        expect(nav.get_by_text("שיעור מקורס אחר")).to_have_count(0)
        return nav

    def prev(nav):
        return nav.get_by_role("link", name=re.compile("לשיעור הקודם"))

    def nxt(nav):
        return nav.get_by_role("link", name=re.compile("לשיעור הבא"))

    overview.get_by_role("link", name=LESSONS[10][0], exact=True).click()
    nav = inspect_lesson(10)
    expect(prev(nav)).to_have_count(0)
    if outdir:
        learner.screenshot(path=outdir / "chapter-first-360.png", full_page=True)
    nxt(nav).click()
    nav = inspect_lesson(20)
    expect(prev(nav)).to_be_visible()
    expect(nxt(nav)).to_be_visible()
    expect(prev(nav)).to_have_accessible_description(LESSONS[10][0])
    expect(nxt(nav)).to_have_accessible_description(LESSONS[30][0])
    if outdir:
        learner.screenshot(path=outdir / "chapter-middle-360.png", full_page=True)
    with learner.expect_download(timeout=20000) as result:
        learner.get_by_role("link", name="הורדת קובץ PDF").click()
    assert result.value.suggested_filename == lessons[20][2]
    assert result.value.path().read_bytes() == lessons[20][3]
    nxt(nav).click()
    nav = inspect_lesson(30)
    expect(nxt(nav)).to_have_count(0)
    prev(nav).click()
    nav = inspect_lesson(20)
    prev(nav).click()
    inspect_lesson(10)
    print("PASS actual Chromium: next/back, no previous at first/no next at last, exact middle PDF, no unrelated course lesson", flush=True)
    for width in (360, 1280):
        learner.set_viewport_size({"width": width, "height": 800})
        for course_id, lesson_id, length in single_ids:
            learner.goto(f"{base}/learn/{course_id}/{lesson_id}", wait_until="domcontentloaded")
            expect(learner.get_by_role("heading", name=f"שיעור יחיד {length}", exact=True)).to_be_visible()
            learner.keyboard.press("Tab")
            skip = learner.get_by_role("link", name="דילוג לתוכן", exact=True)
            expect(skip).to_be_focused()
            skip.press("Enter")
            expect(learner.locator("#learner-main")).to_be_focused()
            expect(learner.get_by_role("navigation", name="מעבר בין שיעורים")).to_have_count(0)
            parent = learner.get_by_role("link", name="לשיעורי הקורס", exact=True)
            expect(parent).to_have_count(1)
            assert learner.locator(f'a[href="/learn/{course_id}"]').count() == 1
            if length > 1:
                assert learner.evaluate("document.documentElement.scrollHeight > innerHeight")
                learner.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
            parent.focus()
            expect(parent).to_be_focused()
            parent.press("Enter")
            expect(learner).to_have_url(f"{base}/learn/{course_id}")
    print("PASS short and long single lessons have one usable keyboard return at 360/1280", flush=True)
    learner.close()

    outsider_ctx = mobile()
    outsider = outsider_ctx.new_page()
    login_learner(outsider, base, outsider_email)
    expect(outsider.get_by_role("link", name=CHAPTER)).to_have_count(0)
    anonymous = mobile()
    for _, url, _, _ in lessons.values():
        file_denied(outsider_ctx, url)
        file_denied(anonymous, url)
    assert not errors, errors
    print("PASS logged-in outsider and anonymous clients denied all three exact PDF URLs; no enrolled learner page errors", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base")
    p.add_argument("--bootstrap-empty", action="store_true", required=True)
    p.add_argument("--confirm-disposable-test-db", action="store_true", required=True)
    a = p.parse_args()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}", a.base), a.base
    outdir_path = os.environ.get("PROOF_CHAPTER_OUTPUT")
    outdir = Path(outdir_path) if outdir_path else None
    if outdir:
        outdir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
        try:
            run(browser, a.base, outdir)
        finally:
            browser.close()
