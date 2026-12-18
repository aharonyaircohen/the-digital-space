# צ׳קליסט לפני השקת פיילוט

1. **חשבונות וסביבות**. הקצו בעלים והתראות לחשבונות Render, Google Cloud, Cloudflare, Brevo ו-Sentry. בסביבת הבדיקה הגדירו `APP_ENV=staging`. בסביבת היעד הגדירו `APP_ENV=production`. הפרידו מסדי נתונים, דליים, מפתחות וחשבונות בין הסביבות. שמרו סודות בכספת ובמשתני השירות, לפי `.env.example`.
2. **Render והקמה ראשונית**. הגדירו `DATABASE_URL`, `PAYLOAD_SECRET` ו-`SERVER_URL` לכתובת ה-HTTPS הקבועה. לפני המיגרציה ודאו שאין מזהי Smoove קיימים כפולים. כפילות עוצרת את המיגרציה עד לתיקון הרשומות. המתינו להשלמת המיגרציות ולהחזרת 200 מ-`/api/health`. במסד הייצור הריק הפעילו פעם אחת `npm run create-admin` עם `ADMIN_EMAIL` ו-`ADMIN_PASSWORD`, ואז הסירו את משתני האתחול. בדקו כניסה לחשבון מנהל. את חשבונות הבדיקה של staging מנהלים בנפרד.
3. **כניסת Google**. הגדירו OAuth Web Client עם `GOOGLE_CLIENT_ID` ו-`GOOGLE_CLIENT_SECRET`. הוסיפו את `SERVER_URL/auth/google/callback` ככתובת החזרה בכל סביבה בנפרד. הקימו רשומת לומד עם האימייל המדויק של חשבון Google מאומת ובדקו כניסה בפועל מחשבון בדיקה מורשה.
4. **R2 וגיבויים**. צרו דלי מדיה פרטי והגדירו `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` ו-`R2_SECRET_ACCESS_KEY`. בדקו PDF כלומד רשום ובחלון ללא התחברות. הגדירו דלי גיבוי נפרד עם `BACKUP_R2_*`, הגדירו את משימת הגיבוי, אמתו גרסת PostgreSQL ובצעו שחזור בדיקה לפי [משתני הגיבוי](operations.md#database-backup) ו[משתני השחזור](operations.md#restore-drill-and-recovery) האופציונליים בנוהל התפעול. בדקו גם את חלון ה-PITR ב-Render ואת העתקת קבצי המדיה.
5. **Brevo ו-webhook**. אם נדרשת קליטת הרשמה מתשלום או מטופס, הגדירו `WEBHOOK_SECRET` ותאמו חתימה עם השולח. הפעילו את Brevo רק אחרי הגדרת מאפייני אנשי הקשר ורשימות נפרדות לתפעול ולשיווק. הגדירו `BREVO_SYNC_ENABLED`, `BREVO_API_KEY` ו-`BREVO_EVENT_LISTS` במשימת המסירה. בדקו שלומד ללא הסכמה לא מצורף לרשימת שיווק. [מדריך החיבורים](integrations.md)
6. **ניטור**. הגדירו `SENTRY_DSN` לפני בניית שירות הווב, כדי שהדיווח יהיה זמין גם בדפדפן, והוסיפו נמעני התראות. הגדירו ניטור חיצוני ל-`/api/health`, ולבדיקה המעמיקה השתמשו ב-`HEALTH_TOKEN` של 32 תווים לפחות בכותרת Bearer. בדקו שההתראות מגיעות לצוות. [נוהל התפעול](operations.md)
7. **ייבוא והקצאת קורסים**. ייצאו מ-Smoove קובץ CSV עם מזהה איש קשר, אימייל ושם פרטי. פתחו ניהול לומדים, העלו את הקובץ, אשרו שהמערכת זיהתה את התבנית ומפו רק את הרשימות הרצויות ל-slug של קורס קיים. בדקו את התצוגה המקדימה לפני האישור. למי שטרם שויך לקורס, הקצו הרשמה ידנית.
8. **תרגול ב-staging**. הריצו `npm run pilot:seed` עם הגדרות staging. אם המסד מכיל רשומות שאינן חלק מהפיילוט, ודאו שזה המסד המיועד והגדירו `PILOT_SEED_CONFIRM` לשם המדויק של מסד הנתונים המחובר, ללא רווחים לפני השם או אחריו. הפקודה יוצרת קורס וסקר לדוגמה, שני שיעורים, PDF פרטי ושני לומדים סינתטיים ב-`example.invalid`. כתובות אלה אינן חשבונות Google. לבדיקת כניסה בפועל השתמשו בחשבון הבדיקה שהוגדר בשלב 3. הריצו `PILOT_BASE_URL=https://<staging-host> PILOT_WEBHOOK_EXPECT=enabled npm run pilot:smoke` כשה-webhook מוגדר, או הציבו `disabled` כשהוא כבוי. הבדיקה בודקת את דף הכניסה, מצב השירות, חסימת PDF ובקשה לא חתומה בלבד. אם שיניתם את נתיב הקובץ, הגדירו `PILOT_MEDIA_PATH` לפי התוצאה של ה-seed.
9. **אישור יציאה לפיילוט**. בדקו חשבון מנהל וחשבון לומד רשום, כניסה וקבלת סקר, פתיחת שיעור ו-PDF, השלמת קורס וסקר סיום, דוח מנהל, ותור מסירה ללא שגיאות לא פתורות. תעדו מי אחראי לטפל בהתראות ולבצע שחזור.

## Immutable fixture media

`pilot:seed` returns the stored `mediaPath`; always pass that value as
`PILOT_MEDIA_PATH` when running `pilot:smoke`. New uploads have UUID-prefixed
filenames, while existing legacy fixture keys remain reusable. Both pilot and
synthetic-course seeders retain the media ID/key on repeat runs. Existing disk
and R2 bytes must match the synthetic fixture; a mismatch, ambiguous identity,
archived record or unlisted record stops the seed without replacing that object.
