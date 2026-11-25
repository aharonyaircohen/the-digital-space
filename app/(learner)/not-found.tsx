import Link from '@mui/material/Link'
import { PageHeading, PortalFrame } from './_components/portal-frame'

export default function NotFound() {
  return <PortalFrame>
    <PageHeading eyebrow="אזור לימוד" title="העמוד אינו זמין" subtitle="הקורס או השיעור לא נמצאו, או שאין לך גישה אליהם." />
    <Link href="/learn">חזרה לקורסים שלי</Link>
  </PortalFrame>
}
