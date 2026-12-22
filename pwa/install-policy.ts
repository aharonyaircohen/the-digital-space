/** Availability only; no auth/session or persistent browser state belongs here. */
export function allowsPwa(pathname: string) {
  return !pathname.startsWith('/admin') && !pathname.startsWith('/_staging-gate')
}

export function isIosSafari(userAgent: string, platform: string, maxTouchPoints: number) {
  const ios = /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
  return ios && /Version\/[\d.]+.*Safari\//.test(userAgent)
    && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|GSA|FBAN|FBAV|Instagram|Line\//i.test(userAgent)
}

export function isStandalone(displayMode: boolean, navigatorStandalone?: boolean) {
  return displayMode || navigatorStandalone === true
}
