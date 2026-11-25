"""No-code authoring acceptance: local disposable PostgreSQL, Chromium and fake player."""
import argparse
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from qa_browser import PASSWORD, login_learner, rtl_mobile
from qa_chapter_admin import save
from qa_http import Client
from qa_video_browser import VIDEO_IDS, PLAYER_NOTE


def choose(page, field, label):
    field = page.locator("#field-" + field)
    field.get_by_role("combobox").click()
    field.get_by_text(re.compile("^" + re.escape(label) + "$", re.I)).last.click()


def run(browser, base, screenshots):
    stamp = uuid4().hex[:8]
    admin_email = f"admin-video-{stamp}@example.invalid"
    learner, outsider = [f"{kind}-{stamp}@example.invalid" for kind in ("learner", "outsider")]
    setup = Client(base)
    setup.json("/api/users/first-register", {"email": admin_email, "password": PASSWORD})
    setup.login(admin_email, PASSWORD)
    learner_id = setup.signup(learner, PASSWORD)["id"]
    outsider_id = setup.signup(outsider, PASSWORD)["id"]
    title = "קורס וידאו סינתטי · " + stamp
    lessons = ["שיעור פתיחה סינתטי", "שיעור אמצע סינתטי", "שיעור סיום סינתטי"]
    second_title = "קורס וידאו אחר · " + stamp
    second_lessons = ["פתיחה בקורס האחר", "סיום בקורס האחר"]
    second_ids = ["Dd000000004", "Ee000000005"]
    origin = urlsplit(base).netloc
    embeds = []

    def scenario(mobile=False):
        ctx = browser.new_context(viewport={"width": 360, "height": 800} if mobile else {"width": 1280, "height": 900},
                                  is_mobile=mobile, has_touch=mobile, service_workers="block")

        def route_request(route):
            url = urlsplit(route.request.url)
            if url.scheme == "http" and url.netloc == origin:
                return route.continue_()
            if url.scheme == "https" and url.hostname == "www.youtube-nocookie.com" and re.fullmatch(r"/embed/[A-Za-z0-9_-]{11}", url.path):
                embeds.append(url.path)
                return route.fulfill(status=200, content_type="text/html", body="<p>" + PLAYER_NOTE + "</p>")
            return route.abort()

        ctx.route("**/*", route_request)
        page = ctx.new_page()
        page.set_default_timeout(20000)
        return page

    def shot(page, filename):
        if screenshots:
            page.screenshot(path=str(screenshots / filename), full_page=True)

    admin = scenario()
    admin.goto(base + "/admin/login")
    admin.locator('input[name="email"]').fill(admin_email)
    admin.locator('input[name="password"]').fill(PASSWORD)
    admin.locator('button[type="submit"]').click()
    expect(admin).to_have_url(re.compile("/admin/?$"))
    admin.goto(base + "/admin/collections/courses/create")
    admin.locator("#field-title").fill(title)
    choose(admin, "format", "סרטוני YouTube")
    draft = save(admin, "courses", "POST", [201])
    assert (draft["format"], draft["state"]) == ("video", "draft")
    cid = draft["id"]
    path = base + f"/learn/{cid}"
    shot(admin, "video-admin-draft.png")
    print("PASS browser-only admin create draft of type video", flush=True)

    ids = []
    for position, name, sample in zip([10, 20, 30], lessons, VIDEO_IDS):
        admin.goto(base + "/admin/collections/lessons/create", wait_until="domcontentloaded")
        admin.locator("#field-title").fill(name)
        choose(admin, "course", title)
        admin.locator("#field-position").fill(str(position))
        url = f"https://youtu.be/{sample}"
        admin.locator("#field-youtubeUrl").fill(url)
        saved = save(admin, "lessons", "POST", [201])
        assert saved["position"] == position and saved["youtubeUrl"] == url
        ids.append(saved["id"])
    admin.goto(base + "/admin/collections/courses/create")
    admin.locator("#field-title").fill(second_title)
    choose(admin, "format", "סרטוני YouTube")
    other_course = save(admin, "courses", "POST", [201])
    assert (other_course["format"], other_course["state"]) == ("video", "draft")
    other_id = other_course["id"]
    other_path = base + f"/learn/{other_id}"
    assert path != other_path
    for position, name, sample in zip([10, 20], second_lessons, second_ids):
        admin.goto(base + "/admin/collections/lessons/create", wait_until="domcontentloaded")
        admin.locator("#field-title").fill(name)
        choose(admin, "course", second_title)
        admin.locator("#field-position").fill(str(position))
        admin.locator("#field-youtubeUrl").fill(f"https://youtu.be/{sample}")
        assert save(admin, "lessons", "POST", [201])["position"] == position

    admin.goto(base + "/admin/collections/lessons/" + str(ids[-1]))
    admin.locator("#field-position").fill("5")
    assert save(admin, "lessons", "PATCH", [200])["position"] == 5
    admin.reload()
    expect(admin.locator("#field-position")).to_have_value("5")
    shot(admin, "video-admin-reorder.png")
    print("PASS three video lessons created without text or requests to YouTube; reorder persisted on reload", flush=True)

    member = scenario(True)
    login_learner(member, base, learner)
    member.goto(path)
    expect(member.get_by_role("heading", name="העמוד אינו זמין")).to_be_visible()
    admin.goto(base + f"/admin/collections/courses/{cid}")
    choose(admin, "state", "Published")
    assert save(admin, "courses", "PATCH", [200])["state"] == "published"
    member.goto(path)
    expect(member.get_by_role("heading", name="העמוד אינו זמין")).to_be_visible()
    admin.goto(base + "/admin/collections/enrollments/create")
    choose(admin, "course", title)
    choose(admin, "user", learner)
    enrollment = save(admin, "enrollments", "POST", [201])
    linked = enrollment["user"]
    assert (linked["id"] if isinstance(linked, dict) else linked) == learner_id
    admin.goto(base + f"/admin/collections/courses/{other_id}")
    choose(admin, "state", "Published")
    assert save(admin, "courses", "PATCH", [200])["state"] == "published"
    admin.goto(base + "/admin/collections/enrollments/create")
    choose(admin, "course", second_title)
    choose(admin, "user", outsider)
    linked = save(admin, "enrollments", "POST", [201])["user"]
    assert (linked["id"] if isinstance(linked, dict) else linked) == outsider_id
    print("PASS no-code publish and enrollment for two courses; draft and published-but-not-enrolled course 1 inaccessible before enrollment", flush=True)

    member.goto(base + "/learn")
    expect(member.get_by_text(second_title, exact=True)).to_have_count(0)
    member.goto(other_path)
    expect(member.get_by_role("heading", name="העמוד אינו זמין")).to_be_visible()
    member.goto(base + "/learn")
    member.get_by_role("link", name=f"כניסה לקורס: {title}", exact=True).click()
    expect(member).to_have_url(path)
    rtl_mobile(member)
    playlist = member.get_by_role("list", name="שיעורי הווידאו")
    buttons = playlist.get_by_role("button")
    expect(buttons).to_have_count(3)
    for i, source in enumerate((2, 0, 1)):
        expect(buttons.nth(i)).to_have_accessible_name(lessons[source])
    expect(buttons.first).to_have_attribute("aria-pressed", "true")
    assert not embeds
    watch = member.get_by_role("button", name="לצפייה בשיעור", exact=True)
    expect(watch).to_be_enabled()
    watch.click()
    expect(member.locator("iframe").content_frame.get_by_text(PLAYER_NOTE)).to_be_visible()
    for index, source in enumerate((2, 0, 1)):
        buttons.nth(index).click()
        expect(member).to_have_url(path)
        expect(member.locator("iframe")).to_have_count(1)
        expect(member.locator("iframe")).to_have_attribute("src", re.compile(r"/embed/" + VIDEO_IDS[source] + r"(?:[?]|$)"))
        rtl_mobile(member)
    shot(member, "video-learner-reordered-360.png")
    guest = scenario(True)
    guest.goto(path)
    expect(guest).to_have_url(re.compile(r"/login(?:\?|$)"))
    expect(guest.get_by_text(title, exact=True)).to_have_count(0)
    unrelated = scenario(True)
    login_learner(unrelated, base, outsider)
    expect(unrelated.get_by_text(title, exact=True)).to_have_count(0)
    for address in (path, path + "/" + str(ids[-1])):
        unrelated.goto(address)
        expect(unrelated.get_by_role("heading", name="העמוד אינו זמין")).to_be_visible()
        payload = unrelated.content()
        assert not any(lesson in payload for lesson in lessons)
        assert not any(identifier in payload for identifier in VIDEO_IDS)
    unrelated.goto(base + "/learn")
    unrelated.get_by_role("link", name=f"כניסה לקורס: {second_title}", exact=True).click()
    expect(unrelated).to_have_url(other_path)
    rtl_mobile(unrelated)
    other_buttons = unrelated.get_by_role("list", name="שיעורי הווידאו").get_by_role("button")
    expect(other_buttons).to_have_count(2)
    for i, name in enumerate(second_lessons):
        expect(other_buttons.nth(i)).to_have_accessible_name(name)
    expect(other_buttons.first).to_have_attribute("aria-pressed", "true")
    shot(unrelated, "video-second-course-360.png")
    print("PASS separate users and course URLs, unaffected course 2 order, cross-course denial and 360px learner view; one route for all mock players", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base")
    parser.add_argument("--confirm-disposable-test-db", action="store_true", required=True)
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}", args.base), args.base
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("PROOF_BROWSER"), args=["--no-proxy-server"])
        try:
            run(browser, args.base, args.screenshots)
        finally:
            browser.close()
