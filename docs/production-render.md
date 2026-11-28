# Deploy the production service on Render

1. After the production PR lands on `main`, create a Render Blueprint for this repository and set its Blueprint path to `render.production.yaml`. Review the paid Starter web service, Basic-256mb PostgreSQL database and 1 GB disk. Use new production resources and keep the free tdspace Blueprint on its existing path.
2. Set `PAYLOAD_SECRET` to a new random value of at least 32 characters and set `SERVER_URL` to the production HTTPS origin, such as the Render service URL or a configured custom domain. Render supplies `DATABASE_URL` from the new database and `PORT` from the web runtime. The Blueprint sets Node 24, `APP_ENV=production`, and `PAYLOAD_MEDIA_DIR=/var/data/media` on the mounted disk. See [the environment example](../.env.example) for all variables.
3. Deploy `main` manually. Render runs a locked npm install and build, runs `npm run migrate` in the pre-deploy phase, and starts the app only after migrations succeed. Verify `GET /api/health` returns 200. This checks PostgreSQL connectivity and returns 503 if the database cannot answer.
4. Open the deployed service's Render shell and run the one-time admin bootstrap. Supply a unique email and a strong password when prompted. The command requires a migrated database with an empty users table and refuses a repeat run without changing existing users.

   ```bash
   (
     read -r -p 'Admin email: ' ADMIN_EMAIL
     read -r -s -p 'Admin password: ' ADMIN_PASSWORD
     printf '\n'
     export ADMIN_EMAIL ADMIN_PASSWORD
     npm run create-admin
   )
   ```

5. Sign in at `/admin/login` using native Payload credentials. Verify the production service uses the intended origin, migrations, and disk. Confirm the synthetic preview and Google login endpoints return 404.

Open operational questions include the canonical domain, email delivery for password resets, and media backup and restore policy. The attached disk limits the service to one instance. Multi-instance deployments would require shared media storage.
