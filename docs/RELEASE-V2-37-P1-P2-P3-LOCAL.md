# Abatement Link v2.37 — P1 + P2 + P3 (single-deploy local candidate)

**State: LOCAL ONLY.** This build is cumulative. No code was pushed or merged, no production website was deployed, and no Supabase tables were created or modified during development.

## Scope

### P1 — data security and device workflow
- Preserve device evidence through retirement and transfer, not destructive deletion.
- Enforce project-scoped access, monitor retry deduplication, session cache isolation, and simulation safeguards.
- Devices include dense List, Grid with visible alarm borders, and interactive Map modes with project filters.

### P2 — clear customer journey
- Guided registration and recovery, accurate device connectivity states, one Project Hub, saved Locations, simplified organization management, subscription-based Notifications and advanced escalation.
- Polished navigation, empty/error/loading states and account refresh handling.

### P3 — examples, integrations, reporting
- **Read-only Demo Workspace:** exactly five fictional projects linked to five fictional locations, illustrative device assignments, alarms, inspections, incidents and coverage. Explore through `/demo`, linked from first-run, Projects, Locations, Compliance and Settings. All sample values are clearly marked **DEMO**. The examples do **not** create `projects`, `facilities`, `device_readings`, inspection or incident rows. This protects production compliance evidence but means the real Compliance dashboard still reflects only actual database projects.
- **Integration Test Bench:** an explicit tab on Integrations provides server-authorized real-data preview (not sent), sends optional connection and fictional test events to the configured external HTTPS endpoint **only after confirmation**, displays per-attempt HTTP status and activity from existing ERP logs, and validates pasted JSON locally without storing it.
- **Protected loopback endpoint:** `POST /.netlify/functions/integration-test-echo` accepts only authenticated synthetic integration test messages for projects managed by the caller. It enforces payload limits, accepts only `simulated:true` and synthetic device IDs, returns an HTTP receipt and **never writes telemetry, alarms, incidents or reports**. This is a genuine HTTP test of the Abatement Link receiver, not a physical device ingest and not a persisted webhook history feed.
- **Reporting center:** `/reports` and the Project Hub Reports tab use the same `ReportWorkbench` component to select a project, choose local-time date ranges/presets (maximum 31 days), restrict metrics, preview server-calculated observations, flag missing data and excursions, and download server-produced PDF/CSV. Project Hub continues to show scheduled reports and generated report history.
- **Scheduled email safeguard:** report API supports authenticated `GET ?action=delivery-status`, exposing only a boolean configuration state (never credentials). The UI disables activating an inactive schedule when backend configuration is incomplete, and explicitly explains that configuration is not proof of successful delivery. Existing active schedules can still be paused.
- Primary navigation becomes Home, Devices, Projects, Reports, Notifications, Settings. Compliance remains at `/easy-compliance` via Settings, Projects and user links.

## No additional P3 SQL migration

P3 uses existing ERP and monitoring-report tables and adds a stateless authenticated Netlify test endpoint. **Only the previously prepared P1/P2 migrations are needed for this single release** (neither has been executed here):

1. `database/abatement-link-v2-37-p1-safety.sql`
2. `database/abatement-link-v2-37-p2-subscriptions.sql`

Run these migrations **once, in that order**, on an isolated staging database after a backup and RLS review, never automatically from the frontend.

## Required release gates before any merge or production deploy

1. Obtain explicit user approval separately for GitHub push/PR/merge, Supabase migration and Netlify release. Nothing in a request to develop constitutes approval to publish.
2. Back up production database, inventory Netlify environment variables, ensure rollback and confirm the deploying Git branch.
3. Apply P1 and P2 migrations in staging and test RLS, owner/admin/member/project-only viewer/revoked user, device retirement, telemetry retries and receipt deduplication.
4. Run `npm install`, `npm run preflight`, `npm test`, **`npm run build`** and browser smoke tests (desktop and mobile) in a network-enabled staging environment. Source syntax checks alone do not certify a production build.
5. Exercise signup → register monitor → Devices list/grid/map → Projects/Locations → Notifications → Compliance → Reports → Closeout, including a second user and an account switch.
6. Verify 5 demo projects and 5 locations appear only on `/demo`; no synthetic readings or incidents appear in real dashboard counts, scheduled reports, APIs or CSV/PDF.
7. Integration Test Bench: preview data (no external send); send loopback sample with valid project manager session (HTTP 200, no writes); reject unauthorized user, malformed and non-simulated payloads; send fictional test to a controlled HTTPS receiver and verify logs. Real device ingestion must remain unaffected.
8. Reports: valid periods (up to 31 days), empty project periods, project collaborator vs unrelated user, missing sampling intervals, outside-limit periods, PDF/CSV download, generated history, scheduler disabled and enabled states. Validate external email sender via a genuine test before relying on reports.
9. Test actual PPM4/RPM firmware independently once Micro provides the firmware and confirms authentication headers. Never represent a simulated API test as physical device compatibility.
10. Only after all gates pass and explicit user approval, perform a **single** combined production deployment.

## Known limitations

- Demo workspace is intentionally not a production seed. The real Compliance counter will remain zero until an actual project exists. This is safer than introducing fake compliance evidence into a live account; a future explicit demo-data seed should use tagged tenant-isolated records and opt-in cleanup if required.
- The integration loopback does not retain an inbound history. The existing ERP `erp_activity` logs real outbound tests; the loopback HTTP receipt is shown in the current browser session.
- Server configuration checks cannot prove a scheduler has executed or email was actually delivered.
- Physical monitor authentication still requires empirical validation with experimental firmware.
- No live browser test or real Vite build could be performed here if npm registry access remains blocked; document precisely what was verified.
