# Abatement Link v2.36.1 — Startup hotfix

Fixes `ReferenceError: React is not defined` seen on the live v2.36 website.

## Changes

- Explicitly import `React` in all JSX component modules so classic JSX transforms work safely.
- Add `vite.config.mjs` with the React plugin to enable the automatic JSX runtime.
- Add regression tests to catch missing React imports or a removed JSX plugin configuration.
- Update package version to `2.36.1`.

## Deployment

- No Supabase SQL changes or backend function changes.
- Verify preflight, tests, and production Vite build on a GitHub hotfix branch before merging to `main`.
- After Netlify deploys, test login, Devices, Projects, Maps and Easy Compliance in a fresh/private browser session.
- If the same error persists, inspect the Netlify deploy commit and browser console/stack trace before making further changes.
