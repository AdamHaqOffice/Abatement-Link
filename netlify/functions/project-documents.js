import crypto from 'node:crypto';
import { admin, authenticated, canRead, canManage } from './_erp/core.js';

const BUCKET='abatement-project-documents';
const MIME=new Set(['application/pdf','image/png','image/jpeg','text/plain','text/csv']);
const MAX_BYTES=15*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const respond=(code,body)=>({statusCode:code,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(body)});
function cleanName(name){return String(name||'').replace(/[\\/\x00-\x1f]/g,'').trim().slice(0,200);}
function safeDate(date){if(!date)return null;const d=new Date(date);if(!Number.isFinite(+d))throw new Error('Invalid expiry date.');return d.toISOString();}
async function audit(db,projectId,userId,action,id){
 const {error}=await db.from('project_activity_audit').insert({project_id:projectId,actor_id:userId,action,entity_type:'project_document',entity_id:id});
 if(error)throw error;
}
export async function handler(event){
 if(event.httpMethod!=='POST')return respond(405,{error:'POST required'});
 const db=admin();let user;
 try{user=await authenticated(event,db);}catch(e){return respond(401,{error:e.message});}
 try{
  const body=JSON.parse(event.body||'{}');
  const projectId=String(body.project_id||'');
  if(!UUID.test(projectId))return respond(400,{error:'Invalid project'});
  const action=String(body.action||'list');
  const project=await (action==='init'||action==='finalize'||action==='archive'?canManage:canRead)(db,projectId,user.id);
  if(!project)return respond(403,{error:'Project access denied'});
  if(action==='list'){
   const {data,error}=await db.from('project_documents').select('id,project_id,name,category,mime_type,size_bytes,version,replaces_id,status,uploaded_by,created_at,expires_at,notes')
    .eq('project_id',projectId).neq('status','pending').order('created_at',{ascending:false}).limit(250);
   if(error)throw error;
   return respond(200,{documents:data});
  }
  if(action==='init'){
   const name=cleanName(body.name),mime=String(body.mime_type||''),size=Number(body.size_bytes),category=String(body.category||'other');
   if(!name || !MIME.has(mime) || !Number.isInteger(size) || size<=0 || size>MAX_BYTES) return respond(400,{error:'Choose a PDF, JPG, PNG, TXT or CSV of 15 MB or less.'});
   if(!['permit','risk_assessment','policy','floorplan','calibration','maintenance','photo','corrective_action','inspection','report','other'].includes(category))return respond(400,{error:'Invalid document category'});
   let replaces=null,version=1;
   if(body.replaces_id){
    if(!UUID.test(body.replaces_id))return respond(400,{error:'Invalid previous version'});
    const {data:prior,error}=await db.from('project_documents').select('id,version').eq('id',body.replaces_id).eq('project_id',projectId).eq('status','ready').maybeSingle();
    if(error||!prior)return respond(404,{error:'Previous document unavailable'});
    replaces=prior.id;version=prior.version+1;
   }
   const id=crypto.randomUUID(),path=`${projectId}/${id}`;
   const {data:sign,error:signError}=await db.storage.from(BUCKET).createSignedUploadUrl(path);
   if(signError)throw signError;
   const {error:insertError}=await db.from('project_documents').insert({id,project_id:projectId,name,mime_type:mime,size_bytes:size,category,storage_path:path,version,replaces_id:replaces,uploaded_by:user.id,expires_at:safeDate(body.expires_at),notes:String(body.notes||'').slice(0,1000)});
   if(insertError)throw insertError;
   return respond(200,{document_id:id,path,token:sign.token,max_size_bytes:MAX_BYTES});
  }
  if(!UUID.test(body.document_id))return respond(400,{error:'Invalid document ID'});
  const {data:doc,error:docError}=await db.from('project_documents').select('*').eq('id',body.document_id).eq('project_id',projectId).maybeSingle();
  if(docError||!doc)return respond(404,{error:'Document not found'});
  if(action==='finalize'){
   if(doc.status!=='pending')return respond(400,{error:'Already finalized'});
   const folder=projectId,objectName=doc.storage_path.slice(projectId.length+1);
   const {data:files,error:listError}=await db.storage.from(BUCKET).list(folder,{limit:100,search:objectName});
   if(listError)throw listError;
   const uploaded=(files||[]).find(f=>f.name===objectName);
   if(!uploaded)return respond(409,{error:'Upload not found. Upload the file first, then retry.'});
   const storedSize=Number(uploaded.metadata?.size ?? uploaded.metadata?.contentLength ?? 0);
   if(storedSize && storedSize!==Number(doc.size_bytes))return respond(409,{error:'Uploaded file size does not match the declared size.'});
   const {error:updateError}=await db.from('project_documents').update({status:'ready',finalized_at:new Date().toISOString()}).eq('id',doc.id).eq('status','pending');
   if(updateError)throw updateError;
   await audit(db,projectId,user.id,'document_uploaded',doc.id);
   return respond(200,{ok:true});
  }
  if(action==='download'){
   if(doc.status!=='ready' && doc.status!=='archived')return respond(404,{error:'File not yet available'});
   const {data,error}=await db.storage.from(BUCKET).createSignedUrl(doc.storage_path,90,{download:doc.name});
   if(error)throw error;
   return respond(200,{url:data.signedUrl,expires_in_seconds:90});
  }
  if(action==='archive'){
   if(doc.status==='pending')return respond(400,{error:'Cannot archive pending upload'});
   const {error}=await db.from('project_documents').update({status:'archived'}).eq('id',doc.id);
   if(error)throw error;
   await audit(db,projectId,user.id,'document_archived',doc.id);
   return respond(200,{ok:true});
  }
  return respond(400,{error:'Unknown document action'});
 }catch(err){return respond(err.status||500,{error:err.message||'Document request failed'});}
}
