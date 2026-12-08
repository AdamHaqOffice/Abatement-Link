# Physical PPM4 / RPM firmware compatibility matrix (December 3, 2026)

## Confirmed from existing discussion

- The PPM4 currently sends a login request with JSON field names `email`, `password`, `only_token: true`, `unique_id`.
- Account holder or an authorized member of the same company may be permitted to verify a preregistered device.
- The firmware is intended to keep **the Abatement Connect wire protocol** while the firmware team changes the server endpoint.
- Micro has offered untested firmware free of charge. No successful physical Abatement Link login or upload is proven.

## Not yet confirmed (must not be assumed)

- Real Abatement Connect login success JSON/status, including exact casing, data types, expiry, token names, headers.
- Failure response JSON/status and firmware retry/lockout behavior.
- Actual upload destination path, auth headers or body credential fields after login.
- TLS certificate handling and how the device stores/refreshes any session credential.
- Whether the firmware honors the proposed Abatement Link `token` / Bearer flow. That is an **unverified proposal**, not a firmware specification.

## Required firmware test evidence

1. Device serial registered in Link as Not Verified before physical login.
2. Firmware build version and configured destination recorded (but no user password or tokens).
3. Login method, path, content type, request **field names only**, response status and response **field names only**.
4. Next interval upload method, path, headers **names only**, serial relationship, server status, timing and last-seen match.
5. Forced HIGH, LOW and return-to-OK ALARM uploads; distinguish them from interval readings.
6. Behavior on 401, 403, 409, 429, 5xx and network loss; no unauthenticated fallback.
7. Retest after reboot, connection drop, and expired/revoked authentication.

## Critical implementation principle

Do not force new firmware features to accommodate server assumptions when compatibility can instead be implemented in a narrowly scoped authenticated Link adapter. Do not add publicly reachable endpoint that silently accepts unauthenticated telemetry. Never persist passwords/tokens in diagnostics, emails, analytics or browser-facing tables.
