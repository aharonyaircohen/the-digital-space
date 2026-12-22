import os
from playwright.sync_api import sync_playwright, expect

base = os.environ.get("PROOF_BASE_URL", "http://127.0.0.1:8984")
body = {"root": {"type": "root", "direction": None, "indent": 0, "format": "", "version": 1, "children": [
    {"type": "paragraph", "direction": None, "indent": 0, "format": "", "version": 1, "children": [
        {"type": "text", "version": 1, "format": 0, "detail": 0, "mode": "normal", "style": "", "text": "Fixture lesson"},
    ]},
]}}
password = "synthetic-learner-password-123"

def api(ctx, path, method="GET", data=None, expected=200):
    response = ctx.request.fetch(base + path, method=method, data=data, headers={"Origin": base})
    assert response.status == expected, (path, response.status, response.text()[:600])
    return response

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),
                                headless=True, args=["--no-sandbox"])
    admin = browser.new_context()
    learner = browser.new_context(viewport={"width": 375, "height": 667}, is_mobile=True, has_touch=True)
    for context in (admin, learner):
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())

    api(admin, "/api/users/login", "POST", {"email": os.environ["ADMIN_EMAIL"], "password": os.environ["ADMIN_PASSWORD"]})
    email = "survey-browser@example.invalid"
    user_id = api(admin, "/api/users", "POST", {"email": email, "name": "=לומדת", "role": "learner",
                                               "password": password}, 201).json()["doc"]["id"]
    api(learner, "/api/users/login", "POST", {"email": email, "password": password})

    def create_course(required):
        questions = [{"kind": "scale", "label": "מידת הביטחון בידע", "low": "מעט", "high": "הרבה"},
                     {"kind": "text", "label": "הערות"}]
        course_id = api(admin, "/api/courses", "POST", {"title": "קורס לסקר", "surveyEnabled": True, "surveyClosingEnabled": True,
                         "surveyRequired": required, "surveyQuestions": questions}, 201).json()["doc"]["id"]
        lesson_id = api(admin, "/api/lessons", "POST", {"course": course_id, "title": "שיעור לבדיקה",
                        "body": body}, 201).json()["doc"]["id"]
        api(admin, f"/api/courses/{course_id}", "PATCH", {"state": "published"})
        api(admin, "/api/enrollments", "POST", {"course": course_id, "user": user_id}, 201)
        return course_id, lesson_id

    course_id, lesson_id = create_course(True)
    api(learner, f"/api/lessons/{lesson_id}", expected=403)
    page = learner.new_page()
    page.goto(base + f"/learn/{course_id}/{lesson_id}", wait_until="domcontentloaded")
    before = page.get_by_role("region", name="סקר לפני תחילת הקורס")
    expect(before).to_be_visible()
    expect(before.get_by_role("button", name="דילוג והמשך לקורס")).to_have_count(0)
    expect(page.get_by_role("link", name="שיעור לבדיקה")).to_have_count(0)
    before.get_by_role("radio", name="2", exact=True).check()
    before.get_by_role("textbox").fill("=משוב בעברית")
    with page.expect_response("**/admin/api/survey-submit") as before_request:
        before.get_by_role("button", name="שליחת הסקר").click()
    assert before_request.value.ok, before_request.value.text()
    page.get_by_role("link", name="שיעור לבדיקה").click()
    with page.expect_response(lambda r: r.url.endswith("/api/progress-action")
                              and r.request.post_data_json["action"] == "complete") as completion:
        page.get_by_role("button", name="סימנתי כהושלם", exact=True).click()
    assert completion.value.json()["offerAfterSurvey"]
    after = page.get_by_role("region", name="סקר לאחר סיום הקורס")
    expect(after).to_be_visible()
    after.get_by_role("radio", name="5", exact=True).check()
    with page.expect_response("**/admin/api/survey-submit") as after_request:
        after.get_by_role("button", name="שליחת הסקר").click()
    assert after_request.value.ok, after_request.value.text()
    expect(after).to_have_count(0)

    report_url = f"/admin/api/survey-report?id={course_id}"
    api(learner, report_url, expected=403)
    api(learner, "/admin/api/survey-responses", expected=403)
    report = api(admin, report_url).json()
    assert report["before"]["count"] == report["after"]["count"] == 1
    assert report["questions"][0]["paired"]["delta"] == 3 and report["locked"]
    data = api(admin, report_url + "&export=csv").body()
    assert data.startswith(b"\xef\xbb\xbf") and "'=משוב בעברית".encode() in data and "'=לומדת".encode() in data

    admin_page = admin.new_page()
    admin_page.goto(base + f"/admin/collections/courses/{course_id}", wait_until="domcontentloaded")
    expect(admin_page.get_by_text("Questions cannot be changed after responses are received.")).to_be_visible()
    expect(admin_page.get_by_role("heading", name="Course survey results")).to_be_visible()

    optional_id, _ = create_course(False)
    page.goto(base + f"/learn/{optional_id}", wait_until="domcontentloaded")
    before.get_by_role("button", name="דילוג והמשך לקורס").click()
    expect(page.get_by_role("link", name="שיעור לבדיקה")).to_be_visible()
    page.reload(wait_until="domcontentloaded")
    expect(before).to_have_count(0)
    assert api(admin, f"/admin/api/survey-report?id={optional_id}").json()["before"]["count"] == 0
    browser.close()
print("PASS mobile Chromium required before, optional skip, after completion, admin report and private CSV.")
