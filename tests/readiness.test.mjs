import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceConnectionReadiness } from '../src/lib/deviceConnectionReadiness.mjs';

const NOW = '2026-12-03T18:00:00Z';
const defaults={now:NOW};
test('serial registration is not physical verification',()=>{
 const state=deviceConnectionReadiness({...defaults,registered:true});
 assert.equal(state.steps[0].state,'complete');
 assert.equal(state.steps[1].state,'pending');
 assert.equal(state.readyForPhysicalPilot,false);
});
test('recent physical upload plus verification is not enough if firmware still untested',()=>{
 const state=deviceConnectionReadiness({...defaults,registered:true,verified:true,latestTelemetryReceivedAt:'2026-12-03T17:59:00Z'});
 assert.equal(state.readyForPhysicalPilot,false);
 assert.equal(state.steps[2].state,'complete');
});
test('validated, verified, recent physical upload can mark pilot ready',()=>{
 const state=deviceConnectionReadiness({...defaults,registered:true,verified:true,latestTelemetryReceivedAt:'2026-12-03T17:59:00Z',firmwareTestStatus:'validated'});
 assert.equal(state.readyForPhysicalPilot,true);
});
test('stale uploads are not current',()=>{
 const state=deviceConnectionReadiness({...defaults,registered:true,verified:true,latestTelemetryReceivedAt:'2026-12-03T17:00:00Z',firmwareTestStatus:'validated'});
 assert.equal(state.steps[2].state,'stale');
 assert.equal(state.readyForPhysicalPilot,false);
});
test('future timestamps are not trusted',()=>{
 const state=deviceConnectionReadiness({...defaults,latestTelemetryReceivedAt:'2027-12-03T18:00:00Z'});
 assert.equal(state.steps[2].state,'pending');
});
test('an alarm is pending until explicitly captured from physical device',()=>{
 const state=deviceConnectionReadiness({...defaults});
 assert.equal(state.steps[3].state,'pending');
 assert.equal(deviceConnectionReadiness({...defaults,latestPhysicalAlarmReceivedAt:'2026-12-03T17:00:00Z'}).steps[3].state,'complete');
});
test('unknown firmware statuses are not validated',()=>{
 assert.equal(deviceConnectionReadiness({...defaults,firmwareTestStatus:'success'}).firmware.state,'not_tested');
});
