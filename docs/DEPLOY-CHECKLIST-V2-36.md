# Abatement Link v2.36 — one-release deployment guide

**Status: NOT DEPLOYED · Release candidate for owner review**

This extends `docs/DEPLOY-CHECKLIST-V2-35.md`; it does not replace its security, database, or end-to-end tests. v2.36 adds no new SQL patch. Do not use GitHub `main` v2.26 as a base and do not apply patches to production without database backup and a migration plan.

## Before pushing

1. Save the previous working GitHub `main` commit SHA and verify Netlify deploy branch is `main`. Disable branch preview deploys if concerned about deploy quotas.
2. Back up Supabase database and separately download important Storage files. Run the included **read-only** `database/v2-35-read-only-schema-preflight.sql` in the SQL Editor. Inspect whether v2.28–v2.35 tables, functions, triggers and policies already exist. Do not rerun non-idempotent older SQL blindly.
3. Upload the *complete contents* of the v2.36 ZIP to a new `release/v2.36` branch, preserving hidden `.github`, `.npmrc`, `.nvmrc` and relative paths. Do **not** upload the ZIP file as the repository source; extract it first. Do not commit `.env` or credentials.
4. Confirm the included GitHub Actions release workflow shows green for Node 22: `npm install`, `npm run preflight`, `npm test`, `npm run build`. **A passing unit test suite without Vite build is not a deploy gate.**
5. Review Netlify environment variables server-side, including service role, ingest, encryption, mail and push credentials. In particular, `DEVICE_LOGIN_RATE_KEY` and `INTEGRATION_ENCRYPTION_KEY` each require 64 hex characters. Never prefix secrets with `VITE_`.

## Safe rollout configuration

Keep all active schedulers and emails disabled until tested:

```
REPORT_SCHEDULER_ENABLED=false
INSPECTION_SCHEDULER_ENABLED=false
ALARM_ESCALATION_SCHEDULER_ENABLED=false
ALARM_EMAIL_ENABLED=false
REPORT_EMAIL_DRY_RUN=true
```

`ENABLE_LEGACY_DEVICE_INGEST` should remain false unless existing physical devices must explicitly use the legacy shared-secret path and a strong `DEVICE_INGEST_SECRET` has been configured. Never open unauthenticated device ingestion just to make experimental firmware work.

## Production SQL and deployment sequence

1. Only after backup and schema inspection, apply *only missing* SQL patches **v2.28, 29, 30, 31, 32, 33, 34, 35** in ascending order; see the v2.35 checklist and README for earlier prerequisites. The v2.35 patch changes map RLS, so test access with authorized and unauthorized accounts.
2. Merge the green `release/v2.36` branch into `main` once. Verify the real Netlify build, published routes and functions. Keep previous commit SHA for rollback.
3. Verify login, device registration, map create/save/reload, project and facility creation, report preview/PDF/CSV, inspection approvals, document permissions, incidents, escalation, ERP and scoped access with a nonmember account. Test schedulers and real notifications only with explicit opt-in.
4. For the experimental PPM4 firmware, do a controlled test in which it sends its real login and interval to the configured destination. Use offline sanitized request/response metadata to compare with server behavior. Verify physical HIGH, LOW and OK alarms and no simulator false positives. The owner-only v2.36 panel intentionally shows physical evidence as pending until we have trusted source identification; don't read 'last seen' as device proof.
5. Record outcome of each test and keep disabled/roll back any feature that does not meet its gate. Production frontend rollback does not revert SQL schema or RLS policy changes; prepare database recovery separately.

## Specific version boundary

This release candidate contains a complete cumulative frontend/backend source ZIP at v2.36, but **the database is unchanged from v2.35**. The included v2.28 source patch incorporates the corrected CROSS JOIN syntax used during the successful Supabase recovery. It replaces the faulty original v2.28 file for future installations. No new v2.36 schema patch is required; do not rerun existing migrations. No background work, deployment, or live credential tests were performed when packaging this candidate.
