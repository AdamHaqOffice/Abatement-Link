# Abatement Link v2.34 — local cumulative expansion (NOT DEPLOYED)

**Build basis:** v2.31 full cumulative source, plus previously prepared v2.32 foundation. This package includes v2.28/v2.29/v2.30/v2.31 features, even if those versions are not yet on your current Netlify site.

**Deployment state:** Source changes only. No GitHub write, Netlify deploy, or live Supabase migration occurred. v2.32/v2.33/v2.34 SQL migrations have not been live-tested. This is a review candidate, not a production-validated release.

## Implemented in this round

### v2.33 — project operations

- Optional project-specific access grants for already registered Abatement Link users: viewer, inspector, project manager. Restricted to explicitly shared projects and audited. Company membership and device ownership remain separate.
- New **Documents** project tab. Private Supabase Storage, PDF/JPG/PNG/TXT/CSV up to 15 MB, signed upload/download URLs, versioned replacements, category/notes, soft archive. Files are not public.
- **Closeout** project tab. Checklist for unfinished inspections and unresolved incidents; customer-triggered archive disables recurring report/inspection schedules but preserves records; an authorized manager can reopen. Create an actual ZIP package containing small source documents and project record JSON, with a 4 MB uncompressed cap. Larger reports/files remain separate downloads.
- **Team** tab to grant/revoke access to existing Abatement Link accounts by email; audit entries recorded.
- **Branding** tab with optional company-controlled PDF header/footer/accent colour; only applies to newly generated PDFs.
- Immutable versioned inspection-template editing with Pass/Fail, Yes/No, text, number, date, choices, checkboxes, typed signatures and project-linked uploaded photo/document evidence. Submitted inspections require a signature and mandatory answers on the database side. Corrections are recorded as append-only amendments.
- Streaming time-weighted monitoring statistics. Pure-logic calculation verified against the v2.32 reference algorithm for gaps, multiple sensors, and threshold changes; tested with 180,000 synthetic readings representing one day of 25 devices × five sensor points/minute. Raw samples are no longer kept in Node memory for each report.
- Time-allocation chart bars on PDF reports visually differentiate observed within-limit, outside-limit, unclassified and missing monitoring time. Does not join gaps into misleading continuous readings.

### v2.34 — sustained environmental excursion incidents

- **Optional OFF-by-default** `auto_incident_on_excursion` per project and configurable consecutive out-of-range reading count.
- SQL trigger consults the project's historically effective numerical threshold and active device assignment. Only newly received, recent observations can start an incident; historical replay remains report-only.
- An ongoing out-of-range condition creates at most one open incident per project/device/point. Once values return within limits, the environmental condition gets a cleared timestamp **without** marking corrective action resolved.
- Leaves the physical firmware's HIGH/LOW/OK ALARM format and original ingest route untouched. Observed excursions are not falsely labelled hardware alarms.

## Verification performed

- `npm test`: **46 total; 43 passed, 3 skipped (live staging-only tests)**.
- JavaScript backend syntax checked with Node. React JSX transpilation checked with TypeScript diagnostics.
- Generated ZIP tested with Python's `zipfile` reader.
- Full Vite build **not** performed: dependencies unavailable in the offline npm cache.
- SQL migrations **not executed** against any Supabase instance.
- No functional Netlify, SendGrid, real firmware, or Supabase end-to-end testing.

## Known limitations / not yet delivered

- Streaming report math no longer has a 20,000-row memory limit, but fetching hundreds of Supabase pages can still exceed Netlify function timeout. A persistent report worker / database rollup is needed before promising high-volume scheduled reporting at multiple facilities.
- Large project ZIP packages (>4 MB of files) require separate document downloads; full-scale asynchronous archives are future work.
- Scheduled reports and inspections remain OFF by default. Email delivery and time-zone/DST behavior require live testing.
- External contractor collaboration can read authorized project records, but project sharing does **not** silently give them company membership, device account ownership or direct access to unrelated devices. The existing standard project/device UI may not expose every shared device to a contractor without further explicit sharing.
- Electronic signatures in this build are typed names and timestamps, not certified electronic signature workflows.
- ICRA/ILSM/CSA standards are referenced as customer-reviewed profile labels only; compliance thresholds are not hardcoded or claimed certified.
- White-label customer portal domains, licensing billing, full schedule customizations, comprehensive approvals, advanced enterprise permission matrices, large-scale archive exports and mobile offline inspections remain unfinished.
- v2.31 device login remains an **Abatement Link protocol** until the Abatement Connect login response and monitoring-upload authentication headers are confirmed. `/qa/login` and `/prod/login` compatibility rewrites are included, but full firmware compatibility is not proven.
- No patient information is required or intentionally recorded. Hospitals must configure retention/privacy requirements before real-world use.

## Critical pending acceptance

1. Apply migrations **in order**, starting from whatever has not been applied on your existing Supabase (see deploy checklist).
2. Verify one device still registers as Not Verified and can ingest data after the proper device-authentication flow.
3. Verify company vs project grant access boundaries; check direct HTTP API denial for unrelated users.
4. Verify private document storage, version replacement, permissions and download URL expiry.
5. Verify signed inspection immutability, failed response amendments, and closeout blocked by unresolved records.
6. Verify a project with excursion automation disabled creates **zero** new incidents from out-of-limit readings; enabling it creates one incident after the configured consecutive-reading count, and returning normal does not automatically close it.
7. Verify project A/B historical reassignment and threshold changes in reports; never classify missing as compliant.
8. Verify PDF rendering and scheduled reports with real Netlify dependencies, credentials, permissions, retries, and file storage.

This build is intentionally cumulative, allowing **one future deployment** instead of applying each intermediate frontend update independently.
