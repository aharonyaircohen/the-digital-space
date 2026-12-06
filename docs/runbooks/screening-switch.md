# נוהל מתג השאלון (Screening) של «מסע בנשימה»

ברירת המחדל היא OFF: `SCREENING_ENABLED` לא מוגדר, או כל ערך שאינו `true`. בייצור נשאר OFF ואין להציג טקסט שאלון עד שאהרון יאשר נוסח שנבדק על ידי עורך דין ורופא.

## הפעלה וכיבוי

1. בשירות הווב (WEB) ב-Render הוסיפו `SCREENING_ENABLED=true` ואת `SCREENING_CONFIG_JSON` (JSON מלא, לא עטוף במרכאות נוספות).
2. בצעו **deploy** של השירות — לא restart בלבד — כדי לרענן גם את דף הנחיתה הסטטי/ISR.
3. כיבוי: הגדירו `SCREENING_ENABLED=false` (או הסירו את המשתנה) ובצעו deploy. אין צורך לשנות את הקונפיג.
4. אין להדביק סודות, טוקנים או ערכים אמיתיים למסמך או לריפו.

## קונפיגורציה

הקונפיג נבדק בקפדנות: בדיוק שישה מפתחות, 1–30 שאלות ומזהים ייחודיים. גרסה עד 128 תווים; פתיחה וכותרת/גוף עצירה עד 4,000; שאלה עד 2,000; מזהה עד 64 תווים, מתחיל באות לטינית או קו תחתון וממשיך באותיות לטיניות, ספרות, מקף או קו תחתון. JSON עד 128KiB. כל שגיאה, קונפיג חסר או `PAYLOAD_SECRET` חסר = fail closed (השאלון לא זמין, עם כתובת הקשר). אין ברירת מחדל לנוסח.

דוגמה סינתטית בלבד (draft, לא להעתיק לייצור):

```json
{"version":"synthetic-test-v1","draft":true,"intro":"פתיחה סינתטית לבדיקה בלבד.","questions":[{"id":"q1","text":"שאלת בדיקה 1"},{"id":"q2","text":"שאלת בדיקה 2"},{"id":"q3","text":"שאלת בדיקה 3"}],"stopTitle":"כותרת עצירה סינתטית","stopBody":"גוף עצירה סינתטי לבדיקה בלבד."}
```

## זרימה ואבטחה

- ללא pass תקף: 303 חזרה לשאלון. סגירת ההרשמה (`REGISTRATION_OPEN=false`) גוברת על השאלון.
- ה-pass תקף 2 שעות: חתום, HttpOnly, SameSite=Lax, path=/courses/masa-banishima, Secure בייצור, גרסה נוכחית, ונבדק מול שורת passed שמורה.
- **בכל שינוי נוסח או שאלה חייבים לשנות `version`.** טופס ישן לא יקבל outcome, ו-pass מהגרסה הקודמת מפסיק להיות תקף.
- גוף הבקשה מוגבל ל-64KiB. מגבילי הקצב הקיימים דורשים IP/אימייל ולכן אינם מתאימים לשאלון; לא הוספה תשתית מגביל חדשה.

## פרטיות

ברשומות השאלון נשמר רק outcome, wordingVersion, slug, timestamps ו-course אופציונלי, לצד מזהה הרשומה. רשומת passed מקושרת ל-consent כשנשמר אישור; stopped נשמר ללא קישור. אין תשובות, IP, User-Agent או אימייל ברשומת השאלון. שדות האישור הקיימים נשארים ללא שינוי.

## מיגרציה

המיגרציה `20261206_090000_course_screenings` מוסיפה `course_screenings` ו-enum לתוצאה, `course_consents.screening_id` עם FK nullable ואינדקס, וקשר/אינדקס ב-`payload_locked_documents_rels`. ה-down מסיר את התוספות בלבד. rollback נבדק מקומית ב-PostgreSQL 16 וב-PGlite; לא הורץ מול staging/production. **migration included — R2 backup before merge**

## סקירת מעקפים

landing/consent/coupon/course API (כולל projection) מוגנים. welcome/login/WhatsApp, interest records, emails learnURLs, admin reports/overview/CSV/unpaid consents/Grow admin אינם מוסרים checkout handoff.
