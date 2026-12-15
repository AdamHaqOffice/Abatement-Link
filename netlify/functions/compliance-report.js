import { admin, authenticated } from './_erp/core.js';
import { projectMonitoringReport, monitoringCsv } from './_compliance/report-data.js';
import { renderMonitoringPdf } from './_compliance/pdf.js';
import { makeStoredReport } from './_compliance/report-runner.js';
import { canRead } from './_erp/core.js';
const errorResponse=(message,status=400)=>({statusCode:status,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify({error:message})});
export async function handler(event) {
 if(!['POST','GET'].includes(event.httpMethod))return errorResponse('POST or status GET required.',405);
 if(event.httpMethod==='GET' && event.queryStringParameters?.action!=='delivery-status')return errorResponse('Unknown status request.',404);
 const db=admin(); let user;
 try{ user=await authenticated(event,db); }catch(e){return errorResponse(e.message,401);}
 try{
  if(event.httpMethod==='GET') {
   const configured=process.env.REPORT_SCHEDULER_ENABLED==='true' && process.env.REPORT_EMAIL_DRY_RUN==='false' && !!process.env.SENDGRID_API_KEY && !!process.env.REPORT_FROM_EMAIL;
   return {statusCode:200,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify({configured,disclaimer:'Email configuration alone does not prove scheduler operation or successful delivery. Verify a staging delivery.'})};
  }
  const body=JSON.parse(event.body||'{}');
  if(!/^[0-9a-f-]{36}$/i.test(String(body.project_id||'')))return errorResponse('Select a project.');
  if(body.action==='download'){
   const project=await canRead(db,body.project_id,user.id);if(!project)return errorResponse('Project access denied.',403);
   const {data:r,error}=await db.from('monitoring_report_runs').select('artifact_path').eq('id',body.run_id).eq('project_id',body.project_id).maybeSingle();
   if(error||!r?.artifact_path)return errorResponse('Report file unavailable.',404);
   const {data:link,error:signErr}=await db.storage.from('abatement-project-reports').createSignedUrl(r.artifact_path,60);
   if(signErr)throw signErr;
   return {statusCode:200,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify({url:link.signedUrl})};
  }
  const metricFilter=Array.isArray(body.metrics)?body.metrics.filter(m=>/^(pressure|humidity|temperature|particles|velocity|ach)$/.test(m)):null;
  const report=await projectMonitoringReport(db,body.project_id,user.id,body.from,body.to,{metricFilter});
  if(body.format==='preview')return {statusCode:200,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(report)};
  if(body.format==='csv')return {statusCode:200,headers:{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="abatement-monitoring.csv"','cache-control':'no-store'},body:monitoringCsv(report)};
  if(body.format==='pdf'){
   const {pdf:buffer}=await makeStoredReport(db,body.project_id,user.id,report.period.from,report.period.to,null,report);
   return {statusCode:200,headers:{'content-type':'application/pdf','content-disposition':'attachment; filename="abatement-monitoring.pdf"','cache-control':'no-store'},isBase64Encoded:true,body:buffer.toString('base64')};
  }
  return errorResponse('Choose Preview, PDF or CSV.');
 }catch(e){return errorResponse(e.message||'Report failed.',e.status||500);}
}
