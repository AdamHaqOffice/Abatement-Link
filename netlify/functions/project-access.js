import { admin, authenticated, canManage } from './_erp/core.js';
const UUID=/^[0-9a-f-]{36}$/i;
const respond=(code,body)=>({statusCode:code,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(body)});
export async function handler(event){
 if(event.httpMethod!=='POST')return respond(405,{error:'POST required'});
 const db=admin();let user;
 try{user=await authenticated(event,db);}catch(e){return respond(401,{error:e.message});}
 try{
  const body=JSON.parse(event.body||'{}'),projectId=String(body.project_id||'');
  if(!UUID.test(projectId))return respond(400,{error:'Select a project'});
  if(!await canManage(db,projectId,user.id))return respond(403,{error:'Project manager access required'});
  const action=String(body.action||'list');
  if(action==='list'){
   const {data,error}=await db.from('project_access_grants').select('id,user_id,role,active,created_at').eq('project_id',projectId).order('created_at',{ascending:false});
   if(error)throw error;
   // Display only emails of explicitly invited project collaborators.
   const collaborators=[];
   for(const row of data||[]){const {data:profile}=await db.from('profiles').select('email,name').eq('id',row.user_id).maybeSingle();collaborators.push({...row,email:profile?.email||'',name:profile?.name||''});}
   return respond(200,{collaborators});
  }
  if(action==='invite'){
   const email=String(body.email||'').trim().toLowerCase();
   const role=String(body.role||'viewer');
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return respond(400,{error:'Enter a valid existing user email'});
   if(!['viewer','inspector','project_manager'].includes(role))return respond(400,{error:'Invalid permission'});
   const {data:person,error:findError}=await db.from('profiles').select('id,email').ilike('email',email).maybeSingle();
   if(findError)throw findError;
   if(!person||person.email?.toLowerCase()!==email)return respond(404,{error:'That person needs to create an Abatement Link account first.'});
   const {error}=await db.from('project_access_grants').upsert({project_id:projectId,user_id:person.id,role,active:true,created_by:user.id,updated_at:new Date().toISOString()},{onConflict:'project_id,user_id'});
   if(error)throw error;
   const {error:auditError}=await db.from('project_activity_audit').insert({project_id:projectId,actor_id:user.id,action:'project_access_granted',entity_type:'project_access',detail:{user_id:person.id,role}});
   if(auditError)throw auditError;
   return respond(200,{ok:true,email,role});
  }
  if(action==='revoke'){
   const grantId=String(body.grant_id||'');if(!UUID.test(grantId))return respond(400,{error:'Invalid access grant'});
   const {data,error}=await db.from('project_access_grants').update({active:false,updated_at:new Date().toISOString()}).eq('id',grantId).eq('project_id',projectId).select('user_id').maybeSingle();
   if(error)throw error;
   if(!data)return respond(404,{error:'Grant unavailable'});
   const {error:auditError}=await db.from('project_activity_audit').insert({project_id:projectId,actor_id:user.id,action:'project_access_revoked',entity_type:'project_access',detail:{user_id:data.user_id}});
   if(auditError)throw auditError;
   return respond(200,{ok:true});
  }
  return respond(400,{error:'Unknown action'});
 }catch(err){return respond(500,{error:err.message||'Access request failed'});}
}
