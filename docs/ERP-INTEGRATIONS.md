# Abatement Link v2.29 — ERP & External Systems

**Starting point:** the cumulative v2.28 app (React/Vite, Supabase Auth/Postgres, Netlify Functions) and its Projects and project_asset_assignments tables. v2.29 builds *on* v2.28, not on the published site's older repository if it hasn't received v2.28.

## Install (one deploy after database is ready)

1. Ensure previous SQL migrations through v2.28 are applied. Run **`database/abatement-link-v2-29-erp-integrations.sql`** in Supabase SQL Editor. It creates integration config, encrypted secret storage column, scoped key hashes, activity and API usage, audit trail, and atomic delivery claims. It does NOT create or replace the existing project/device data tables.
2. In Netlify Environment Variables, add **`INTEGRATION_ENCRYPTION_KEY`** containing **64 hexadecimal characters** (32 random bytes). Generate safely with `openssl rand -hex 32`; do NOT put it in any `VITE_` variable or commit it to GitHub. Existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must be set for server functions.
3. Update your repository with files from `abatement-link-v2-29-changed-since-v2-27.zip` if you haven't deployed v2.28, or the separate v2.29 files if v2.28 is already deployed. Keep file paths intact. Deploy to the production Netlify site **once**. No build-time integration credentials are required from customers.
4. In Netlify → Functions verify that `erp-scheduler` is listed as **Scheduled**. Its cron runs **every minute (UTC)** and claims a bounded number of due jobs, honoring each integration's Manual/15m/hourly/daily frequency. Scheduled functions run only on published deploys.
5. Sign in, go to **Integrations**. A company owner/admin or personal project owner can create integrations. Users with viewer access cannot create them.

**Important:** if Netlify uses private DNS, custom networking rules, or deploy-specific controls, validate external requests on the published site. The outbound implementation intentionally refuses plain HTTP, literal IP addresses, nonstandard ports, redirects and private/reserved DNS results. HTTPS requests use DNS-pinned sockets. Only the destination you explicitly save will receive data.

## The setup wizard

1. Select a project you can manage.
2. Choose **One Device** or **All devices in this project**. All means current active membership in `project_asset_assignments`; newly assigned devices are automatically included. For organization isolation, company projects export only devices also linked to that company through `company_devices`; personal projects export devices owned by the project owner. Removing the selected device from a single-device integration pauses it with a visible warning.
3. Choose **Push** or **Pull**. Push requires an HTTPS receiving webhook. Select Manual, 15 min, hourly or daily. Expand **Advanced** to add bearer token or API key. Pull generates a project-scoped, read-only API key.
4. Select available monitoring fields. Only values already available in Abatement Link are exported. Save, then use the integration's **Details & activity** panel.

Editing an integration never displays saved outbound secrets. If you change auth type/header, enter a new secret. A Pull key is displayed once at creation or rotation. Invalidate leaked keys immediately.

## Testing Push without owning an ERP

**Webhook.site (quickest):**

1. Go to https://webhook.site/ and copy the unique HTTPS URL. Treat this URL as sensitive: anyone with the URL may access captured payloads on that service. **Use only demo/test project readings**. Do not send customer or regulated data there.
2. In Integrations, choose a test project, device scope and **Send Data to My ERP**. Paste Webhook.site's HTTPS URL. Authentication: None (testing only); frequency: Manual.
3. Save. Open **Details & activity** → **Test connection**. You should see a POST with `type: connection_test`, `simulated: true`, and **no real measurements**.
4. Choose **Send simulated test**. You should see `type: simulated_test` with a clearly synthetic device ID and synthetic pressure reading. **No actual monitoring records are included.**
5. Choose **Preview real data** to see actual authorized JSON locally in the app, without sending.
6. If the test project contains non-sensitive demo data, choose **Send now**. Webhook.site should show `type: monitoring_sync`, `simulated: false`, `delivered_at`, `delivery_id`, `project`, `devices`. Activity will show the HTTP response.
7. A 2xx HTTP status means the receiving server accepted the HTTP request; it **does not** mean the ERP imported or processed the records.

**Local mock server:** `node scripts/mock-erp-server.mjs` starts a *local HTTP-only mock* on port 8787. Use a separately configured public HTTPS tunnel to reach that server; enter the HTTPS tunnel URL as the Push destination. `GET /received` on the local server shows a short list of receipt metadata, *not* the full payloads. Do not expose the mock publicly long-term or send production data to it.

## Testing Pull (read-only REST API)

1. Create a **Let My ERP Access Data** integration for a test project. Choose one/all and data categories.
2. **Copy the API key immediately**. The server stores a SHA-256 hash, not the plain key. Keys default to 90 days; 30 days/1 year/never are available. Keys can be revoked or rotated; the UI shows last used time. Keep `INTEGRATION_ENCRYPTION_KEY` stable and backed up securely; losing or changing it means customers must re-enter stored outbound credentials.
3. Open integration **Details & activity** to copy endpoints and inspect usage.
4. Example request, replacing placeholders with values from the published site and the freshly generated integration key:

