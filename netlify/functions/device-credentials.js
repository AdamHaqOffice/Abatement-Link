import { createClient } from '@supabase/supabase-js';
import { generateDeviceToken, hashDeviceToken } from './_devices/auth.js';

function respond(code, payload) {
  return { statusCode: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(payload) };
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { error: 'Use POST.' });
  if (Buffer.byteLength(event.body || '') > 8192) return respond(413, { error: 'Request too large.' });
  const jwt = /^Bearer\s+(.+)$/i.exec(String(event.headers.authorization || event.headers.Authorization || ''))?.[1];
  if (!jwt) return respond(401, { error: 'Sign in first.' });
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return respond(503, { error: 'Device management is not configured.' });

  let request;
  try { request = JSON.parse(event.body || '{}'); } catch { return respond(400, { error: 'Invalid JSON.' }); }
  const { action, deviceId, keyId } = request;
  if (!['list', 'create', 'revoke'].includes(action) || !/^[0-9a-f-]{36}$/i.test(String(deviceId || ''))) return respond(400, { error: 'Invalid request.' });
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await db.auth.getUser(jwt);
  if (authError || !user) return respond(401, { error: 'Session expired. Sign in again.' });

  // Issuing a device key is deliberately an owner-only operation. Sharing a device
  // or having access to its monitoring data never authorizes key issuance.
  const { data: device, error: deviceError } = await db.from('devices')
    .select('id, owner_id, serial_number, verified_at, pending_takeover, takeover_finalized_at, retired_at')
    .eq('id', deviceId).maybeSingle();
  if (deviceError) return respond(503, { error: 'Could not load device.' });
  if (!device || device.owner_id !== user.id) return respond(403, { error: 'Only the device owner can manage its ingest keys.' });

  const { data: keys, error: listError } = await db.from('device_ingest_keys')
    .select('id, token_hint, created_at, expires_at, revoked_at, last_used_at')
    .eq('device_id', deviceId).order('created_at', { ascending: false }).limit(30);
  if (listError) return respond(503, { error: 'Could not load device keys. Apply the v2.30 SQL migration.' });
  if (action === 'list') return respond(200, { keys });

  if (action === 'create') {
    if (device.retired_at) return respond(409, { error: 'Retired devices cannot issue new ingest keys.' });
    if (!device.verified_at || (device.pending_takeover && !device.takeover_finalized_at)) {
      return respond(409, { error: 'Finish verifying ownership of this physical device before creating an ingest key.' });
    }
    const { data: conflicting, error: conflictError } = await db.from('devices')
      .select('id').eq('serial_number', device.serial_number).neq('id', device.id).is('retired_at', null).eq('pending_takeover', false).not('verified_at', 'is', null).limit(1);
    if (conflictError) return respond(503, { error: 'Could not confirm serial ownership.' });
    if (conflicting?.length) return respond(409, { error: 'Another verified registration exists for this serial. Finalize the device takeover first.' });
    const active = (keys || []).filter((key) => !key.revoked_at && new Date(key.expires_at).getTime() > Date.now());
    if (active.length >= 2) return respond(409, { error: 'Revoke an old key before generating another (maximum two active keys).' });
    const durationDays = [30, 90, 365].includes(Number(request.durationDays)) ? Number(request.durationDays) : 365;
    const token = generateDeviceToken();
    const expiresAt = new Date(Date.now() + durationDays * 86400000).toISOString();
    const { data: created, error: createError } = await db.from('device_ingest_keys').insert({
      device_id: deviceId,
      created_by: user.id,
      token_hash: hashDeviceToken(token),
      token_hint: token.slice(0, 13),
      expires_at: expiresAt,
    }).select('id, token_hint, created_at, expires_at').single();
    if (createError) return respond(503, { error: 'Could not create the device key.' });
    await db.from('device_ingest_key_audit').insert({ device_id: deviceId, key_id: created.id, actor_id: user.id, action: 'created' });
    return respond(201, { key: created, token, warning: 'Copy this key now. Abatement Link cannot display it again.' });
  }

  if (!/^[0-9a-f-]{36}$/i.test(String(keyId || ''))) return respond(400, { error: 'Invalid key ID.' });
  if (!keys.some((key) => key.id === keyId)) return respond(404, { error: 'Key not found for this device.' });
  const { error: revokeError } = await db.from('device_ingest_keys').update({ revoked_at: new Date().toISOString() })
    .eq('id', keyId).eq('device_id', deviceId).is('revoked_at', null);
  if (revokeError) return respond(503, { error: 'Could not revoke the key.' });
  await db.from('device_ingest_key_audit').insert({ device_id: deviceId, key_id: keyId, actor_id: user.id, action: 'revoked' });
  return respond(200, { ok: true });
};
