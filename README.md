## v2.37 P1 + P2 + P3 — single deployment candidate (LOCAL ONLY)

This is the complete cumulative version of the P1 safety work, P2 workflow redesign, P2 usability polish, and P3 demo/integration/reporting work. **It has not been published or migrated.**

- **Devices:** compact list, grid, map, project filtering; history protection and verified device connection states.
- **Projects & Locations:** one Project Hub, clearer saved locations and management permissions.
- **Notifications:** follow a device or project, explicit delivery channels, advanced L1–L5 escalation.
- **Sample workspace:** `/demo` shows 5 fictional projects and 5 locations without database writes; no fake compliance records.
- **Integrations:** `/integrations?view=test-bench` for authorized previews, protected simulated loopback POST and external test-delivery logs.
- **Reports:** `/reports` and Project Hub Reports use one server-backed workbench with date presets, coverage/gap warnings and PDF/CSV.

**Staging and single-deploy checklist:** `docs/RELEASE-V2-37-P1-P2-P3-LOCAL.md`.
**Database order:** first `database/abatement-link-v2-37-p1-safety.sql`, then `database/abatement-link-v2-37-p2-subscriptions.sql` after backup and staging review. P3 adds no SQL.

# Abatement Link v2.37 — P1 + P2 usability-polished local candidate

**LOCAL ONLY — NOT PUSHED, MERGED, DEPLOYED OR MIGRATED.** This complete source snapshot combines the previously completed P1 and P2 changes with a further customer-journey and consistency pass. The user will authorize any eventual single deployment separately.

- Review changed flows and limitations: [`docs/V2-37-CUSTOMER-FLOW-POLISH-REVIEW.md`](docs/V2-37-CUSTOMER-FLOW-POLISH-REVIEW.md).
- P1 SQL: `database/abatement-link-v2-37-p1-safety.sql` (not applied).
- P2 SQL: `database/abatement-link-v2-37-p2-subscriptions.sql` (not applied).
- Local verification: 97 tests passing, 3 skipped; 8 JSX files parsed; no real Vite production build or Supabase staging tests yet.

---

## Earlier release notes (historical)

> **v2.36 LOCAL CUMULATIVE RELEASE CANDIDATE — NOT DEPLOYED.** Based on the original complete v2.35 source, preserving the project/compliance/ERP and alarm implementations. Adds an owner-only firmware-readiness panel, a safe offline firmware-capture metadata sanitizer, experimental firmware compatibility docs, and expanded validation tests. Simulator or last-seen data is **not** accepted as physical-firmware proof. See [v2.36 notes](docs/RELEASE-NOTES-V2-36.md) and [v2.36 deployment guide](docs/DEPLOY-CHECKLIST-V2-36.md).

> **v2.35 LOCAL RELEASE CANDIDATE — NOT DEPLOYED.** This cumulative source adds tenant-isolated maps, independently scheduled alarm escalation with SendGrid email delivery, safer inspection approvals and efficient report pagination. It is not production-verified. Start with [v2.35 release notes](docs/RELEASE-NOTES-V2-35.md) and [one-deploy plan](docs/DEPLOY-CHECKLIST-V2-35.md).

> **v2.34 LOCAL CUMULATIVE REVIEW — NOT DEPLOYED.** Builds on the v2.31 source with v2.32 facilities/compliance/report foundation, v2.33 project documents/permissions/closeout and v2.34 optional excursion-to-incident automation. Nothing has been pushed to GitHub, Netlify or Supabase. See [v2.34 release notes](docs/EXPANSION-V2-34-REVIEW.md) and [migration guide](docs/DEPLOY-CHECKLIST-V2-34.md).

> **LOCAL REVIEW BUILD ONLY — v2.32 Major Platform Expansion.** No GitHub push, Netlify deploy, or Supabase migration performed. The changes add optional Facilities/Easy Compliance workspace, versioned inspections, incidents and report services. Read [`docs/EXPANSION-V2-32-REVIEW.md`](docs/EXPANSION-V2-32-REVIEW.md) for implementation status and staging blockers.

# v2.30 — Device-specific secure ingest keys

