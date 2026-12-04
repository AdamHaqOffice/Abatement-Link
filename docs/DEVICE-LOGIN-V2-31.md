# Abatement Link v2.31 — physical-device login and verification

## Verified vendor input and response contract
The firmware developer supplied the request JSON shown below. **The vendor has NOT supplied its expected login response, the old AT-Connect login URL, refresh behavior, or error-code conventions.** This is our new Abatement Link API contract; firmware must be updated and tested against it. This does not claim to be wire-compatible with the old vendor service.

### Workflow
1. Customer signs in to Abatement Link on the web and registers a physical PPM4/RPM by serial; status is **Not Verified**.
2. If other people in the same company should verify it, the device must be shared to that company **before** physical login; their company membership must be accepted.
3. On the physical monitor choose Abatement Link and enter an Abatement Link account email/password. Monitor sends a **one-time HTTPS login request**.
4. Abatement Link checks the Supabase Auth credentials, any MFA requirement, and authorization for the registered serial. No login password or user-session token is persisted in monitoring tables or returned to firmware.
5. On success the database marks the authorized device verified and creates a random 256-bit, per-device credential. The previous key for that registration is revoked on re-login.
6. The monitor retains **only the device token** in protected storage. Future interval/alarm JSON uses `Authorization: Bearer aldv_...` without email/password. Key expires in 365 days; re-login is required to renew.
7. Netlify ingest continues using the same PPM4/RPM JSON: `unique_id`, `JobNo`, `TS`, `Event`, `Count`, numbered events and limits.

**Security limitation:** A login with password and a claimed serial proves account knowledge, NOT cryptographic possession of a specific physical monitor. A malicious client with stolen account credentials can make this request. To authenticate physical hardware robustly, the firmware supplier must support a factory-provisioned device identity (unique secret, mTLS certificate, or signed attestation) or a monitor-displayed short-lived challenge confirmed by the account owner. This v2.31 workflow matches the documented vendor-style login while hardening access compared with a global secret.

## Firmware login request

```
POST https://abatement-link.netlify.app/api/v1/devices/login
Content-Type: application/json
```

```json
{
  "email": "user@example.com",
  "password": "USER_ENTERS_ON_PHYSICAL_MONITOR",
  "only_token": true,
  "unique_id": "0805"
}
```

**Successful 200 response (Abatement Link specification):**

```json
{
  "ok": true,
  "status": "verified",
  "unique_id": "0805",
  "only_token": true,
  "token_type": "Bearer",
  "token": "aldv_RANDOM_DEVICE_SPECIFIC_KEY_RETURNED_ONCE",
  "expires_at": "2027-11-12T18:00:00.000Z",
  "ingest_endpoint": "/.netlify/functions/ingest-device"
}
```

The response token is shown **only once** and is not a Supabase user JWT. Store it in protected device storage, not in firmware debug logs or unencrypted configuration exports.

### Regular readings and alarms

```
POST https://abatement-link.netlify.app/.netlify/functions/ingest-device
Content-Type: application/json
Authorization: Bearer aldv_DEVICE_TOKEN
```

Body: unchanged firmware payload. Send one request per configured interval/alarm, with the registered `unique_id`. The server validates that the token belongs to that serial, has not expired or been revoked, and applies a per-key rate limit.

### Failure codes
- `400`: malformed login body; check `email`, `password`, `only_token:true`, `unique_id`.
- `401`: incorrect account credentials.
- `403`: account requires MFA and cannot do password-only login; use a supported alternative onboarding flow once developed.
- `404`: no registered device accessible to this account/company.
- `409`: existing registration requires authorized ownership transfer; no ingest token issued. After choosing keep/delete on the site, log in on the monitor again.
- `429`: login rate limited (8 attempts per email+serial per 15 minutes; network-wide limit also applies).
- `503`: backend settings, migration, or Auth service unavailable.

For regular ingest: `401/403` stop and require new login; `429` honor backoff; `5xx` retry with jitter after local buffering. Never replay passwords automatically indefinitely.

## Authorization and takeover rules
- Owner can verify their own registered device.
- Another **accepted** user can verify a registered device **explicitly shared to their company** via `company_devices`.
- Duplicate registrations are **not** proof of ownership. If an existing verified registration has the same serial, takeovers require an authorized company admin or the existing owner. Cross-company takeovers are blocked. A same-company takeover requiring history transfer uses the web keep/delete choice before issuance of a new device token.
- Browser-side direct updates to verification/identity fields and ingest-based short-code auto-verification are blocked by the new migration/code.
- Owner's device-key panel remains available under Advanced for firmware recovery; normal setup uses device login.

## Required Netlify environment variables
- `SUPABASE_URL` — existing Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — existing server-only service key.
- `SUPABASE_ANON_KEY` — Supabase public/anon/publishable key. Can reuse existing `VITE_SUPABASE_ANON_KEY` instead.
- `DEVICE_LOGIN_RATE_KEY` — NEW private random 64-character hexadecimal HMAC key: `openssl rand -hex 32`. Set in Netlify Functions environment only.
- `ENABLE_LEGACY_DEVICE_INGEST` — `false` recommended. If temporarily true, only already-verified, unambiguous devices can ingest with `x-ingest-secret`; legacy short-code verification is disabled.

Run `database/abatement-link-v2-31-physical-login.sql` **after v2.30** and deploy code changes once. Updating Netlify environment variables also requires a deploy for those changes to take effect.

## Test without physical hardware (DEV TEST ACCOUNT ONLY)
You can test the server's JSON/login route with a disposable test account and test registration. This verifies authentication and the server-side serial binding, **not physical hardware identity**. Do not put a real customer's password into chat, issue trackers, or shell history.

```
read -r -p 'Test email: ' TEST_EMAIL
read -r -s -p 'Test password: ' TEST_PASSWORD; echo
read -r -p 'Registered test serial: ' TEST_SERIAL
jq -n --arg email "$TEST_EMAIL" --arg password "$TEST_PASSWORD" --arg serial "$TEST_SERIAL" \
  '{email:$email,password:$password,only_token:true,unique_id:$serial}' | \
  curl -sS -X POST https://abatement-link.netlify.app/api/v1/devices/login \
  -H 'Content-Type: application/json' --data-binary @-
unset TEST_PASSWORD
```

Use the token from the response for a sample `INTERVAL` POST; confirm the device becomes Verified in the web app. Then revoke it in Device → Advanced and verify that the same token fails with `401`. Test wrong serial with valid token (`403`), unknown or unshared serial (`404`), failed password (`401`), and duplicate serial takeover (`409`).

No live Supabase/device verification was possible in the local environment; tests here are source/pure-function checks only.
