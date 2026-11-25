"""Real Chromium no-code editing of a local test course and media in Payload Admin."""
from argparse import ArgumentParser
import os
import re
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from qa_http import Client, minimal_pdf
from qa_browser import json_response


def inspect(page):
    return page.locator('main').inner_text(timeout=5000)[:1200], page.locator('input').evaluate_all(
        "(nodes) => nodes.map(({id, name, type, placeholder}) => ({id, name, type, placeholder}))")


def run(browser, base):
    password = "Admin-QA-" + uuid4().hex
    email = f"admin-gui-{uuid4().hex[:8]}@example.invalid"
    Client(base).json("/api/users/first-register", {"email": email, "password": password})
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(base + "/admin/login")
        page.locator('input[name="email"]').fill(email)
        page.locator('input[name="password"]').fill(password)
        page.locator('button[type="submit"]').click()
        expect(page).to_have_url(re.compile("/admin/?$"))
        title = "דממה חיה · בדיקת ניהול"
        page.goto(base + "/admin/collections/courses/create")
        page.locator('#field-title').fill(title)
        page.get_by_role("button", name="Save", exact=True).click()
        expect(page).to_have_url(re.compile(r"/admin/collections/courses/\d+(?:[/?].*)?$"))
        course_id = re.search(r"/courses/(\d+)", page.url)[1]
        course = json_response(ctx.request.get(base + f"/api/courses/{course_id}"), [200])
        assert course["title"] == title
        print("PASS actual Payload admin browser form created a course without code")
        page.goto(base + "/admin/collections/media/create")
        body = minimal_pdf(b"Real browser admin upload QA")
        page.locator('input[type="file"]').set_input_files({
            "name": "admin-upload.pdf", "mimeType": "application/pdf", "buffer": body,
        })
        combo = page.get_by_role("combobox")
        expect(combo).to_have_count(1)
        combo.click()
        option = page.get_by_text(title, exact=True)
        expect(option).to_be_visible()
        option.click()
        with page.expect_response(lambda r: "/api/media?" in r.url and r.request.method == "POST", timeout=30000) as saved:
            page.get_by_role("button", name="Save", exact=True).click()
        media_id = json_response(saved.value, [201])["doc"]["id"]
        media = json_response(ctx.request.get(base + f"/api/media/{media_id}"), [200])
        assert media["filename"] == "admin-upload.pdf"
        assert ctx.request.get(base + media["url"]).body() == body
        print("PASS actual Payload admin browser form uploaded and saved a real PDF with byte equality")
        page = ctx.new_page()
        page.goto(base + "/admin/collections/lessons/create", wait_until="networkidle")
        page.locator("#field-title").fill("דף פתיחה מהעורך")
        page.get_by_role("combobox").click()
        page.get_by_text(title, exact=True).click()
        editable = page.locator('[contenteditable="true"]')
        expect(editable).to_have_count(1)
        editable.fill("בדיקת עריכה מתוך מסך הניהול בלבד")
        with page.expect_response(lambda r: "/api/lessons?" in r.url and r.request.method == "POST", timeout=30000) as lesson_save:
            page.get_by_role("button", name="Save", exact=True).click()
        doc_id = json_response(lesson_save.value, [201])["doc"]["id"]
        doc = json_response(ctx.request.get(base + f"/api/lessons/{doc_id}"), [200])
        assert "בדיקת עריכה מתוך מסך הניהול בלבד" in str(doc["body"])
        print("PASS actual Payload rich-text editor created and persisted a lesson without code")
    except Exception:
        try:
            print("QA form diagnostics", page.url, inspect(page))
        except Exception:
            pass
        raise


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
            run(browser, a.base)
        finally:
            browser.close()