See [Device Auth v2.30](docs/DEVICE-AUTH-V2-30.md) for firmware changes, SQL migration, legacy compatibility and tests.

**Critical:** v2.30 defaults to disabling legacy shared-secret ingest. To keep current firmware sending during the transition, set `ENABLE_LEGACY_DEVICE_INGEST=true` and keep `DEVICE_INGEST_SECRET` defined on Netlify before deploying. The new firmware should switch to per-device authorization keys. When all devices are migrated, turn legacy mode back off.

---

## v2.29 — ERP & External Systems

See [deployment and testing instructions](docs/ERP-INTEGRATIONS.md). Includes project-scoped Push/Pull, encrypted credentials, scheduled delivery, activity, CSV exports and tests. Do not deploy to production without running `database/abatement-link-v2-29-erp-integrations.sql` and setting `INTEGRATION_ENCRYPTION_KEY`.

# Abatement Link v2.27 All-Device Ingest Simulator

Adds an Ingest page simulator mode that can send live interval/alarm payloads to every visible verified device once per minute.

No SQL patch required. Upload the zip contents to the GitHub repo root and deploy.

# Abatement Link v2.1 - Supabase Live Data Build

This is the first database-backed version of Abatement Link.

## What works

- Email/password signup and login through Supabase Auth.
- Device claiming by serial number.
- Device starts as Not Verified.
- In v2.31, a physical PPM4/RPM logs in with an authorized user account to verify the registration. No browser test-verification button or legacy validation-code verification remains.
- Connected/disconnected status uses last_seen_at and the 3-hour rule.
- Device JSON ingestion through Netlify Function: `/.netlify/functions/ingest-device`.
- Raw payload + parsed readings saved to Supabase.
- Latest metric tiles update from database values.
- Datalog and alarm history are stored in Supabase.
- Supabase Realtime subscriptions refresh dashboards when device/readings/alarm rows change.
- Notification rules are saved in the database.
- Notification logs are queued by ingest when alarm/OK events occur.
- SMS is visible but intentionally disabled for future Plivo integration.
- Companies, members, and company-device sharing are included.
- Deleting a device cascades data, alarms, notification rules/logs, and company-device links.

## Setup

1. Create a Supabase project.
2. In Supabase SQL Editor, run:

   `database/abatement-link-supabase-schema.sql`

3. In Supabase Auth settings, enable email/password signups. Email confirmation can be enabled or disabled depending on how strict you want the test flow to be.
4. In Netlify, add environment variables:

   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `DEVICE_INGEST_SECRET`

5. Netlify build settings:

   - Base directory: blank
   - Build command: `npm run build`
   - Publish directory: `dist`

6. Deploy.

## Device ingest

POST JSON to:

`https://YOUR-SITE.netlify.app/.netlify/functions/ingest-device`

Headers:

`content-type: application/json`
`x-ingest-secret: YOUR_DEVICE_INGEST_SECRET`

Example body:

```json
{
  "unique_id": "14374082",
  "JobNo": "41399",
  "TS": "03/24/26,03:10:00",
  "Count": "1",
  "RoomNo1": "1",
  "Event1": "PRESSURE R1S1 INTERVAL -13.860 SET MENU PASSWORD",
  "UpLim1": "-6.494 SET MENU PASSWORD",
  "LowLim1": "-23.988 SET MENU PASSWORD"
}
```

**v2.31:** The legacy `validation_code` in JSON does **not** verify a device. For the real login and per-device token contract, see `docs/DEVICE-LOGIN-V2-31.md`. The shared-secret example above is for transitional legacy ingest only, and requires `ENABLE_LEGACY_DEVICE_INGEST=true`.

## Notes

- SMS/Plivo is not wired yet. Notification logs store `future-plivo` when SMS is eventually enabled.
- Email notification delivery is not wired yet; rules/logs are database-functional, but provider delivery should be added after the app foundation is stable.
- Push permission request exists in the UI, but true Web Push delivery needs a VAPID/server worker integration in a later version.


## v2.1 debug fix

This version disables service-worker/offline caching while the Supabase live-data build is being tested. This prevents old cached bundles from showing a blank page after deploys. It also adds a visible startup error screen so browser runtime errors are no longer silent blank pages.


