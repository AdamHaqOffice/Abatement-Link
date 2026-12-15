# v2.37 P1 + P2 + P3 local validation

- `npm run preflight`: PASS, zero source issues.
- `npm test`: 111 total: **108 passed, 3 skipped, 0 failed**.
- `node --check` across all Netlify `.js/.mjs` function source: PASS.
- Both P1 and P2 SQL migrations match the prior P1+P2 polished local candidate **byte-for-byte**.
- `npm install`: NOT AVAILABLE (DNS `EAI_AGAIN` for `registry.npmjs.org`).
- `npm run build`: NOT VERIFIED (Vite unavailable without installed dependencies). Do not equate source checks with a production build.
- No live browser or multi-account staging tests; no database migrations; no firmware tests.
- GitHub main and production Netlify were **not modified**.
- Only after explicit release authorization: back up database, staging-apply P1 then P2, run CI production Vite build, multi-role/browser tests, and approve a single deploy.
