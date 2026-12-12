# נוהל מתג ההרשמה של «מסע בנשימה»

מתג אחד סוגר ופותח את כל מסלול ההרשמה הציבורי: כפתורי ״שמרו לי מקום״, המחיר לצידם, עמוד ההסכמה ושליחת טופס ההסכמה. אין שינוי מסד נתונים, מיגרציה, CMS, תאריכים או לוחות זמנים של מיילים.

## סגירה

1. בשירות הווב של הייצור, מזהה השירות `srv-dc5t55s9v7es73btkb3g`, הוסיפו או עדכנו את `REGISTRATION_OPEN=false` בהגדרות Render → Environment. אין לשנות שום משתנה או הגדרה אחרת ואין להדביק מפתח API או טוקן למסמך או לריפו.
2. **אחרי שמירת המשתנה בצעו deploy של שירות הווב — לא restart בלבד.** Render אינו מחיל שינוי ערך סביבה על תהליך שכבר רץ. בדשבורד, [הגדרת משתני סביבה ב-Render](https://render.com/docs/configure-environment-variables) מסבירה את ההבדל בין **Save and deploy** (שומר ומפעיל פריסה) לבין **Save only** (שומר בלי פריסה): בחרו Save and deploy, או שמרו ואז הפעילו deploy ידני. שימו לב: [Restart service ב-Render](https://render.com/docs/deploys#restarting-a-service) משתמש באותו Git commit ובאותה קונפיגורציה, ובמפורש אינו כולל שינויי משתני סביבה שנשמרו לאחרונה; לכן restart לבדו משאיר את הערך הישן ולא מחיל את `REGISTRATION_OPEN`.
3. לשינוי משתנה יחיד דרך ה-API:

   ```text
   PUT https://api.render.com/v1/services/srv-dc5t55s9v7es73btkb3g/env-vars/REGISTRATION_OPEN
   Content-Type: application/json

   {"value":"false"}
   ```

   ראו [Update env var](https://api-docs.render.com/reference/update-env-var). גם אחרי ה-PUT יש להפעיל deploy של השירות — לא restart בלבד — משום ש-restart משאיר את משתני הסביבה הישנים.

## מתי השינוי נראה

- **זמן ה-deploy של Render** קובע מתי התהליך החדש עולה עם הערך החדש.
- **דף הנחיתה** נשמר בקאש עם `revalidate = 300`, והערך נקרא בזמן בניית הדף ובכל רענון ISR. הזכאות לקאש היא 300 שניות, והרענון מונע על ידי בקשה (stale-while-revalidate). אין רענון בלי תנועה, ולכן אין הבטחה מוחלטת של 5 דקות. הבקשה הראשונה אחרי שפג התוקף עשויה עדיין לקבל את התגובה הישנה בזמן שהדף החדש נבנה ברקע; אפשר להפעיל בקשת חימום, להמתין ליצירה ואז לבקש שוב. [תיעוד ISR של Next.js](https://nextjs.org/docs/app/guides/incremental-static-regeneration)
- **עמוד ההסכמה ושליחת הטופס** קוראים את המשתנה בכל בקשה, ולכן אחרי שהתהליך החדש רץ הם משקפים את הערך החדש מיד.

הערך נסגר רק עבור `false`, `0`, `no`, `off` או `closed` (עם או בלי רווחים, בלי תלות באותיות גדולות). כל ערך אחר, כולל ריק או ערך לא מוכר, משאיר את ההרשמה פתוחה.

## אימות

בכובע הייצור, אחרי ה-deploy וההמתנה לרענון:

```bash
curl -fsS "$SERVER_URL/courses/masa-banishima" | grep -F 'ההרשמה למחזור הבא תיפתח בקרוב'
curl -sS -o /dev/null -D - -X POST "$SERVER_URL/courses/masa-banishima/consent/submit"
```

בדף הנחיתה אין כפתור ״שמרו לי מקום״ או מחיר, ואין קישור לעמוד ההסכמה; עמוד ההסכמה מציג הודעה ללא טופס. בבקשת ה-POST מצפים ל-`303` עם `Location: /courses/masa-banishima/consent` ו-`Cache-Control: no-store` — בלי רישום הסכמה, בלי קוד מלגה שנפדה ובלי קישור תשלום מ-Grow.

## פתיחה מחדש

הסירו את `REGISTRATION_OPEN` (ברירת המחדל היא פתוח) או הגדירו `REGISTRATION_OPEN=true`, ואז שוב בצעו deploy של שירות הווב (לא restart בלבד). ודאו שחזרו כפתורי ״שמרו לי מקום״ והמחיר, ושעמוד ההסכמה הציג את הטופס.

## מקורות

- [Render: Environment variables](https://render.com/docs/configure-environment-variables)
- [Render: Restarting a service (does not apply saved env changes)](https://render.com/docs/deploys#restarting-a-service)
- [Render API: Update env var](https://api-docs.render.com/reference/update-env-var)
- [Next.js: Incremental Static Regeneration](https://nextjs.org/docs/app/guides/incremental-static-regeneration)


## Google registration

When registration is open, a fresh verified Google identity creates an ordinary
learner account with no enrollments, password or marketing opt-in. Creation,
subject binding and session creation share one transaction and the student email
lock. Existing subject bindings and disabled/admin/ambiguous-email checks remain
authoritative. Closing registration prevents unknown-account creation; invited
or pre-created learners can still sign in.

Default Google login sends learners without active published-course access to
`/courses/masa-banishima/consent`; enrolled learners retain `/learn`. Protected
course links still require enrollment. The exact consent path is the only new
return destination. With Google configured, the open consent page sends signed-out
visitors through `/login` with that return target and prefills the authenticated
learner email afterward. Local/QA operation without Google keeps its existing form.
Screening, consent submission, Grow payment and coupon redemption keep their
existing authorization; login alone never grants course access or sends email.