## v2.7 notes

- Fixed parser bug where `R1S1` numbers could be mistaken for the reading value.
- Datalog now separates event type from alarm state.
- INTERVAL data inside limits is stored as OK, not High.
- Ingest page includes Start Live Data simulator that posts believable readings every minute while the page is open.
- Ingest endpoint accepts secret by `x-ingest-secret` header, `secret` query string, or `secret` field in JSON body.


## v2.8 alarm simulation update

- Parses real device alarm strings: `HIGH ALARM`, `LOW ALARM`, and `OK ALARM`.
- `OK ALARM` resolves active alarms after the value returns to range.
- The live-data simulator now sends mostly normal `INTERVAL` records, occasionally sends out-of-range `HIGH ALARM` or `LOW ALARM`, then sends an `OK ALARM` recovery sample.
- No Supabase SQL patch is required for this update.

## v2.11 real phone push + device search

New in v2.11:
- Real browser/phone push notifications using Web Push/VAPID.
- `/push-sw.js` service worker for alarm notifications.
- Ingest function sends phone pushes for enabled High, Low, and OK alarm notifications.
- Device page notification settings now has an Enable phone alerts button.
- Devices page includes a typeahead filter beside Your devices for company, device type, name, and serial number.

Existing Supabase projects must run:
`database/abatement-link-v2-11-real-push-patch.sql`

New Netlify env vars:
- `VITE_VAPID_PUBLIC_KEY`
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT=mailto:support@abatement.ca`

To generate VAPID keys without local Node/npm after deploying this build once, open:
`https://YOUR-SITE.netlify.app/.netlify/functions/generate-vapid?secret=YOUR_DEVICE_INGEST_SECRET`

Then copy the returned values into Netlify env vars and clear cache/redeploy.

## v2.14 notes

This build uses v2.11 as the baseline and adds:

- Device detail reminders for alarm setup: users are told to set off an alarm with their desired alarm points because Abatement Link cannot know alarm points until the unit sends HIGH ALARM / LOW ALARM / OK ALARM data.
- Device detail reminder for live interval setup: if there is no current interval data, the page tells users to go to Communications > Cloud Setup > Cloud Intervals on the device.
- Pending company email access: admins can add an email before that person has an account. The pending email is shown in the company. When that email signs up, the database trigger automatically creates their company membership so they can see shared devices.
- Clear roles: Admins can add/delete users and devices. Viewers can view shared devices/data only.

Existing databases should run:

```sql
database/abatement-link-v2-14-device-setup-company-invites-patch.sql
```

## v2.15 CSV export + QA seed data

Device detail pages now include a **Download CSV** button. The export modal lets the user choose all days or a date range, and optionally thin normal datalog rows by downloading every 2nd, 5th, 10th, 50th, or 100th record. Alarm rows are always included.

For QA/demo data, run this optional SQL file in Supabase SQL Editor:

```txt
database/abatement-link-v2-15-seed-20-test-devices.sql
```

At the top of that file, change `seed_user_email` if your test account is not `abatetester1@yopmail.com`.

## v2.16 duplicate serial ownership transfer

This build adds safe handling for a serial number that is already registered:

- Add Device now checks the serial through a protected Netlify function.
- If the serial already exists, the UI warns: "This device already exists, if you verify it all previous data may be deleted and ownership will be moved to this account."
- The user can still add the device as **Not Verified**.
- After an authorized physical-device login verifies that new claim, the device page asks whether to:
  - keep previous datalog/alarm history and move it to the new account, or
  - delete previous datalog/alarm history and start fresh.
- The old registration is removed after the user makes that choice.

Existing databases must run:

```txt
database/abatement-link-v2-16-serial-takeover-patch.sql
```

This patch removes the unique serial-number constraint so a pending Not Verified claim can exist while the old registration is still active.


## v2.18 real firmware JSON ingest update

This build updates the parser and ingest simulator for the real PPM/RPM firmware JSON format:

