# Abatement Link v2.36.1 — Startup hotfix

Fixes `ReferenceError: React is not defined` seen on the live v2.36 website.

## Changes
- Explicitly import React in all JSX component modules for classic JSX builds.
- Enable React's automatic JSX runtime through `vite.config.mjs`.
- Add startup JSX regression tests.
- Update package version to 2.36.1.

## Deployment
- No Supabase SQL changes or backend function changes.
- Run preflight, tests and production Vite build in GitHub Actions before merging.
- After the Netlify deployment, test login, Devices, Projects, Maps and Easy Compliance in a fresh browser session.
