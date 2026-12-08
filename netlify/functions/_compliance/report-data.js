import { createPerformanceStream } from './stream-performance.js';
import {authorizedAssignment} from './report-rules.js';
export {monitoringCsv} from './report-rules.js';
import { canRead } from '../_erp/access.js';
const DAY = 86400000;
function ensure(result, what) { if(result.error) throw new Error(`${what}: ${result.error.message}`); return result.data || []; }
function maxIso(a,b){return new Date(Math.max(Date.parse(a),Date.parse(b))).toISOString();}
function minIso(a,b){return new Date(Math.min(Date.parse(a),Date.parse(b))).toISOString();}
export async function projectMonitoringReport(db, projectId, actorId, from, to, { metricFilter = null } = {}) {
  const project = await canRead(db,projectId,actorId);
  if(!project) throw Object.assign(new Error('Project not found or not accessible.'),{status:403});
  const begin = new Date(from),end=new Date(to);
  if(!Number.isFinite(+begin) || !Number.isFinite(+end) || begin>=end || (+end - +begin)>31*DAY) throw Object.assign(new Error('Select a valid period of up to 31 days.'),{status:400});
  if(+end>Date.now()+5*60_000) throw Object.assign(new Error('Future reporting periods are not available.'),{status:400});
  const [assignmentsRes, reqRes, settingsRes, incidentRes, inspectionsRes] = await Promise.all([
    db.from('project_asset_assignments').select('id,device_id,assigned_at,removed_at,device_snapshot').eq('project_id',projectId).lt('assigned_at',end.toISOString()),
    db.from('project_requirements').select('requirement_type,lower_limit,upper_limit,units,effective_at').eq('project_id',projectId).lte('effective_at',end.toISOString()),
    db.from('project_compliance_settings').select('expected_interval_seconds,gap_tolerance_factor').eq('project_id',projectId).maybeSingle(),
    db.from('project_incidents').select('id,title,status,severity,detected_at,resolved_at').eq('project_id',projectId).lte('detected_at',end.toISOString()).limit(500),
    db.from('inspections').select('id,title,status,due_at,completed_at').eq('project_id',projectId).limit(500)
  ]);
  const assignments=ensure(assignmentsRes,'Project assignments').filter(a=> !a.removed_at || new Date(a.removed_at)>begin);
  const requirements=ensure(reqRes,'Monitoring requirements');
  if(settingsRes.error) throw new Error('Monitoring configuration: '+settingsRes.error.message);
  const settings=settingsRes.data;
  const incidents=ensure(incidentRes,'Incidents');
  const inspections=ensure(inspectionsRes,'Inspections');
  let rowsTotal=0;
  const devices=[];
  // Each assignment is summarized incrementally rather than retaining all raw rows.
  // A serverless timeout is still possible for very large periods; see release notes.
  for(const a of assignments) {
    const assignmentStart=maxIso(begin.toISOString(),a.assigned_at),assignmentEnd=minIso(end.toISOString(),a.removed_at||end.toISOString());
    if(assignmentStart>=assignmentEnd) continue;
    // Do not let project assignment retrieve devices outside its organization.
    // Legacy assignments without a captured authorization flag also require current
    // ownership or company membership; historical transfers need an admin-led reconciliation.
    const {data:device,error:dErr}=await db.from('devices').select('id,owner_id,serial_number,nickname,model').eq('id',a.device_id).maybeSingle();
    if(dErr) throw dErr;
    if(!device) continue;
    if(project.company_id){
      const {data:relation,error:lErr}=await db.from('company_devices').select('id').eq('company_id',project.company_id).eq('device_id',a.device_id).maybeSingle();
      if(lErr)throw lErr;
      if(!authorizedAssignment(project,device,relation,a.device_snapshot))continue;
    }else if(!authorizedAssignment(project,device,null,a.device_snapshot))continue;
    const accumulator=createPerformanceStream({requirements,start:assignmentStart,end:assignmentEnd,
      expectedIntervalSeconds:settings?.expected_interval_seconds||60,gapTolerance:Number(settings?.gap_tolerance_factor)||1.5});
    let cursor=null,assignmentCount=0;
    while(true){
      let query=db.from('device_readings').select('id,device_id,device_ts,received_at,metric,value,room_no,sensor_no,upper_limit,lower_limit,alarm_state')
        .eq('device_id',a.device_id).gte('device_ts',assignmentStart).lt('device_ts',assignmentEnd);
      if(metricFilter?.length) query=query.in('metric',metricFilter);
      // Keyset pagination: unlike OFFSET, performance does not degrade quadratically
      // as the report traverses months of device readings. The UUID breaks ties for
      // multiple sensor readings carrying the exact same device timestamp.
      if(cursor) query=query.or(`device_ts.gt.${cursor.ts},and(device_ts.eq.${cursor.ts},id.gt.${cursor.id})`);
      const batch=ensure(await query.order('device_ts',{ascending:true}).order('id',{ascending:true}).limit(1000),'Readings');
      for(const r of batch)accumulator.consume(r);
      rowsTotal+=batch.length;assignmentCount+=batch.length;
      if(rowsTotal>1000000) throw Object.assign(new Error('Report exceeds one million observations. Use a shorter date range.'),{status:413});
      if(batch.length<1000)break;
      const last=batch[batch.length-1];
      if(!last?.device_ts || !/^[0-9a-f-]{36}$/i.test(last.id)) throw new Error('Reading pagination cursor is invalid.');
      cursor={ts:last.device_ts,id:last.id};
    }
    const performance=accumulator.result();
    devices.push({assignment_id:a.id,device_id:device.id,serial_number:a.device_snapshot?.serial_number||device.serial_number,
      device_name:a.device_snapshot?.name||device.nickname,model:a.device_snapshot?.model||device.model,
      assignment_start:assignmentStart,assignment_end:assignmentEnd,record_count:assignmentCount,
      points:performance.points, no_data:performance.unmonitored});
  }
  const eligibleIncidents=incidents.filter(i=>new Date(i.detected_at)>=begin || i.resolved_at && new Date(i.resolved_at)>=begin);
  const visibleInspections=inspections.filter(i=>(i.due_at && new Date(i.due_at)>=begin && new Date(i.due_at)<end) || (i.completed_at && new Date(i.completed_at)>=begin && new Date(i.completed_at)<end));
  let reportBranding=null;
  if(project.company_id){const branding=await db.from('organization_report_branding').select('display_name,report_header,report_footer,accent_hex').eq('company_id',project.company_id).maybeSingle();
    if(branding.error)throw branding.error;reportBranding=branding.data;}
  return { schema:'abatement.link.monitoring-report.v1',generated_at:new Date().toISOString(),project:{...project},branding:reportBranding,
    period:{from:begin.toISOString(),to:end.toISOString()}, monitoring:{assigned_equipment:devices.length,readings:rowsTotal,devices},
    incidents:eligibleIncidents,inspections:visibleInspections,
    disclaimer:'Summary of observed data against project-configured requirements. Missing and unclassified periods are not compliant time. This report does not certify regulatory compliance.',
    methodology:{expected_interval_seconds:settings?.expected_interval_seconds||60,gap_tolerance_factor:Number(settings?.gap_tolerance_factor)||1.5,
      notes:'Readings are time-weighted up to the expected sampling interval. Gaps remain missing; historical thresholds use effective_at timestamps. Assignment boundaries limit device history.'}};
}
