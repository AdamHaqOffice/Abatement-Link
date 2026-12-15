import { authorizedProjectPreferences } from './_p2/projectSubscriptions.mjs';
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { sourceEventKey } from './_devices/idempotency.mjs';
import { extractDeviceToken, hashDeviceToken, sanitizeFirmwarePayload, constantTimeMatch, deviceTokenIsPresent } from './_devices/auth.js';

const metricAliases = [
  ['PRESSURE', 'pressure'], ['TEMP', 'temperature'], ['TEMPERATURE', 'temperature'], ['HUM', 'humidity'],
  ['HUMIDITY', 'humidity'], ['PART', 'particles'], ['PARTICLE', 'particles'], ['ACH', 'ach'], ['VELOCITY', 'velocity'], ['AIRFLOW', 'velocity'],
];

function positiveInteger(value, fallback = 1) {
  const number = Number(value || fallback);
  if (!Number.isFinite(number) || number < 1) return fallback;
  return Math.floor(number);
}

function normalizeNumberText(value) {
  // Firmware strings can contain a spaced negative sign, e.g. "INTERVAL - 0.0001inWC".
  // Normalize that before extracting numeric values so the sign is preserved.
  return String(value ?? '').replace(/-\s+(?=\d)/g, '-');
}

function firstNumber(value) {
  const match = normalizeNumberText(value).match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function lastNumber(value) {
  const matches = normalizeNumberText(value).match(/-?\d+(?:\.\d+)?/g);
  return matches?.length ? Number(matches[matches.length - 1]) : null;
}

function parseDeviceTimestamp(ts) {
  if (!ts) return { time: new Date(), quality: 'server_received_fallback' };
  const text = String(ts).replace(/\s+/g, ' ').trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) && /(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) {
    const iso = new Date(text);
    if (Number.isFinite(iso.getTime())) return { time: iso, quality: 'explicit_timezone' };
  }
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})[,\s]+(\d{1,2})\s*:\s*(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (!match) return { time: new Date(), quality: 'server_received_fallback' };
  const [, mm, dd, yy, hh, min, ss] = match;
  const year = Number(yy) < 100 ? 2000 + Number(yy) : Number(yy);
  // Until firmware timezone is confirmed, do NOT use the Node host timezone
  // (which changes between developer machines and Netlify). Explicitly mark
  // this as a UTC assumption requiring physical firmware verification.
  const time = new Date(Date.UTC(year, Number(mm) - 1, Number(dd), Number(hh), Number(min), Number(ss)));
  const matches = time.getUTCFullYear() === year && time.getUTCMonth() === Number(mm) - 1 &&
    time.getUTCDate() === Number(dd) && time.getUTCHours() === Number(hh) &&
    time.getUTCMinutes() === Number(min) && time.getUTCSeconds() === Number(ss);
  return matches
    ? { time, quality: 'unspecified_timezone_assumed_utc' }
    : { time: new Date(), quality: 'server_received_fallback' };
}

function metricFromEvent(eventText) {
  const upper = String(eventText || '').toUpperCase();
  const found = metricAliases.find(([needle]) => upper.includes(needle));
  return found ? found[1] : 'unknown';
}

function roomSensor(eventText, fallbackRoom) {
  const match = String(eventText || '').toUpperCase().match(/R\s*(\d+)\s*S\s*(\d+)/);
  return {
    // The current firmware payload can send points like R10S10. Do not clamp to two rooms/sensors.
    room_no: positiveInteger(match ? match[1] : fallbackRoom, 1),
    sensor_no: positiveInteger(match ? match[2] : 1, 1),
  };
}

function alarmState(value, upperLimit, lowerLimit, eventText) {
  const upper = String(eventText || '').toUpperCase();

  // Real device rule: an ALARM keyword means alarm flow; INTERVAL is live data only.
  if (upper.includes('OK ALARM') || upper.includes('RETURN TO OK')) return 'ok';
  if (upper.includes('HIGH ALARM')) return 'high';
  if (upper.includes('LOW ALARM')) return 'low';
  if (upper.includes('ALARM')) return 'alarm';
  if (upper.includes('INTERVAL')) return 'ok';
  return 'ok';
}

