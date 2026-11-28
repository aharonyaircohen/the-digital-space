"""Exercise existing session isolation for the synthetic owner-review path on loopback only."""
import os
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from qa_http import Client

base = os.environ['PROOF_BASE_URL']
pw = os.environ['PROOF_ADMIN_PASSWORD']
admin = Client(base)
admin.json('/api/users/first-register', {'email':'quiet-admin-fixture@example.invalid','password':pw})
admin.login('quiet-admin-fixture@example.invalid', pw)
admin.signup('quiet-learner-fixture@example.invalid', pw)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ['COURSE_CHROMIUM'],args=['--no-sandbox','--renderer-process-limit=1'])
    ctx=browser.new_context(viewport={'width':360,'height':820},service_workers='block')
    origin=urlsplit(base).netloc
    ctx.route('**/*',lambda r:r.continue_() if urlsplit(r.request.url).netloc==origin else r.abort())
    for route in ('/learn/preview','/learn/preview/dmama-haya'):
        guest=ctx.request.get(base+route,max_redirects=0)
        assert guest.status==307 and guest.headers['location']=='/login'
        assert 'דממה חיה' not in guest.text()
    page=ctx.new_page()
    page.goto(base+'/login')
    page.get_by_role('textbox',name='כתובת אימייל').fill('quiet-learner-fixture@example.invalid')
    page.locator('input[type=password]').fill(pw)
    page.locator('button[type=submit]').click()
    expect(page.get_by_role('heading',name='הקורסים שלי')).to_be_visible(timeout=35_000)
    page.get_by_role('link',name='תצוגת דוגמה: דממה חיה').click()
    expect(page.get_by_text('תצוגת דוגמה פרטית.',exact=False)).to_be_visible()
    page.get_by_role('link',name='להכיר את דממה חיה').click()
    expect(page.get_by_role('heading',name='דממה חיה',exact=True)).to_be_visible()
    assert urlsplit(page.url).path=='/learn/preview/dmama-haya'
    assert page.locator('iframe').count()==0
    expect(page.get_by_role('main').get_by_role('link',name='לקורסים שלי')).to_be_visible()
    page.get_by_role('main').get_by_role('link',name='לקורסים שלי').click()
    expect(page.get_by_role('heading',name='הקורסים שלי')).to_be_visible()
    foreign=ctx.request.get(base+'/learn/preview/dmama-haya',headers={'Host':'outside.invalid'},max_redirects=0)
    assert foreign.status==404 and 'דממה חיה' not in foreign.text()
    ctx.close()
    browser.close()
print('PASS existing learner sign-in grants sample-only review, guest redirects, foreign host denied')
