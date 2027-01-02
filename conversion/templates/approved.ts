/* Historical export name retained. Source: draft-2027-01-02.md; pending Business approval (tasks#149). */
export const approvedTemplates = [
  {
    "key": "Early Registration Open (48h priority window)",
    "subject": "ההרשמה ל-[שם הקורס] נפתחה",
    "body": "היי {{firstName}},\n\nביקשת לקבל עדכון כש-[שם הקורס] ייפתח - אז רציתי לעדכן שההרשמה פתוחה עכשיו.\n\nלפרטים המלאים ולהרשמה:\n[קישור להרשמה]\n\nאם יש שאלה לפני שנרשמים, אפשר פשוט להשיב למייל הזה.\n\nאהרון"
  },
  {
    "key": "Single Reminder Before Priority Window Closes",
    "subject": "תזכורת קצרה - ההרשמה ל-[שם הקורס] פתוחה",
    "body": "היי {{firstName}},\n\nתזכורת קצרה: ההרשמה ל-[שם הקורס] פתוחה.\n\nלפרטים ולהרשמה:\n[קישור להרשמה]\n\nאהרון"
  }
] as const
export const approvedGreeting = "היי,"
export const templateVersion = "2027-01-02:tasks149-draft"
export const sourceDigest = "b6a69dd9f660ba70024c80a70740aaa1d6113d53a226b238dbbdbed5d3ed3b77"
