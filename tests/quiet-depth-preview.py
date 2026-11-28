"""Local browser proof for synthetic public preview. No identity, private content, or external network."""
import os
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.environ['PROOF_BASE_URL']
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ['COURSE_CHROMIUM'], args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width':360,'height':850}, color_scheme='dark', service_workers='block')
    seen=[]
    def route_request(route):
        seen.append(route.request.url)
        return route.continue_() if urlsplit(route.request.url).netloc == urlsplit(base).netloc else route.abort()
    ctx.route('**/*', route_request)
    page = ctx.new_page()
    page.set_default_timeout(20_000)
    page.goto(base + '/')
    expect(page.get_by_role('heading', name='לפנות מקום לשקט', exact=True)).to_be_visible()
    expect(page.locator('html')).to_have_attribute('dir','rtl')
    select = page.get_by_role('combobox', name='ערכת צבעים')
    expect(select).to_have_value('system')
    expect(page.locator('html')).to_have_attribute('data-dark','')
    assert page.evaluate('document.documentElement.scrollWidth') == 360
    expect(select).to_be_enabled()
    select.select_option('light')
    expect(page.locator('html')).to_have_attribute('data-light','')
    page.get_by_role('link', name='להכיר את דממה חיה').click()
    expect(page.get_by_role('heading', name='דממה חיה', exact=True)).to_be_visible()
    assert urlsplit(page.url).path == '/courses/dmama-haya'
    expect(page.locator('html')).to_have_attribute('data-light','')
    assert page.locator('iframe').count() == 0
    assert page.evaluate('document.documentElement.scrollWidth') == 360
    expect(select).to_be_enabled()
    page.get_by_role('link', name='המרחב הדיגיטלי').focus()
    page.keyboard.press('Tab')
    page.keyboard.press('Tab')
    expect(select).to_be_focused()
    select.select_option('dark')
    expect(page.locator('html')).to_have_attribute('data-dark','')
    page.reload()
    expect(select).to_have_value('dark')
    expect(page.locator('html')).to_have_attribute('data-dark','')
    page.get_by_role('link', name='כניסה ללומדים').click()
    expect(page.get_by_role('heading', name='כניסה ללימוד', exact=True)).to_be_visible()
    assert urlsplit(page.url).query == 'next=%2Flearn'
    expect(page.locator('html')).to_have_attribute('data-dark','')
    page.goto(base+'/learn')
    expect(page.get_by_role('heading', name='כניסה ללימוד', exact=True)).to_be_visible()
    assert urlsplit(page.url).path == '/login'
    assert all(urlsplit(x).netloc == urlsplit(base).netloc for x in seen)
    other = ctx.request.get(base+'/courses/dmama-haya', headers={'Host':'outside.invalid'},max_redirects=0)
    assert other.status == 404 and 'לפנות מקום לשקט' not in other.text()
    ctx.close()
    browser.close()
print('PASS synthetic home → overview → login, existing guest protection, system/light/dark keyboard and persistence, non-loopback 404')
