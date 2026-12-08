# Firmware developer handoff — PPM4 / RPM → Abatement Link

Please add **Abatement Link** as a cloud destination in the PPM4/RPM Communications / Cloud Setup UI. Do not remove the existing cloud option until migration has been validated.

### First-time login / verification

```
POST https://abatement-link.netlify.app/api/v1/devices/login
Content-Type: application/json
```

```json
{
  "email": "user@example.com",
  "password": "entered-by-user-on-monitor",
  "only_token": true,
  "unique_id": "physical-monitor-serial"
}
```

The device must first have been registered on the Abatement Link web app as **Not Verified**. An authorized user may be its owner or an accepted member of a company to which the device is assigned.

Successful response (`HTTP 200`, response schema defined by Abatement Link; please confirm firmware can parse it):

```json
{
  "ok": true,
  "status": "verified",
  "unique_id": "physical-monitor-serial",
  "only_token": true,
  "token_type": "Bearer",
  "token": "aldv_...",
  "expires_at": "ISO-8601-UTC",
  "ingest_endpoint": "/.netlify/functions/ingest-device"
}
```

Use the **token** (not the email and password) for all later uploads:

```
POST https://abatement-link.netlify.app/.netlify/functions/ingest-device
Content-Type: application/json
Authorization: Bearer aldv_...
```

Send your existing PPM4/RPM interval/alarm JSON unchanged, with `unique_id` equal to the authenticated device serial. On failed login show a clear error and do not send telemetry using unauthenticated fallback. Handle 409 (transfer requires owner/admin), 429 (rate limited), and 5xx (retry with backoff). Do not store or print the user's password, returned device token, or raw authentication response in firmware logs. Ensure HTTPS certificate validation, protected nonvolatile key storage, and password clearing after connection succeeds. Re-login when token expires or is revoked.

### Information still needed from the firmware team

1. Can the firmware send the provided login request to a configurable HTTPS endpoint?
2. Can it parse the new Abatement Link response object, store the returned `token`, and use it as a Bearer header for subsequent JSON POSTs?
3. Can it clear the password after login and securely store the device token?
4. How does firmware currently handle 401, 403, 409, 429, and offline retries?
5. If existing login behavior must be wire-compatible, please provide its **login success and error response examples**; we only have the request and user/company rules.

**Hardware identity note:** Email/password plus serial is account verification, not strong cryptographic proof of the physical unit. A later firmware revision should support a unique hardware credential or monitor-displayed one-time challenge.
