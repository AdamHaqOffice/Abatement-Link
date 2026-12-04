# Abatement Link v2.32 — Major Platform Expansion (LOCAL REVIEW BUILD)

**Status: NOT DEPLOYED. NOT PRODUCTION-VERIFIED.** No GitHub writes, Netlify deployments, or Supabase migrations have been made. This package is based on the v2.31 cumulative source. Do not apply directly to production without a fresh backup and a staging migration/build/test.

## Principle

The PPM4/RPM ingest system, user authentication, company/device permissions, device readings, alarm tables, ERP integrations, and existing Projects remain the source of truth. Easy Compliance is *optional*. A one-device basic monitoring project never needs facilities, phases, inspections or reports. Never equate “no data” with compliant conditions.

## Scope / implementation status

| Stage in supplied brief | Implemented in this local candidate | Not complete / needs work |
| --- | --- | --- |
| 1. Core infrastructure | Optional Facilities/Buildings/Floors; project-to-facility references; optional Phases; immutable equipment authorization snapshots on new assignments; time-weighted performance with historical effective thresholds; compact workspace overview | Database migration not yet run against actual Supabase; existing legacy assignments need historical authorization review; broader project metadata, full dashboard analytics and overlapping phase allocations need integration tests |
| 2. Reporting automation | On-demand project-scoped PDF and CSV; report snapshots in `monitoring_report_runs`; private PDF storage; report history links; recurring schedule tables and worker; facility-local scheduling calculation; SendGrid email handler | No production SendGrid testing; PDFKit dependencies not locally installed; 20,000-row/report ceiling; worker throughput and high-volume reporting need scaling and load tests; preview is aggregated, charts remain to be added |
| 3. Easy Compliance | Optional enablement with customer-reviewed profile labels; published inspection-template version snapshots; digital pass/fail/text inspection form; signed submissions; automated incident on a failed submission; incident statuses and corrective action association; recurring inspection task generation; append-only audit for core new entities | Not yet complete: all question types, photo/signature-document attachments, inspection amendments UI, due-date reminders, raw-reading excursion incident automation, and fully configurable multi-profile policy engine |
| 4. Collaboration/documentation | RLS on new project/facility records; historical audit; existing company sharing and map/area infrastructure preserved | New external contractor-specific role matrix, file/document manager, custom approvals, closeout archive and ZIP package not yet implemented |
| 5. Commercial expansion | Base for future optional entitlements/branding; existing ERP infrastructure retained | White-label branding, licensing entitlements, future wireless integrations not yet implemented |

**Important:** All medical/healthcare compliance templates are unapproved examples, not legal standards or universal thresholds. No regulatory certification or HIPAA claim is made. Existing raw PPM/RPM data will continue to be ingested by the original functions. New reports never synthesize sensor measurements.

## New or changed files

- `src/App.jsx`: nav and route additions; link from project dashboard. Existing routes remain.
- `src/ExpansionPages.jsx`: Facilities, Easy Compliance overview, optional project workspace, phases, digital inspections, incident/corrective actions, previews, report downloads and schedules.
- `src/styles.css`: compact responsive workspace styling using existing brand variables; horizontally scrollable bottom navigation.
- `database/abatement-link-v2-32-expansion-foundation.sql`: additive tables, RLS, organization-validated equipment authorization snapshots, immutable inspection versions, server claim functions, change audit, private reports bucket.
- `netlify/functions/compliance-report.js`: signed-in, project-scoped manual preview/PDF/CSV and PDF download URL.
- `netlify/functions/compliance-report-scheduler.js`: 15-minute interval worker; disabled by default.
- `netlify/functions/_compliance/{performance,report-data,report-rules,pdf,report-runner}.js`: shared calculation, historical queries, security scoping, PDF rendering and SendGrid dispatch.
- `package.json`: adds `pdfkit` dependency.
- `.env.example`: dormant scheduler and email configuration.
- `netlify.toml`: internal `/qa/login` and `/prod/login` rewrites for PPM4 hostname test firmware, without changing `/api/v1/devices/login` or ingest.
- `tests/compliance-*.test.mjs`: calculation, access and export safety regression tests.

## Data boundaries and historical integrity

- The existing `project_asset_assignments` establishes when an instrument belongs to a project. On new assignments a trigger checks the owning company and freezes serial/model/name and authorization at assignment time. It refuses backdating and reassigning foreign devices.
- Historical assignment snapshots from older builds are backfilled **without falsely asserting historical authorization**; reports permit those rows only when current company membership is valid. Old assignments to devices since moved away may need an explicit audited admin reconciliation for historical reporting.
- Reports use only readings whose `device_ts` overlaps an authorized equipment-assignment interval. Threshold effective timestamps come from existing `project_requirements` records.
- Every distinct sensor point has explicit time within limits, outside limits, unclassified, and missing. Missing is never treated as within limits. A report's time-weighted average excludes missing time.
- The hardware-generated `ALARM` event remains separate from an observed numerical excursion. The latter does not implicitly create a PPM alarm in this build.

