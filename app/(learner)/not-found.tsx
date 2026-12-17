import {NotFoundContent} from './_components/not-found-content'
import {PortalFrame} from './_components/portal-frame'

export default function NotFound() {
  return <PortalFrame centered wide>
    <NotFoundContent
      title="העמוד אינו זמין"
      subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן."
      href="/"
      label="לעמוד הבית"
    />
  </PortalFrame>
}
