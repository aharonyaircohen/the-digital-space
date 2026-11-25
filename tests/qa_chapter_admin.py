"""Independent unlaunched no-code admin acceptance for ordered chapter authoring."""
import argparse
import os
import re
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from qa_browser import json_response
from qa_http import Client

COURSE = "דממה חיה · בדיקת עריכת פרק"
LESSONS = [(30, "שלישי לדוגמה"), (10, "ראשון לדוגמה"), (20, "שני לדוגמה")]
TEXT = "תוכן סינתטי לעריכת קורס, לא חומר הדרכה."


def save(page, entity, method, valid):
    def matches(response):
        return f"/api/{entity}" in response.url and response.request.method == method
    with page.expect_response(matches, timeout=30000) as saved:
        page.get_by_role("button", name="Save", exact=True).click()
    return json_response(saved.value, valid)["doc"]


def ordered_ids(ctx, base, chapter_id):
    endpoint = f"{base}/api/lessons?depth=0&limit=20&where[course][equals]={chapter_id}"
    response = ctx.request.get(endpoint)
    return [doc["id"] for doc in json_response(response, [200])["docs"]]


def run(browser, base):
    nonce = uuid4().hex
    password = "Chapter-QA-" + nonce
    email = f"chapter-editor-{nonce[:8]}@example.invalid"
    Client(base).json("/api/users/first-register", {"email": email, "password": password})
    ctx = browser.new_context()
    page = ctx.new_page()
    page.set_default_timeout(25000)
    page.goto(base + "/admin/login")
    page.locator('input[name="email"]').fill(email)
    page.locator('input[name="password"]').fill(password)
    page.locator('button[type="submit"]').click()
    expect(page).to_have_url(re.compile("/admin/?$"))
    page.goto(base + "/admin/collections/courses/create")
    page.locator('#field-title').fill(COURSE)
    course = save(page, "courses", "POST", [201])
    sequence = {}
    for position, title in LESSONS:
        page.goto(base + "/admin/collections/lessons/create", wait_until="domcontentloaded")
        page.locator("#field-title").fill(title)
        page.locator("#field-position").fill(str(position))
        combo = page.get_by_role("combobox")
        expect(combo).to_have_count(1)
        combo.click()
        page.get_by_text(COURSE, exact=True).click()
        page.locator('[contenteditable="true"]').fill(TEXT)
        lesson = save(page, "lessons", "POST", [201])
        assert lesson["position"] == position and TEXT in str(lesson["body"])
        sequence[position] = lesson["id"]
    assert ordered_ids(ctx, base, course["id"]) == [sequence[i] for i in (10, 20, 30)]
    print("PASS no-code admin created three lessons in 30/10/20 order; persisted view returns 10/20/30")
    page.goto(base + f"/admin/collections/lessons/{sequence[30]}")
    expect(page.locator("#field-position")).to_have_value("30")
    # Move the previous last lesson to first and revise text through the editor.
    page.locator("#field-position").fill("5")
    page.locator('[contenteditable="true"]').fill(TEXT + " שינוי מקומי.")
    revised = save(page, "lessons", "PATCH", [200])
    assert revised["position"] == 5 and "שינוי מקומי" in str(revised["body"])
    assert ordered_ids(ctx, base, course["id"]) == [sequence[i] for i in (30, 10, 20)]
    page.reload()
    expect(page.locator("#field-position")).to_have_value("5")
    expect(page.locator('[contenteditable="true"]')).to_contain_text("שינוי מקומי")
    print("PASS no-code admin reorder and text edit persisted through reload; revised order correct")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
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
