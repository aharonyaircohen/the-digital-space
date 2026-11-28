#!/usr/bin/env python3
"""Playwright side of the isolated loopback learner-form hydration regression."""
import os
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = f"http://127.0.0.1:{int(sys.argv[1])}"
browser_path = os.environ.get("COURSE_CHROMIUM")
browser_args = ["--no-sandbox"] if os.environ.get("COURSE_CHROMIUM_NO_SANDBOX") == "1" else []

with sync_playwright() as playwright:
    launch = {"headless": True, "args": browser_args}
    if browser_path:
        launch["executable_path"] = browser_path
    browser = playwright.chromium.launch(**launch)
    for name, using_js, dpr in (("standard", True, 1), ("high-dpr", True, 2), ("no-js", False, 1)):
        context = browser.new_context(
            java_script_enabled=using_js, viewport={"width": 360, "height": 800}, device_scale_factor=dpr,
        )
        try:
            context.route(
                "**/*",
                lambda route: route.continue_()
                if urlsplit(route.request.url).netloc == urlsplit(base).netloc
                else route.abort(),
            )
            page = context.new_page()
            posts = []
            page.on("request", lambda req: posts.append(req.url) if req.method == "POST" else None)
            login_page = f"{base}/login?case={name}"
            page.goto(login_page, wait_until="commit")
            if using_js:
                assert page.evaluate("window.devicePixelRatio") == dpr
            email = page.get_by_role("textbox", name="כתובת אימייל")
            password = page.get_by_label("סיסמה")
            email.fill("synthetic-browser@example.invalid")
            password.fill("not-a-real-password")
            waiting = page.get_by_role("button", name="מכינים את הכניסה…")
            expect(waiting).to_be_disabled()
            bounds = waiting.bounding_box()
            assert bounds is not None
            page.mouse.click(bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)
            password.press("Enter")
            expect(page).to_have_url(login_page)
            assert not posts, "Pre-hydration click or Enter submitted a request"
            if not using_js:
                assert "כדי להתחבר יש להפעיל JavaScript בדפדפן." in page.locator("noscript").text_content()
                continue
            assert page.request.post(f"{base}/__test/release-hydration?case={name}").status == 204
            button = page.get_by_role("button", name="כניסה לאזור הלימוד")
            expect(button).to_be_enabled(timeout=10_000)
            expect(email).to_have_value("synthetic-browser@example.invalid")
            expect(password).to_have_value("not-a-real-password")
            button.click()
            expect(page).to_have_url(f"{base}/learn/42")
            expect(page.get_by_role("heading", name="Mock learning destination")).to_be_visible()
            assert posts == [f"{base}/api/users/login"], posts
        finally:
            context.close()
    context = browser.new_context(viewport={"width": 360, "height": 800}, device_scale_factor=2)
    try:
        context.route(
            "**/*",
            lambda route: route.continue_()
            if urlsplit(route.request.url).netloc == urlsplit(base).netloc
            else route.abort(),
        )
        page = context.new_page()
        posts = []
        page.on("request", lambda req: posts.append(req.url) if req.method == "POST" else None)
        learn_page = f"{base}/learn/42?case=logout"
        page.goto(learn_page, wait_until="commit")
        logout = page.get_by_role("button", name="יציאה", exact=True)
        expect(logout).to_be_disabled()
        bounds = logout.bounding_box()
        assert bounds is not None
        page.mouse.click(bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)
        expect(page).to_have_url(learn_page)
        assert not posts, "Pre-hydration logout sent a network request"
        assert page.request.post(f"{base}/__test/release-hydration?case=logout").status == 204
        expect(logout).to_be_enabled(timeout=10_000)
        logout.click()
        expect(page).to_have_url(f"{base}/login")
        expect(page.get_by_role("heading", name="Mock signed-out destination")).to_be_visible()
        assert posts == [f"{base}/auth/google/logout", f"{base}/api/users/logout"], posts
    finally:
        context.close()
    browser.close()

print("PASS Chromium 360px DPR 1/2 and JS-disabled: no early POST, typed values retained, one JSON submit per hydrated case, outbound logout only after hydration")
