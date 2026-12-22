/** Admin presentation of shared diagnostics. Never pass authored content here. */
const messages: ReadonlyArray<readonly [string, string]> = [
  ["לא ברור אם המייל נשלח (תקלת תקשורת). בדקו את תיבת הדואר לפני שמנסים שוב.", "Delivery is unknown after a connection error. Check the inbox before retrying."],
  ["אפשר לשלוח עד 5 ניסיונות ב־10 דקות. נסו שוב בעוד כמה דקות.", "Send up to 5 test emails in 10 minutes. Try again in a few minutes."],
  ["שאלון הסיום אינו פעיל; המייל מוחזק עד להפעלתו.", "The closing survey is disabled; the email is held until it is enabled."],
  ["המועד המקומי אינו קיים אחרי המעבר לשעון קיץ.", "This local time does not exist after the daylight-saving transition."],
  ["סוף חלון השליחה צריך להיות אחרי מועד השליחה.", "The send window must end after the send time."],
  ["אין בקורס המקור תאריך לחישוב ההזזה.", "The source course has no date for calculating the shift."],
  ["יש בתוכן סימון [[...]] של פרט חסר.", "The content contains a [[...]] review marker for missing details."],
  ["כתובת הפורטל חסרה או אינה תקינה.", "The portal URL is missing or invalid."],
  ["הזזה בימים חייבת להיות מספר שלם.", "Shift by a whole number of days."],
  ["שליחת הניסיון אינה מוגדרת כרגע.", "Test sending is not configured."],
  ["לכפתור צריך גם טקסט וגם קישור.", "Provide both a label and a URL for the button."],
  ["השליחה נכשלה. אפשר לנסות שוב.", "Sending failed. Try again."],
  ["מועד ראשון חדש אינו תקין.", "Invalid new first send date."],
  ["קישור הכפתור אינו תקין.", "Invalid button URL."],
  ["מזהה הקורס אינו תקין.", "Invalid course ID."],
  ["אין הרשאה לפעולה זו.", "You do not have permission to perform this action."],
  ["הבקשה אינה תקינה.", "Invalid request."],
  ["אין תאריך להזזה.", "No date to shift."],
  ["שדות לא מוכרים: ", "Unknown variables: "],
  ["נשלח (סימולציה)", "Sent (simulation)"],
  ["חסרה שורת נושא.", "Enter a subject."],
  ["שם הקורס חסר.", "The course title is missing."],
  ["חסר תוכן.", "Enter email content."],
  ["לא נמצא.", "Not found."],
  ["נשלח", "Sent"]
]

export function emailsAdminMessage(message: string): string {
  let result = message
  for (const [source, label] of messages) result = result.replaceAll(source, label)
  return result
}
