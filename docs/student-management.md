# Student management

Open **ניהול לומדים וייבוא CSV** from Payload’s Users list to search by name or email, filter by course and mailing consent, and export the filtered results. The CSV export includes a UTF-8 BOM for Excel. Manage enrollments from either the learner’s record or the course’s record.

## CSV import

1. Download the template. Save the file as UTF-8, with or without a BOM. Use one header row and up to 5,000 data rows or 2 MB.
2. Upload the file and map `name`, `email`, `phone`, `marketingConsent`, `courses`, and `smooveId`. Name and email are required. Separate course IDs or slugs with semicolons, for example `12; introductory-course`. Assign optional unique slugs on course records.
3. Preview the file. The preview reports creations, updates, new enrollments and row errors. Fix invalid rows before confirming. Confirmation revalidates the file and saves it in a single transaction.
4. Blank optional values preserve existing phone, consent and Smoove information. Use `true`, `false`, `כן`, or `לא` to change consent. Reimporting a file adds only missing enrollments. Remove enrollments explicitly from a record.

Imported learners sign in with their invited Google account. Import creates no native password. Administrators can still work with existing native passwords for testing in local and staging.

## Deployment

Apply the migrations before updating the application. Learners with a missing name get their email as a fallback and can be renamed in Payload. The migration enforces uniqueness after trimming and case-folding email. Resolve existing normalized duplicates before rerunning if the unique index fails. Disabling a learner deletes Google sessions inside the database transaction. Production password recovery remains available for active admin accounts.
