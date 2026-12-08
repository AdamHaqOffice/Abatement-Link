# Abatement Link v2.35 — one-deployment release plan

**Status:** local release candidate; **not deployed or production-verified**. This replaces the v2.34 checklist and includes all v2.28–v2.35 source changes. Keep the existing site working until all gates pass.

## Why it is not yet production-verified

- No full Vite build was possible in the isolated workspace: npm registry DNS was unavailable. The included GitHub Actions release check runs the real build on a release branch before merging into your Netlify-connected `main` branch.
- v2.28–v2.35 SQL has never been run against your actual Supabase data. The read-only database preflight is not a substitute for a backup and a migration smoke test.
- Live email, push, document storage, signed URL, scheduled report, ERP, and physical PPM4 connections need end-to-end tests with actual credentials.
- Existing firmware's exact authentication/upload response contract is still not confirmed by Abatement Connect. `/qa/login` and `/prod/login` rewrites do not prove firmware compatibility.
- At scale, multi-facility monthly PDF/report generation may exceed Netlify execution limits; report statistics are streaming and paginated but the report worker is still a bounded serverless function.
- Enterprise white-label portals, billing, certified signatures, mobile offline inspections, advanced approvals and large asynchronous project exports are not finished. Do not advertise them as implemented.

## No separate environment required

You are currently the only user; this plan uses a **release branch for code verification**, then one Netlify `main` deployment. It does not create another Supabase project or Netlify site. A database backup remains essential.

### 1. Check current database status

1. Export/back up the current Supabase database and download important Storage files separately.
2. Run `database/v2-35-read-only-schema-preflight.sql` in Supabase SQL Editor and inspect `EXISTS / NOT FOUND`. This is read-only.
3. Decide which patches have already run by comparing `pg_policies`, `to_regclass` and any prior migration notes; do **not** blindly rerun already applied migrations. Several older migrations are not idempotent.
4. If earlier v2.21–v2.27 infrastructure has gaps, correct those first using the existing v2.26 map fix. Do not replace earlier schema with the v2.35 migration.

### 2. Run only missing SQL patches, in ascending order

- `database/abatement-link-v2-28-alarm-escalation-patch.sql`
- `database/abatement-link-v2-29-erp-integrations.sql`
- `database/abatement-link-v2-30-device-auth.sql`
- `database/abatement-link-v2-31-physical-login.sql`
- `database/abatement-link-v2-32-expansion-foundation.sql`
- `database/abatement-link-v2-33-project-operations.sql`
- `database/abatement-link-v2-34-excursion-incidents.sql`
- `database/abatement-link-v2-35-release-hardening.sql`

The v2.35 patch **removes the temporary authenticated-user-can-see-all-maps policies** introduced during early debugging. It restores project/company restrictions and allows authorized users to create their own maps; do a create/save/load test immediately after migration.

### 3. Set Netlify environment variables before deploy

Required current app: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`.

Device login: `DEVICE_LOGIN_RATE_KEY` (64 hex characters) and existing device ingest settings. Do not enable legacy ingest unless it is needed for your firmware test and `DEVICE_INGEST_SECRET` is set to a strong secret. ERP: `INTEGRATION_ENCRYPTION_KEY` (64 hex characters).

Email: `SENDGRID_API_KEY`, `REPORT_FROM_EMAIL`, optional `ALARM_FROM_EMAIL` (validated sender). Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and browser-side `VITE_VAPID_PUBLIC_KEY`.

Start safely with `REPORT_SCHEDULER_ENABLED=false`, `INSPECTION_SCHEDULER_ENABLED=false`, `ALARM_ESCALATION_SCHEDULER_ENABLED=false`, `ALARM_EMAIL_ENABLED=false`, `REPORT_EMAIL_DRY_RUN=true`. Enable scheduled functionality only after its end-to-end checks pass. Changing Netlify environment variables may require a new deployment/restart for functions to see them.

**Never put service role keys, ingest secrets, device login rate keys, SendGrid keys or encryption keys in any `VITE_` variable or GitHub file.**

### 4. Verify code on GitHub before spending a Netlify deploy

1. Create `release/v2.35` branch in GitHub (not `main`).
2. Upload the full cumulative project source to that branch, preserving paths.
3. The bundled `.github/workflows/verify-release.yml` will run `npm install`, `npm run preflight`, `npm test`, and **the actual `npm run build`**. Do not merge until all pass.
4. Confirm Netlify deploys only `main` (or otherwise disable automatic preview deployments if deploy usage is limited).
5. Merge the release branch once. Netlify will build the one cumulative deployment.

### 5. Acceptance tests with one user and the existing demo devices

1. Log in. Check Devices, Map, Ingest, escalation, ERP and Projects tabs for regressions.
2. Create new project/facility and a blank map, upload a floorplan, save markers, reload. Confirm another nonmember cannot read or change the map by direct API calls.
3. Register one PPM4 serial as Not Verified. With simulator data, test interval and HIGH/LOW/OK reading behavior. **Real hardware login remains separate until firmware authentication is confirmed.**
4. Create two projects. Assign one device to A and then B at different timestamps. Generate A's report and confirm it only includes A's assignment period.
5. Generate a 1-day PDF/CSV. Confirm pressure values, sensor labels, missing-time bars, limit changes and last-seen timestamps.
6. Save/edit an inspection template, create inspection, submit typed signature, reject unauthorized approval, approve as manager, amend without overwriting original.
7. Upload private document; download signed link; verify expiry. Create a nonmember test account to check denial.
8. Create incident and corrective action; enable automatic excursions on one test project and verify only one open incident, environmental clear does not close it.
9. Create report schedule with dry-run, inspect run history and timestamps. Then test one real SendGrid delivery with explicit opt-in.
10. Test one alarm with push and email; enable the separate escalation scheduler and confirm next levels advance with **no incoming device data**.
11. Test ERP Push to a safe controlled endpoint, then Pull scope, expiration and revocation.
12. Reopen/closeout project, export ZIP, confirm it preserves historical records.

### Rollback

Retain your previous GitHub commit and database export. Restoring the frontend alone will **not** remove additive tables, triggers or restrictive map policies. Plan SQL rollback separately and **never** drop monitoring/history tables as a shortcut.
