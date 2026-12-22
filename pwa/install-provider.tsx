'use client'

import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from 'react'
import {usePathname} from 'next/navigation'
import {watchInstallBrowser, type InstallState} from './browser-lifecycle'
import {allowsPwa} from './install-policy'

const hidden: InstallState = {kind: 'hidden', busy: false}
const InstallContext = createContext<InstallState & {install: () => Promise<void>}>({...hidden, install: async () => {}})
export const useInstall = () => useContext(InstallContext)

export function InstallProvider({children}: {children: ReactNode}) {
  const pathname = usePathname() || '/'
  const allowed = allowsPwa(pathname)
  const [state, setState] = useState(hidden)
  const browser = useRef<ReturnType<typeof watchInstallBrowser> | null>(null)
  useEffect(() => {
    if (!allowed) return
    const controller = watchInstallBrowser(setState, '/')
    browser.current = controller
    return () => {controller.dispose(); browser.current = null}
  }, [allowed])
  return <InstallContext.Provider value={{...(allowed ? state : hidden), install: async () => {await browser.current?.install()}}}>
    {children}
  </InstallContext.Provider>
}
