# Abatement Link v2.37 — Customer flow & usability polish

**Status: LOCAL REVIEW CANDIDATE ONLY.** This is the cumulative P1 + P2 source plus a customer-flow polish pass. No GitHub branch/commit/PR, Netlify deployment, or Supabase write was performed.

## Primary design principle

A person with one monitor must be able to sign up → register serial → follow verified connection instructions → view device data → follow alerts → export history without creating a company, project, location, or compliance plan. The multi-device organization/project flow is additive.

## End-to-end review (local source)

| Journey | What the polish changed | Expected test |
| --- | --- | --- |
| Sign up, recovery, login | Customer-centered copy, signup password minimum 8, existing login not blocked by an arbitrary HTML minlength; registration CTA opens form directly | New account, confirmation, reset link; test Supabase redirect URLs |
| First run / dashboard | Removed duplicated full Devices card grid. Dashboard prioritizes abnormal conditions and links to Devices; excludes retired devices from active count; pending/unverified devices count as needing attention | Empty account, one unverified device, connected device, alarm and missing-data cases |
| Data loading | Account loading screen prevents false “device/project not found” on initial fetch. Each page shows one recoverable query-failure message, with technical details collapsed. Older concurrent reloads can no longer overwrite a newer response | Network delay, one rejected query, rapid realtime updates |
| Devices list / grid / map | Kept P1 technical table, quick preview, alarm border, project filters and map; clearer counts and clear-filters actions. No “unlimited/no page limit” claim | Filter by project/text, clear, first/second click, marker removal and zoom |
| Register device | Existing non-destructive serial claim and physical-monitor caveats preserved | Registered but unverified, invalid serial, duplicate, takeover with access controls |
| Projects / Locations | Create a project with saved location OR a one-time location name, without forcing a saved record. Saving a reusable location selects it for optional building/floor setup. Location naming consistent | Create personal/organization project, with and without location |
| Project Hub | Seven common tabs visible; Documents, Phases, Branding and Closeout under More. Old deep links remain. Overview timeline note and quick action are distinguished from incident-linked corrective actions | Open every tab, deep-link directly to advanced tab, edit requirement/inspection, closeout |
| Notifications | One Notifications center. Device channel preferences render within it; old device-notifications URL redirects there. Keeps project subscriptions and advanced escalation. Channel edits retain unsaved state during realtime refresh, can remove extra recipients, and explain delivery is dependent on backend setup | Owner default, opt in/out, project follow, email/push, delivery attempts, revoked access |
| Organizations | Customer labels use Organizations. After creating one, Invite and Share Device forms preselect it. Retired registrations are not offered for sharing | New organization, invite accepted/pending user, assign owned device, viewer role |
| Settings | Everyday navigation doesn't show database deployment instructions or destructive browser reset. Advanced deployment and troubleshooting information are collapsed, reset requires confirmation | Mobile/desktop, sign out/in, failure recovery |
| Ingest / Integrations | P1 simulator safety remains. Ingest preview-only by default; links remain under Settings | JSON preview makes no production write; test routes only in staging |
| Compliance / Reports | Existing P1+P2 server-side report and audit paths untouched; only clearer cross-links and customer terms | Authenticated export, missing coverage, closeout, invalid access |

## Important code/data boundaries retained

- Device readings, alarm history and project history remain separate from registration lifecycle; P1 SQL is proposed but not yet applied.
- Company/organization access does **not** grant a project-only collaborator unlimited device history. Use the server-side scoped project preview and report APIs.
- Alarm bell exposes accessible active equipment events; push/email subscription preferences do not prove that a message has been delivered.
- Maps can be independent or linked to authorized projects. The existing Supabase RLS checks remain in place; do not fix permission errors by granting broad table access.
- “Live” screens use a limited recent-data cache; historical report totals must come from the server reporting workflow.

## Work still requiring production-like testing

1. Actual production Vite bundling, serving compiled assets and browser interaction. `npm` dependencies are not installed in this container and the npm registry was previously inaccessible; local JSX parsing is **not** a production build.
2. Supabase schema/RLS staging check and P1 and P2 migrations applied in order to a **backed-up staging database**, then role-based verification with owner, admin, viewer, project collaborator and revoked user.
3. Full map interaction (wheel/pan/mobile pinch/marker deletion) and URL links in an actual browser.
4. Browser push/email end-to-end delivery under verified Netlify environment variables, senders and scheduled workers. Keep schedulers disabled until verified.
5. Physical PPM4/RPM firmware login and signed telemetry against real hardware. Micro's HTTP login status and token header remain unconfirmed.
6. High-volume device/alarms, performance/load testing, paging of recent alarm and reading caches, and a production rollback rehearsal.
7. P3 demo workspace, integration test bench and reporting UX expansion are **not** included in this polish pass.

## Single deployment gate

Do not publish an intermediate P1 or P2 build. Consolidate the approved final source and migrations, back up Supabase, validate P1 then P2 migration on staging, run GitHub CI (including actual Vite build), perform customer-flow smoke tests, and only then merge/deploy with the user's **explicit** authorization. No production DB migrations or GitHub operations are implicit in a request to develop.

## Verification this local turn

- `npm run preflight`: passed (0 source issues).
- `npm test`: **97 passed, 3 skipped, 0 failed** (100 total; adds 9 customer-flow tests).
- TypeScript JSX parser: all 8 JSX source files parsed with 0 syntax errors, without bundling.
- Netlify function Node syntax check: see final verification log / checklist.
- Supabase SQL: both P1 and P2 migrations preserved unchanged from prior combined candidate.
