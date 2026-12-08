# Integrate this v2.36 preparatory patch into v2.35

**Status:** tested standalone patch, **not merged into v2.35**. v2.35 cumulative archive was not available in this conversation. These files do not replace login, ingest, RLS, alarms, Projects, or compliance systems.

## Physical Device page

- Copy `src/lib/deviceConnectionReadiness.mjs` and `src/components/DeviceConnectionReadiness.{jsx,css}` into corresponding locations.
- Add `DeviceConnectionReadiness` to an **admin-only diagnostics section** within the existing device-details page. Do not expose until authorized role and data fields are wired.
- Map `registered` from existing registered serial record; `verified` only from the server's explicit physical verification field.
- Map `latestTelemetryReceivedAt` from server-confirmed physical ingest `received_at`, **not** demo/simulator telemetry or the device's own `TS` clock.
- Map `latestPhysicalAlarmReceivedAt` from hardware ALARM event ingestion, not an automatically generated numerical excursion.
- `firmwareTestStatus` must initially be `not_tested`, even if the other fields exist. Only explicitly set `validated` after an actual end-to-end physical test.
- This view is informational and does not modify verification state.

## Developer diagnostics

`node tools/inspect-firmware-capture.mjs captured-exchange.json sanitized-report.json`

- Input is one JSON object `{ "request": { "method", "url", "headers", "body" }, "response": { "status", "headers", "body" } }`.
- `body` can be a JSON object or JSON-encoded string. Keep raw captures encrypted/private and never upload them to code repositories.
- Output file is created with restricted permissions and cannot overwrite existing reports; it contains allowed metadata only.
- Compare sanitized outputs from an existing Abatement Connect success trace and the experimental Link trace before deciding on changes to authentication. Do not attempt a full request/response replay with live credentials.
- Run `node --test tests/*.test.mjs` for the standalone component logic and capture tool.

## Before the major deployment

1. Recover original v2.35 full archive and apply this patch to that baseline, never to GitHub main v2.26.
2. Run v2.35 release preflight, Node tests and Vite build.
3. Test physical device login/ingest in a controlled test window after establishing the firmware response contract.
4. Back up Supabase; only apply missing migrations, ascending order.
5. No GitHub, Netlify or production Supabase write until explicitly instructed.
