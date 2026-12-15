// Read-only project-scoped monitoring preview for collaborators.
// Unlike broad device RLS access, this never returns readings from another job.
import { admin, authenticated, canRead, canManage } from './_erp/core.js';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const respond = (statusCode, body) => ({
  statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }, body: JSON.stringify(body),
});

export async function projectPreview(db, projectId, userId) {
  const project = await canRead(db, projectId, userId);
  if (!project) return null;
  const canManageThisProject = Boolean(await canManage(db, projectId, userId));
  const { data: assignments, error } = await db.from('project_asset_assignments')
    .select('id,device_id,assigned_at,removed_at,device_snapshot')
    .eq('project_id', projectId).order('assigned_at', { ascending: false }).limit(50);
  if (error) throw error;
  const results = [];
  const now = new Date().toISOString();
  // Limit work and distinguish repeated assignments of the same device.
  for (const assignment of assignments || []) {
    const { data: device, error: deviceError } = await db.from('devices')
      .select('id,nickname,serial_number,model').eq('id', assignment.device_id).maybeSingle();
    if (deviceError) throw deviceError;
    const name = device?.nickname || assignment.device_snapshot?.nickname || 'Monitor';
    const base = { assignment_id: assignment.id, device_id: assignment.device_id,
      nickname: name, serial_number: device?.serial_number || assignment.device_snapshot?.serial_number || null,
      model: device?.model || assignment.device_snapshot?.model || null,
      assigned_at: assignment.assigned_at, removed_at: assignment.removed_at,
      last_reading: null, active_alarm: null };
    const endAt = assignment.removed_at || now;
    // Always restrict time window to the exact project assignment.
    const { data: readings, error: readingError } = await db.from('device_readings')
      .select('device_ts,metric,value,room_no,sensor_no,alarm_state')
      .eq('device_id', assignment.device_id)
      .gte('device_ts', assignment.assigned_at).lte('device_ts', endAt)
      .order('device_ts', { ascending: false }).limit(1);
    if (readingError) throw readingError;
    base.last_reading = readings?.[0] || null;
    if (!assignment.removed_at) {
      const { data: alarms, error: alarmError } = await db.from('alarm_events')
        .select('id,alarm_state,metric,started_at,resolved_at').eq('device_id', assignment.device_id)
        .gte('started_at', assignment.assigned_at).lte('started_at', endAt)
        .is('resolved_at', null).order('started_at', { ascending: false }).limit(1);
      if (alarmError) throw alarmError;
      base.active_alarm = alarms?.[0] || null;
    }
    results.push(base);
  }
  return { project_id: projectId, can_manage: canManageThisProject, assignments: results, preview_limit: 50, generated_at: now };
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return respond(405, { error: 'POST required' });
  if (Buffer.byteLength(event.body || '', 'utf8') > 4096) return respond(413, { error: 'Request too large' });
  const db = admin();
  let user;
  try { user = await authenticated(event, db); }
  catch { return respond(401, { error: 'Authentication required' }); }
  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch { return respond(400, { error: 'Invalid JSON' }); }
  if (!uuid.test(String(payload.project_id || ''))) return respond(400, { error: 'Invalid project ID' });
  try {
    const result = await projectPreview(db, payload.project_id, user.id);
    if (!result) return respond(403, { error: 'Project access denied' });
    return respond(200, result);
  } catch (error) {
    console.error('Project preview failed', error?.message || 'unknown');
    return respond(500, { error: 'Unable to load project monitoring preview' });
  }
}
