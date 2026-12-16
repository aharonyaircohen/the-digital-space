'use strict'

// Keep screenshots read-only while allowing the site's existing photo host.
function permittedCaptureRequest(request, origin) {
  const url = new URL(request.url())
  if (!['GET', 'HEAD'].includes(request.method())) return false
  if (url.origin === origin) return !/^\/learn\/(?:17530|17532)(?:\/|$)/u.test(url.pathname)
  return url.origin === 'https://images.unsplash.com' && request.resourceType() === 'image'
}

async function waitForHeaderReady(page, timeout = 15000) {
  await page.evaluate(async timeout => {
    let timer
    try {
      await Promise.race([(async () => {
        await document.fonts.ready
        const logo = document.querySelector('#learner-brand img')
        if (!logo) throw new Error('header-logo-missing')
        await logo.decode()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })(), new Promise((_, reject) => {timer = setTimeout(() => reject(new Error('header-readiness-timeout')), timeout)})])
    } finally {clearTimeout(timer)}
  }, timeout)
}

// Scroll first: decoding a lazy image before it intersects can wait indefinitely.
async function waitForCaptureReady(page, timeout = 15000) {
  await waitForHeaderReady(page)
  return page.evaluate(async timeout => {
    const position = {x: scrollX, y: scrollY}
    let timer
    const ready = async () => {
      try {
        const height = document.documentElement.scrollHeight
        for (let y = 0; y < height; y += Math.max(1, innerHeight * 0.8)) {
          scrollTo(0, y)
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        }
        await Promise.all([...document.images].map(image => image.decode()))
        if ([...document.images].some(image => !image.complete || image.naturalWidth === 0)) throw new Error('capture-image-not-loaded')
        return [...document.images].map(image => ({src: image.currentSrc || image.src, naturalWidth: image.naturalWidth, complete: image.complete}))
      } finally { scrollTo(position.x, position.y) }
    }
    try {
      return await Promise.race([ready(), new Promise((_, reject) => {timer = setTimeout(() => reject(new Error('capture-readiness-timeout')), timeout)})])
    } finally { clearTimeout(timer); scrollTo(position.x, position.y) }
  }, timeout)
}

module.exports = {permittedCaptureRequest, waitForHeaderReady, waitForCaptureReady}
