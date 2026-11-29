import { senderSettings } from '../../../../emails/config'
import { EmailPreview } from './email-preview'

// Server side: reads the sender settings from the server environment for the client preview.
export function EmailPreviewField() {
  return <EmailPreview sender={senderSettings()} />
}
