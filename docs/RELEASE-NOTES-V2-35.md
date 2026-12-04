# Abatement Link v2.35 — local release candidate

**Not deployed; not yet verified against live Supabase, Netlify or physical firmware.** This candidate builds cumulatively on the v2.34 expansion code and retains previously prepared v2.28–v2.31 backend/frontend features. No GitHub branch, Netlify site or Supabase database was modified.

## Fixes and functionality in v2.35

1. **Map data security:** prior emergency SQL had granted unrestricted SELECT/INSERT/UPDATE/DELETE on floorplans and assets to any signed-in account. v2.35 replaces all map policies with owner/company/project-authorized read and edit policies, owner stamping and scope validation. Legacy maps with inconsistent cross-company references should be reviewed using read-only schema preflight before migration.
2. **Actual independent alarm escalation:** adds a Netlify scheduled worker (`*/1` minute) guarded by `ALARM_ESCALATION_SCHEDULER_ENABLED`. Database RPC atomically claims due alarms so escalating does not depend on device telemetry arriving; short claims reduce concurrent duplicate handling. Delivery is at-least-once; retries after process interruption can still resend.
3. **Alarm emails:** previously logged but not transmitted; now deliver through server-side SendGrid when credentials and sender are configured and `ALARM_EMAIL_ENABLED=true` (off by default). Statuses distinguish sent, failed, missing credentials and missing recipients. SMS is still NOT implemented and remains a placeholder.
4. **Escalation privacy:** levels 3–5 use configured contacts instead of automatically alerting all company members. Resolution notices use previous alarm recipients. Push endpoints are no longer copied into notification logs.
5. **Inspection controls:** submitter identity checked at DB boundary, only project managers may approve/reject, approved inspections cannot silently change state. Corrections use existing append-only amendments.
6. **High-volume report queries:** replaces large OFFSET pagination with a stable `(device_ts,id)` keyset cursor backed by a matching index. Preserves multiple sensor readings at the same timestamp; avoids a common large-project performance bottleneck.
7. **Release verification:** adds a source preflight script, read-only Supabase preflight SQL, GitHub Actions build/test workflow, additional tests, fixed major dependency ranges and Node 22 engine configuration.

## Scope included from v2.32–v2.34

- Facilities, buildings, floors, phases and historical device assignments.
- Optional Easy Compliance workspace, environmental reporting and time-weighted coverage calculations.
- Inspections (draft, signed submit, versioned templates), incidents and corrective actions.
- Private project documents, project-specific collaboration, company report branding, closeout/reopen and small project ZIPs.
- Opt-in sustained-excursion-to-incident automation.
- ERP integrations and v2.31 device-login code remain in the cumulative source.

## Source-level tests

- `npm test`: **52 passed; 3 skipped (require live infrastructure), zero failures**.
- `npm run preflight`: PASS (static syntax, dependencies, paths, required migrations and Netlify route presence).
- All React JSX sources transpile without parser diagnostics using TypeScript.
- Full production `npm run build`: **not run** because npm registry could not be reached in this environment; included GitHub Action performs it on a release branch before merging.
- SQL migration: **not run** in user's Supabase; database RLS and migration order require actual verification.

## Blocking production verification

- Prove v2.35 SQL migration can be applied to the actual existing Supabase schema (back up first).
- Complete a real Vite/Netlify function build and dependency resolution, plus live smoke tests for Auth/RLS/document storage/report jobs/email/push/ERP.
- Obtain the missing Bridgera monitoring upload authentication details and test the physical PPM4. The existing `/qa/login` path is present, but exact firmware compatibility is not yet proven.
- Large multi-facility reports can exceed serverless timeouts. A persistent/report worker is still recommended for enterprise-scale reporting.
- Advanced ICRA/ILSM standards profiles, certified digital signatures, mobile offline inspections, full enterprise approvals/roles, unlimited closeout archives, white-label portals and billing are NOT implemented completely. Do not claim these features are production ready.

See `docs/DEPLOY-CHECKLIST-V2-35.md` for the exact safe deployment order. Nothing auto-enables scheduled email or alarm dispatch on install.
