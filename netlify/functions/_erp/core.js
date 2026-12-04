import { createClient } from '@supabase/supabase-js';

export const admin = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
export async function authenticated(event, db = admin()) {
  const bearer = /^Bearer (.+)$/i.exec(event.headers.authorization || event.headers.Authorization || '');
  if (!bearer) throw Object.assign(new Error('Sign in required.'), { status: 401 });
  const { data, error } = await db.auth.getUser(bearer[1]);
  if (error || !data?.user) throw Object.assign(new Error('Session expired. Sign in again.'), { status: 401 });
  return data.user;
}
export { canRead, canManage } from './access.js';
export async function eligibleDevices(db, projectId) {
  // Service-role queries bypass database RLS. Enforce organization membership here
  // before returning ANY data to Push, Pull, previews, or CSV.
  const {data:project,error:projectError}=await db.from('projects').select('id,company_id,owner_id').eq('id',projectId).maybeSingle();
  if(projectError || !project) throw new Error('Project unavailable.');
  const {data:assignments,error}=await db.from('project_asset_assignments').select('device_id').eq('project_id',projectId).is('removed_at',null);
  if(error) throw error;
  const ids=[...new Set((assignments||[]).map(x=>x.device_id))];
  if(!ids.length)return [];
  const devices=[];
  for(let i=0;i<ids.length;i+=50){
    const group=ids.slice(i,i+50);
    let allowed=group;
    if(project.company_id){
      const {data:links,error:linksError}=await db.from('company_devices').select('device_id').eq('company_id',project.company_id).in('device_id',group);
      if(linksError)throw linksError;
      const access=new Set((links||[]).map(x=>x.device_id));
      allowed=group.filter(id=>access.has(id));
    }
    if(!allowed.length)continue;
    let q=db.from('devices').select('id,owner_id,nickname,serial_number,model,last_seen_at,verified_at,latest_metrics,last_job_no').in('id',allowed);
    if(!project.company_id)q=q.eq('owner_id',project.owner_id);
    const {data,error:deviceError}=await q;
    if(deviceError)throw deviceError;
    devices.push(...(data||[]));
  }
  return devices;
}
export { FIELDS, selection, scopeDevices, frequencyMinutes, nextSync } from './rules.js';
import { selection, scopeDevices } from './rules.js';
export const readingFields = new Set(['pressure','temperature','humidity','particles','velocity','ach','other']);
function legacyPoints(device) {
  const latest = device.latest_metrics || {};
  if (Array.isArray(latest._points)) return latest._points.map(p => ({ metric: p.metric, value: p.value, unit: p.unit || null, recorded_at: p.timestamp || null, room: p.room, sensor: p.sensor })).filter(x => x.metric);
  return Object.entries(latest).filter(([k,v])=> !k.startsWith('_') && v && typeof v === 'object' && 'value' in v).map(([k,v])=> ({ metric: k.replace(/\d+$/, ''), value: v.value, unit: v.unit || null, recorded_at: v.timestamp || null, room: v.room, sensor: v.sensor }));
}
export async function payloadFor(db, integration, { from, to, limit = 500, page = 0, simulated = false } = {}) {
  const { data: project, error } = await db.from('projects').select('id,project_name,project_number,facility,company_id,building,floor,room_area').eq('id', integration.project_id).single();
  if (error || !project) throw new Error('Project unavailable.');
  const all = await eligibleDevices(db, project.id);
  const devices = scopeDevices(integration, all);
  if (integration.device_scope === 'one' && !devices.length) throw Object.assign(new Error('Selected device was removed from this project.'), { deviceRemoved: true });
  const fields = selection(integration.fields);
  const now = new Date();
  const end = to ? new Date(to) : now;
  const start = from ? new Date(from) : new Date(end.getTime() - 24 * 3600e3);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end || (end-start) > 31*86400e3) throw new Error('Date range must be valid and within 31 days.');
  const requested = Math.min(500, Math.max(1, Number(limit) || 100));
  const offset = Math.max(0, Number(page)||0) * requested;
  const selectedIds = devices.map(d => d.id);
  const data = [];
  // Return only selected fields; never synthesize real measurements.
  for (const d of devices) {
    const entry = { device_id: d.id };
    if (fields.includes('device_info')) Object.assign(entry, { name: d.nickname, serial_number: d.serial_number, model: d.model, status: !d.verified_at ? 'unverified' : !d.last_seen_at || (now - new Date(d.last_seen_at)) > 3*3600e3 ? 'offline' : 'connected', last_seen_at: d.last_seen_at, location: project.room_area || project.floor || null });
    const wantedMetrics = fields.filter(f => readingFields.has(f));
    if (wantedMetrics.length) {
      const pointData = legacyPoints(d).filter(p => (wantedMetrics.includes(p.metric) || wantedMetrics.includes('other') && !readingFields.has(p.metric)) && (!(from||to) || p.recorded_at && new Date(p.recorded_at)>=start && new Date(p.recorded_at)<=end));
      entry.latest_readings = pointData.map(p => ({ ...p, stale: !p.recorded_at || (now-new Date(p.recorded_at)) > 3*3600e3 }));
      if (!simulated) {
        let q=db.from('device_readings').select('id,device_ts,received_at,metric,value,room_no,sensor_no,upper_limit,lower_limit,alarm_state').eq('device_id', d.id).gte('device_ts', start.toISOString()).lte('device_ts', end.toISOString());
        if(!wantedMetrics.includes('other'))q=q.in('metric',wantedMetrics);
        const { data: rows, error: re } = await q.order('device_ts', { ascending: false }).range(offset, offset+requested-1);
        if (re) throw re;
        entry.readings = (rows || []).filter(r=> wantedMetrics.includes(r.metric) || wantedMetrics.includes('other') && !readingFields.has(r.metric)).map(r => ({ id: r.id, metric: r.metric, value: r.value, unit: ({pressure:'inWC',temperature:'F',humidity:'%',particles:'µg/m³',velocity:'m/s',ach:'m/s'})[r.metric] || null, recorded_at: r.device_ts, received_at: r.received_at, room: r.room_no, sensor: r.sensor_no, upper_limit: r.upper_limit, lower_limit: r.lower_limit, alarm_state: r.alarm_state }));
      }
    }
    if (fields.includes('active_alarms') || fields.includes('alarm_history')) {
      if (!simulated) {
        let q = db.from('alarm_events').select('id,alarm_state,metric,value,started_at,resolved_at,room_no,sensor_no').eq('device_id', d.id).order('started_at', {ascending:false}).range(offset,offset+requested-1);
        if (!fields.includes('alarm_history')) q = q.is('resolved_at', null);
        else q = q.gte('started_at', start.toISOString()).lte('started_at', end.toISOString());
        const { data: a, error: ae } = await q;
        if (ae) throw ae;
        entry.alarms = a || [];
      } else entry.alarms = [];
    }
    data.push(entry);
  }
  return { schema_version: '1.0', simulated, project: fields.includes('project_info') ? { id: project.id, name: project.project_name, number: project.project_number, facility: project.facility } : { id: project.id }, generated_at: now.toISOString(), window: { from: start.toISOString(), to: end.toISOString() }, devices: data, device_count: data.length, page: Math.max(0,Number(page)||0), page_size: requested };
}
