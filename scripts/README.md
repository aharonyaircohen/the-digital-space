# Standalone nav-scroll check

`nav-scroll-check.mjs` verifies the landing-page sticky-header scroll behaviour with
Playwright, without adding Playwright to `package.json`. It runs at desktop
1280x800 and iPhone 13 390x844 (RTL), plus a reduced-motion pass. It checks that:

- `#top` is not the sticky `<header class="mast">` and sits at document y=0
- every header nav link lands with its section just below the sticky header (no double offset)
- the mobile nav stays visible and wrapped under the brand
- the header brand and the footer backtop reach `scrollY ~= 0` from the bottom,
  including when the hash is already `#top`
- arriving from another path with `#faq` or `#top` scrolls correctly

## Run

Install the browser once, then run the script with a local dev server or a live origin:

```sh
npm install -g playwright              # or: npm install --no-save playwright
npx playwright install chromium        # required browser

npm run dev                            # optional: serves 127.0.0.1:8866
NAV_SCROLL_BASE=http://127.0.0.1:8866 NODE_PATH="$(npm root -g)" node scripts/nav-scroll-check.mjs
```

`NAV_SCROLL_BASE` defaults to `http://127.0.0.1:8866`. `NODE_PATH` is only needed
when Playwright is installed globally; a local install resolves without it. The
origin must be reachable and the landing path is appended as
`/courses/masa-banishima`.