## Staging installation — ONLY after review

1. Create a **separate Supabase staging project**, restore schema/data using an approved redacted backup, and verify all migrations through v2.31 are applied. Store existing `.env` values securely; never put service-role keys into the browser.
2. Run `database/abatement-link-v2-32-expansion-foundation.sql` once in the staging SQL Editor. It runs within a transaction. Check tables, functions, policies, triggers and security-definer grants before any production run.
3. Install dependencies with `npm install` then `npm run build` on a normal workstation or Netlify preview. `pdfkit` must be installed for PDF endpoints.
4. Deploy to **a staging Netlify site only**; set `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` pointing to staging, with existing VITE keys. Keep `REPORT_SCHEDULER_ENABLED=false`, `INSPECTION_SCHEDULER_ENABLED=false`, `REPORT_EMAIL_DRY_RUN=true` during first tests.
5. Test facilities and phases with a simple one-monitor project, confirm old monitoring and map pages remain intact, and use a staging email address for dry-run report exports.
6. Verify private bucket `abatement-project-reports` works. The reporting API issues 60-second signed URLs only after checking project access.
7. Before enabling scheduled emails: configure SendGrid verified sender, run email delivery tests to an owned inbox, then enable the schedule functions and change `REPORT_EMAIL_DRY_RUN=false` **in staging**. Never enable recurring emails in production without approval.

### Variables (server only)

- `SUPABASE_URL` (existing)
- `SUPABASE_SERVICE_ROLE_KEY` (existing)
- `REPORT_SCHEDULER_ENABLED=false` (default)
- `INSPECTION_SCHEDULER_ENABLED=false` (default)
- `REPORT_EMAIL_DRY_RUN=true` (default; only literal `false` allows email)
- `SENDGRID_API_KEY` (required for real scheduled delivery)
- `REPORT_FROM_EMAIL` (verified sender address)

## Staging acceptance tests

1. **No regression:** Existing signup/login, device add → Not Verified → physical login, interval ingest, HIGH/LOW/OK, device pages, map, escalations, ERP and company roles.
2. **Minimal path:** One PPM4 with no facility, phase or Easy Compliance. Basic monitoring remains unaffected.
3. **Facility path:** Company admin creates facility/building/floor, links a matching-company project; cross-company link rejected by database.
4. **Time history:** Device is assigned to Project A, removed, assigned to Project B. The original A report cannot include readings recorded during B assignment. Renaming device does not rewrite captured serial/model.
5. **Data integrity:** Insert a gap, threshold change and staggered 1-/2-minute readings. Verify coverage, within/outside and missing durations and time-weighted average. Unclassified time must not be called within limit.
6. **Inspection:** Create template, perform/submit with signature, fail an item and include note → incident. Editing submitted answers is blocked by trigger; only a separate amendment is permitted.
7. **Recurring inspection:** Create daily schedule in facility-local time. Enable staging worker; expect one task for each due slot, even after a retry. Do not duplicate.
8. **Reports:** Choose a real period; preview, PDF and CSV generated from authorized assignments. Verify no report contains other organizations' data. Verify private signed PDF links expire.
9. **Scheduled reporting:** Due schedule creates exactly one run per slot, PDF stored, SendGrid accepts, delivery recorded, failures get bounded retries. Check DST local time and 20k-row limit.
10. **Security:** Anonymous, unrelated user and company viewer cannot create/edit new manager-only records; authorized project viewer can only see allowed project history.
11. **Load:** 25 devices × 5 sensors × 1/min produces ~180,000 readings/day, exceeding the current 20,000-row cap. Production scaling (database aggregation + chunked reports/worker) is required before real scheduled daily multi-device reports.

## Known blockers / production work

- **No full Vite build** or live staging database integration was possible from the current environment (package installation timed out).
- SQL syntax and policies have been reviewed statically but **not executed against Supabase**.
- No production credential, email provider, hardware or staging device was used.
- Real automated escalations depend on the separate v2.28 system; this expansion does not replace it.
- External contractor multi-tenant collaboration, file/photo management, complete compliance profiles, audit amendment UI, closeout, white-label, licensing and full reporting charts are future stages.
- Documentation does not establish hardware possession cryptographically; original device login response and subsequent authentication behavior are still pending Abatement Connect compatibility clarification.

## Rollout recommendation

Do not ship this as one massive release. First prove the SQL, one-device project, historical calculations, and inspection workflow in staging. Next bring the scheduled reports to production-scale volume, then complete collaboration, document management, closeout, white-label and licensing. Keep Basic Monitoring as the default throughout.
