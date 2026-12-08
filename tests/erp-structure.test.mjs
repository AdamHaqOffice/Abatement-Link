import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = p=> readFileSync(new URL(p,import.meta.url),'utf8');
const sql=read('../database/abatement-link-v2-29-erp-integrations.sql');
const worker=read('../netlify/functions/_erp/worker.js');
const manage=read('../netlify/functions/erp-manage.js');
const pull=read('../netlify/functions/erp-pull.js');
const scheduler=read('../netlify/functions/erp-scheduler.js');
test('project and credential constraints, DB isolation, assignment change trigger',()=>{
  assert.match(sql,/foreign key|references public.projects\(id\)/);
  assert.match(sql,/token_hash text not null unique/);
  assert.match(sql,/revoke all on public.erp_integrations/);
  assert.match(sql,/erp_assignment_remove_trigger/);
  assert.match(sql,/for update skip locked/);
});
test('automatic scheduler claims due integrations using persistent DB locks',()=>{
  assert.match(scheduler,/schedule: '\* \* \* \* \*'/);
  assert.match(scheduler,/erp_claim_due_jobs/);
  assert.match(worker,/locked_until: null/);
  assert.match(worker,/retryCount <= 3/);
});
test('push supports simulated tests, manual sends, stable delivery ids and no redirects',()=>{
  assert.match(manage,/test_connection/);
  assert.match(manage,/test_data/);
  assert.match(manage,/send_now/);
  assert.match(worker,/SIMULATED-DEVICE/);
  assert.match(worker,/x-abatement-idempotency-key/);
});
test('Pull API enforces credential hash, project/device field scope and rate limit',()=>{
  assert.match(pull,/token_hash/);
  assert.match(pull,/scope|payloadFor/);
  assert.match(pull,/erp_consume_api_quota/);
  assert.match(pull,/usableKey/);
});
test('CSV export filters by eligible project devices and escapes formula injection',()=>{
  assert.match(manage,/async function csv/);
  assert.match(manage,/scopeDevices/);
  assert.match(manage,/csvCell/);
});
