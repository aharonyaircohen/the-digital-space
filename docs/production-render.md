# Deploy the production service on Render

**Warning. The live `tdspace` web service is PRODUCTION.** Never sync the staging Blueprint (`staging/render.tdspace.yaml` on `tdspace-preview`) into this Render workspace until its service is renamed, for example to `tdspace-staging`. Only sync the production Blueprint after confirming that `tdspace` is the production service.

Render and other platform request logs can contain the Grow webhook URL token. Treat access to those logs like access to a password.

1. In Cloudflare R2, create a private production bucket. Leave public development URLs and custom public domains disabled. Create an R2 API token with **Object Read & Write** restricted to that bucket, and record the account ID, bucket name, access key ID, and secret access key. Uploads and downloads pass through same-origin Payload routes, so the bucket needs no browser CORS policy.
2. After the production PR lands on `main`, create a Render Blueprint for this repository and set its Blueprint path to `render.production.yaml`. The production Blueprint uses the live resource names `tdspace` (Starter web), `tdspace-db` (Basic-256mb PostgreSQL), `tdspace-outbox`, and `tdspace-postgres-backup`. Review the sync against those resources before applying it. Keep the existing free staging Blueprint on its own path and verify the selected Render workspace before syncing.
3. Set `PAYLOAD_SECRET` to a new random value of at least 32 characters and set `SERVER_URL` to the production HTTPS origin, such as the Render service URL or a configured custom domain. Render supplies `DATABASE_URL` from `tdspace-db` and `PORT` from the web runtime. Set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` using the private bucket credentials. The Blueprint sets Node 24 and `APP_ENV=production`. See [the environment example](../.env.example) for all variables.
4. Deploy `main` manually. Render runs a locked npm install and build, runs `npm run migrate` in the pre-deploy phase, and starts the app only after migrations succeed. Verify `GET /api/health` returns 200. This checks PostgreSQL connectivity and returns 503 if the database cannot answer.
5. Open the deployed service's Render shell and run the one-time admin bootstrap. Supply a unique email and a strong password when prompted. The command requires a migrated database with an empty users table and refuses a repeat run without changing existing users.

   ```bash
   (
     read -r -p 'Admin email: ' ADMIN_EMAIL
     read -r -s -p 'Admin password: ' ADMIN_PASSWORD
     printf '\n'
     export ADMIN_EMAIL ADMIN_PASSWORD
     npm run create-admin
   )
   ```

6. Sign in at `/admin/login` using native Payload credentials. Verify the production service uses the intended origin and migrations, and verify an uploaded PDF downloads only through the authorized app path. Confirm synthetic preview endpoints return 404. Set up and verify learner sign-in with Google for the production and staging origins. [Google setup](google-learner-auth.md)

Open operational questions include the canonical domain, email delivery for password resets, and media backup and restore policy.

## Move existing disk media before cutover

Keep the old deployment and its disk or a backup available. Pause upload edits and deletions during the copy. From a checkout of the R2 version that can reach the existing database and source directory, set the destination bucket credentials and `PAYLOAD_MEDIA_DIR` to the old upload directory. Set the app environment and other config for that database. Run:

```bash
npm run media:migrate-to-r2
```

The command follows media rows in PostgreSQL, preserves object names and content types, and never modifies local files or database rows. It conditionally creates missing objects, verifies existing bytes when the local source is available, and exits on a missing source and object or a mismatch. Rerun while the source remains available to verify the copy. Then deploy the R2 version, test enrolled and denied downloads, and retire the old disk only after confirming the backup and cutover.
