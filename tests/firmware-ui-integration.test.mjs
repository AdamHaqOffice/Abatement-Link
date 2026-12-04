import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src=readFileSync(new URL('../src/App.jsx', import.meta.url),'utf8');
const component=readFileSync(new URL('../src/components/DeviceConnectionReadiness.jsx', import.meta.url),'utf8');
test('device connection panel remains owner-only',()=>{
 assert.match(src,/session\?\.user\?\.id === device\.owner_id && <DeviceConnectionReadiness/);
});
test('simulator and server last-seen timestamps are not passed as physical evidence',()=>{
 const mounted=src.match(/<DeviceConnectionReadiness[\s\S]*?\/>/);
 assert.ok(mounted, 'readiness panel mounted in authenticated device view');
 assert.match(mounted[0],/lastServerContactAt=\{device\.last_seen_at \|\| null\}/);
 assert.match(mounted[0],/latestTelemetryReceivedAt=\{null\}/);
 assert.match(mounted[0],/latestPhysicalAlarmReceivedAt=\{null\}/);
 assert.match(mounted[0],/firmwareTestStatus="not_tested"/);
 assert.match(component,/not proof of a physical connection/);
});
test('firmware-ready files are part of release preflight',()=>{
 const check=readFileSync(new URL('../scripts/release-preflight.mjs', import.meta.url),'utf8');
 assert.match(check,/DeviceConnectionReadiness\.jsx/);
 assert.match(check,/inspect-firmware-capture\.mjs/);
});