function parsePayload(payload) {
  const serial = String(payload.unique_id || payload.serial || payload.serial_number || '').trim();
  const jobNo = String(payload.JobNo || payload.job_no || payload.jobNumber || '').trim();
  const timestamp = parseDeviceTimestamp(payload.TS || payload.timestamp);
  const deviceTs = timestamp.time.toISOString();
  const count = Math.max(1, Math.min(100, Number(payload.Count || 1) || 1));
  const readings = [];

  for (let i = 1; i <= count; i += 1) {
    const eventText = payload[`Event${i}`] || payload.Event || '';
    if (!eventText) continue;
    const value = lastNumber(eventText);
    const upperLimit = firstNumber(payload[`UpLim${i}`] || payload.UpLim);
    const lowerLimit = firstNumber(payload[`LowLim${i}`] || payload.LowLim);
    const metric = metricFromEvent(eventText);
    const rooms = roomSensor(eventText, payload[`RoomNo${i}`] || payload.RoomNo);
    readings.push({
      job_no: jobNo,
      device_ts: deviceTs,
      timestamp_quality: timestamp.quality,
      metric,
      value,
      upper_limit: upperLimit,
      lower_limit: lowerLimit,
      event_text: String(eventText),
      alarm_state: alarmState(value, upperLimit, lowerLimit, eventText),
      raw_payload: payload,
      ...rooms,
    });
  }

  return { serial, jobNo, deviceTs, readings };
}


function configureWebPush() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;
  const subject = process.env.VAPID_SUBJECT || 'mailto:support@abatement.ca';
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

function notificationTitle(state, level) {
  const prefix = level ? `Abatement Link L${level}:` : 'Abatement Link:';
  if (state === 'high') return `${prefix} HIGH alarm`;
  if (state === 'low') return `${prefix} LOW alarm`;
  return `${prefix} returned to OK`;
}

function notificationBody(device, alarm, state, level) {
  const label = device?.nickname || device?.serial_number || 'Device';
  const metric = String(alarm?.metric || 'reading').replace(/_/g, ' ');
  const room = alarm?.room_no ? `Room ${alarm.room_no}` : 'Room';
  const sensor = alarm?.sensor_no ? `S${alarm.sensor_no}` : '';
  const value = alarm?.value ?? '—';
  return `${label} · ${room}${sensor ? ` ${sensor}` : ''} · ${metric} ${value}${level ? ` · Level ${level}` : ''}`;
}

