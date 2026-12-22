import type {Metadata, Viewport} from 'next'

// Fixed launch paint intentionally matches the canonical --night in both themes.
export const pwaMetadata: Metadata = {
  manifest: '/manifest.webmanifest',
  appleWebApp: {capable: true, title: 'המרחב הדיגיטלי', statusBarStyle: 'default'},
  icons: {apple: [{url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png'}]},
}
export const pwaViewport: Viewport = {themeColor: '#090c1c'}
