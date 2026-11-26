"""Exact b3d theme preference/contrast validation on disposable loopback."""
import os
import re
from playwright.sync_api import expect, sync_playwright
from qa_http import Client

BASE=os.environ["PROOF_BASE_URL"]
assert re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}",BASE)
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
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ["COURSE_CHROMIUM"],args=["--no-proxy-server"])
    seed=Client(BASE)
    password=os.environ["PROOF_ADMIN_PASSWORD"]
    seed.json("/api/users/first-register",{"email":"theme-admin@example.invalid","password":password})
    seed.login("theme-admin@example.invalid",password)
    seed.signup("theme-member@example.invalid",password)
    for width in (360,1280):
        ctx=browser.new_context(viewport={"width":width,"height":900},color_scheme="dark",service_workers="block")
        ctx.route("**/*",lambda route: route.continue_() if route.request.url.startswith(BASE+"/") else route.abort())
        assert ctx.request.post(BASE+"/api/users/login",data={"email":"theme-member@example.invalid","password":password}).ok
        page=ctx.new_page()
        def layout():
            expect(page.locator("html")).to_have_attribute("dir","rtl")
            assert page.evaluate("document.documentElement.scrollWidth")<=width+1
        def route(path):
            page.goto(BASE+path,timeout=55000)
            layout()
        route("/learn")
        picker=page.get_by_role("combobox",name="ערכת צבעים")
        expect(picker).to_be_enabled()
        page.keyboard.press("Tab")
        expect(page.get_by_role("link",name="דילוג לתוכן")).to_be_focused()
        page.keyboard.press("Tab")
        page.keyboard.press("Tab")
        expect(picker).to_be_focused()
        expect(picker).to_have_value("system")
        expect(page.locator("[data-dark]").first).to_be_attached()
        page.keyboard.press("ArrowDown")
        expect(picker).to_have_value("light")
        expect(page.locator("[data-light]").first).to_be_attached()
        page.get_by_role("link",name="כניסה לדוגמת דממה חיה").click()
        expect(page).to_have_url(BASE+"/learn/preview")
        layout()
        expect(picker).to_have_value("light")
        button=page.get_by_role("link",name="לסקירת הקורס")
        assert contrast(button)>=4.5
        button.click()
        expect(page).to_have_url(BASE+"/learn/preview/dmama-haya")
        layout()
        assert contrast(page.get_by_role("heading",level=1))>=4.5
        expect(picker).to_be_enabled(timeout=20000)
        expect(picker).to_have_value("light")
        picker.focus()
        expect(picker).to_be_focused()
        page.keyboard.press("ArrowDown")
        expect(picker).to_have_value("dark")
        page.reload()
        layout()
        expect(picker).to_be_enabled(timeout=20000)
        expect(picker).to_have_value("dark")
        expect(page.locator("[data-dark]").first).to_be_attached()
        assert contrast(page.get_by_role("heading",level=1))>=4.5
        assert contrast(page.get_by_role("link",name="להתחלת שיעור הדוגמה"))>=4.5
        route("/learn")
        expect(picker).to_have_value("dark")
        assert contrast(page.get_by_role("heading",level=1))>=4.5
        print(f"PASS {width}px RTL, keyboard, both palettes and persisted preference",flush=True)
        ctx.close()
    browser.close()
