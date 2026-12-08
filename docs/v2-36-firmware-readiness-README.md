# Abatement Link v2.36 — Firmware Readiness Patch (LOCAL)

Prepared December 3, 2026 from the v2.35 release plan and firmware handoff.

**This is a tested preparatory patch, not a new cumulative site build.** The full v2.35 source archive is unavailable in this conversation. It has not been merged, published, deployed, or used with physical hardware.

Included:
- Conservative admin-only ready-to-wire `DeviceConnectionReadiness` UI component (React) and pure readiness logic.
- Offline HTTP exchange metadata sanitizer that does not write passwords, tokens, serials, event values or URLs with query parameters.
- Unit tests for the logic and sanitizer.
- Compatibility matrix separating verified facts from unknown Abatement Connect protocol details.
- Integration notes for merging with the true v2.35 cumulative codebase later.

Run test suite from the folder using `node --test tests/*.test.mjs`. No npm install or credentials needed.

The pending firmware is an endpoint-only experimental build. The proposed token-based response and `Authorization: Bearer` upload format in the earlier v2.31 handoff was **not confirmed** by the firmware vendor. This patch explicitly avoids taking those assumptions as fact.
