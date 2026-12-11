// Authenticated integration loopback test. This is intentionally NOT a firmware
// ingest endpoint: no telemetry, alarms, projects, or compliance rows are saved.
import { admin, authenticated, canManage } from './_erp/core.js';
import { json, failure } from './_erp/security.js';

const MAX_BODY_BYTES=32_768;
export async function handler(event) {
  if(event.httpMethod!=='POST')return failure('POST required.',405);
  const declared=Number(event.headers['content-length']||event.headers['Content-Length']||0);
  const bytes=Buffer.byteLength(event.body||'','utf8');
  if(bytes>MAX_BODY_BYTES || declared>MAX_BODY_BYTES)return failure('Test message exceeds 32 KB.',413);
  let payload;
  try{payload=JSON.parse(event.body||'');}catch{return failure('Invalid JSON.',400);}
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.schema_version!=='1.0'||payload.simulated!==true||payload.type!=='simulated_test')return failure('Only explicit simulated integration-test JSON is accepted.',422);
  if(!Array.isArray(payload.devices)||payload.devices.length>20||payload.devices.some(d=>!d||typeof d.device_id!=='string'||!d.device_id.startsWith('SIMULATED-')))return failure('Provide up to 20 explicitly synthetic devices.',422);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(payload.project_id||'')))return failure('Choose a project you manage.',400);
  const db=admin();let user;
  try{user=await authenticated(event,db);}catch(e){return failure(e.message,e.status||401);}
  try{
    if(!await canManage(db,payload.project_id,user.id))return failure('Project management permission required.',403);
    return json({ok:true,received_at:new Date().toISOString(),endpoint:'integration-test-echo',http_status:200,
      project_id:payload.project_id,device_count:payload.devices.length,simulated:true,
      first_device_id:payload.devices[0]?.device_id||null,
      stored:false,ingested:false,notification_triggered:false,
      message:'Test receiver accepted synthetic JSON. No monitoring data was stored.'});
  }catch{return failure('Could not complete authorized test.',500);}
}