```bash
curl --fail-with-body \
  -H 'Authorization: Bearer abl_REPLACE_WITH_YOUR_KEY' \
  'https://YOUR-NETLIFY-SITE.netlify.app/api/v1/integrations/devices?limit=50&page=0'
```

A `200` response returns **only devices currently assigned to that credential's project**, and only the chosen single device if restricted to one. There are also:

```
GET /api/v1/integrations/projects
GET /api/v1/integrations/devices
GET /api/v1/integrations/readings?from=2026-10-15T00:00:00Z&to=2026-10-16T00:00:00Z&page=0&limit=100
GET /api/v1/integrations/alerts?from=2026-10-15T00:00:00Z&to=2026-10-16T00:00:00Z&page=0&limit=100
```

All requests require `Authorization: Bearer <integration key>`; GET only. Dates must be ISO-8601. Date ranges are capped at 31 days; default 24 hours. Page is zero-based; max 500 readings per device/page. Endpoints are versioned `/api/v1/...`. The server enforces field selection and responds 403 for a disallowed information category, 401 for an expired/revoked key, 429 after 60 calls per minute per key. API keys **do not** permit editing anything.

## Data shape

```json
{
  "schema_version": "1.0",
  "type": "monitoring_sync",
  "simulated": false,
  "delivery_id": "...unique UUID...",
  "delivered_at": "...UTC ISO-8601...",
  "generated_at": "...UTC ISO-8601...",
  "window": { "from": "...UTC...", "to": "...UTC..." },
  "project": { "id": "...", "name": "..." },
  "devices": [
    { "device_id": "...", "serial_number": "...", "status": "connected",
      "latest_readings": [{ "metric": "pressure", "value": -0.012, "unit": "inWC", "recorded_at": "...UTC...", "stale": false }],
      "readings": [{ "metric": "pressure", "value": -0.012, "unit": "inWC", "recorded_at": "...UTC...", "received_at": "...UTC..." }] }
  ]
}
```

Fields not selected or measurements never received will be omitted/empty; `stale` means older than 3 hours. Actual units follow recorded metric type. Legacy latest metrics without timestamps are flagged stale. Measurement `recorded_at` and transport `delivered_at` are **not interchangeable**. A sync with more than 20 devices is batched. Every batch has a stable `x-abatement-idempotency-key` and `batch_index`/`batch_total` when batching; implement idempotent handling in the receiver. A retry may repeat a previously accepted batch.

## Reliability, logs, and constraints

- Background browser tab not needed: persisted Supabase schedule + Netlify scheduled execution (1-minute wakeups). Automatic delivery is restricted to active Push integrations.
- Each run claims up to two due integrations; a row lock lease stops overlap. Transient failures retry after 1, 2, and 4 minutes, then defer to the next configured interval. Sending is at-least-once, not exactly-once.
- HTTPS outgoing requests time out after 8 seconds, refuse redirects, protect against DNS rebinding with pinned lookup and block non-public destination addresses. If you need a private ERP network, deploy a separately secured public gateway rather than disabling these checks.
- The server logs only HTTP status, timestamps, counts and sanitized failure messages, **never raw credentials or response bodies**.
- Protected API credential hashes can be revoked/rotated; all data queries re-check the *current* project membership.
- CSV export: choose a project, one/all devices, metric categories and <=31-day history; max 20,000 raw source rows/download. An existing project viewer may export data, managers may change integrations.
- Netlify scheduled functions have a **30-second time limit**. High-volume jobs may need a dedicated queue/worker or background function to scale. Scheduled runs can be missed under platform outages; job state persists and resumes on the next run.

## Tests / verification

Run `npm test` for behavioral security helpers and structural checks. Run `npm run build` with dependencies installed. Verify with a **staging Netlify project + non-production Supabase** before sending actual customer data. Exercise: create one/all, assign/unassign devices, use Push + Webhook.site, inspect logs, pause/resume, generate Pull key, verify unauthorized project access is blocked, rotate/revoke, export CSV. Review Netlify logs for `erp-scheduler` execution and app console for unexpected errors.

**Known limitations:** A full live end-to-end test requires Netlify deployment, a configured Supabase instance and an actual destination (or Webhook.site). These are *not bundled* in this package. The supplied automated tests cover pure data-scoping/security behavior and file structure, **not** a running Supabase/PostgREST system. Netlify worker throughput is limited by scheduled-function execution time. Production readiness should be verified with staging data, automated deployed integration tests and a security review. This release supports generic HTTPS JSON endpoints; it is not a native plug-in for named ERP products and doesn't claim to validate ERP-side imports.
