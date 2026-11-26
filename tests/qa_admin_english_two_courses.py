"""English Payload two-course acceptance, local synthetic DB only."""
import os
import re
from urllib.parse import urlsplit
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright
from qa_http import Client
from qa_chapter_admin import save
from qa_video_admin_browser import choose

BASE = os.environ["PROOF_BASE_URL"]
assert re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", BASE)
COURSE_NAMES = ["Synthetic authoring course one", "Synthetic authoring course two"]
VIDEO_IDS = ["Aa000000001", "Bb000000002"]
PASSWORD = "Test-" + uuid4().hex

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ["COURSE_CHROMIUM"],args=["--no-proxy-server"])
    seed = Client(BASE)
    seed.json("/api/users/first-register",{"email":"admin@example.invalid","password":PASSWORD})
    seed.login("admin@example.invalid",PASSWORD)
    emails = ["member-a@example.invalid","member-b@example.invalid"]
    for email in emails:
        seed.signup(email,PASSWORD)
    admin_context = browser.new_context(locale="en-US",viewport={"width":1280,"height":900},service_workers="block")
    def local(route):
        if route.request.url.startswith(BASE + "/"):
            route.continue_()
        else:
            route.abort()
    admin_context.route("**/*",local)
    page = admin_context.new_page()
    page.set_default_timeout(25000)
    page.goto(BASE+"/admin/login",timeout=55000)
    expect(page.locator("html")).to_have_attribute("lang","en")
    expect(page.locator("html")).to_have_css("direction","ltr")
    page.locator('input[name="email"]').fill("admin@example.invalid")
    page.locator('input[name="password"]').fill(PASSWORD)
    page.locator('button[type="submit"]').click()
    expect(page).to_have_url(re.compile("/admin/?$"),timeout=45000)
    expect(page.get_by_role("link",name="Courses",exact=True)).to_be_visible()
    expect(page.locator("html")).to_have_attribute("lang","en")

    members=[]
    for email in emails:
        ctx=browser.new_context(service_workers="block")
        ctx.route("**/*",local)
        assert ctx.request.post(BASE+"/api/users/login",data={"email":email,"password":PASSWORD}).ok
        members.append(ctx)

    def denied(ctx, course, title):
        res=ctx.request.get(f"{BASE}/learn/{course}",max_redirects=0,timeout=55000)
        assert res.status==404 and title not in res.text(), res.status

    def allowed(ctx, course, title):
        res=ctx.request.get(f"{BASE}/learn/{course}",max_redirects=0,timeout=55000)
        assert res.ok and title in res.text(), res.status

    courses=[]
    grants=[]
    for i,(title,example_id) in enumerate(zip(COURSE_NAMES,VIDEO_IDS)):
        page.goto(BASE+"/admin/collections/courses/create",timeout=55000)
        page.locator("#field-title").fill(title)
        # App-specific labels remain Hebrew; Payload shell/Save/Published are English.
        choose(page,"format","סרטוני YouTube")
        course=save(page,"courses","POST",[201])
        assert course["state"]=="draft"
        cid=course["id"]
        courses.append(cid)
        page.goto(BASE+"/admin/collections/lessons/create",timeout=55000)
        page.locator("#field-title").fill(title+" Lesson")
        choose(page,"course",title)
        page.locator("#field-position").fill("10")
        page.locator("#field-youtubeUrl").fill("https://youtu.be/"+example_id)
        save(page,"lessons","POST",[201])
        page.goto(BASE+"/admin/collections/enrollments/create",timeout=55000)
        choose(page,"course",title)
        choose(page,"user",emails[i])
        grant=save(page,"enrollments","POST",[201])
        grants.append(grant["id"])
        denied(members[i],cid,title)
        page.goto(f"{BASE}/admin/collections/courses/{cid}",timeout=55000)
        choose(page,"state","Published")
        assert save(page,"courses","PATCH",[200])["state"]=="published"
        allowed(members[i],cid,title)
        denied(members[1-i],cid,title)
    print("PASS English Payload authoring, two courses and private enrolled drafts",flush=True)
    page.goto(f"{BASE}/admin/collections/enrollments/{grants[0]}",timeout=55000)
    page.locator(".doc-controls__dots").click()
    page.locator("#action-delete").click()
    with page.expect_response(lambda r: urlsplit(r.url).path in {
        f"/admin/api/enrollments/{grants[0]}",f"/api/enrollments/{grants[0]}"
    } and r.request.method=="DELETE",timeout=35000) as revoked:
        page.locator("#confirm-action").click()
    assert revoked.value.ok
    denied(members[0],courses[0],COURSE_NAMES[0])
    allowed(members[1],courses[1],COURSE_NAMES[1])
    denied(members[0],courses[1],COURSE_NAMES[1])
    expect(page.locator("html")).to_have_attribute("lang","en")
    browser.close()
print("PASS revoke in English Payload, same-session denial and no collateral change",flush=True)