- Interval JSON supports `Count` plus numbered fields: `RoomNo1`, `Event1`, `UpLim1`, `LowLim1`, etc.
- Alarm JSON supports the single-sensor shape: `RoomNo`, `Event`, `UpLim`, `LowLim`.
- Event parsing now supports both `R1S1` and firmware spacing like `R1 S1`.
- Timestamp parsing now supports comma-separated and space-separated device timestamps, including spaces around colons.
- Numeric parsing preserves spaced negative values like `- 0.0001inWC`.
- Ingest samples and the live simulator now use firmware-style pressure units and alarm messages.

No Supabase patch is required for v2.18.

## v2.19 Projects MVP

Adds the first Projects framework for Abatement Link, with ICRA / Healthcare Construction as the first project type.

### Deploy notes

Run this Supabase patch before using Projects:

```txt
database/abatement-link-v2-19-projects-mvp-patch.sql
```

This patch adds project tables, RLS policies, project type seed data, project asset assignments, project requirements, project events, corrective actions, and draft report records.

### What Projects do in this version

- Adds Projects navigation.
- Allows creating ICRA / Healthcare Construction projects.
- Allows assigning existing Abatement Link devices to a project with assignment timestamps.
- Allows removing a device without deleting historical project association.
- Allows starting, pausing, and completing a project.
- Allows recording project requirements with effective timestamps.
- Allows documenting project events and corrective actions.
- Shows a project dashboard using existing readings, alarms, and devices.

Projects do not duplicate raw measurement data. Existing device_readings remain the source of truth.


## v2.20 real PPM4/RPM firmware payload structure

This build updates the device ingest and UI to match the current PPM4/RPM JSON examples:

- Alarm payloads are single-event objects using `unique_id`, `JobNo`, `RoomNo`, `TS`, `Event`, `UpLim`, and `LowLim`.
- The alarm state comes from the `Event` string. `HIGH ALARM`, `LOW ALARM`, and `OK ALARM` are handled explicitly.
- Interval payloads use `Count` with numbered `RoomNo1/Event1/UpLim1/LowLim1` through the sent count.
- `INTERVAL` readings update live/latest status only and no longer create alarm events just because the value is outside the limits.
- R/S points are no longer clamped to two sensors. Payloads such as `R10S10` are stored and displayed as their actual point.
- Device detail now shows a dynamic latest-points grid and a flat datalog matching the payload event structure.
- The live-data reminder now looks at recent interval/latest metric timestamps and recent device `last_seen_at`, so it does not stay visible after live data is flowing.

Existing databases should also run:

```txt
database/abatement-link-v2-20-firmware-payloads-patch.sql
```

That patch fixes a company-invite RLS issue that can show `permission denied for table users` when a normal logged-in user opens the app.


## v2.21 live map dashboard

This build adds the first map-command-center MVP:

- New **Map** section in the bottom navigation.
- Company/project scoped dashboard views.
- Floorplan creation with optional uploaded image stored as a data URL for the MVP.
- Blank-layout mode with simple click-to-click wall drawing.
- Zoom, reset, and pan controls for map-style viewing.
- Drag connected monitors onto a floorplan.
- Live markers show the best available live pressure/metric value.
- Active alarms turn map markers red and pulse.
- Offline devices show gray.
- Manual scrubber / HEPA placeholders can be placed now; real HEPA life telemetry can be connected later.
- Right-side live status and alarm history panels for the selected company/project view.

Existing databases should run:

```txt
database/abatement-link-v2-21-map-dashboard-patch.sql
```

For fresh installs, run the base schema and previous patches through v2.20 first, then run the v2.21 patch.


## v2.22 floorplan map MVP polish

This version hardens the floorplan system introduced in v2.21:

- Keeps map layouts compatible with uploaded images and blank maps.
- Ensures layout data can hold walls, zones, labels, and arrows as the drawing tools expand.
- Adds metadata/index support for placed equipment and floorplan assets.

Existing databases should run:

```txt
database/abatement-link-v2-22-floorplan-map-mvp-patch.sql
```

## v2.23 areas / sub-views

This version adds company/project sub-views such as **Left Hospital Wing**, **Right Wing**, **Floor 3**, or **Containment Zone A**.

- Adds **Areas** under a company, project, or personal scope.
- Lets a user assign devices to an area.
- Map/dashboard views can now be filtered by area.
- Floorplans can belong directly to an area.

