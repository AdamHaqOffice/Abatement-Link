# Abatement Link v2.30 — PPM4/RPM device authentication

## What the firmware PDF does and does not specify
The supplier's *Json Payloads [ppm4 & rpm]* PDF only describes telemetry and alarm JSON. It does not describe a login endpoint, a password exchange, or how devices receive credentials. The protocol below is an Abatement Link **proposed replacement**, not a claim about the existing AT-Connect firmware login.

## Architecture
- Existing payload body stays unchanged: `unique_id`, `JobNo`, `TS`, `Count`, `Event1..`, `UpLim1..`, `LowLim1..` or `Event`, `UpLim`, `LowLim`.
- Send over HTTPS with `Authorization: Bearer aldv_...` (or `x-device-token: aldv_...`).
- Every physical device registration has a unique random 256-bit token, bound on the server to one `devices.id`, serial and owner.
- Raw token is displayed **only once**. Database stores SHA-256 of token and a non-secret display hint. Key can expire or be revoked.
- Unauthorized or wrong-device requests return 401 or 403. Credential requests are owner-only and require a verified device and finalized takeover.
- Backend enforces an atomic 90-requests-per-minute limit per credential. There is a 256 KiB maximum ingest payload.
- Tokens should be stored in protected nonvolatile device storage and never printed or sent in JSON or query parameters.

## Device provisioning steps
1. Register your physical monitor by serial under **Devices**.
2. Verify possession via the existing registration flow. (This is a transitional pairing mechanism, not cryptographic hardware attestation.)
3. Open the device page → **Device connection key** → **Generate device key**.
4. Copy the key immediately; enter it in the physical device's Abatement Link destination settings.
5. Configure the device to POST its existing JSON to:
   `https://abatement-link.netlify.app/.netlify/functions/ingest-device`
6. Device sends `Authorization: Bearer [KEY]`, `Content-Type: application/json`.
7. Check **last used** time in the device page. Create a replacement before expiration, update the device, and revoke the previous token.

## Firmware request
Add Abatement Link as a selectable cloud destination with HTTPS support, configurable URL, and a protected per-device token header. Do NOT log tokens. On 401/403, stop repeated retries and show a credentials/setup error; on 429 back off; on transient 5xx queue and retry with jitter. Preserve timestamps, alarm events, and unique_id verbatim. Before implementing their existing username/password flow, obtain the vendor's login API specification.

## Migration to per-device keys without disrupting old monitors
**IMPORTANT:** v2.30 has secure defaults. Shared-secret ingest is OFF unless explicitly enabled.

For testing existing firmware/simulator during transition, configure BOTH Netlify env vars:
- `ENABLE_LEGACY_DEVICE_INGEST=true`
- `DEVICE_INGEST_SECRET=[existing strong ingest secret]`

The legacy shared secret will ONLY be accepted via `x-ingest-secret` header, never query string or JSON body. It remains able to write by serial and is weaker; use only temporarily for known devices. Once all physical monitors have device tokens, set `ENABLE_LEGACY_DEVICE_INGEST=false`, redeploy/restart functions, and rotate/delete the old shared secret. Don't provision device tokens to a browser-based simulator running in an untrusted environment.

## SQL and deployment
1. Apply `database/abatement-link-v2-30-device-auth.sql` in Supabase SQL Editor.
2. Upload the v2.30 changed files to their respective repo paths, building on v2.29. If you are still on v2.27, first install the cumulative v2.29 package, run v2.28 and v2.29 SQL patches, then apply v2.30.
3. Confirm Supabase server env vars exist on Netlify: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Keep the service role key on the backend only.
4. Configure explicit legacy mode based on migration stage and deploy ONCE.
5. Verify a real device and mint a token on its Devices page. The device's next POST should return `200`.

## Test request (test device key only)
```bash
curl --fail-with-body -X POST 'https://abatement-link.netlify.app/.netlify/functions/ingest-device' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer REPLACE_WITH_DEVICE_KEY' \
  --data '{"unique_id":"REPLACE_WITH_MATCHING_SERIAL","JobNo":"TEST","TS":"10/23/26 14:00:00","Count":"1","RoomNo1":"1","Event1":"PRESSURE R1S1 INTERVAL -0.0200 inWC","UpLim1":"0.0500 inWC","LowLim1":"-0.0400 inWC"}'
```

Check that a correct key plus matching serial succeeds, a wrong serial returns 403, and a revoked token returns 401. These require live deployment; offline unit tests cannot verify Supabase policy enforcement or the actual firmware.

## Remaining work for a production-grade hardware program
- The device vendor must document its current sign-in/auth behavior and support per-device headers or signed requests.
- Protect factory identity and physical enrollment: the existing dashboard-generated six-digit validation code is **not hardware attestation**. Provisioning certificates at manufacture or a device-displayed short-lived pairing code is stronger.
- Introduce per-device request IDs/monotonic counters to resist replay, clock-accurate UTC device timestamps, server deduplication, and stronger anomaly/abuse monitoring.
- Test certificate validation, token storage protection, reboot behavior, offline queues, and removal/transfer with actual hardware.
