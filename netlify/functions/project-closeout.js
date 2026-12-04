import {admin,authenticated,canRead,canManage} from './_erp/core.js';
import {zipFiles} from './_compliance/zip.js';
const respond=(statusCode,body)=>({statusCode,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(body)});
const UUID=/^[0-9a-f-]{36}$/i;
const TABLES={
 phases:['project_phases','id,name,start_at,end_at,position'],
 assignments:['project_asset_assignments','id,device_id,assigned_at,removed_at,device_snapshot'],
 inspections:['inspections','*'],amendments:['inspection_amendments','*'],
 incidents:['project_incidents','*'],corrective_actions:['project_corrective_actions','*'],
 reports:['monitoring_report_runs','id,period_start,period_end,status,artifact_path,report_snapshot,created_at'],
 documents:['project_documents','id,name,category,storage_path,status,version,created_at,expires_at,mime_type'],
 audit:['project_activity_audit','*']
};
async function rows(db,table,column,projectId,select='*',max=1000){
 const {data,error}=await db.from(table).select(select).eq(column,projectId).limit(max+1);
 if(error)throw error;
 if((data||[]).length>max)throw new Error(`Too many ${table} rows to export in one request. Use a smaller scope.`);
 return data||[];
}
export async function handler(event){
 if(event.httpMethod!=='POST')return respond(405,{error:'POST required'});
 const db=admin();let user;
 try{user=await authenticated(event,db);}catch(e){return respond(401,{error:e.message});}
 try{
  const body=JSON.parse(event.body||'{}'),projectId=String(body.project_id||''),action=String(body.action||'preview');
  if(!UUID.test(projectId))return respond(400,{error:'Invalid project'});
  const project=await (action==='package'?canManage:canRead)(db,projectId,user.id);
  if(!project)return respond(403,{error:'Project access denied'});
  const [inspections,incidents,documents,closeout,reportRuns]=await Promise.all([
   rows(db,'inspections','project_id',projectId,'id,status,due_at',2000),
   rows(db,'project_incidents','project_id',projectId,'id,status,title',2000),
   rows(db,'project_documents','project_id',projectId,'id,status,name',500),
   db.from('project_closeouts').select('*').eq('project_id',projectId).maybeSingle(),
   rows(db,'monitoring_report_runs','project_id',projectId,'id,status,artifact_path,created_at',500)
  ]);
  if(closeout.error)throw closeout.error;
  const openInspections=inspections.filter(x=>!['submitted','approved'].includes(x.status));
  const openIncidents=incidents.filter(x=>!['resolved','closed'].includes(x.status));
  const summary={project_id:projectId,project_name:project.project_name,
   incomplete_inspections:openInspections.length,unresolved_incidents:openIncidents.length,
   documents_uploaded:documents.filter(d=>d.status==='ready').length,generated_reports:reportRuns.filter(r=>!!r.artifact_path).length,
   can_close:!openInspections.length&&!openIncidents.length,archive:closeout.data};
  if(action==='preview')return respond(200,summary);
  if(action==='package'){
   const content={schema:'abatement.link.closeout-package.v1',exported_at:new Date().toISOString(),project,summary};
   for(const [key,[table,fields]] of Object.entries(TABLES)){
    if(key==='amendments'){const ids=inspections.map(x=>x.id);const records=[];
     for(let i=0;i<ids.length;i+=100){const group=ids.slice(i,i+100);if(!group.length)continue;
      const {data,error}=await db.from('inspection_amendments').select(fields).in('inspection_id',group).limit(1001);
      if(error)throw error;if((data||[]).length>1000)throw new Error('Too many inspection amendments');records.push(...data);
     }content[key]=records;
    }else content[key]=await rows(db,table,'project_id',projectId,fields,key==='audit'?2000:1000);
   }
   const zipParts=[{name:'README.txt',data:`Abatement Link — Project closeout package\nProject: ${project.project_name}\nGenerated: ${content.exported_at}\n\nIncludes project records and smaller original document attachments.\nEnvironmental measurements must be retrieved using monitoring reports.\nThis package is not a regulatory certification.\n`},
    {name:'project-records.json',data:JSON.stringify(content,null,2)}];
   // Include small originals, never external URLs. Large projects should use document downloads.
   for(const d of content.documents.filter(x=>x.status==='ready')){
    const {data,error}=await db.storage.from('abatement-project-documents').download(d.storage_path);
    if(error)throw error;
    const bytes=Buffer.from(await data.arrayBuffer());
    const ext=d.mime_type==='application/pdf'?'pdf':d.mime_type==='image/jpeg'?'jpg':d.mime_type==='image/png'?'png':d.mime_type==='text/csv'?'csv':'txt';
    zipParts.push({name:`documents/${d.id}.${ext}`,data:bytes});
   }
   const result=zipFiles(zipParts,{maxBytes:4_000_000});
   return {statusCode:200,isBase64Encoded:true,headers:{'content-type':'application/zip','content-disposition':`attachment; filename="abatement-project-${projectId.slice(0,8)}-closeout.zip"`,'cache-control':'no-store'},body:result.toString('base64')};
  }
  return respond(400,{error:'Unknown action'});
 }catch(e){return respond(e.status||500,{error:e.message||'Closeout request failed'});}
}
