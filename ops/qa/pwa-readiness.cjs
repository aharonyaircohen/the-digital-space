'use strict'

// Delay installability evaluation until React has attached the prompt listener.
// This changes only test timing: Chromium must still emit its genuine event.
async function prepareInstallPrompt(context) {
  await context.addInitScript(() => {
    window.__realInstallEvent = false
    window.__pwaListenerReady = false
    window.addEventListener('beforeinstallprompt', () => {
      window.__realInstallEvent = true
      window.__realInstallEventAt = performance.now()
    })
    const original = window.addEventListener
    window.addEventListener = function(type, listener, options) {
      const result = original.call(this, type, listener, options)
      if (this === window && type === 'beforeinstallprompt' && listener) {
        window.__pwaListenerReady = true
        window.addEventListener = original
      }
      return result
    }
  })
  await context.route('**/manifest.webmanifest', async route => {
    await route.request().frame().page().waitForFunction(() => window.__pwaListenerReady === true)
    await route.continue()
  })
}

module.exports = {prepareInstallPrompt}
