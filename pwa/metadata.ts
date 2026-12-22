import type {Metadata, Viewport} from 'next'

// Fixed launch paint intentionally matches the canonical --night in both themes.
export const pwaMetadata: Metadata = {
  manifest: '/manifest.webmanifest',
  // Next 16 emits the standard mobile-web-app-capable from appleWebApp.
  // Older iOS Safari also needs its explicit, distinct compatibility tag.
  other: {'apple-mobile-web-app-capable': 'yes'},
  appleWebApp: {capable: true, title: 'המרחב הדיגיטלי', statusBarStyle: 'default'},
  icons: {apple: [{url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png'}]},
}
export const pwaViewport: Viewport = {themeColor: '#090c1c'}