async function sendPhonePushes(db, log, device, alarm, state, vapidReady) {
  if (!vapidReady) {
    await db.from('notification_logs').update({ status: 'no-vapid-keys' }).eq('id', log.id);
    return;
  }

  const { data: subscriptions, error } = await db.from('push_subscriptions')
    .select('*')
    .eq('user_id', log.user_id)
    .eq('enabled', true);

  if (error) {
    await db.from('notification_logs').update({ status: 'push-subscription-error', provider_response: { error: error.message } }).eq('id', log.id);
    return;
  }

  if (!subscriptions?.length) {
    await db.from('notification_logs').update({ status: 'no-phone-subscription' }).eq('id', log.id);
    return;
  }

  const payload = JSON.stringify({
    title: notificationTitle(state, log.escalation_level),
    body: notificationBody(device, alarm, state, log.escalation_level),
    icon: '/icon-192.png',
    badge: '/favicon.png',
    tag: `alarm-${device.id}-${alarm.metric || 'metric'}-r${alarm.room_no || 0}-s${alarm.sensor_no || 0}`,
    requireInteraction: state === 'high' || state === 'low',
    data: { url: `/devices/${device.id}`, deviceId: device.id, alarmId: alarm.id, state },
  });

  const results = [];
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      }, payload);
      results.push({ subscription_id: sub.id, ok: true });
    } catch (err) {
      const statusCode = err.statusCode || err.status;
      results.push({ subscription_id: sub.id, ok: false, statusCode });
      if (statusCode === 404 || statusCode === 410) {
        await db.from('push_subscriptions').update({ enabled: false, updated_at: new Date().toISOString() }).eq('id', sub.id);
      }
    }
  }

  const sent = results.filter((item) => item.ok).length;
  await db.from('notification_logs').update({
    status: sent ? 'sent-phone-push' : 'push-send-failed',
    recipients: subscriptions.map((sub) => ({ subscription_id: sub.id })),
    provider_response: { sent, attempted: results.length, results },
  }).eq('id', log.id);
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  };
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Use POST.' });

  if (String(event.headers?.['x-abatement-simulator'] || event.headers?.['X-Abatement-Simulator'] || '') === 'true' &&
      process.env.ALLOW_SIMULATOR_PRODUCTION_WRITES !== 'true') {
    return json(403, { error: 'Simulated uploads are blocked from production history. Enable only in an isolated staging environment.' });
  }
  if (Buffer.byteLength(event.body || '', 'utf8') > 262144) return json(413, { error: 'Payload too large.' });
  let payload;
  try { payload = sanitizeFirmwarePayload(JSON.parse(event.body || '{}')); }
  catch { return json(400, { error: 'Invalid JSON.' }); }
  const parsed = parsePayload(payload);
  // Pairing codes are not telemetry. Never persist them in raw_payload.
  delete payload.validation_code;
  delete payload.ValidationCode;
  delete payload.code;
  if (!parsed.serial) return json(400, { error: 'Payload must include unique_id or serial_number.' });
  if (!parsed.readings.length) return json(400, { error: 'Payload did not contain any Event fields to store.' });

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return json(503, { error: 'Device ingest is not configured.' });
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const deviceToken = extractDeviceToken(event.headers || {});
  let device = null;

  // Prefer individual device credentials. Never fall back to a shared key if a
  // device tried to authenticate with an invalid bearer/device token.
  if (deviceTokenIsPresent(event.headers || {})) {
    if (!deviceToken) return json(401, { error: 'Invalid device credential.' });
    const { data: key, error: keyError } = await db.from('device_ingest_keys')
      .select('id, device_id, revoked_at, expires_at').eq('token_hash', hashDeviceToken(deviceToken)).maybeSingle();
    if (keyError) return json(503, { error: 'Device credential service is not ready. Apply v2.30 SQL.' });
    if (!key || key.revoked_at || new Date(key.expires_at).getTime() <= Date.now()) return json(401, { error: 'Invalid device credential.' });
    const { data: boundDevice, error: boundError } = await db.from('devices')
      .select('*').eq('id', key.device_id).maybeSingle();
    if (boundError) return json(503, { error: 'Device lookup unavailable.' });
    if (!boundDevice || boundDevice.serial_number !== parsed.serial) return json(403, { error: 'This key is not assigned to this device serial.' });
    if (boundDevice.retired_at) return json(403, { error: 'This registration has been retired.' });
    if (!boundDevice.verified_at || (boundDevice.pending_takeover && !boundDevice.takeover_finalized_at)) {
      return json(403, { error: 'This device registration needs verification.' });
    }
    const { data: accepted, error: rateError } = await db.rpc('consume_device_ingest_key', { p_key_id: key.id, p_limit: 90 });
    if (rateError) return json(503, { error: 'Device rate limiter unavailable.' });
    if (!accepted) return json(429, { error: 'Too many device requests or key is no longer active.' });
    device = boundDevice;
  } else {
    // Deliberate migration-only compatibility switch. Shared keys are NOT
    // accepted by default, never via URL query or JSON body.
    const expected = process.env.DEVICE_INGEST_SECRET;
    const received = event.headers['x-ingest-secret'] || event.headers['X-Ingest-Secret'];
    if (process.env.ENABLE_LEGACY_DEVICE_INGEST !== 'true' || !constantTimeMatch(received, expected)) {
      return json(401, { error: 'Device authentication required.' });
    }
    const { data: matchingDevices, error: deviceError } = await db.from('devices')
      .select('*').eq('serial_number', parsed.serial).order('created_at', { ascending: false });
    if (deviceError) return json(503, { error: 'Device lookup unavailable.' });
    if (!matchingDevices?.length) return json(404, { error: 'Unregistered device serial.' });
    // Legacy compatibility MUST NOT verify new registrations or select a
    // pending takeover by serial. Physical login is the only new proof flow.
    const verified = matchingDevices.filter((item) => item.verified_at && !item.pending_takeover && !item.retired_at);
    if (verified.length !== 1) return json(409, { error: 'Legacy ingest requires exactly one already-verified device registration.' });
    device = verified[0];
  }

  const verifiedAt = device.verified_at;
  const now = new Date().toISOString();
  const latestMetrics = { ...(device.latest_metrics || {}) };
  const pointMap = new Map((Array.isArray(latestMetrics._points) ? latestMetrics._points : [])
    .filter((point) => point?.key)
    .map((point) => [point.key, point]));

  parsed.readings.forEach((reading) => {
    const metricKey = `${reading.metric}_r${reading.room_no}s${reading.sensor_no}`;
    const point = {
      key: metricKey,
      metric: reading.metric,
      value: reading.value,
      timestamp: reading.device_ts,
      room: reading.room_no,
      sensor: reading.sensor_no,
      upperLimit: reading.upper_limit,
      lowerLimit: reading.lower_limit,
      alarmState: reading.alarm_state,
      eventText: reading.event_text,
    };
    latestMetrics[metricKey] = point;
    pointMap.set(metricKey, point);

    // Keep the old keys for backward-compatible dashboard cards.
    if (Number(reading.room_no) === 1 && Number(reading.sensor_no) === 1) latestMetrics[reading.metric] = point;
    if (Number(reading.room_no) === 1 && Number(reading.sensor_no) === 2) latestMetrics[`${reading.metric}2`] = point;

    const upperEvent = String(reading.event_text || '').toUpperCase();
    if (upperEvent.includes('INTERVAL')) latestMetrics._lastIntervalAt = reading.device_ts;
    if (upperEvent.includes('ALARM')) latestMetrics._lastAlarmAt = reading.device_ts;
  });

  latestMetrics._points = [...pointMap.values()].sort((a, b) =>
    Number(a.room || 0) - Number(b.room || 0) ||
    Number(a.sensor || 0) - Number(b.sensor || 0) ||
    String(a.metric || '').localeCompare(String(b.metric || ''))
  );

  const { error: updateError } = await db.from('devices').update({
    verified_at: verifiedAt,
    last_seen_at: now,
    last_job_no: parsed.jobNo || device.last_job_no,
    latest_metrics: latestMetrics,
    updated_at: now,
  }).eq('id', device.id);
  if (updateError) return json(500, { error: updateError.message });

  // A firmware retry must not create a second measurement or duplicate alarm.
  // Include event index, because one payload may contain multiple identical points.
  const rows = parsed.readings.map((reading, index) => ({
    ...reading, device_id: device.id, serial_number: parsed.serial, received_at: now,
    source_event_key: sourceEventKey({ serial: parsed.serial, jobNo: parsed.jobNo, timestamp: payload.TS || payload.timestamp || now, index, reading }),
  }));
  const { data: inserted, error: insertError } = await db.from('device_readings')
    .upsert(rows, { onConflict: 'device_id,source_event_key', ignoreDuplicates: true }).select('*');
  if (insertError) return json(500, { error: insertError.message });

  for (const reading of inserted) {
    const { data: active } = await db.from('alarm_events')
      .select('*')
      .eq('device_id', device.id)
      .eq('metric', reading.metric)
      .eq('room_no', reading.room_no)
      .eq('sensor_no', reading.sensor_no)
      .is('resolved_at', null)
      .maybeSingle();

    if (reading.alarm_state === 'high' || reading.alarm_state === 'low' || reading.alarm_state === 'alarm') {
      if (!active || active.alarm_state !== reading.alarm_state) {
        if (active) await db.from('alarm_events').update({ resolved_at: reading.device_ts }).eq('id', active.id);
        const limitValue = reading.alarm_state === 'high' ? reading.upper_limit : reading.alarm_state === 'low' ? reading.lower_limit : null;
        const { data: alarm } = await db.from('alarm_events').insert({
          device_id: device.id,
          reading_id: reading.id,
          alarm_state: reading.alarm_state,
          metric: reading.metric,
          room_no: reading.room_no,
          sensor_no: reading.sensor_no,
          value: reading.value,
          limit_value: limitValue,
          event_text: reading.event_text,
          started_at: reading.device_ts,
        }).select('*').single();

        await queueNotifications(db, device.id, alarm, reading.alarm_state, 1, 'alarm_started');
      }
    } else if (reading.alarm_state === 'ok' && active && /OK ALARM|RETURN TO OK/i.test(reading.event_text || '')) {
      await db.from('alarm_events').update({ resolved_at: reading.device_ts }).eq('id', active.id);
      await queueNotifications(db, device.id, active, 'ok', null, 'resolved');
    }
  }

  await processDueEscalations(db).catch((err) => console.error('Escalation processing failed', err));

  return json(200, { ok: true, serial: parsed.serial, deviceId: device.id, deviceStatus: verifiedAt ? 'verified' : 'not_verified', readingCount: inserted.length });
};


