"""Local synthetic learner focus, rendered contrast and reflow; no external media."""
import os
import sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from qa_browser import login_learner
from qa_video_browser import fixture, TITLES

base = sys.argv[1]
origin = urlsplit(base).netloc
assert origin.startswith("127.0.0.1:")
assert "--confirm-disposable-test-db" in sys.argv
accounts, course_id, _, _ = fixture(base)
course = f"{base}/learn/{course_id}"

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["COURSE_CHROMIUM"], args=["--no-sandbox"])
    for mode in ("light", "dark"):
        ctx = browser.new_context(viewport={"width": 360, "height": 820}, color_scheme=mode)
        external = []
        def loopback(route):
            if urlsplit(route.request.url).netloc == origin:
                route.continue_()
            else:
                external.append(route.request.url)
                route.abort()
        ctx.route("**/*", loopback)
        page = ctx.new_page()
        login_learner(page, base, accounts[0])
        page.goto(course, wait_until="domcontentloaded", timeout=90000)
        page.keyboard.press("Tab")
        skip = page.get_by_role("link", name="דילוג לתוכן")
        expect(skip).to_be_focused()
        skip.press("Enter")
        expect(page.locator("#learner-main")).to_be_focused()

        nav = page.get_by_role("list", name="שיעורי הווידאו")
        expect(nav.get_by_role("button", name=TITLES[0], exact=True)).to_be_enabled()
        summary = page.locator("summary").filter(has_text="תפריט ניווט")
        summary.focus()
        summary.press("Enter")
        expect(summary.locator("..")).to_have_attribute("open", "")
        inner = summary.locator("..").get_by_role("link", name="הקורסים שלי")
        inner.focus()
        inner.press("Escape")
        expect(summary).to_be_focused()
        expect(summary.locator("..")).not_to_have_attribute("open", "")

        next_lesson = nav.get_by_role("button", name=TITLES[1], exact=True)
        next_lesson.focus()
        next_lesson.press("Enter")
        heading = page.get_by_role("heading", name=TITLES[1], exact=True)
        expect(heading).to_be_focused()
        assert 0 <= heading.bounding_box()["y"] < 820
        nav.get_by_role("button", name=TITLES[0], exact=True).focus()
        page.keyboard.press("Tab")
        expect(next_lesson).to_be_focused()
        expect(next_lesson).to_have_attribute("aria-pressed", "true")
        keyboard_ring = next_lesson.evaluate("""el => ({
          focusVisible: el.matches(':focus-visible'), outline: getComputedStyle(el).outlineStyle,
          outlineWidth: getComputedStyle(el).outlineWidth, outlineColor: getComputedStyle(el).outlineColor,
          background: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow,
        })""")
        assert keyboard_ring["focusVisible"], keyboard_ring
        expected_ring = {"light": "rgb(147, 101, 19)", "dark": "rgb(239, 197, 115)"}[mode]
        assert keyboard_ring["outline"] == "solid" and keyboard_ring["outlineWidth"] == "3px", keyboard_ring
        assert keyboard_ring["outlineColor"] == expected_ring, keyboard_ring
        print(f"PASS {mode}: selected lesson has explicit keyboard focus outline", flush=True)

        sample = page.locator("#learner-main").evaluate("""el => {
          const get = (n, key) => getComputedStyle(n)[key].match(/[0-9.]+/g)?.map(Number);
          const bg = get(document.body, 'backgroundColor');
          const rgb = get(el, 'color');
          const f = n => n/255 <= .04045 ? n/255/12.92 : ((n/255 + .055)/1.055)**2.4;
          const l = v => f(v[0])*.2126+f(v[1])*.7152+f(v[2])*.0722;
          return (Math.max(l(rgb),l(bg)) + .05)/(Math.min(l(rgb),l(bg)) + .05);
        }""")
        assert sample >= 4.5, (mode, sample)
        for width in (360, 1280):
            page.set_viewport_size({"width": width, "height": 820})
            page.add_style_tag(content="html { zoom: 2 !important }")
            overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            print(f"OBS {mode} CSS200 reflow at {width}: horizontal overrun {overflow}px", flush=True)
            page.add_style_tag(content="html { zoom: 1 !important }")
        expect(page.locator("iframe")).to_have_count(0)
        assert not external
        print(f"PASS {mode}: focus/scroll path, rendered text {sample:.2f}:1, CSS 200 percent observations (not native zoom)", flush=True)
        ctx.close()
    browser.close()
