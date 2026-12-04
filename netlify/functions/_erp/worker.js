import { randomUUID } from "node:crypto";
import { eligibleDevices, scopeDevices, payloadFor, nextSync, canManage } from './core.js';
import { safeOutbound, unseal } from './security.js';
import { nextRetry } from './rules.js';

const cleanError = error => {
  let text = String(error?.message || error || 'Delivery error');
  if(error?.name==='TimeoutError'||error?.name==='AbortError')text='Request timed out.';
  else if(/getaddrinfo|ENOTFOUND|ECONNREFUSED|fetch failed/i.test(text))text='Destination server unavailable or DNS could not be resolved.';
  return text.replace(/abl_[A-Za-z0-9_-]+/g,'[REDACTED]').slice(0,250);
};
export async function deliver(db, integration, { simulated = false, connectionOnly = false } = {}) {
  const now = new Date();
  let status = null, count = 0, accepted = false, err = null;
  try {
    if (!await canManage(db, integration.project_id, integration.created_by)) {
      await db.from('erp_integrations').update({status:'paused',next_due_at:null,locked_until:null,last_error:'Integration creator no longer has project management access.'}).eq('id',integration.id);
      throw new Error('Integration paused: creator no longer has project management access.');
    }
    const devices = scopeDevices(integration, await eligibleDevices(db, integration.project_id));
    if (integration.device_scope === 'one' && !devices.length) {
      await db.from('erp_integrations').update({ status: 'paused', next_due_at: null, locked_until: null, last_error: 'Selected device was removed from the project.' }).eq('id', integration.id);
      throw new Error('Selected device was removed from the project; integration paused.');
    }
    count = devices.length;
    if (!count && !connectionOnly) throw new Error('No devices assigned to project.');
    const payload = connectionOnly
      ? { schema_version: '1.0', type: 'connection_test', simulated: true, sent_at: now.toISOString(), integration_id: integration.id }
      : simulated
        ? { schema_version: '1.0', simulated: true, type: 'simulated_test', delivery_id: integration.delivery_id || randomUUID(), delivered_at: now.toISOString(), project: { id: 'SIMULATED-PROJECT' }, devices: [{ device_id: 'SIMULATED-DEVICE', simulated: true, readings: [{metric:'pressure',value:-0.012,unit:'inWC',recorded_at:now.toISOString()}], alarms: [] }] }
        : { ...(await payloadFor(db, integration, { limit: 200 })), type: 'monitoring_sync', simulated: false, delivery_id: integration.delivery_id, delivered_at: now.toISOString() };
    const auth = unseal(integration.encrypted_auth);
    const headers = { 'x-abatement-delivery-id': integration.delivery_id || randomUUID(), 'x-abatement-simulated': simulated || connectionOnly ? 'true' : 'false' };
    if (auth?.type === 'bearer') headers.authorization = `Bearer ${auth.secret}`;
    if (auth?.type === 'api_key') headers[auth.header] = auth.secret;
    // Keep a single payload for ordinary syncs; split oversized device arrays into
    // bounded parts with stable batch-specific idempotency keys.
    const isRealSync = !simulated && !connectionOnly;
    const batches = isRealSync && (payload.devices.length > 20 || JSON.stringify(payload).length > 350000)
      ? Array.from({length:Math.ceil(payload.devices.length/20)},(_,index)=>({ ...payload, devices:payload.devices.slice(index*20,(index+1)*20), batch_index:index+1, batch_total:Math.ceil(payload.devices.length/20) }))
      : [payload];
    for (let index=0; index<batches.length; index++) {
      const outbound=batches[index];
      const batchHeaders={...headers, 'x-abatement-idempotency-key':`${integration.delivery_id || outbound.delivery_id || 'test'}:${index+1}`};
      const response=await safeOutbound(integration.destination_url,outbound,batchHeaders);
      status=response.status;
      if(!response.accepted) throw new Error(response.status===401||response.status===403?'Authentication failed at ERP destination. Check the API key or bearer token.':response.redirected?'Destination redirected request; redirects are blocked.':`Destination returned HTTP ${status} (batch ${index+1}/${batches.length}).`);
    }
    accepted = true;
  } catch (e) { err = cleanError(e); }
  const action = connectionOnly ? 'connection_test' : simulated ? 'simulated_test' : 'delivery';
  if (!connectionOnly && !simulated) {
    // Retries stay attached to the same delivery_id for receiver idempotency.
    const retryCount = accepted ? 0 : integration.retry_count + 1;
    const wasPaused = !!err && /integration paused|creator no longer has project management access|Selected device was removed/i.test(err);
    const authFailure = !!err && /Authentication failed at ERP destination/.test(err);
    const retry = !accepted && !wasPaused && !authFailure && retryCount <= 3;
    const next = wasPaused || authFailure ? null : retry ? nextRetry(retryCount, now) : nextSync(integration.frequency, now);
    await db.from('erp_integrations').update({
      ...(authFailure ? {status:'error'} : {}),
      locked_until: null,
      retry_count: retry ? retryCount : 0,
      delivery_id: retry ? integration.delivery_id : null,
      next_due_at: next,
      last_success_at: accepted ? now.toISOString() : integration.last_success_at,
      last_error: accepted ? null : err,
      updated_at: now.toISOString(),
    }).eq('id', integration.id);
  }
  await db.from('erp_activity').insert({ integration_id: integration.id, action, method: 'push', delivery_id: integration.delivery_id, device_count: count, http_status: status, success: accepted, detail: accepted ? 'HTTP response accepted; ERP import not confirmed.' : err, next_due_at: !connectionOnly && !simulated ? (await db.from('erp_integrations').select('next_due_at').eq('id',integration.id).single()).data?.next_due_at : null });
  return { ok: accepted, status, device_count: count, message: accepted ? 'Delivery accepted by destination (import not confirmed).' : err };
}