function defaultEscalationLevels() {
  return [
    { level_number: 1, label: 'Device owner / job tech', delay_minutes: 0, channels: { push: true, email: false, sms: false } },
    { level_number: 2, label: 'Company admins', delay_minutes: 5, channels: { push: true, email: false, sms: false } },
    { level_number: 3, label: 'Project / site lead', delay_minutes: 15, channels: { push: true, email: true, sms: false } },
    { level_number: 4, label: 'Safety / infection control', delay_minutes: 30, channels: { push: true, email: true, sms: false } },
    { level_number: 5, label: 'Emergency contact', delay_minutes: 60, channels: { push: true, email: true, sms: true } },
  ];
}

function addMinutes(dateValue, minutes) {
  const date = dateValue ? new Date(dateValue) : new Date();
  if (Number.isNaN(date.getTime())) return new Date(Date.now() + Number(minutes || 0) * 60000).toISOString();
  return new Date(date.getTime() + Number(minutes || 0) * 60000).toISOString();
}

function stateKeyFor(state) {
  return state === 'high' ? 'high' : state === 'low' ? 'low' : 'ok';
}

async function getCompanyLinks(db, deviceId) {
  const { data } = await db.from('company_devices').select('company_id').eq('device_id', deviceId);
  return [...new Set((data || []).map((link) => link.company_id).filter(Boolean))];
}

