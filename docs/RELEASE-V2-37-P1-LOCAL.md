# Abatement Link v2.37.0 — Devices workspace and P1 safety candidate (LOCAL ONLY)

**Release state:** A local development candidate, **not pushed to GitHub, not deployed to Netlify, and not applied to Supabase**. Do not copy this directly over the live site without reviewing the migration and completing a staging run.

## What changes

### Devices: one workspace, three views
- **List:** dense technical table; first click selects and opens a quick preview, second click on the selected row opens the device detail. Keyboard Enter and Space activate rows. Displays serial, model, active project, status, pressure, timestamp and alarm count.
- **Grid:** original device cards; cards with active alarms have a clearly visible full red border.
- **Map:** original map editor embedded inside Devices, with project/device filtering, click-and-drag background pan, mouse-wheel zoom, reset view, removable markers. Former `/map?plan=...` URLs redirect to `/devices?view=map&plan=...`.
- Choose projects from a dropdown common to all three modes. Retired devices are hidden by default with a Show retired control. Register Device is collapsed so dense lists remain prominent.
- **New map:** creates an independent personal map unless the user explicitly chooses the selected company/project scope. This avoids accidental project-scope RLS failures, but company/project RLS still applies to intentionally scoped maps.

### P1 — backend/data integrity/permissions
- Signed-in data subscriptions unmount/remount when the account ID changes, preventing previous user's React data being displayed in a new account session.
- No browser action can permanently delete a registered device. **Retirement** replaces deletion and preserves readings, alarms, and assignments. Retired registrations cannot issue new ingest keys and cannot block replacement registrations by serial. `claim-device` uses a transactional transfer RPC that retires the old registration and revokes its keys without reassigning readings. Requires new SQL migration; existing verified physical login flow is adjusted to ignore retired device registrations.
- Adds read-only, authorization-checked project-monitoring previews for project collaborators; every latest reading is restricted to its device assignment window. Does not broadly grant access to the original device history.
- Adds a stable event hash and database uniqueness to avoid duplicate stored readings/alarms on firmware upload retries. Naive timestamps are labeled `unspecified_timezone_assumed_utc` (a provisional parsing assumption; physical firmware timezone remains unverified).
- Ingest simulator is now **preview-only by default**. The server blocks traffic explicitly marked as simulation unless `ALLOW_SIMULATOR_PRODUCTION_WRITES=true` is deliberately configured in an **isolated staging** site.
- Notification delivery now includes the signed-in account's own email when they explicitly enable email (assuming the email provider is configured), excludes revoked users when resolving an alarm, and verifies eligibility before applying saved notification subscriptions. UI text clarifies that non-owner team members opt in.
- Prevents bypassing official project closeout/reopen by changing `projects.status` directly. Existing audited `reopen_project_closeout` function stays authoritative.
- The original project overview's 400-loaded-readings summary is explicitly labeled a sample, not an authoritative report. Project requirements editing is displayed only to project managers.

## Mandatory staging deployment order (not executed)

1. Back up Supabase and record its migration baseline. Test this candidate in a separate staging site/database first.
2. Review then run **only** `database/abatement-link-v2-37-p1-safety.sql` once, in the staging DB after the existing v2.28–v2.35 migrations. **Do not reapply previous migrations.** Verify `devices.retired_at`, `device_readings.source_event_key`, the device delete guard, and `complete_safe_device_transfer`.
3. Configure staging Netlify with valid Supabase keys. Keep alarm/report schedulers and outbound email disabled during the initial tests.
4. Run `npm install`, `npm run preflight`, `npm test`, `npm run build`. A **real production Vite build has not been confirmed locally** because the package registry was unreachable during work.
5. Test signed-in views on desktop, phone, and tablet. Confirm independent personal map creation and deliberate company/project map creation, image uploads, device removal and mapping persistence under RLS.
6. Test with at least three user roles (owner, organization member, project-only collaborator) and a fully unrelated outsider: project-scoped previews must not leak cross-project readings.
7. Test a synthetic duplicate firmware request with valid staging credentials: only one reading/alarm should be saved. Test historical data preservation when an active registration is retired or taken over. **Never use production records for these destructive-path tests.**
8. Verify device timestamp semantics against actual PPM4/RPM firmware before treating timestamps as final. Project closeout/reopen and report boundaries must be verified with realistic dates.
9. Only after approval, prepare a separate reviewed GitHub PR and production change window. **No release action is authorized by this package.**

## Technical verification completed locally

- `npm run preflight`: pass, 0 source issues.
- `npm test`: **80 passed, 3 skipped, 0 failed** (83 tests total), including 11 new P1 regression tests.
- React `.jsx` / JavaScript syntax parsed with TypeScript transpilation: 0 syntax errors (10 source modules).
- Netlify top-level JavaScript functions pass `node --check`.
- **Not completed**: full Vite build (dependencies unavailable offline), PostgreSQL SQL migration execution, browser interaction, Netlify deployment, live Supabase permission tests, or real firmware communication.

## Known scope limits / follow-ups

- Notification subscriptions and L1–L5 management UX are still the prior design; a complete Notifications page redesign is P2, not included here. Outbound email remains disabled unless intentionally configured.
- Organization, Location and Project restructuring, sample project/location seeding, and Ingest ↔ Integrations Test Bench are not in this P1 release.
- `device_readings` is now immutable in its device identity, but other historical tables and any legal/admin retention workflow need a separately designed deletion policy.
- Event retries can still update `devices.latest_metrics` and `last_seen_at` (the event rows and alarm workflow are deduplicated); firmware-reported timestamps with no timezone are provisionally interpreted as UTC and clearly flagged.
- The read-only project preview is capped at 50 assignments and is not a replacement for full, paginated historical reports.
- The database migration's SQL remains untested against a live PostgreSQL instance; staging validation is mandatory.
