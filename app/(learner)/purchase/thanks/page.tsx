import type { Metadata } from 'next'
import Button from '@mui/material/Button'
import { googleConfig } from '../../../../auth/google-config'
import { PageHeading, PortalFrame } from '../../_components/portal-frame'

export const metadata: Metadata = {title:'תודה על התשלום'}

export default function PurchaseThanks() {
  return <PortalFrame>
    <PageHeading title="התשלום התקבל" subtitle="היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם בתשלום."/>
    {googleConfig() ? <form method="post" action="/auth/google/attempt">
      <Button variant="contained" type="submit">כניסה עם Google</Button>
    </form> : <Button href="/login">לעמוד הכניסה</Button>}
  </PortalFrame>
}
