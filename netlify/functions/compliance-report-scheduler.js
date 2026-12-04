import { admin } from './_erp/core.js';
import { makeStoredReport, emailReport } from './_compliance/report-runner.js';
export const config={schedule:'*/15 * * * *'};
export async function handler() {
 const reportEnabled=process.env.REPORT_SCHEDULER_ENABLED==='true';
 const inspectionEnabled=process.env.INSPECTION_SCHEDULER_ENABLED==='true';
 if(!reportEnabled&&!inspectionEnabled)return {statusCode:200,body:'Scheduling disabled.'};
 const db=admin();
 if(inspectionEnabled){const r=await db.rpc('create_due_project_inspections',{max_schedules:25});if(r.error)throw r.error;}
 if(!reportEnabled)return {statusCode:200,body:'Inspection schedules processed. Report delivery disabled.'};
 const claim=await db.rpc('claim_due_compliance_schedules',{max_jobs:6});
 if(claim.error)throw claim.error;
 const picked=await db.rpc('claim_compliance_report_runs',{max_jobs:3});
 if(picked.error)throw picked.error;
 let succeeded=0,failed=0;
 for(const row of picked.data||[]){
  let runId=row.run_id;
  try{
   const {data:run,error}=await db.from('monitoring_report_runs').select('*').eq('id',runId).single();
   if(error)throw error;
   const {data:p,error:perr}=await db.from('projects').select('owner_id').eq('id',run.project_id).single();
   if(perr)throw perr;
   const result=await makeStoredReport(db,run.project_id,p.owner_id,run.period_start,run.period_end,runId);
   if(run.schedule_id){
    const {data:s,error:se}=await db.from('monitoring_report_schedules').select('*').eq('id',run.schedule_id).single();
    if(se)throw se;
    await emailReport(db,s,result.pdf,result.report,runId);
   }
   succeeded++;
  }catch(err){
   failed++; const {data:r}=await db.from('monitoring_report_runs').select('attempts').eq('id',runId).maybeSingle();
   const attempts=r?.attempts||1,next=new Date(Date.now()+Math.min(60,2**attempts)*60000).toISOString();
   await db.from('monitoring_report_runs').update({status:'failed',error_summary:String(err?.message||'Report failed').slice(0,240),next_retry_at:next,lease_until:null}).eq('id',runId);
  }
 }
 return {statusCode:200,body:JSON.stringify({claimed: (picked.data||[]).length,succeeded,failed})};
}
