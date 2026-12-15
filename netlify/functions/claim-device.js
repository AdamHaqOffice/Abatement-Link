import { createClient } from '@supabase/supabase-js';

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  };
}

function randomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function normalizeSerial(value) {
  return String(value || '').trim();
}

async function getAuthedUser(db, event) {
  const auth = event.headers.authorization || event.headers.Authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new Error('Missing signed-in user token.');
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new Error('Could not verify signed-in user.');
  return data.user;
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Use POST.' });

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return json(500, { error: 'Supabase server env vars are missing.' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid JSON.' }); }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  let user;
  try { user = await getAuthedUser(db, event); } catch (err) { return json(401, { error: err.message }); }

  if (body.action === 'create-device') {
    const serial = normalizeSerial(body.serial);
    const model = String(body.model || 'PPM4').trim() || 'PPM4';
    const nickname = String(body.nickname || '').trim() || `${model} ${serial}`;
    if (!serial) return json(400, { error: 'Serial number is required.' });

    const { data: existing, error: existingError } = await db.from('devices')
      .select('id, owner_id, verified_at, nickname, model, created_at, retired_at')
      .eq('serial_number', serial)
      .order('created_at', { ascending: false });
    if (existingError) return json(500, { error: existingError.message });

    const duplicates = (existing || []).filter((registered) => !registered.retired_at);
    if (duplicates.length && !body.confirmDuplicate) {
      return json(200, {
        requiresConfirmation: true,
        serial,
        duplicateCount: duplicates.length,
        message: 'This device already exists, verification does not permit deleting or overwriting historical monitoring records.',
      });
    }

    const validationCode = randomCode();
    const { data: device, error: insertError } = await db.from('devices').insert({
      owner_id: user.id,
      serial_number: serial,
      nickname,
      model,
      validation_code: validationCode,
      pending_takeover: duplicates.length > 0,
      verified_at: null,
    }).select('*').single();

    if (insertError) return json(500, { error: insertError.message });

    return json(200, {
      ok: true,
      device,
      pendingTakeover: duplicates.length > 0,
      message: duplicates.length
        ? 'Device added as Not Verified. Verification and an authorized transfer are required. Historical records will be preserved.'
        : 'Device added as Not Verified.',
    });
  }

  if (body.action === 'finalize-takeover') {
    const deviceId = body.deviceId;
    if (body.deletePreviousData) return json(400, { error: 'Destructive takeovers are disabled. Monitoring history is always preserved.' });
    if (!deviceId) return json(400, { error: 'deviceId is required.' });

    const { data: device, error: deviceError } = await db.from('devices').select('*').eq('id', deviceId).maybeSingle();
    if (deviceError) return json(500, { error: deviceError.message });
    if (!device) return json(404, { error: 'Device not found.' });
    if (device.owner_id !== user.id) return json(403, { error: 'Only the account that added this device can finish ownership transfer.' });
    if (!device.verified_at) return json(400, { error: 'Verify this device on the physical monitor before completing transfer.' });

    const { data: previous, error: previousError } = await db.from('devices')
      .select('*')
      .eq('serial_number', device.serial_number)
      .neq('id', device.id)
      .is('retired_at', null)
      .order('updated_at', { ascending: false });
    if (previousError) return json(500, { error: previousError.message });

    // A physical login does NOT authorize deleting or taking over another
    // organization's device. Enforce this before moving any history.
    for (const oldDevice of previous || []) {
      if (oldDevice.owner_id === user.id) continue;
      const { data: links, error: linksError } = await db.from('company_devices')
        .select('company_id').eq('device_id', oldDevice.id);
      if (linksError) return json(503, { error: 'Could not verify ownership of the previous registration.' });
      const linkedIds = (links || []).map((item) => item.company_id);
      if (!linkedIds.length) return json(403, { error: 'Ownership transfer requires company administrator approval. Contact support for a device registered elsewhere.' });
      const { data: memberships, error: memberError } = await db.from('company_members')
        .select('company_id').eq('user_id', user.id)
        .in('company_id', linkedIds).in('role', ['owner', 'admin']).not('accepted_at', 'is', null);
      if (memberError || !memberships?.length) return json(403, { error: 'Only an owner or administrator of the existing company may transfer this registration.' });
    }

    // This RPC is one transaction: retire old registrations, revoke their keys,
    // and finalize the new registration WITHOUT moving or deleting old evidence.
    const { data: result, error: transferError } = await db.rpc('complete_safe_device_transfer', {
      p_device_id: device.id, p_actor_id: user.id,
    });
    if (transferError) return json(503, { error: 'Safe takeover unavailable. Apply and verify the v2.37 P1 migration before transferring devices.' });
    return json(200, {
      ok: true, serial: device.serial_number,
      preservedHistory: true, previousRegistrationsRetired: result?.previous_registrations_retired || 0,
      message: 'Ownership transfer completed. Previous registration history is preserved, and old credentials were revoked.',
    });
  }

  return json(400, { error: 'Unknown action.' });
};
