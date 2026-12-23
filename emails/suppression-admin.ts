import {APIError} from 'payload'

const messages: Record<string, string> = {
  'כתובת המייל אינה תקינה.': 'Enter a valid email address.',
  'יש לבחור סיבת חסימה תקינה.': 'Select a valid suppression reason.',
  'הבקשה אינה תקינה.': 'Invalid request.',
  'הכתובת כבר ברשימת החסימה.': 'This address is already suppressed.',
  'לא נמצאה חסימה פעילה לכתובת זו.': 'No active suppression was found for this address.',
  'יש לאשר במפורש הסרת חסימה שהתווספה בעקבות תלונת ספאם.': 'Explicitly confirm clearing a suppression added after a spam complaint.',
}

/** Translate only known diagnostics from the shared suppression operations. */
export async function suppressionAdminOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {return await operation()} catch (error) {
    if (error instanceof APIError && messages[error.message]) {
      error.message = messages[error.message]
    }
    throw error
  }
}
