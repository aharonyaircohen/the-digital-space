import {allowsPwa, isIosSafari, isStandalone} from './install-policy.ts'

export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>
}
export type InstallState = {kind: 'hidden' | 'prompt' | 'ios'; busy: boolean}
const hidden: InstallState = {kind: 'hidden', busy: false}

/** One owner for deferred events, browser listeners and worker update checks. */
export function watchInstallBrowser(onChange: (state: InstallState) => void, pathname: string) {
  if (!allowsPwa(pathname)) return {install: async () => {}, dispose: () => {}}
  const media = window.matchMedia('(display-mode: standalone)')
  const nav = navigator as Navigator & {standalone?: boolean}
  let deferred: InstallPromptEvent | undefined
  let installed = false
  let busy = false
  let disposed = false
  const standalone = () => installed || isStandalone(media.matches, nav.standalone)
  const publish = () => {
    if (!disposed) onChange(standalone() ? hidden : {
      kind: deferred ? 'prompt' : isIosSafari(nav.userAgent, nav.platform, nav.maxTouchPoints) ? 'ios' : 'hidden', busy,
    })
  }
  const before = (event: Event) => {
    event.preventDefault()
    if (standalone()) return
    deferred = event as InstallPromptEvent
    publish()
  }
  const complete = () => { installed = true; deferred = undefined; publish() }
  const mode = () => { if (standalone()) deferred = undefined; publish() }
  window.addEventListener('beforeinstallprompt', before)
  window.addEventListener('appinstalled', complete)
  media.addEventListener('change', mode)
  publish()

  let registration: ServiceWorkerRegistration | undefined
  let lastUpdate = 0
  const update = () => {
    if (disposed || !registration || document.visibilityState !== 'visible' || Date.now() - lastUpdate < 60_000) return
    lastUpdate = Date.now()
    void registration.update().catch(() => {})
  }
  const visibility = () => update()
  if (window.isSecureContext && 'serviceWorker' in nav) {
    document.addEventListener('visibilitychange', visibility)
    void nav.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'}).then(value => {
      if (disposed) return
      registration = value
      update()
    }).catch(() => {})
  }
  return {
    async install() {
      if (!deferred || busy || standalone() || disposed) return
      const event = deferred
      deferred = undefined
      busy = true
      publish()
      try {
        // prompt() must run before the first await: this call originates in a click.
        await event.prompt()
        const choice = await event.userChoice
        if (choice.outcome === 'accepted') installed = true
      } catch { /* Installation is optional; browser rejection is nonfatal. */ }
      finally { busy = false; publish() }
    },
    dispose() {
      disposed = true
      deferred = undefined
      window.removeEventListener('beforeinstallprompt', before)
      window.removeEventListener('appinstalled', complete)
      media.removeEventListener('change', mode)
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
