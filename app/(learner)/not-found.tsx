import Button from '@mui/material/Button'
import NextLink from 'next/link'
import { PageHeading, PortalFrame } from './_components/portal-frame'

export default function NotFound() {
  return <PortalFrame>
    <PageHeading title="העמוד אינו זמין" subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן." />
    <Button component={NextLink} href="/learn" variant="outlined" sx={{ minHeight: 44 }}>לקורסים שלי</Button>
  </PortalFrame>
}
