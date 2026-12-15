import Typography from '@mui/material/Typography'
import { PageHeading, PortalFrame } from '../_components/portal-frame'

export const metadata = { title: 'מים' }

export default function Page() {
  return <PortalFrame publicPreview><PageHeading title="מים" /><Typography>בקרוב</Typography></PortalFrame>
}
