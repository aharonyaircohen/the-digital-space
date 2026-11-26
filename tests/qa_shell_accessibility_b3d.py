"""Focused #8 real browser measurements: shell and course navigation; not a screen-reader audit."""
import os
import re
from datetime import datetime, timezone
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright
from qa_http import Client

BASE = os.environ["PROOF_BASE_URL"]
APP = "b3d41f887224e0f51c3d847e9387134c2a9f1718"
assert re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", BASE)

def contrast(node):
    return node.evaluate(r"""node => {
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      const rgba=(color) => {ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]}
      const overlay=(top,base)=>top.slice(0,3).map((c,i)=>c*top[3]/255+base[i]*(1-top[3]/255))
      const chain=[]; for(let x=node;x;x=x.parentElement)chain.push(rgba(getComputedStyle(x).backgroundColor))
      let bg=[255,255,255]
      for(const layer of chain.reverse())bg=overlay(layer,bg)
      const fg=overlay(rgba(getComputedStyle(node).color),bg)
      const lum=(c)=>c.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
      const a=lum(bg),b=lum(fg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
    }""")

def marker(phase):
    print(datetime.now(timezone.utc).isoformat(), "ACCESSIBILITY_BROWSER", phase, "app="+APP,
          "fixture="+os.environ["ACCESS_FIXTURE_SHA"], flush=True)

def target(node, name):
    expect(node).to_be_visible()
    size = node.bounding_box()
    assert size and size["width"] >= 44 and size["height"] >= 44, (name, size)
    print(f"TARGET {name}: {size['width']:.1f} × {size['height']:.1f}", flush=True)

def contrast_gate(node, name, minimum):
    actual = contrast(node)
    assert actual >= minimum, (name, actual)
    print(f"CONTRAST {name}: {actual:.2f}", flush=True)

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.environ["COURSE_CHROMIUM"], args=["--no-proxy-server"])
    cli = Client(BASE)
    pwd = "Tmp-"+uuid4().hex
    cli.json("/api/users/first-register", {"email":"a8-admin@example.invalid","password":pwd})
    admin = browser.new_context()
    assert admin.request.post(BASE+"/api/users/login",data={"email":"a8-admin@example.invalid","password":pwd}).ok
    def create(path,data):
        res=admin.request.post(BASE+path,data=data)
        assert res.status == 201, res.status
        return res.json()["doc"]
    member=create("/api/users",{"email":"a8-member@example.invalid","password":pwd,"role":"learner"})
    course=create("/api/courses",{"title":"Synthetic Accessibility Course","format":"video","state":"draft"})
    for i in range(1,3):
        create("/api/lessons",{"title":f"Synthetic Browser Lesson {i}","course":course["id"],
            "position":i*10,"youtubeUrl":f"https://youtu.be/Aa00000000{i}"})
    assert admin.request.patch(f"{BASE}/api/courses/{course['id']}",data={"state":"published"}).ok
    create("/api/enrollments",{"course":course["id"],"user":member["id"]})
    admin.close()
    marker("START")
    try:
        for width in (320,360,1280):
            ctx = browser.new_context(viewport={"width":width,"height":850}, service_workers="block")
            ctx.route("**/*",lambda route: route.continue_() if route.request.url.startswith(BASE+"/") else route.abort())
            assert ctx.request.post(BASE+"/api/users/login",data={"email":member["email"],"password":pwd}).ok
            page=ctx.new_page()
            for theme in ("light","dark"):
                page.goto(BASE+"/learn",timeout=55000)
                picker=page.get_by_role("combobox",name="ערכת צבעים")
                expect(picker).to_be_enabled(timeout=20000)
                picker.select_option(theme)
                expect(page.locator(f"[data-{theme}]").first).to_be_attached()
                page.reload()
                expect(picker).to_have_value(theme)
                expect(page.locator("html")).to_have_attribute("dir","rtl")
                assert page.evaluate("document.documentElement.scrollWidth") <= width+1
                print(f"MEASURE {width}px {theme}",flush=True)
                target(picker,"color picker")
                contrast_gate(picker,"color picker text",4.5)
                page.keyboard.press("Tab")
                skip=page.get_by_role("link",name="דילוג לתוכן")
                expect(skip).to_be_focused()
                page.keyboard.press("Tab")
                expect(page.get_by_role("link",name=re.compile("המרחב הדיגיטלי")).first).to_be_focused()
                page.keyboard.press("Tab")
                expect(picker).to_be_focused()
                if width < 600:
                    trigger=page.get_by_role("button",name="תפריט ניווט")
                    expect(trigger).to_be_enabled()
                    page.keyboard.press("Tab")
                    expect(trigger).to_be_focused()
                    target(trigger,"site navigation trigger")
                    trigger.press("Enter")
                    menu=page.get_by_role("dialog",name="ניווט ראשי")
                    close=menu.get_by_role("button",name="סגירת תפריט")
                    library=menu.get_by_role("link",name="הקורסים שלי")
                    expect(close).to_be_focused()
                    target(close,"site navigation close")
                    target(library,"menu courses")
                    contrast_gate(close,"site navigation close text",4.5)
                    close.press("Tab")
                    expect(library).to_be_focused()
                    library.press("Escape")
                    expect(menu).to_have_count(0)
                    expect(trigger).to_be_focused()
                else:
                    desktop=page.get_by_role("navigation",name="ניווט ראשי")
                    library=desktop.get_by_role("link",name="הקורסים שלי")
                    page.keyboard.press("Tab")
                    expect(library).to_be_focused()
                    target(library,"desktop courses")
                    target(desktop.get_by_role("button",name="יציאה"),"desktop logout")
                page.goto(f"{BASE}/learn/{course['id']}",timeout=55000)
                assert page.evaluate("document.documentElement.scrollWidth") <= width+1
                if width < 600:
                    trigger=page.get_by_role("button",name="שיעורים",exact=True)
                    target(trigger,"lesson list trigger")
                    trigger.focus()
                    trigger.press("Enter")
                    lessons=page.get_by_role("dialog",name="שיעורי הווידאו")
                    close=lessons.get_by_role("button",name="סגירת שיעורים")
                    expect(close).to_be_focused()
                    target(close,"lesson list close")
                    close.press("Tab")
                    selected=lessons.locator('[aria-current="step"]')
                else:
                    selected=page.locator('[aria-current="step"]')
                    expect(selected).to_be_enabled(timeout=20000)
                    page.keyboard.press("Tab")
                    skip=page.get_by_role("link",name="דילוג לתוכן")
                    expect(skip).to_be_focused()
                    skip.press("Enter")
                    expect(page.locator("main#learner-main")).to_be_focused()
                    for _ in range(18):
                        page.keyboard.press("Tab")
                        if selected.evaluate("el => document.activeElement === el"):
                            break
                expect(selected).to_be_focused()
                target(selected,"current lesson")
                contrast_gate(selected,"current lesson text",4.5)
                assert selected.evaluate("el=>parseFloat(getComputedStyle(el).outlineWidth)") >= 2
                if width < 600:
                    selected.press("Escape")
                    expect(trigger).to_be_focused()
                assert page.locator("iframe").count() == 0
            ctx.close()
    except BaseException:
        marker("FAIL")
        raise
    else:
        marker("PASS")
    finally:
        browser.close()