async function loadEscalationBundle(db, deviceId, device) {
  const fallback = { policy: null, levels: defaultEscalationLevels(), contacts: [], companyIds: [] };
  try {
    const companyIds = await getCompanyLinks(db, deviceId);
    const { data: policies, error } = await db.from('alarm_escalation_policies').select('*').eq('enabled', true);
    if (error) throw error;
    let policy = (policies || []).find((item) => item.device_id === deviceId) || null;
    if (!policy && companyIds.length) policy = (policies || []).find((item) => companyIds.includes(item.company_id)) || null;
    if (!policy && device?.owner_id) policy = (policies || []).find((item) => item.created_by === device.owner_id && !item.device_id && !item.company_id) || null;

    if (!policy && device?.owner_id) {
      const { data: created } = await db.from('alarm_escalation_policies').insert({
        name: 'Default 5-level escalation',
        enabled: true,
        require_ack_note: false,
        pause_on_ack: true,
        repeat_minutes: 30,
        created_by: device.owner_id,
      }).select('*').single();
      policy = created || null;
      if (policy) {
        await db.from('alarm_escalation_levels').insert(defaultEscalationLevels().map((level) => ({
          policy_id: policy.id,
          level_number: level.level_number,
          label: level.label,
          delay_minutes: level.delay_minutes,
          channels: level.channels,
        })));
      }
    }

    if (!policy) return { ...fallback, companyIds };
    const [{ data: levels }, { data: contacts }] = await Promise.all([
      db.from('alarm_escalation_levels').select('*').eq('policy_id', policy.id).order('level_number', { ascending: true }),
      db.from('alarm_escalation_contacts').select('*').eq('policy_id', policy.id).eq('active', true),
    ]);
    return {
      policy,
      levels: levels?.length ? levels : defaultEscalationLevels(),
      contacts: contacts || [],
      companyIds,
    };
  } catch (err) {
    console.error('loadEscalationBundle fallback', err.message);
    return fallback;
  }
}

function nextDueForLevel(levels, alarm, nextLevel, repeatMinutes = 30) {
  const level = (levels || []).find((item) => Number(item.level_number) === Number(nextLevel));
  if (!level) return addMinutes(new Date(), repeatMinutes);
  return addMinutes(alarm.started_at || new Date(), Number(level.delay_minutes || 0));
}

