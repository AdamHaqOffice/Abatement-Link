# Abatement Link v2.34 — single future deployment checklist (DO NOT RUN YET)

User has elected to keep using a single test/live environment because this is not yet customer-facing. These instructions do **not** create a staging environment.

## Before you deploy

- Preserve a backup/export of the current GitHub branch and Supabase database. Even a one-user project can lose seeded monitoring/history data when migrations are wrong.
- Confirm which migrations already ran on this Supabase. Do not re-run a non-idempotent migration blindly. In particular, previous floorplan RLS repairs may differ from the bundled original patches.
- Store Netlify environment variables privately; none of the `SUPABASE_SERVICE_ROLE_KEY`, `DEVICE_INGEST_SECRET`, `DEVICE_LOGIN_RATE_KEY`, `INTEGRATION_ENCRYPTION_KEY`, `SENDGRID_API_KEY`, or per-device tokens should enter frontend environment variables or public source.

## SQL order — apply only the unapplied patches

1. `database/abatement-link-v2-28-alarm-escalation-patch.sql`
2. `database/abatement-link-v2-29-erp-integrations.sql`
3. `database/abatement-link-v2-30-device-auth.sql`
4. `database/abatement-link-v2-31-physical-login.sql`
5. `database/abatement-link-v2-32-expansion-foundation.sql`
6. `database/abatement-link-v2-33-project-operations.sql`
7. `database/abatement-link-v2-34-excursion-incidents.sql`

If production still needs v2.21–v2.27 infrastructure fixes, address those first. **Do not substitute the v2.34 schema for missing earlier tables.** All SQL patches are supplied in the full project zip. v2.32–v2.34 have not been tested against your Supabase schema.

## Netlify build (one deployment after database is ready)

- Upload the **full cumulative project** to the GitHub repository root, preserving all relative paths, or apply only files that differ from your actual deployed baseline.
- Confirm `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`.
- ERP requires `INTEGRATION_ENCRYPTION_KEY` (32 random bytes encoded as 64 hex digits).
- Device login requires `DEVICE_LOGIN_RATE_KEY` (32 random bytes encoded as 64 hex digits).
- Keep `ENABLE_LEGACY_DEVICE_INGEST` consistent with firmware. Do not enable it without a long shared `DEVICE_INGEST_SECRET` if still needed.
- Set `REPORT_SCHEDULER_ENABLED=false`, `INSPECTION_SCHEDULER_ENABLED=false`, `REPORT_EMAIL_DRY_RUN=true` for first verification.
- Set SendGrid sender/API only when ready to verify actual scheduled reporting.
- Netlify build command: `npm run build`; publish `dist`.
- Check the full Netlify function build for `pdfkit`, `@supabase/supabase-js`, `web-push` and `undici`.

## Acceptance path after the future deployment

1. Sign in with the existing test account; verify the current Devices, Map, Ingest, Notifications, Escalation and ERP pages still function.
2. Create one project/facility/phase with a registered monitor, one inspection template and a completed signed inspection.
3. Upload a private document; download it; upload a revised version; try opening it from an unrelated account (must fail).
4. Create a second user and grant project-only viewer access. Ensure unrelated company projects and devices remain inaccessible.
5. Generate a PDF and CSV for a real historical range with missing data and a historical threshold change.
6. Enable the optional project excursion rule for controlled test data; validate duplicate suppression and manual incident resolution.
7. Attempt closeout with an unfinished inspection / open incident (must fail), resolve them, then archive. Verify records remain accessible.
8. Only then test recurring schedules and SendGrid delivery; do not enable automation while debugging.
9. Continue firmware compatibility testing only after Bridgera's expected login response and upload authentication are confirmed.

## Next architecture milestones (not implemented)

- Database-side historical rollups and resumable report jobs for reliable 25+ monitor multi-day reports.
- Full-scale project archive exports and retention settings.
- Contractor access with an explicit enterprise permission matrix.
- Workflows for certified electronic signatures, formal approvals and mobile offline inspections.
- Licensing/billing, white-label domains, customer-facing multi-tenant enterprise packaging.
