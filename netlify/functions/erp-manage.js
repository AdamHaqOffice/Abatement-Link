import { admin, authenticated, canManage, canRead, eligibleDevices, scopeDevices, payloadFor, selection, frequencyMinutes, nextSync } from './_erp/core.js';
import { json, failure, newToken, digest, seal, validateDestination } from './_erp/security.js';
import { deliver } from './_erp/worker.js';
import { csvCell } from './_erp/rules.js';

const safe = i => ({ id:i.id, project_id:i.project_id, name:i.name, destination_system:i.destination_system, method:i.method, device_scope:i.device_scope, device_id:i.device_id, fields:i.fields, status:i.status, frequency:i.frequency, destination_url:i.destination_url, auth_type:i.auth_type, auth_header:i.auth_header, has_credentials:!!i.encrypted_auth, next_due_at:i.next_due_at, last_success_at:i.last_success_at, last_error:i.last_error, created_at:i.created_at });
async function audit(db,id,user,action,summary) { await db.from('erp_audit').insert({integration_id:id,actor_id:user.id,action,summary}); }
function validateBody(body, assigned) {
  const name=String(body.name||'').trim().slice(0,100);
  if(!name) throw new Error('Enter an integration name.');
  if(!['push','pull'].includes(body.method)) throw new Error('Choose Push or Pull.');
  if(!['all','one'].includes(body.device_scope)) throw new Error('Choose one device or all devices.');
  if(body.device_scope === 'one' && !assigned.some(d=>d.id===body.device_id)) throw new Error('Selected device is not currently assigned to this project.');
  if(!Object.hasOwn(frequencyMinutes,body.frequency)) throw new Error('Unsupported synchronization frequency.');
  if(!['none','api_key','bearer'].includes(body.auth_type||'none')) throw new Error('Unsupported authentication.');
  if(body.method==='push') validateDestination(body.destination_url);
  const authHeader=String(body.auth_header||'x-api-key').toLowerCase();
  if(!/^[a-z][a-z0-9-]{0,50}$/.test(authHeader) || ['host','cookie','content-length','content-type','connection','transfer-encoding','x-abatement-simulated','x-abatement-delivery-id'].includes(authHeader)) throw new Error('Invalid or reserved API key header.');
  return { name, destination_system:String(body.destination_system||'Other system').slice(0,100), method:body.method,device_scope:body.device_scope,device_id:body.device_scope==='one'?body.device_id:null,fields:selection(body.fields), frequency:body.method==='push'?body.frequency:'manual', destination_url:body.method==='push'?body.destination_url:null,auth_type:body.method==='push'?body.auth_type||'none':'none',auth_header:authHeader };
}
async function makeCredential(db,integration,days=90) {
  const token=newToken();
  const expires=days===0?null:new Date(Date.now()+Math.min(365,Math.max(1,Number(days)||90))*86400000).toISOString();
  const {data,error}=await db.from('erp_api_credentials').insert({integration_id:integration.id,token_hash:digest(token),token_prefix:token.slice(0,12),expires_at:expires}).select('id,expires_at').single();
  if(error) throw error;
  return {key:token,credential_id:data.id,expires_at:expires};
}
async function csv(db,project,body) {
  const available=await eligibleDevices(db,project.id);
  const ids=scopeDevices({device_scope:body.device_scope,device_id:body.device_id},available).map(d=>d.id);
  if(body.device_scope==='one' && !ids.length) throw new Error('Selected device is not assigned to the project.');
  const fields=selection(body.fields||['pressure']);
  const start=new Date(body.from), end=new Date(body.to);
  if(!Number.isFinite(+start)||!Number.isFinite(+end)||start>end||end-start>31*86400000) throw new Error('Choose a valid date range within 31 days.');
  const lines=['device_id,serial_number,metric,value,unit,recorded_at,received_at,room,sensor'];
  const chosen=fields.filter(x=>['pressure','temperature','humidity','particles','velocity','ach','other'].includes(x));
  if(!chosen.length) throw new Error('Select at least one monitoring measurement for CSV export.');
  let total=0;
  for(let k=0;k<ids.length;k+=25){
    const group=ids.slice(k,k+25);let from=0;
    while(true){
      let q=db.from('device_readings').select('device_id,serial_number,metric,value,device_ts,received_at,room_no,sensor_no').in('device_id',group).gte('device_ts',start.toISOString()).lte('device_ts',end.toISOString());
      if(!chosen.includes('other'))q=q.in('metric',chosen);
      const {data:rows,error}=await q.order('device_ts',{ascending:false}).range(from,from+999);
      if(error) throw error;
      for(const r of rows||[]) {
        if(!chosen.includes(r.metric) && !(chosen.includes('other')&&!['pressure','temperature','humidity','particles','velocity','ach'].includes(r.metric))) continue;
        const unit=({pressure:'inWC',temperature:'F',humidity:'%',particles:'µg/m³',velocity:'m/s',ach:'m/s'})[r.metric]||'';
        lines.push([r.device_id,r.serial_number,r.metric,r.value,unit,r.device_ts,r.received_at,r.room_no,r.sensor_no].map(csvCell).join(','));
      }
      total+=(rows||[]).length;
      if(total>20000) throw new Error('Too many records. Narrow the date range (20,000-row export limit).');
      if((rows||[]).length<1000) break;
      from+=1000;
    }
  }
  return '\ufeff'+lines.join('\r\n');
}
export async function handler(event) {
  if(event.httpMethod!=='POST') return failure('POST only.',405);
  let body;
  try { body=JSON.parse(event.body||'{}'); } catch { return failure('Invalid JSON.'); }
  const db=admin();
  let user;
  try { user=await authenticated(event,db); } catch(e){return failure(e.message,e.status||401);}
  try {
    const action=body.action;
    if(action==='list') {
      const {data:projects,error:pErr}=await db.from('projects').select('id,company_id,owner_id,project_name');
      if(pErr) throw pErr;
      const mine=[];
      for(const p of projects||[]) if(await canManage(db,p.id,user.id)) mine.push(p.id);
      const result=[];
      for(let n=0;n<mine.length;n+=40) {
        const {data,error}=await db.from('erp_integrations').select('*').in('project_id',mine.slice(n,n+40)).order('created_at',{ascending:false});
        if(error) throw error;
        result.push(...(data||[]).map(safe));
      }
      return json({integrations:result,manageable_project_ids:mine});
    }
    if(action==='project_devices'){
      if(!await canManage(db,body.project_id,user.id)) return failure('Project access denied.',403);
      return json({devices:await eligibleDevices(db,body.project_id)});
    }
    if(action==='csv') {
      const p=await canRead(db,body.project_id,user.id);
      if(!p) return failure('Project access denied.',403);
      const text=await csv(db,p,body);
      return {statusCode:200,headers:{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="abatement-project-history.csv"','cache-control':'no-store'},body:text};
    }
    if(action==='preview_setup') {
      if(!await canManage(db,body.project_id,user.id))return failure('Project access denied.',403);
      const attributes=validateBody(body,await eligibleDevices(db,body.project_id));
      return json({preview:await payloadFor(db,{...attributes,project_id:body.project_id},{limit:5})});
    }
    if(action==='create') {
      const project=await canManage(db,body.project_id,user.id);
      if(!project) return failure('Only the project owner or company admins can configure integrations.',403);
      const attributes=validateBody(body,await eligibleDevices(db,body.project_id));
      const authSecret=String(body.auth_secret||'');
      if(attributes.method==='push' && attributes.auth_type!=='none' && !authSecret) throw new Error('Enter the destination authentication credential.');
      const secret=attributes.auth_type!=='none'?seal({type:attributes.auth_type,header:attributes.auth_header,secret:authSecret}):null;
      const {data,error}=await db.from('erp_integrations').insert({...attributes,project_id:body.project_id,created_by:user.id,encrypted_auth:secret,status:'active',next_due_at:attributes.method==='push'?nextSync(attributes.frequency):null}).select('*').single();
      if(error) throw error;
      await audit(db,data.id,user,'create','Integration created.');
      const credential=attributes.method==='pull' ? await makeCredential(db,data,body.expires_days) : null;
      return json({integration:safe(data),credential},201);
    }
    const {data:i,error:loadError}=await db.from('erp_integrations').select('*').eq('id',body.id).maybeSingle();
    if(loadError || !i) return failure('Integration not found.',404);
    if(!await canManage(db,i.project_id,user.id)) return failure('Only project owners and company admins can manage this integration.',403);
    if(action==='logs') {
      const [{data:entries,error:logError},{data:creds,error:credError},{data:audits}]=await Promise.all([
        db.from('erp_activity').select('*').eq('integration_id',i.id).order('created_at',{ascending:false}).limit(100),
        db.from('erp_api_credentials').select('id,token_prefix,label,expires_at,revoked_at,last_used_at,created_at').eq('integration_id',i.id),
        db.from('erp_audit').select('action,summary,created_at').eq('integration_id',i.id).order('created_at',{ascending:false}).limit(40),
      ]);
      if(logError||credError) throw logError||credError;
      return json({activity:entries||[],credentials:creds||[],audit:audits||[]});
    }
    if(action==='delete') {
      await audit(db,i.id,user,'delete','Integration deleted.');
      const {error}=await db.from('erp_integrations').delete().eq('id',i.id);
      if(error) throw error;
      return json({ok:true});
    }
    if(action==='pause' || action==='resume') {
      if(action==='resume'&&i.device_scope==='one'&&!scopeDevices(i,await eligibleDevices(db,i.project_id)).length) throw new Error('Selected device was removed from the project. Edit its device selection first.');
      const {error}=await db.from('erp_integrations').update({status:action==='pause'?'paused':'active',next_due_at:action==='pause'?null:nextSync(i.frequency),retry_count:0,locked_until:null,delivery_id:null,updated_at:new Date().toISOString()}).eq('id',i.id);
      if(error) throw error;
      await audit(db,i.id,user,action,`Integration ${action}d.`);
      return json({ok:true});
    }
    if(action==='edit') {
      const attrs=validateBody({...i,...body,project_id:i.project_id},await eligibleDevices(db,i.project_id));
      if(attrs.method!==i.method) throw new Error('Change the integration method by creating a new integration.');
      const changedSecret=String(body.auth_secret||'');
      const patch={...attrs,created_by:user.id,updated_at:new Date().toISOString(),next_due_at:attrs.method==='push'?nextSync(attrs.frequency):null};
      if(attrs.auth_type==='none') patch.encrypted_auth=null;
      else if(changedSecret) patch.encrypted_auth=seal({type:attrs.auth_type,header:attrs.auth_header,secret:changedSecret});
      else if(i.auth_type!==attrs.auth_type || i.auth_header!==attrs.auth_header) throw new Error('Re-enter the credential when changing the authentication method or header.');
      const {error}=await db.from('erp_integrations').update(patch).eq('id',i.id);
      if(error) throw error;
      await audit(db,i.id,user,'edit','Integration settings updated.');
      return json({ok:true});
    }
    if(action==='new_key' || action==='rotate_key' || action==='revoke_key') {
      if(i.method!=='pull') throw new Error('API credentials are only for Pull integrations.');
      // Issue the replacement before revoking older keys; failure to create
      // a replacement must never strand the integration without a credential.
      const credential=action==='revoke_key'?null:await makeCredential(db,i,body.expires_days);
      if(action==='revoke_key' || action==='rotate_key') {
        let query=db.from('erp_api_credentials').update({revoked_at:new Date().toISOString()}).eq('integration_id',i.id).is('revoked_at',null);
        if(action==='revoke_key') {if(!body.credential_id)throw new Error('Select a credential.');query=query.eq('id',body.credential_id);}
        else query=query.neq('id',credential.credential_id);
        const {error}=await query;
        if(error)throw error;
      }
      await audit(db,i.id,user,action,'API credential changed.');
      return json({ok:true,credential});
    }
    if(action==='preview') return json({preview:await payloadFor(db,i,{limit:10})});
    if(['test_connection','test_data','send_now'].includes(action)) {
      if(i.method!=='push') throw new Error('Only Push integrations send data.');
      if(action==='send_now') {
        const {data:claimed,error}=await db.rpc('erp_claim_one_job',{target_id:i.id});
        if(error) throw error;
        if(!claimed?.length) return failure('Integration is paused or a delivery is already running.',409);
        return json(await deliver(db,claimed[0]));
      }
      return json(await deliver(db,i,{connectionOnly:action==='test_connection',simulated:action==='test_data'}));
    }
    return failure('Unsupported action.',400);
  } catch(e){return failure(e.message||'Unexpected integration error.',e.status||400);}
}
