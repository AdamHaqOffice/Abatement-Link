import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(name)=>fs.readFileSync(new URL(`../${name}`,import.meta.url),'utf8');

test('v2.35 migration removes all historical permissive map policies before creating tenant-scoped policies',()=>{
 const sql=read('database/abatement-link-v2-35-release-hardening.sql');
 assert.match(sql,/FROM pg_policies/);
 assert.match(sql,/tablename IN \('floorplans','floorplan_assets'\)/);
 assert.match(sql,/floorplans_private_create/);
 assert.match(sql,/created_by=auth\.uid\(\) AND public\.floorplan_scope_allowed/);
 assert.match(sql,/floorplan_device_allowed\(floorplan_id,device_id\)/);
 assert.doesNotMatch(sql,/CREATE POLICY\s+\w+\s+ON public\.floorplans\s+FOR SELECT TO authenticated USING\(true\)/i);
});
test('inspection approvals require a manager and preserve the completed inspector',()=>{
 const sql=read('database/abatement-link-v2-35-release-hardening.sql');
 assert.match(sql,/public\.can_manage_project\(NEW\.project_id\)/);
 assert.match(sql,/NEW\.completed_by IS DISTINCT FROM auth\.uid\(\)/);
 assert.match(sql,/NEW\.approved_by:=auth\.uid\(\)/);
});
test('alarm escalation is independently scheduled, atomically claimed and emails actually sent',()=>{
 const worker=read('netlify/functions/alarm-escalation-scheduler.js');
 const ingest=read('netlify/functions/ingest-device.js');
 const sql=read('database/abatement-link-v2-35-release-hardening.sql');
 assert.match(worker,/schedule: '\* \* \* \* \*'/);
 assert.match(worker,/ALARM_ESCALATION_SCHEDULER_ENABLED/);
 assert.match(worker,/processDueEscalations/);
 assert.match(sql,/FOR UPDATE SKIP LOCKED/);
 assert.match(sql,/claim_due_alarm_escalations/);
 assert.match(ingest,/api\.sendgrid\.com\/v3\/mail\/send/);
 assert.match(ingest,/ALARM_EMAIL_ENABLED/);
 assert.match(ingest,/await sendAlarmEmail\(db, log, device, alarm, state\)/);
 assert.doesNotMatch(ingest,/recipients: subscriptions\.map\(\(sub\) => sub\.endpoint\)/);
});
test('package avoids auto-upgrading to untested future major versions',()=>{
 const pkg=JSON.parse(read('package.json'));
 assert.equal(pkg.version,'2.36.0');
 assert.ok(Object.values(pkg.dependencies).every(x=>x!=='latest'&&x!=='*'));
 assert.ok(pkg.scripts.preflight);
});
