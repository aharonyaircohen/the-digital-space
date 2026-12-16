import type {Metadata} from 'next'
import type { ReactNode } from 'react'
import type { ServerFunctionClient } from 'payload'
import config from '@payload-config'
import '@payloadcms/next/css'
import './admin/admin-color-tokens.css'
import './admin/admin-accessibility.css'
import { handleServerFunctions, RootLayout } from '@payloadcms/next/layouts'
import { importMap } from './admin/importMap'

export const metadata: Metadata = {other: {'build-sha': process.env.NEXT_PUBLIC_BUILD_SHA || ''}}

const serverFunction: ServerFunctionClient = async (args) => {
  'use server'
  return handleServerFunctions({...args, config, importMap})
}

export default function Layout({children}: {children: ReactNode}) {
  return RootLayout({children, config, importMap, serverFunction})
}
