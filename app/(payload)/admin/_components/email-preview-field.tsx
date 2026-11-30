import { senderSettings } from '../../../../emails/config'
import { readTestSendConfig } from '../../../../emails/test-send'
import { EmailPreview } from './email-preview'

// Server side: reads the sender settings and test-send flag from the server environment for the client preview.
export function EmailPreviewField() {
  const testSend = readTestSendConfig()
  return <EmailPreview sender={senderSettings()} testSend={{enabled: testSend.enabled, extraRecipients: testSend.extraRecipients}} />
}