// Resolve project subscriptions only for users who STILL have access to an
// actively assigned device in an active project. A project grant authorizes
// this alarm notification, not general access to the device's reading history.
async function projectNotificationPreferences(db, deviceId) {
  const { data: assignments, error: aerr } = await db.from('project_asset_assignments')
    .select('project_id').eq('device_id', deviceId).is('removed_at', null);
  if (aerr) throw aerr;
  const ids = [...new Set((assignments || []).map(a => a.project_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const [{ data: projects, error: perr }, { data: subscriptions, error: serr }] = await Promise.all([
    db.from('projects').select('id,owner_id,company_id,status').in('id', ids),
    db.from('project_notification_subscriptions').select('*').in('project_id', ids),
  ]);
  if (perr || serr) throw perr || serr;
  const activeProjects = (projects || []).filter(p => !['archived','completed'].includes(p.status));
  const activeIds = new Set(activeProjects.map(p => p.id));
  const activeSubs = (subscriptions || []).filter(sub => activeIds.has(sub.project_id));
  if (!activeSubs.length) return new Map();
  const companyIds = [...new Set(activeProjects.map(p => p.company_id).filter(Boolean))];
  const [{ data: grants, error: gerr }, memberResult] = await Promise.all([
    db.from('project_access_grants').select('project_id,user_id,active').in('project_id', [...activeIds]).eq('active', true),
    companyIds.length ? db.from('company_members').select('company_id,user_id,accepted_at').in('company_id', companyIds).not('accepted_at','is',null) : Promise.resolve({data:[],error:null}),
  ]);
  if (gerr || memberResult.error) throw gerr || memberResult.error;
  // Company members, project owners and current explicit grants only;
  // reduce and deduplicate one user who follows overlapping projects.
  return authorizedProjectPreferences({
    projects: activeProjects,
    subscriptions: activeSubs,
    grants: (grants || []).map(g => ({...g,active:true})),
    members: memberResult.data || [],
  });
}

async function eligibleNotificationUsers(db, device, companyIds, projectPrefs = new Map()) {
  const eligible = new Set();
  if (device?.owner_id) eligible.add(device.owner_id);
  if (companyIds.length) {
    const { data: members, error } = await db.from('company_members').select('user_id')
      .in('company_id', companyIds).not('accepted_at', 'is', null);
    if (error) throw error;
    for (const member of members || []) if (member.user_id) eligible.add(member.user_id);
  }
  for (const id of projectPrefs.keys()) eligible.add(id);
  return eligible;
}

async function usersForEscalationLevel(db, deviceId, device, companyIds, level, projectPrefs = new Map()) {
  const userIds = new Set();
  if (device?.owner_id && level <= 1) userIds.add(device.owner_id);

  if (companyIds.length) {
    const { data: members } = await db.from('company_members')
      .select('user_id, role')
      .in('company_id', companyIds)
      .not('accepted_at', 'is', null);
    for (const member of members || []) {
      if (!member.user_id) continue;
      if (level <= 1 && member.user_id === device?.owner_id) userIds.add(member.user_id);
      else if (level === 2 && ['owner', 'admin'].includes(member.role)) userIds.add(member.user_id);
      // Levels 3-5 require explicit escalation contacts: avoid alerting every
      // company viewer/contractor with privileged incident details.
    }
  }

  // Rules do not confer device permissions. Check current active membership
  // before adding subscribers; stale rules must not notify revoked users.
  const { data: rules } = await db.from('notification_rules').select('user_id').eq('device_id', deviceId);
  const eligible = await eligibleNotificationUsers(db, device, companyIds, projectPrefs);
  if (level <= 1) for (const id of projectPrefs.keys()) userIds.add(id);
  for (const rule of rules || []) {
    if (level <= 2 && eligible.has(rule.user_id)) userIds.add(rule.user_id);
  }
  return [...userIds].filter((id) => eligible.has(id));
}

async function insertNotificationLogs(db, logs) {
  if (!logs.length) return [];
  const { data, error } = await db.from('notification_logs').insert(logs).select('*');
  if (!error) return data || [];

  // Older databases may not have the new escalation columns yet. Fall back without them.
  const stripped = logs.map(({ escalation_level, escalation_event_type, ...rest }) => rest);
  const { data: fallbackData, error: fallbackError } = await db.from('notification_logs').insert(stripped).select('*');
  if (fallbackError) {
    console.error('notification log insert failed', fallbackError.message);
    return [];
  }
  return fallbackData || [];
}

async function sendAlarmEmail(db, log, device, alarm, state) {
  const recipients = [...new Set((Array.isArray(log.recipients) ? log.recipients : [])
    .map((value) => String(value || '').trim().toLowerCase())
    .filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))].slice(0, 20);
  const sender = process.env.ALARM_FROM_EMAIL || process.env.REPORT_FROM_EMAIL;
  const key = process.env.SENDGRID_API_KEY;
  const update = async (status, provider_response = null) => {
    const { error } = await db.from('notification_logs').update({ status, provider_response }).eq('id', log.id);
    if (error) console.error('Alarm email log update failed', error.message);
  };
  if (!recipients.length) return update('email-no-recipient');
  if (process.env.ALARM_EMAIL_ENABLED !== 'true') return update('email-disabled');
  if (!key || !sender) return update('email-not-configured');
  try {
    const title = notificationTitle(state, log.escalation_level);
    const message = notificationBody(device, alarm, state, log.escalation_level);
    const result = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { 'authorization': `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: recipients.map((email) => ({ email })) }],
        from: { email: sender },
        subject: title,
        content: [{ type: 'text/plain', value: `${message}\n\nOpen Abatement Link to review the alarm and its status.\nThis message does not replace onsite audible/visual safety alarms.` }],
      }),
      signal: AbortSignal.timeout(15000),
    });
    return update(result.ok ? 'sent-email' : 'email-send-failed', { http_status: result.status, accepted: result.ok });
  } catch (error) {
    console.error('Alarm email delivery failed', error.name || 'network error');
    return update('email-send-failed', { error_type: error.name || 'network' });
  }
}

async function queueNotifications(db, deviceId, alarm, state, escalationLevel = 1, escalationEventType = 'alarm_started') {
  const stateKey = stateKeyFor(state);
  const { data: device } = await db.from('devices').select('id, owner_id, nickname, serial_number, model').eq('id', deviceId).maybeSingle();
  const bundle = await loadEscalationBundle(db, deviceId, device);
  const levelNumber = escalationLevel || Number(alarm.current_escalation_level || 1) || 1;
  const level = (bundle.levels || []).find((item) => Number(item.level_number) === Number(levelNumber)) || defaultEscalationLevels()[0];
  const channels = level.channels || { push: true, email: false, sms: false };

  // Resolution goes to people previously notified about this alarm, not to
  // arbitrary company members who never received its escalation.
  const { data: priorLogs, error: previousError } = state === 'ok'
    ? await db.from('notification_logs').select('user_id,channel,recipients')
        .eq('alarm_id', alarm.id).in('escalation_event_type', ['alarm_started','escalated','repeat']).limit(500)
    : { data: [], error: null };
  if (previousError) throw previousError;
  const previous = priorLogs || [];
  const previousUsers = [...new Set(previous.map((entry) => entry.user_id).filter(Boolean))];
  const previousEmails = [...new Set(previous.filter((entry) => entry.channel === 'email')
    .flatMap((entry) => Array.isArray(entry.recipients) ? entry.recipients : []))];
  const projectPrefs = await projectNotificationPreferences(db, deviceId);
  const eligible = await eligibleNotificationUsers(db, device, bundle.companyIds, projectPrefs);
  const userIds = state === 'ok'
    ? previousUsers.filter((id) => eligible.has(id))
    : await usersForEscalationLevel(db, deviceId, device, bundle.companyIds, levelNumber, projectPrefs);

  const { data: rules } = await db.from('notification_rules').select('*').eq('device_id', deviceId);
  const rulesByUser = new Map((rules || []).map((rule) => [rule.user_id, rule]));
  const logs = [];

  for (const userId of userIds) {
    const savedRule = rulesByUser.get(userId);
    const projectRule = projectPrefs.get(userId);
    const rule = savedRule || {
      user_id: userId,
      push_high: device?.owner_id === userId,
      push_low: device?.owner_id === userId,
      push_ok: device?.owner_id === userId,
      email_high: false,
      email_low: false,
      email_ok: false,
      sms_high: false,
      sms_low: false,
      sms_ok: false,
      extra_emails: [],
    };
    const extraEmails = Array.isArray(rule.extra_emails) ? rule.extra_emails : [];
    const useEscalationChannels = levelNumber > 1 && state !== 'ok';
    const pushOn = useEscalationChannels ? channels.push !== false : (rule[`push_${stateKey}`] || projectRule?.[`push_${stateKey}`]);
    const emailOn = state === 'ok'
      ? (previous.some((log) => log.user_id === userId && log.channel === 'email') || rule.email_ok || projectRule?.email_ok)
      : (useEscalationChannels ? channels.email === true : (rule[`email_${stateKey}`] || projectRule?.[`email_${stateKey}`]));
    const smsOn = useEscalationChannels ? channels.sms === true : rule[`sms_${stateKey}`];

    if (pushOn) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: userId, channel: 'push', alarm_state: state, recipients: [], status: savedRule ? 'queued' : 'default-on', escalation_level: levelNumber, escalation_event_type: escalationEventType });
    if (emailOn) {
      const recipients = [...extraEmails];
      // Users who explicitly enable email must actually receive it themselves.
      const { data: profile } = await db.from('profiles').select('email').eq('id', userId).maybeSingle();
      if (profile?.email) recipients.push(profile.email);
      if (state === 'ok') {
        recipients.push(...previous.filter((log) => log.user_id === userId && log.channel === 'email')
          .flatMap((log) => Array.isArray(log.recipients) ? log.recipients : []));
      }
      if (recipients.length) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: userId, channel: 'email', alarm_state: state, recipients: [...new Set(recipients)], status: 'queued-email', escalation_level: levelNumber, escalation_event_type: escalationEventType });
    }
    if (smsOn) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: userId, channel: 'sms', alarm_state: state, recipients: [], status: 'future-plivo', escalation_level: levelNumber, escalation_event_type: escalationEventType });
  }

  if (state === 'ok' && previousEmails.length) {
    // Revoking membership/contact access takes effect immediately, even on a
    // return-to-OK event. Don't reuse old recipients as an authorization list.
    const currentlyAllowedEmails = new Set();
    const authorizedRules = (rules || []).filter((r) => eligible.has(r.user_id));
    for (const rule of authorizedRules) {
      for (const address of Array.isArray(rule.extra_emails) ? rule.extra_emails : []) {
        currentlyAllowedEmails.add(String(address).trim().toLowerCase());
      }
    }
    for (const contact of bundle.contacts || []) {
      if (contact.user_id && !eligible.has(contact.user_id)) continue;
      if (contact.email) currentlyAllowedEmails.add(String(contact.email).trim().toLowerCase());
    }
    const eligibleIds = [...eligible];
    if (eligibleIds.length) {
      const { data: profiles } = await db.from('profiles').select('email').in('id', eligibleIds);
      for (const profile of profiles || []) if (profile.email) currentlyAllowedEmails.add(profile.email.trim().toLowerCase());
    }
    const retainedEmails = previousEmails.filter((address) => currentlyAllowedEmails.has(String(address).trim().toLowerCase()));
    // Recipients without an Abatement Link account still get their resolution
    // only when they remain explicitly configured as active contacts.
    const alreadyAddressed = new Set(logs.filter((log) => log.channel === 'email')
      .flatMap((log) => log.recipients).map((email) => String(email).toLowerCase()));
    const unmatched = retainedEmails.filter((email) => !alreadyAddressed.has(String(email).toLowerCase()));
    if (unmatched.length) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: null,
      channel: 'email', alarm_state: state, recipients: unmatched, status: 'queued-email',
      escalation_level: levelNumber, escalation_event_type: 'resolved' });
  }
  const contactRows = state === 'ok' ? []
    : (bundle.contacts || []).filter((contact) => Number(contact.level_number) === Number(levelNumber));
  for (const contact of contactRows) {
    // A linked app user must retain access; removing team access revokes push
    // eligibility even when the old escalation contact was not deleted.
    if (contact.user_id && !eligible.has(contact.user_id)) continue;
    const contactChannels = contact.channels || {};
    if (contact.user_id && contactChannels.push) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: contact.user_id, channel: 'push', alarm_state: state, recipients: [], status: 'queued', escalation_level: levelNumber, escalation_event_type: escalationEventType });
    if (contact.email && contactChannels.email !== false) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: contact.user_id || null, channel: 'email', alarm_state: state, recipients: [contact.email], status: 'queued-email', escalation_level: levelNumber, escalation_event_type: escalationEventType });
    if (contact.phone && contactChannels.sms) logs.push({ device_id: deviceId, alarm_id: alarm.id, user_id: contact.user_id || null, channel: 'sms', alarm_state: state, recipients: [contact.phone], status: 'future-plivo', escalation_level: levelNumber, escalation_event_type: escalationEventType });
  }

  if (state !== 'ok' && escalationEventType === 'alarm_started') {
    const level2 = (bundle.levels || []).find((item) => Number(item.level_number) === 2);
    await db.from('alarm_events').update({
      escalation_policy_id: bundle.policy?.id || null,
      current_escalation_level: 1,
      last_escalated_at: new Date().toISOString(),
      next_escalation_at: level2 ? nextDueForLevel(bundle.levels, alarm, 2, bundle.policy?.repeat_minutes || 30) : addMinutes(new Date(), 5),
      updated_at: new Date().toISOString(),
    }).eq('id', alarm.id).then(() => null, () => null);
  }

  if (state === 'ok') {
    await db.from('alarm_events').update({ next_escalation_at: null, updated_at: new Date().toISOString() }).eq('id', alarm.id).then(() => null, () => null);
  }

  const insertedLogs = await insertNotificationLogs(db, logs);
  const vapidReady = configureWebPush();
  for (const log of insertedLogs || []) {
    if (log.channel === 'push') await sendPhonePushes(db, log, device, alarm, state, vapidReady);
    if (log.channel === 'email') await sendAlarmEmail(db, log, device, alarm, state);
  }
}

export async function processDueEscalations(db) {
  // Atomic SQL lease prevents simultaneous ingest requests and scheduled workers
  // from escalating the same alarm in the same minute.
  const response = await db.rpc('claim_due_alarm_escalations', { max_alarms: 20 });
  if (response.error) throw response.error;
  const due = response.data || [];

  for (const alarm of due) {
    // The hardware may have sent OK (or a user may have acknowledged) after
    // the RPC claimed this alarm. Recheck before delivering notifications.
    const { data: currentRow, error: currentError } = await db.from('alarm_events')
      .select('resolved_at,acknowledged_at,snoozed_until').eq('id', alarm.id).maybeSingle();
    if (currentError) throw currentError;
    if (!currentRow || currentRow.resolved_at || currentRow.acknowledged_at ||
        (currentRow.snoozed_until && new Date(currentRow.snoozed_until).getTime() > Date.now())) continue;

    const { data: device } = await db.from('devices').select('id, owner_id, nickname, serial_number, model').eq('id', alarm.device_id).maybeSingle();
    const bundle = await loadEscalationBundle(db, alarm.device_id, device);
    const maxLevel = Math.max(...(bundle.levels || defaultEscalationLevels()).map((level) => Number(level.level_number || 1)));
    const current = Number(alarm.current_escalation_level || 1);
    const nextLevel = current < maxLevel ? current + 1 : maxLevel;
    const eventType = current < maxLevel ? 'escalated' : 'repeat';

    await queueNotifications(db, alarm.device_id, alarm, alarm.alarm_state || 'alarm', nextLevel, eventType);

    const nextAfter = nextLevel < maxLevel
      ? nextDueForLevel(bundle.levels, alarm, nextLevel + 1, bundle.policy?.repeat_minutes || 30)
      : addMinutes(new Date(), bundle.policy?.repeat_minutes || 30);

    await db.from('alarm_events').update({
      current_escalation_level: nextLevel,
      last_escalated_at: new Date().toISOString(),
      next_escalation_at: nextAfter,
      updated_at: new Date().toISOString(),
    }).eq('id', alarm.id);
  }
}
