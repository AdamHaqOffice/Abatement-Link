# Abatement Link v2.36 — firmware-readiness integration

**December 3, 2026 · LOCAL CUMULATIVE RELEASE CANDIDATE · NOT DEPLOYED**

This build uses the full v2.35 source ZIP supplied by the owner, NOT GitHub `main` (which was still v2.26 during preparation). All v2.28–v2.35 migration files are unchanged and were byte-for-byte compared against the separately supplied SQL archive. v2.36 requires **no new SQL migration** beyond the prior v2.28–v2.35 chain.

## Included

- Owner-only physical-device readiness card on existing device details screen. The card reads the registration state and the verified device-registration timestamp; it displays the last server contact for context but does **not** claim this is physical telemetry.
- Physical interval and alarm evidence remain pending, and experimental firmware remains `not_tested`. The existing server does not reliably distinguish simulator traffic from hardware traffic. This build does not invent that distinction or automatically label a physical connection successful.
- Updated the physical monitor pairing text for Micro's experimental endpoint-change firmware. Menu labels, login response shape, TLS and upload auth behavior remain unconfirmed. The old Abatement Connect destination should not be removed until testing succeeds.
- Added local/offline firmware HTTP-capture metadata inspection tool, stripped of passwords, tokens, serial values, event values, and URL query strings: `node tools/inspect-firmware-capture.mjs INPUT.json SAFE_OUTPUT.json`.
- Updated Settings display version and existing-site migration wording; strengthened source preflight and added tests guarding owner-only display and simulator provenance.
- Retains all pre-existing Projects, Facilities, Easy Compliance, report, incident, ERP, maps, alarm, login, ingest, and security implementations as provided by v2.35. No auth API or device ingest behavior was changed.

## Local verification

Run from extracted root on Node 22:

```
npm install --no-fund --no-audit
npm run preflight
npm test
npm run build
```

At packaging time, `npm run preflight` passed and `npm test` passed 66 / skipped 3 / failed 0. Local dependency installation was unavailable, so **`npm run build` was not verified**. GitHub Actions on a non-`main` release branch must successfully install dependencies and run the actual Vite build before a production merge.

## Known release and hardware blockers

1. Supabase SQL v2.28–v2.35 has not been applied/tested against live data by this build process. Take backup, run read-only preflight, apply only missing migrations sequentially after reviewing existing policies.
2. Real firmware login response/upload contract is unknown; `/qa/login`, `/prod/login` and `/api/v1/devices/login` rewrites do not prove that the experimental firmware can authenticate.
3. A real device test must demonstrate successful login, live interval, HIGH/LOW/OK alarm sequences, reboot and revocation. Simulator events cannot satisfy this gate.
4. Live push, email, report delivery, document signed links, ERP and project permissions need smoke tests. Start schedulers and notification sends disabled as described in deploy guide.
5. For heavy report volume, long worker executions or high device counts, validate Netlify execution limits separately.

**Never put production secrets in the ZIP, Git repository, browser environment or diagnostic captures.**
