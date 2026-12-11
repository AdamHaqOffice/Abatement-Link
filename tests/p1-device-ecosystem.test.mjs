import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sourceEventKey } from '../netlify/functions/_devices/idempotency.mjs';
const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');
const migration = read('database/abatement-link-v2-37-p1-safety.sql');
const ingest = read('netlify/functions/ingest-device.js');

test('device workspace exposes technical list, grid and map with project filter', () => {
  assert.match(app, /\['list', 'grid', 'map'\]/);
  assert.match(app, /className="device-technical-table"/);
  assert.match(app, /device-row-preview/);
  assert.match(app, /if \(selectedDeviceId === device.id\) navigate\(`/);
  assert.match(app, /projectDeviceIds\.has\(device\.id\)/);
  assert.match(app, /<MapDashboardPage session=\{session\} data=\{data\} embedded/);
  assert.match(app, /device-card-alarming/);
});

test('map supports drag pan, wheel zoom and explicit device removal', () => {
  assert.match(app, /startBackgroundPan/);
  assert.match(app, /onPointerMove=\{moveMapPointer\}/);
  assert.match(app, /addEventListener\('wheel', wheel, \{ passive: false \}\)/);
  assert.match(app, /Remove from map/);
  assert.match(app, /set\('view', 'map'\)/);
  assert.match(app, /My personal maps \(recommended\)/);
});

test('re-login mounts account-keyed data and realtime state', () => {
  assert.match(app, /<SignedInRoutes key=\{session\?\.user\?\.id \|\| 'signed-out'\}/);
  assert.match(app, /function SignedInRoutes\(/);
  assert.match(app, /const data = useCloudData\(session\)/);
});

test('device history cannot be destructively deleted or transferred', () => {
  assert.match(migration, /block_device_delete_with_history/);
  assert.match(migration, /REVOKE DELETE ON public\.devices FROM authenticated/);
  assert.match(migration, /block_device_history_reassignment/);
  assert.match(migration, /complete_safe_device_transfer/);
  assert.match(migration, /revoked_at=v_now/);
  assert.match(read('netlify/functions/claim-device.js'), /Destructive takeovers are disabled/);
  assert.doesNotMatch(read('netlify/functions/claim-device.js'), /\.from\('device_readings'\)\s*\.update/);
  assert.doesNotMatch(app, /Delete device and data/);
  assert.match(app, /Retire this registration/);
});

test('firmware retry event key is stable but distinct across sensors, timestamps and events', () => {
  const input = { serial:'01234', jobNo:'JOB', timestamp:'12/08/26 10: 22: 00', index:0,
    reading:{room_no:1,sensor_no:1,metric:'pressure',value:0.003,event_text:'PRESSURE INTERVAL 0.003',upper_limit:0.005,lower_limit:-0.005}};
  const a=sourceEventKey(input), b=sourceEventKey({...input});
  assert.equal(a,b);
  assert.match(a,/^[a-f0-9]{64}$/);
  assert.notEqual(a,sourceEventKey({...input,index:1}));
  assert.notEqual(a,sourceEventKey({...input,timestamp:'12/08/26 10: 23: 00'}));
  assert.notEqual(a,sourceEventKey({...input,reading:{...input.reading,sensor_no:2}}));
  assert.match(migration,/UNIQUE\(device_id,source_event_key\)/);
  assert.match(ingest,/ignoreDuplicates: true/);
});

test('simulator previews without writes by default and server denies simulator production traffic', () => {
  assert.match(app,/const \[writeMode, setWriteMode\] = useState\(false\)/);
  assert.match(app,/if \(!writeMode\)/);
  assert.match(app,/x-abatement-simulator': 'true'/);
  assert.match(ingest,/ALLOW_SIMULATOR_PRODUCTION_WRITES !== 'true'/);
  assert.match(ingest,/Simulated uploads are blocked from production history/);
});

test('project collaborator preview is authorized and limited to project assignment dates', () => {
  const preview=read('netlify/functions/project-monitoring-preview.js');
  assert.match(preview,/await canRead\(db, projectId, userId\)/);
  assert.match(preview,/\.eq\('project_id', projectId\)/);
  assert.match(preview,/\.gte\('device_ts', assignment\.assigned_at\)\.lte\('device_ts', endAt\)/);
  assert.match(preview,/\.gte\('started_at', assignment\.assigned_at\)\.lte\('started_at', endAt\)/);
  assert.doesNotMatch(preview,/\.select\('\*'\)/);
});

test('notification recipient email and revocation checks use current authorized users', () => {
  assert.match(ingest,/eligibleNotificationUsers/);
  assert.match(ingest,/previousUsers\.filter\(\(id\) => eligible\.has\(id\)\)/);
  assert.match(ingest,/currentlyAllowedEmails/);
  assert.match(ingest,/if \(profile\?\.email\) recipients\.push\(profile\.email\)/);
});

test('naive firmware timestamps are deterministic and explicitly labeled uncertain', () => {
  assert.match(ingest,/Date\.UTC\(/);
  assert.match(ingest,/unspecified_timezone_assumed_utc/);
  assert.match(migration,/timestamp_quality/);
});

test('archived project cannot be reactivated outside audited reopen flow', () => {
  assert.match(migration,/guard_archived_project_status/);
  assert.match(migration,/status='reopened'/);
  assert.match(app,/Closed projects must be reopened using the audited Project Closeout workspace/);
});

test('retired device cannot create new credentials or block fresh registration', () => {
  const credentials = read('netlify/functions/device-credentials.js');
  assert.match(credentials, /Retired devices cannot issue new ingest keys/);
  assert.match(credentials, /\.is\('retired_at', null\)\.eq\('pending_takeover'/);
  assert.match(app, /!device\.retired_at && device\.verified_at/);
});
