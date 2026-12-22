/** Admin presentation of shared diagnostics. Never pass authored content here. */
const messages: ReadonlyArray<readonly [string, string]> = [
  ["ערך לא מזוהה בעמודת סטטוס, חסימה או הסרה גרם לביטול הסכמה לדיוור.", "An unrecognized status, suppression or unsubscribe value disabled marketing consent."],
  ["מזהה Smoove קיים אינו ניתן להחלפה בייבוא זה.", "An existing Smoove ID cannot be replaced by this import."],
  ["כל שדה חייב להיות ממופה לעמודה נפרדת בקובץ.", "Map each field to a separate column."],
  ["האימייל ומזהה Smoove משויכים לרשומות שונות.", "The email and Smoove ID match different accounts."],
  ["סטטוס חסימה או הסרה מבטל הסכמה לדיוור.", "Suppression or unsubscribe status overrides marketing consent."],
  ["יש לייצא בקידוד UTF-8 או Windows-1255.", "Export in UTF-8 or Windows-1255."],
  ["לא נמצאו כותרות ייצוא Smoove מזוהות.", "No recognized Smoove export headers found."],
  ["אפשר לייבא עד 5,000 שורות בקובץ אחד.", "Import up to 5,000 rows per file."],
  ["מספר העמודות בשורה אינו תואם לכותרת.", "The row column count does not match the header."],
  ["יש למפות כל תגית לקורס קיים פעם אחת.", "Map each tag to an existing course once."],
  ["אימייל או מזהה Smoove כפולים בקובץ.", "Duplicate email or Smoove ID in the file."],
  ["מזהה Smoove מופיע ביותר מחשבון אחד.", "More than one account has this Smoove ID."],
  ["נדרשת שורת כותרות עם 2–100 עמודות.", "A header row with 2–100 columns is required."],
  ["רשימות ללא מיפוי לא יוסיפו הרשמה.", "Unmapped lists do not add enrollments."],
  ["מזהה Smoove כבר משויך לחשבון אחר.", "The Smoove ID is already linked to another account."],
  ["יש למפות את עמודות השם והאימייל.", "Map the name and email columns."],
  ["יש להזין שם באורך 1–120 תווים.", "Enter a name of 1–120 characters."],
  ["ערך ההסכמה לדיוור אינו תקין.", "Invalid marketing consent value."],
  ["חסר מזהה איש קשר של Smoove.", "Missing Smoove contact ID."],
  ["ערך הסכמה לדיוור אינו תקין.", "Invalid marketing consent value."],
  ["מספר הטלפון נשמר ללא המרה: ", "Phone number preserved without conversion: "],
  ["האימייל משויך לחשבון ניהול.", "The email belongs to an administrator account."],
  ["לאימייל יש יותר מחשבון אחד.", "More than one account has this email."],
  ["כתובת האימייל אינה תקינה.", "Enter a valid email address."],
  ["מיפוי הרשימות אינו תקין.", "Invalid list mapping."],
  ["מזהה חיצוני אינו תקין.", "Invalid external ID."],
  ["מספר הטלפון ארוך מדי.", "The phone number is too long."],
  ["מקור הלומד אינו תקין.", "Invalid learner source."],
  ["מזהי קורס לא מוכרים: ", "Unknown course IDs: "],
  ["מזהה קורס אינו תקין.", "Invalid course ID."],
  ["קובץ UTF-8 לא תקין.", "Invalid UTF-8 file."],
  ["אימייל כפול בקובץ.", "Duplicate email in the file."],
  ["מבנה CSV לא תקין", "Invalid CSV structure"],
  ["קורס לא מוכר: ", "Unknown course: "],
  [" ליד שורה ", " near row "],
  ["נמצאה התאמה לפי מזהה Smoove לחשבון ", "Smoove ID matched account "],
  [". כתובת הכניסה נשארה כפי שהיא.", ". The login email stays unchanged."]
]

export function studentsAdminMessage(message: string): string {
  let result = message
  for (const [source, label] of messages) result = result.replaceAll(source, label)
  return result
}
