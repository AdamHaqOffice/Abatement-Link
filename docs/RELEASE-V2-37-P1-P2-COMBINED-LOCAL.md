# Abatement Link v2.37 — Combined P1 + P2 release candidate

**Status: LOCAL ONLY. Not pushed, deployed, merged, or migrated.**

This is the cumulative candidate built on the existing v2.36.1 system. It contains *both* the P1 security/data-integrity work and the P2 user-journey redesign so they can be verified and ultimately released in **one user-authorized deployment**, not two separate live deploys.

## Customer journey being targeted

1. **Sign up / sign in:** Email/password authentication; confirmation and recovery; no company or project required for an individual monitor.
2. **Get started:** Empty-account dashboard guides user to register a device, optionally organize a project, then choose alerts.
3. **Register a device:** Serial registration and claim flow; never confuse registration with proof that a physical device is uploading. Detailed device page opens for connection instructions.
4. **Monitor:** Home shows equipment receiving data, active alarms, and devices with delayed uploads. Data connectivity is independent of measured alarm state. Status uses project sampling interval where available; it is not a physical firmware handshake.
5. **Devices:** Compact technical list (first click preview; second click open), existing grid (red border for alarm), and pan/zoom map. Shared project filter; map placements removable without deleting devices; personal map creation supported from Devices.
6. **Organize:** Projects are optional jobs; saved Locations are reusable. Existing Organizations handle people, shared equipment and access. The Project Hub contains Overview, Setup, Map, Inspections, Incidents, Reports, Documents, Team, Phases, Branding and Closeout.
7. **Notifications:** Follow a device or project; per-user alert preferences and explicit email opt-in. A project subscription applies to current device assignments only, checked against current owner/grant/accepted membership. Advanced L1–L5 is optional and only actually delivers via configured channels/workers.
8. **Compliance and evidence:** Project inspection/incidents, reporting and closeout remain on the original server-side reporting path; do not mistake the short dashboard reading cache for authoritative historical coverage.
9. **Integrations/testing:** Settings contains tools for locations, organization management, integrations and ingest diagnostics; simulator is preview-only by default and cannot masquerade as physical telemetry without explicit staging-only setup.

## Changes in P1 (retained)

- Device retirement / historical evidence preservation rather than destructive deletion.
- Database safety migration for device ownership, project-scoped preview, deduplication, and simulator safeguards.
- Session isolation, targeted notification revocation fixes, and project lifecycle constraints.
- Devices List/Grid/Map views, filters and map navigation.

## Changes in P2

- First-time onboarding and self-serve password recovery.
- Interval-sensitive connected/delayed/no-upload state with alarm state kept separate.
- Simplified top navigation; Organizations, Locations, Integrations and Ingest diagnostics under Settings.
- Single Project Hub instead of unrelated detail/workspace pages; reusable Location linked to projects.
- Central Notifications experience with per-device and per-project follow, browser-push readiness, notification attempt history, and repaired advanced escalation UI.
- Backend project subscriptions with explicit per-alarm recipient authorization and deduplication.
- An additive **P2 Supabase migration** for `project_notification_subscriptions` and self-service RLS.

## P2 migration and environment constraints

- No Supabase action has been performed in this local candidate.
- Both migrations are **required** for complete P1+P2 functionality; apply **once, in order**, only after a backup and staging review:
  1. `database/abatement-link-v2-37-p1-safety.sql`
  2. `database/abatement-link-v2-37-p2-subscriptions.sql`
- Check schema/table dependencies against the actual v2.36.1 database before running SQL. Do not blindly run fresh-install schema or older cumulative migrations.
- Existing environment flags for legacy device ingest and schedulers should remain OFF until verified. **Do not enable email or alarm escalation scheduling solely because a user enabled a subscription in the UI.** Configure verified senders, push VAPID, and scheduler endpoints separately.
- Add the site's actual origin to Supabase authentication redirect allowlist to support `/recover` password-reset links.
- Physical firmware authentication and header format are still pending real-device verification.

## Gates before a *single* production deploy

1. Explicit **user approval** for any GitHub push/PR/merge or database/Netlify change. There is no implied authorization from requesting development.
2. Back up Supabase database and export project/deployment settings; test rollback plan.
3. Apply P1 and P2 migrations on an isolated staging project, then re-run read-only schema and RLS checks.
4. Run `npm install`, `npm run preflight`, `npm test`, **`npm run build`**, and browser smoke tests in an environment with npm registry access.
5. Exercise a matrix of owner, admin, viewer, project-only collaborator, revoked user, unrelated user, and newly registered account.
6. Verify maps: personal creation, project creation for managers, denied creation for viewers (explained), upload validation, pan, scroll zoom, markers, remove, refresh.
7. Verify project flow: create → select saved location → assign devices → project map → requirements → inspection → report → team permissions → closeout → authorized reopen. Confirm original device data remains intact when assignments change.
8. Verify device states with old/new readings; device retirement/transfer cannot erase history; duplicate telemetry retries do not duplicate evidence.
9. Verify notifications: owner default, explicit device preference, project follow incl newly assigned device, removed grant/membership, L1–L5 fallback, mail provider disabled, actual push/email delivery logs, return-to-OK. **No live safety reliance until this passes.**
10. Verify externally hosted Netlify production build *after* explicit approval, with a private browser and successful login plus feature smoke tests. One deployment should contain all finished work, not just P1 or P2.

## Known limits / not part of this candidate

- **No production Vite build in this workspace:** npm registry DNS is unavailable (`EAI_AGAIN`). Node regression tests and JSX parser checks are not a substitute for bundling or browser tests.
- **No browser + real Supabase integration tests** were run here. SQL migrations are proposed but unexecuted.
- **No physical firmware test** and no claim that Micro's login/JWT protocol is fully integrated.
- Project-only collaborators can have project access without general device-reading permission. The UI explains this rather than weakening device RLS; shared project reporting remains server-scoped.
- The full P3 scope (five-project demo workspace, Integration Test Bench, substantial reporting redesign) remains separate development work for the same future one-deploy release if requested.
- Current dashboard uses a limited latest-readings cache; historical report generation uses the report function rather than that cache.

## Review evidence

- `npm run preflight`: pass.
- `npm test`: see final build notes; tests include P1 and P2 checks.
- React/JS source parsing: checked locally.
- Actual production Vite build: **not run successfully** for the reason above.
- No GitHub operations or production database writes during P1/P2 development.
