import { admin, payloadFor, canManage } from './_erp/core.js';
import { digest, json, failure } from './_erp/security.js';
import { usableKey } from './_erp/rules.js';
export async function handler(event) {
  if (event.httpMethod !== 'GET') return failure('GET only.',405);
  const db = admin();
  const supplied = /^Bearer (abl_[A-Za-z0-9_-]+)$/i.exec(event.headers.authorization || event.headers.Authorization || '');
  if (!supplied) return failure('Provide Authorization: Bearer YOUR_INTEGRATION_KEY.',401);
  const {data: cred, error} = await db.from('erp_api_credentials').select('id,integration_id,expires_at,revoked_at,erp_integrations(*)').eq('token_hash',digest(supplied[1])).maybeSingle();
  const cfg = cred?.erp_integrations;
  if (error || !usableKey(cred,cfg)) return failure('Invalid, expired, paused, or revoked integration key.',401);
  if(!await canManage(db,cfg.project_id,cfg.created_by)) return failure('Integration creator no longer has project access.',403);
  const resource = event.queryStringParameters?.resource || (event.path || '').split('/').pop();
  if (!['projects','devices','readings','alerts'].includes(resource)) return failure('Unknown resource.',404);
  const {data:usageId,error:rateErr}=await db.rpc('erp_consume_api_quota',{target_credential:cred.id,target_resource:resource});
  if(rateErr) return failure('Unable to check rate limit.',503);
  if(!usageId) return json({error:'60 requests/minute per credential limit.'},429,{'retry-after':'60'});
  const allowedFields=cfg.fields||[];
  const permitted=(resource==='devices'&&allowedFields.includes('device_info'))
    || (resource==='projects'&&allowedFields.includes('project_info'))
    || (resource==='readings'&&allowedFields.some(v=>['pressure','temperature','humidity','particles','velocity','ach','other'].includes(v)))
    || (resource==='alerts'&&(allowedFields.includes('active_alarms')||allowedFields.includes('alarm_history')));
  if(!permitted) {
    await db.from('erp_api_usage').update({http_status:403}).eq('id',usageId);
    return failure('This credential does not allow that information category.',403);
  }
  const query = event.queryStringParameters || {};
  const page = Math.max(0,Math.min(1000,Number(query.page)||0));
  const limit = Math.max(1,Math.min(500,Number(query.limit)||100));
  let response, status=200;
  try {
    const data = await payloadFor(db,cfg,{from:query.from,to:query.to,limit,page});
    if (resource === 'projects') response={ project: data.project, schema_version:'1.0' };
    else if (resource === 'devices') response={project_id:cfg.project_id, devices:data.devices.slice(page*limit,(page+1)*limit).map(d=>({device_id:d.device_id, name:d.name,serial_number:d.serial_number,model:d.model,status:d.status,last_seen_at:d.last_seen_at,location:d.location})),schema_version:'1.0'};
    else if (resource === 'readings') response={project_id:cfg.project_id,devices:data.devices.map(d=>({device_id:d.device_id,latest_readings:d.latest_readings || [],readings:d.readings||[]})),page,limit,schema_version:'1.0'};
    else response={project_id:cfg.project_id,devices:data.devices.map(d=>({device_id:d.device_id,alarms:d.alarms||[]})),page,limit,schema_version:'1.0'};
    // Remove fields not granted. Endpoint names alone do not grant extra access.
    const f=cfg.fields||[];
    if(resource==='devices' && !f.includes('device_info')) response.devices=response.devices.map(d=>({device_id:d.device_id}));
    if(resource==='readings' && !f.some(v=>['pressure','temperature','humidity','particles','velocity','ach','other'].includes(v))) response.devices=response.devices.map(d=>({device_id:d.device_id,readings:[],latest_readings:[]}));
    if(resource==='alerts' && !f.includes('active_alarms') && !f.includes('alarm_history')) response.devices=response.devices.map(d=>({device_id:d.device_id,alarms:[]}));
    if(resource==='projects' && !f.includes('project_info')) response.project={id:cfg.project_id};
  }catch(err){status=err.deviceRemoved?403:400;response={error:err.message};}
  await db.from('erp_api_usage').update({http_status:status}).eq('id',usageId);
  await db.from('erp_api_credentials').update({last_used_at:new Date().toISOString()}).eq('id',cred.id);
  await db.from('erp_activity').insert({integration_id:cfg.id,action:'api_access',method:'pull',http_status:status,success:status===200,detail:`GET ${resource}`});
  return json(response,status,{'x-ratelimit-limit':'60'});
}