Existing databases should run:

```txt
database/abatement-link-v2-23-area-views-patch.sql
```

## v2.24 equipment and scrubber / HEPA assets

This version adds better map support for non-monitor equipment.

- Add manual scrubbers and other equipment onto floorplans.
- Store scrubber metadata such as HEPA life %, runtime hours, install date, and notes.
- Scrubber markers turn attention colors when HEPA life is low.
- This is ready for future live scrubber telemetry when the devices/software expose it.

Existing databases should run:

```txt
database/abatement-link-v2-24-equipment-assets-patch.sql
```

## v2.25 drawing tools

This version adds the next layer of floorplan drawing controls.

- Draw wall lines.
- Draw zone boxes.
- Add labels.
- Add pressure-direction arrows.
- Clear the drawing layer without deleting devices or equipment.
- Drawing data is stored in `floorplans.layout_json` as `walls`, `zones`, `labels`, and `arrows`.

Existing databases should run:

```txt
database/abatement-link-v2-25-drawing-tools-patch.sql
```

For an upgraded database, run the patches in order from v2.21 through v2.25. For a fresh database, run the base schema, then all patches in order.


## v2.26 map-first command center cleanup

This build simplifies the Map section so the map/floorplan is the main focus.

- Removed area/sub-view setup from the Map UI.
- Added a compact top toolbar with view selector, map loader, new-map button, autosave indicator, and zoom controls.
- Keeps map creation simple: click +, name the map, upload an optional floorplan image, create it.
- Adds Auto-place so devices can be dropped onto the map immediately and dragged into position.
- Keeps alarm history and live device status on the right rail.
- Adds a Supabase RLS repair patch for floorplan creation/asset placement.

Run:

```txt
database/abatement-link-v2-26-map-first-rls-fix.sql
```

## v2.28 alarm escalation + map/device details

This build adds the first proper alarm escalation system and improves the map/device flow.

### Escalation system

- New Escalation page.
- Default 5-level escalation ladder:
  - Level 1: Device owner / job tech immediately
  - Level 2: Company admins after 5 minutes
  - Level 3: Project / site lead after 15 minutes
  - Level 4: Safety / infection control after 30 minutes
  - Level 5: Emergency contact after 60 minutes
- Active alarms now track current escalation level, next escalation time, acknowledgement, snooze, and escalation history.
- Acknowledge pauses escalation.
- Snooze pauses escalation until the snooze expires.
- Repeat escalation messages can continue at the policy repeat interval while the alarm remains active.
- Phone push is sent when VAPID is configured; email/SMS escalation logs are staged for provider integration.

### Map improvements

- Clicking a device icon on the map opens a small detail tab beside the icon.
- The detail tab shows serial, model, live value, active alarm state, escalation status, acknowledge/snooze buttons, and a link to the device page.
- Device pages now show whether the device is part of a map/dashboard and provide direct links back to those maps.

Existing databases should run:

```txt
database/abatement-link-v2-28-alarm-escalation-patch.sql
```

## v2.31 — Physical device login & verification (new)
A registered PPM4/RPM remains **Not Verified** until a user enters their Abatement Link email/password on the physical monitor. The monitor sends `{email,password,only_token:true,unique_id}` to `POST /api/v1/devices/login`; Abatement Link verifies authorization, then returns a unique revocable device token for regular ingest. No user login session/JWT is given to firmware. See [docs/DEVICE-LOGIN-V2-31.md](docs/DEVICE-LOGIN-V2-31.md). Apply `database/abatement-link-v2-31-physical-login.sql` after v2.30. Set `DEVICE_LOGIN_RATE_KEY` in Netlify (`openssl rand -hex 32`). The vendor's response format is still unconfirmed; firmware changes are required. Ingest cannot verify devices using six-digit codes and the browser test-verification button is removed.

## v2.37 combined local candidate (not deployed)

The cumulative P1 + P2 change set, migration order, acceptance tests, and deployment gates are documented in `docs/RELEASE-V2-37-P1-P2-COMBINED-LOCAL.md`. Do not publish to GitHub, run Supabase SQL, or trigger Netlify without explicit authorization.
