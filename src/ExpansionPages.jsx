import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from './lib/supabaseClient.js';
import { DocumentsPanel, CollaboratorsPanel, CloseoutPanel, ReportBrandingPanel } from './ProjectOperations.jsx';
import { InspectionInput, supportedQuestionTypes, isMissing } from './InspectionInputs.jsx';

const CATEGORIES = [
 ['healthcare_icra','Healthcare Construction — ICRA'], ['healthcare_ilsm','Healthcare Construction — ILSM'],
 ['canadian_healthcare','Canadian Healthcare Construction'],['isolation','Isolation Room'],
 ['remediation','Remediation'],['environmental','General Environmental Monitoring'],['custom','Custom']
];
const METRICS = ['pressure','temperature','humidity','particles','velocity','ach'];
const STARTER_QUESTIONS = [
 {id:'barriers',text:'Are containment barriers intact?',type:'pass_fail',required:true},
 {id:'entrances',text:'Are entrances secured?',type:'pass_fail',required:true},
 {id:'pressure',text:'Are required environmental readings being maintained?',type:'pass_fail',required:true},
 {id:'devices',text:'Are monitors powered and operating?',type:'pass_fail',required:true},
 {id:'notes',text:'Inspection notes / corrective action details',type:'text',required:false}
];
function shortDate(iso){return iso?new Date(iso).toLocaleString():'—';}
function todayRange(){const e=new Date(),s=new Date(e.getTime()-86400000);return {from:s.toISOString().slice(0,16),to:e.toISOString().slice(0,16)};}
function Panel({title,children,sub}) {return <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>{title}</h2>{sub&&<p className="muted">{sub}</p>}</div>{children}</section>}
function Notice({error,message}){return <>{error&&<div className="alert danger" role="alert">{error}</div>}{message&&<div className="alert info" role="status">{message}</div>}</>}
function Button({children,onClick,disabled=false,variant='secondary',type='button'}){return <button type={type} disabled={disabled} onClick={onClick} className={variant==='primary'?'primary-button':'secondary-button'}>{children}</button>}
function tabs(names,active,set){return <div className="expansion-tabs" role="tablist" aria-label="Workspace sections">{names.map(x=><button role="tab" aria-selected={active===x} className={active===x?'selected':''} onClick={()=>set(x)} key={x}>{x}</button>)}</div>}
function check(result){if(result.error)throw new Error(result.error.message);return result.data;}
async function reportRequest(session,body,format='preview'){
 const response=await fetch('/.netlify/functions/compliance-report',{method:'POST',headers:{authorization:`Bearer ${session.access_token}`,'content-type':'application/json'},body:JSON.stringify({...body,format})});
 if(!response.ok){const err=await response.json().catch(()=>({}));throw new Error(err.error||`Report request failed (${response.status})`);}
 return response;
}
function downloadBlob(blob,file){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=file;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function assignedIds(data,projectId){return new Set((data.projectAssets||[]).filter(a=>a.project_id===projectId && !a.removed_at).map(a=>a.device_id));}

export function FacilitiesPage({session,data}) {
 const [facilities,setFacilities]=useState([]),[buildings,setBuildings]=useState([]),[floors,setFloors]=useState([]);
 const [name,setName]=useState(''),[companyId,setCompanyId]=useState(''),[timezone,setTimezone]=useState('America/Toronto'),[address,setAddress]=useState('');
 const [buildingName,setBuildingName]=useState(''),[floorName,setFloorName]=useState(''),[facilityId,setFacilityId]=useState(''),[buildingId,setBuildingId]=useState('');
 const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{
  const rs=await Promise.all([supabase.from('facilities').select('*').order('name'),supabase.from('facility_buildings').select('*').order('name'),supabase.from('facility_floors').select('*').order('name')]);
  rs.forEach(check);setFacilities(rs[0].data||[]);setBuildings(rs[1].data||[]);setFloors(rs[2].data||[]);
 },[]);
 useEffect(()=>{load().catch(e=>setError(e.message));},[load]);
 async function run(action){setBusy(true);setError('');setMessage('');try{await action();await load();setMessage('Saved. Facility records can now be linked to projects.');}catch(e){setError(e.message);}finally{setBusy(false);}}
 const myCompanies=(data.companies||[]).filter(c=>c.created_by===session.user.id || (data.members||[]).some(m=>m.company_id===c.id && m.user_id===session.user.id && m.accepted_at && ['owner','admin'].includes(m.role)));
 const buildingsAt=buildings.filter(b=>b.facility_id===facilityId);
 return <div className="expansion-main">
  <div className="expansion-heading"><div><p className="eyebrow">Optional organization</p><h1>Facilities</h1><p className="muted">Save hospitals and sites once; reuse them across projects. You can still create a project without a facility.</p></div><Link className="secondary-button" to="/projects">Projects</Link></div>
  <Notice error={error} message={message}/>
  <div className="two-col">
   <Panel title="Add facility"><form className="form-stack" onSubmit={e=>{e.preventDefault();run(async()=>{check(await supabase.from('facilities').insert({name:name.trim(),company_id:companyId||null,address,timezone,created_by:session.user.id}));setName('');});}}>
    <label>Facility name<input value={name} onChange={e=>setName(e.target.value)} placeholder="St. Catharines General Hospital" required maxLength={180}/></label>
    <label>Company (optional)<select value={companyId} onChange={e=>setCompanyId(e.target.value)}><option value="">Personal facility</option>{myCompanies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>Address<input value={address} onChange={e=>setAddress(e.target.value)} placeholder="City, province, street"/></label>
    <label>Time zone<input value={timezone} onChange={e=>setTimezone(e.target.value)} placeholder="America/Toronto" required/></label>
    <Button type="submit" variant="primary" disabled={busy||!name.trim()}>Save facility</Button>
   </form></Panel>
   <Panel title="Buildings and floors" sub="Only add these if you need them."><div className="form-stack">
    <label>Facility<select value={facilityId} onChange={e=>{setFacilityId(e.target.value);setBuildingId('');}}><option value="">Select facility</option>{facilities.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
    <form className="inline-actions" onSubmit={e=>{e.preventDefault();run(async()=>{check(await supabase.from('facility_buildings').insert({facility_id:facilityId,name:buildingName.trim()}));setBuildingName('');});}}><input aria-label="New building name" placeholder="Building name" value={buildingName} onChange={e=>setBuildingName(e.target.value)}/><Button type="submit" disabled={!facilityId||!buildingName.trim()||busy}>Add building</Button></form>
    <label>Building<select value={buildingId} onChange={e=>setBuildingId(e.target.value)}><option value="">Select building</option>{buildingsAt.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    <form className="inline-actions" onSubmit={e=>{e.preventDefault();run(async()=>{check(await supabase.from('facility_floors').insert({building_id:buildingId,name:floorName.trim()}));setFloorName('');});}}><input aria-label="New floor name" placeholder="Floor / wing name" value={floorName} onChange={e=>setFloorName(e.target.value)}/><Button type="submit" disabled={!buildingId||!floorName.trim()||busy}>Add floor</Button></form>
   </div></Panel>
  </div>
  <Panel title="Saved facilities"><div className="expansion-table"><table><thead><tr><th>Facility</th><th>Location</th><th>Buildings / Floors</th><th>Projects</th></tr></thead><tbody>{facilities.map(f=><tr key={f.id}><td><strong>{f.name}</strong><small>{f.timezone}</small></td><td>{f.address||'—'}</td><td>{buildings.filter(b=>b.facility_id===f.id).length} buildings · {floors.filter(x=>buildings.some(b=>b.facility_id===f.id && b.id===x.building_id)).length} floors</td><td>{(data.projects||[]).filter(p=>p.facility_id===f.id).length}</td></tr>)}</tbody></table>{!facilities.length&&<p className="muted">No facilities yet. This is optional for basic monitoring.</p>}</div></Panel>
 </div>;
}

export function EasyCompliancePage({session,data}) {
 const projects=data.projects||[];
 const [settings,setSettings]=useState([]),[inspections,setInspections]=useState([]),[incidents,setIncidents]=useState([]),[documents,setDocuments]=useState([]),[error,setError]=useState('');
 useEffect(()=>{let alive=true;Promise.all([
  supabase.from('project_compliance_settings').select('*'),supabase.from('inspections').select('id,project_id,status,due_at'),supabase.from('project_incidents').select('id,project_id,status'),supabase.from('project_documents').select('id,project_id,status,expires_at')
 ]).then(r=>{r.forEach(check);if(alive){setSettings(r[0].data||[]);setInspections(r[1].data||[]);setIncidents(r[2].data||[]);setDocuments(r[3].data||[]);}}).catch(e=>alive&&setError(e.message));return()=>{alive=false;};},[session.user.id]);
 const enabled=projects.filter(p=>settings.some(x=>x.project_id===p.id && x.enabled));
 const overdue=inspections.filter(i=>i.due_at&&new Date(i.due_at)<new Date()&&!['submitted','approved'].includes(i.status));
 const unresolved=incidents.filter(i=>!['resolved','closed'].includes(i.status));
 const expiring=documents.filter(d=>d.status==='ready'&&d.expires_at&&Date.parse(d.expires_at)<=Date.now()+30*86400_000);
 return <div className="expansion-main">
  <div className="expansion-heading"><div><p className="eyebrow">Documentation workflows</p><h1>Easy Compliance</h1><p className="muted">Optional monitoring requirements, inspections, incidents and reporting—built on your existing projects and devices.</p></div><Link className="secondary-button" to="/facilities">Facilities</Link></div>
  <Notice error={error}/>
  <div className="expansion-stats"><div><small>Enabled projects</small><strong>{enabled.length}</strong></div><div><small>Inspections overdue</small><strong>{overdue.length}</strong></div><div><small>Open incidents</small><strong>{unresolved.length}</strong></div><div><small>Documents due to expire</small><strong>{expiring.length}</strong></div><div><small>Total projects</small><strong>{projects.length}</strong></div></div>
  <Panel title="Projects" sub="Enable documentation only where needed. Basic monitoring still works without it.">
   {projects.length?<div className="expansion-project-list">{projects.map(p=>{const config=settings.find(x=>x.project_id===p.id);return <div className="expansion-project-row" key={p.id}><div><strong>{p.project_name}</strong><small>{p.facility||'No facility'} · {p.status} · {config?.enabled?'Easy Compliance enabled':'Basic monitoring'}</small></div><Link className="secondary-button" to={`/projects/${p.id}/workspace`}>{config?.enabled?'Open workspace':'Set up'} →</Link></div>})}</div>:<p className="muted">Create a project to configure monitoring and documentation. <Link to="/projects">Projects</Link></p>}
  </Panel>
  <p className="muted expansion-footnote">Easy Compliance records configured requirements and supporting evidence. It does not certify compliance with ICRA, ILSM, CSA or other standards.</p>
 </div>;
}

export function ProjectWorkspacePage({session,data}) {
 const {projectId}=useParams(),project=(data.projects||[]).find(p=>p.id===projectId);
 const [tab,setTab]=useState('Overview'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [phases,setPhases]=useState([]),[settings,setSettings]=useState(null),[facilities,setFacilities]=useState([]),[templates,setTemplates]=useState([]),[templateVersions,setTemplateVersions]=useState([]);
 const [inspections,setInspections]=useState([]),[inspectionSchedules,setInspectionSchedules]=useState([]),[incidents,setIncidents]=useState([]),[reportSchedules,setReportSchedules]=useState([]),[reportRuns,setReportRuns]=useState([]);
 const [phaseForm,setPhaseForm]=useState({name:'',start_at:'',end_at:''}),[profile,setProfile]=useState('healthcare_icra'),[approved,setApproved]=useState(false),[sampling,setSampling]=useState(60);
 const [templateName,setTemplateName]=useState('Daily containment inspection'),[questions,setQuestions]=useState(STARTER_QUESTIONS),[newQuestion,setNewQuestion]=useState(''),[questionType,setQuestionType]=useState('pass_fail'),[questionOptions,setQuestionOptions]=useState('Yes,No'),[templateRevisionId,setTemplateRevisionId]=useState(''),[inspectionDocuments,setInspectionDocuments]=useState([]),[amendments,setAmendments]=useState([]),[amendmentInspection,setAmendmentInspection]=useState(''),[amendmentReason,setAmendmentReason]=useState(''),[amendmentDetail,setAmendmentDetail]=useState(''),[inspectionDue,setInspectionDue]=useState(''),[inspectionCadence,setInspectionCadence]=useState('daily');
 const [inspectionTemplateId,setInspectionTemplateId]=useState(''),[editingInspection,setEditingInspection]=useState(null),[responses,setResponses]=useState({}),[signature,setSignature]=useState('');
 const [incidentForm,setIncidentForm]=useState({title:'',description:'',severity:'medium'}),[actionFor,setActionFor]=useState(null),[actionText,setActionText]=useState('');
 const [range,setRange]=useState(todayRange()),[reportPreview,setReportPreview]=useState(null),[scheduleForm,setScheduleForm]=useState({cadence:'daily',email:'',next_due_at:''});
 const [facilityId,setFacilityId]=useState(''),[buildingId,setBuildingId]=useState(''),[floorId,setFloorId]=useState(''),[buildingList,setBuildingList]=useState([]),[floorList,setFloorList]=useState([]);
 const [liveStats,setLiveStats]=useState(null),[autoExcursions,setAutoExcursions]=useState(false),[minExcursionReadings,setMinExcursionReadings]=useState(2);
 const load=useCallback(async()=>{
  if(!projectId)return;
  const queries=[['project_phases','phases','position'],['project_compliance_settings','settings',null],['facilities','facilities','name'],['inspection_templates','templates','created_at'],['inspection_template_versions','templateVersions','published_at'],['inspections','inspections','created_at'],['inspection_schedules','inspectionSchedules','created_at'],['project_incidents','incidents','created_at'],['monitoring_report_schedules','reportSchedules','created_at'],['monitoring_report_runs','reportRuns','created_at'],['facility_buildings','buildingList','name'],['facility_floors','floorList','name'],['project_documents','inspectionDocuments','created_at']];
  const results=await Promise.all(queries.map(([table,,col])=>{let q=supabase.from(table).select('*');if(['project_phases','project_compliance_settings','inspections','inspection_schedules','project_incidents','monitoring_report_schedules','monitoring_report_runs','project_documents'].includes(table))q=q.eq('project_id',projectId);return col?q.order(col,{ascending:table==='project_phases'||table==='facilities'||table==='facility_buildings'||table==='facility_floors'}):q;}));
  results.forEach(check);
  setPhases(results[0].data||[]);setSettings(results[1].data?.[0]||null);setFacilities(results[2].data||[]);setTemplates(results[3].data||[]);setTemplateVersions(results[4].data||[]);
  setInspections(results[5].data||[]);setInspectionSchedules(results[6].data||[]);setIncidents(results[7].data||[]);setReportSchedules(results[8].data||[]);setReportRuns(results[9].data||[]);setBuildingList(results[10].data||[]);setFloorList(results[11].data||[]);
  setSampling(results[1].data?.[0]?.expected_interval_seconds||60);setAutoExcursions(!!results[1].data?.[0]?.auto_incident_on_excursion);setMinExcursionReadings(results[1].data?.[0]?.min_excursion_readings||2);setInspectionDocuments(results[12].data||[]);
  const inspectionIds=(results[5].data||[]).map(i=>i.id);
  if(inspectionIds.length){const {data:am,error:ae}=await supabase.from('inspection_amendments').select('*').in('inspection_id',inspectionIds).order('created_at',{ascending:false}).limit(200);if(ae)throw ae;setAmendments(am||[]);}else setAmendments([]);
 },[projectId]);
 useEffect(()=>{load().catch(e=>setError(e.message));},[load]);
 useEffect(()=>{setFacilityId(project?.facility_id||'');setBuildingId(project?.facility_building_id||'');setFloorId(project?.facility_floor_id||'');},[project?.id,project?.facility_id,project?.facility_building_id,project?.facility_floor_id]);
 async function perform(action,success='Saved successfully.') {setBusy(true);setError('');setMessage('');try{await action();await load();await data.refresh?.();setMessage(success);}catch(e){setError(e.message);}finally{setBusy(false);}}
 const myDevices=useMemo(()=>{const ids=assignedIds(data,projectId);return (data.devices||[]).filter(d=>ids.has(d.id));},[data,projectId]);
 const myAlarms=(data.alarms||[]).filter(a=>myDevices.some(d=>d.id===a.device_id)&&!a.resolved_at);
 const overdue=inspections.filter(i=>i.due_at&&new Date(i.due_at)<new Date()&&!['approved','submitted'].includes(i.status));
 const openIncidents=incidents.filter(i=>!['resolved','closed'].includes(i.status));
 useEffect(()=>{if(tab!=='Overview'||!project)return;const e=new Date(),s=new Date(e.getTime()-86400000);reportRequest(session,{project_id:projectId,from:s.toISOString(),to:e.toISOString()},'preview').then(r=>r.json()).then(setLiveStats).catch(()=>setLiveStats(null));},[projectId,tab,session.access_token,project?.id]);
 if(!project)return <div className="panel"><h2>Project unavailable</h2><Link to="/projects">Back to projects</Link></div>;
 const activeTemplates=templates.filter(t=>t.active),availableBuildings=buildingList.filter(b=>b.facility_id===facilityId),availableFloors=floorList.filter(f=>f.building_id===buildingId);
 const selectedTemplate=activeTemplates.find(t=>t.id===inspectionTemplateId),selectedVersion=templateVersions.find(t=>t.template_id===inspectionTemplateId&&t.version===selectedTemplate?.current_version);
 const fmtRange=(value)=>new Date(value).toISOString();
 async function downloadReport(format){setBusy(true);setError('');try{
  const payload={project_id:projectId,from:fmtRange(range.from),to:fmtRange(range.to)};
  const response=await reportRequest(session,payload,format);
  if(format==='preview'){setReportPreview(await response.json());}else{downloadBlob(await response.blob(),`abatement-${project.project_number||project.project_name}-${range.from.slice(0,10)}.${format}`);await load();}
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 function startInspection(){if(!selectedVersion)return setError('Select a published inspection template.');setEditingInspection({template_version_id:selectedVersion.id,title:selectedTemplate.name,question_snapshot:selectedVersion.questions,project_id:projectId});setResponses({});setSignature('');}
 async function saveInspection(submit){if(!editingInspection)return;
  const problems=(editingInspection.question_snapshot||[]).filter(q=>{
   if(!q.required)return false;
   if(isMissing(responses[q.id]))return true;
   return responses[q.id]==='Fail' && isMissing(responses[`${q.id}_note`]);
  });
  if(submit&&problems.length)return setError('Answer all required questions. Add an explanation for failed items.');
  if(submit&&!signature.trim())return setError('Enter the name of the person signing the inspection.');
  await perform(async()=>{
   const row={project_id:projectId,template_version_id:editingInspection.template_version_id,title:editingInspection.title,question_snapshot:editingInspection.question_snapshot,responses,signature_name:submit?signature.trim():null,status:submit?'submitted':'draft',completed_by:submit?session.user.id:null,completed_at:submit?new Date().toISOString():null,created_by:session.user.id};
   const saved=check(await supabase.from('inspections').insert(row).select('id').single());
   if(submit){const failed=(editingInspection.question_snapshot||[]).filter(q=>responses[q.id]==='Fail');if(failed.length){
    check(await supabase.from('project_incidents').insert({project_id:projectId,source_inspection_id:saved.id,category:'inspection',severity:'medium',title:`Failed inspection: ${editingInspection.title}`,description:failed.map(q=>`${q.text}: ${responses[`${q.id}_note`]||'Failed'}`).join('\n'),created_by:session.user.id}));
   }}setEditingInspection(null);setResponses({});setSignature('');
  },submit?'Inspection submitted and preserved.':'Inspection draft saved.');
 }
 return <div className="expansion-main">
  <div className="expansion-heading"><div><p className="eyebrow">Project workspace</p><h1>{project.project_name}</h1><p className="muted">{project.project_number||'Project'} · {project.facility||'Facility not set'} · {project.status}</p></div><div className="quick-buttons"><Link className="secondary-button" to={`/projects/${projectId}`}>Standard project view</Link><Link className="secondary-button" to="/map">Map</Link></div></div>
  <Notice error={error} message={message}/>
  {tabs(['Overview','Setup','Phases','Inspections','Incidents','Reports','Documents','Team','Branding','Closeout'],tab,setTab)}
  {tab==='Overview'&&<>
   <div className="expansion-stats"><div><small>Equipment assigned</small><strong>{myDevices.length}</strong></div><div><small>Active alarms</small><strong>{myAlarms.length}</strong></div><div><small>Overdue inspections</small><strong>{overdue.length}</strong></div><div><small>Open incidents</small><strong>{openIncidents.length}</strong></div></div>
   <div className="two-col">
    <Panel title="Monitoring — last 24 hours" sub="Calculated from project assignment history, not from the latest device cache.">
     {!liveStats?<p className="muted">No verified report summary available yet. Open Reports for diagnostics.</p>:<><p><strong>{liveStats.monitoring.readings}</strong> actual readings across {liveStats.monitoring.assigned_equipment} equipment assignment periods.</p>
       {(liveStats.monitoring.devices||[]).slice(0,6).map(d=><div className="expansion-project-row" key={d.assignment_id}><div><strong>{d.device_name}</strong><small>{d.no_data?'Missing monitoring data':`${d.record_count} readings`}</small></div><span>{d.points.length?`${Math.round(d.points[0].coverage_pct)}% observed coverage`:'No data'}</span></div>)}
       <p className="muted">An empty period is not considered within limits.</p></>}
    </Panel>
    <Panel title="Project requirements and documentation">
     <p>{settings?.enabled?'Easy Compliance is enabled.':'Basic monitoring is active; Easy Compliance has not been enabled.'}</p>
     <div className="expansion-project-row"><strong>Phases</strong><span>{phases.length}</span></div><div className="expansion-project-row"><strong>Inspections</strong><span>{inspections.length}</span></div><div className="expansion-project-row"><strong>Incidents</strong><span>{incidents.length}</span></div>
     <Button onClick={()=>setTab('Setup')}>Configure documentation</Button>
    </Panel>
   </div>
  </>}
  {tab==='Setup'&&<div className="two-col">
   <Panel title="1. Enable Easy Compliance" sub="Use suggested profiles as labels—not as automatically approved legal thresholds.">
    <label>Profile<select value={profile} onChange={e=>{setProfile(e.target.value);setApproved(false);}}>{CATEGORIES.map(([v,label])=><option value={v} key={v}>{label}</option>)}</select></label>
    <label>Expected sampling interval, seconds<input type="number" min="10" max="86400" step="1" value={sampling} onChange={e=>setSampling(Number(e.target.value))}/></label>
    <label className="expansion-check"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> I have reviewed which monitoring and inspection requirements this project needs.</label>
    <p className="muted">Any actual thresholds must be entered in the project's existing Monitoring Requirements section. No universal ICRA limits are applied automatically.</p>
    <label className="expansion-check"><input type="checkbox" checked={autoExcursions} onChange={e=>setAutoExcursions(e.target.checked)}/> Automatically open incidents for sustained out-of-range readings</label>
    {autoExcursions&&<label>Consecutive out-of-range readings before an incident<input type="number" min="1" max="60" value={minExcursionReadings} onChange={e=>setMinExcursionReadings(Number(e.target.value))}/></label>}
    <p className="muted">Hardware HIGH/LOW/OK alarms remain separate. Returning within limits updates the observed condition but does not close an incident.</p>
    <Button variant="primary" disabled={busy||!approved} onClick={()=>perform(async()=>{check(await supabase.from('project_compliance_settings').upsert({project_id:projectId,enabled:true,expected_interval_seconds:sampling,auto_incident_on_excursion:autoExcursions,min_excursion_readings:minExcursionReadings,profile_snapshots:[{category:profile,selected_at:new Date().toISOString(),selected_by:session.user.id,approval:'customer_reviewed'}],updated_by:session.user.id,approved_by:session.user.id,approved_at:new Date().toISOString()}, {onConflict:'project_id'}));},'Easy Compliance activated for this project.')}>Enable for this project</Button>
    {settings?.enabled&&<Button disabled={busy} onClick={()=>perform(async()=>{check(await supabase.from('project_compliance_settings').update({enabled:false,updated_by:session.user.id}).eq('project_id',projectId))})}>Turn off Easy Compliance</Button>}
   </Panel>
   <Panel title="2. Associate facility" sub="Optional. Existing project location text is preserved.">
    <label>Facility<select value={facilityId} onChange={e=>{setFacilityId(e.target.value);setBuildingId('');setFloorId('')}}><option value="">No facility selected</option>{facilities.filter(f=>project.company_id?f.company_id===project.company_id:!f.company_id&&f.created_by===project.owner_id).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
    <label>Building<select value={buildingId} onChange={e=>{setBuildingId(e.target.value);setFloorId('')}}><option value="">None</option>{availableBuildings.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    <label>Floor<select value={floorId} onChange={e=>setFloorId(e.target.value)}><option value="">None</option>{availableFloors.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
    <Button disabled={busy} onClick={()=>perform(async()=>{check(await supabase.from('projects').update({facility_id:facilityId||null,facility_building_id:buildingId||null,facility_floor_id:floorId||null,facility_timezone:facilities.find(f=>f.id===facilityId)?.timezone||project.facility_timezone||'America/Toronto'}).eq('id',projectId));})}>Save location</Button>
    <p><Link to="/facilities">Manage facilities and buildings</Link></p>
   </Panel>
   <Panel title="3. Monitoring requirements"><p>The live monitoring thresholds and their effective dates are maintained in the existing project page.</p><Link className="secondary-button" to={`/projects/${projectId}`}>Edit monitoring requirements</Link></Panel>
   <Panel title="4. Reporting and inspections"><p>Next, configure inspection templates and generate a reporting period. Optional schedules are available in Reports.</p><div className="quick-buttons"><Button onClick={()=>setTab('Inspections')}>Inspections</Button><Button onClick={()=>setTab('Reports')}>Reports</Button></div></Panel>
  </div>}
  {tab==='Phases'&&<>
   <Panel title="New project phase" sub="Phases are optional. Dates can overlap, and previous phase data stays intact.">
    <form className="form-grid" onSubmit={e=>{e.preventDefault();perform(async()=>{check(await supabase.from('project_phases').insert({project_id:projectId,name:phaseForm.name.trim(),position:phases.length,start_at:phaseForm.start_at?new Date(phaseForm.start_at).toISOString():null,end_at:phaseForm.end_at?new Date(phaseForm.end_at).toISOString():null,created_by:session.user.id}));setPhaseForm({name:'',start_at:'',end_at:''});});}}>
     <label>Phase name<input required maxLength={180} placeholder="Demolition" value={phaseForm.name} onChange={e=>setPhaseForm({...phaseForm,name:e.target.value})}/></label>
     <label>Start<input type="datetime-local" value={phaseForm.start_at} onChange={e=>setPhaseForm({...phaseForm,start_at:e.target.value})}/></label><label>End<input type="datetime-local" value={phaseForm.end_at} onChange={e=>setPhaseForm({...phaseForm,end_at:e.target.value})}/></label>
     <Button variant="primary" type="submit" disabled={busy||!phaseForm.name.trim()}>Add phase</Button>
    </form>
   </Panel>
   <Panel title="Project phases">{!phases.length&&<p className="muted">No phases needed for a simple one-device project.</p>}{phases.map((p,i)=><div className="expansion-project-row" key={p.id}><div><strong>{i+1}. {p.name}</strong><small>{shortDate(p.start_at)} – {shortDate(p.end_at)}</small></div><div className="quick-buttons"><Button disabled={busy||i===0} onClick={()=>perform(async()=>{const previous=phases[i-1];check(await supabase.from('project_phases').update({position:previous.position}).eq('id',p.id));check(await supabase.from('project_phases').update({position:p.position}).eq('id',previous.id));})}>↑</Button><Button disabled={busy||i===phases.length-1} onClick={()=>perform(async()=>{const next=phases[i+1];check(await supabase.from('project_phases').update({position:next.position}).eq('id',p.id));check(await supabase.from('project_phases').update({position:p.position}).eq('id',next.id));})}>↓</Button></div></div>)}</Panel>
  </>}
  {tab==='Inspections'&&<div className="two-col">
   <Panel title="Inspection templates" sub="Publish a new version instead of overwriting previously completed checklists.">
    <label>Template name<input value={templateName} onChange={e=>setTemplateName(e.target.value)}/></label>
    <label>Start a new template or revise an existing one<select value={templateRevisionId} onChange={e=>{const id=e.target.value;setTemplateRevisionId(id);const template=templates.find(t=>t.id===id);const version=templateVersions.find(v=>v.template_id===id&&v.version===template?.current_version);if(template&&version){setTemplateName(template.name);setQuestions(version.questions.map(q=>({...q})));}else{setTemplateName('Daily containment inspection');setQuestions(STARTER_QUESTIONS.map(q=>({...q})));}}}><option value="">New template</option>{activeTemplates.map(t=><option key={t.id} value={t.id}>Revise {t.name} (v{t.current_version})</option>)}</select></label>
    <div className="expansion-questions">{questions.map(q=><div className="expansion-project-row" key={q.id}><span>{q.text} <small>{q.type.replaceAll('_',' ')} · {q.required?'Required':'Optional'}</small></span><Button onClick={()=>setQuestions(questions.filter(x=>x.id!==q.id))}>Remove</Button></div>)}</div>
    <label>Question<input aria-label="New question" placeholder="Add an inspection question" value={newQuestion} onChange={e=>setNewQuestion(e.target.value)}/></label>
    <label>Response type<select value={questionType} onChange={e=>setQuestionType(e.target.value)}>{supportedQuestionTypes.map(([v,label])=><option value={v} key={v}>{label}</option>)}</select></label>
    {['multiple_choice','checkboxes'].includes(questionType)&&<label>Choices (comma separated)<input value={questionOptions} onChange={e=>setQuestionOptions(e.target.value)} placeholder="Pass, Fail, Needs follow-up"/></label>}
    <Button disabled={!newQuestion.trim()} onClick={()=>{const opts=questionOptions.split(',').map(s=>s.trim()).filter(Boolean);if(['multiple_choice','checkboxes'].includes(questionType)&&opts.length<2){setError('Enter at least two choices.');return;}setQuestions([...questions,{id:`q_${Date.now()}`,text:newQuestion.trim(),type:questionType,required:true,...(['multiple_choice','checkboxes'].includes(questionType)?{options:opts}:{})}]);setNewQuestion('');}}>Add required question</Button>
    <Button variant="primary" disabled={busy||!templateName.trim()||questions.length===0} onClick={()=>perform(async()=>{
      const id=check(await supabase.rpc('publish_inspection_template',{p_template_id:templateRevisionId||null,p_company_id:project.company_id||null,p_name:templateName.trim(),p_questions:questions}));setInspectionTemplateId(id);setTemplateRevisionId(id);
    },'Inspection template version published. Existing inspections were not changed.')}>{templateRevisionId?'Publish new version':'Publish template'}</Button>
   </Panel>
   <Panel title="Start inspection">
    <label>Published template<select value={inspectionTemplateId} onChange={e=>setInspectionTemplateId(e.target.value)}><option value="">Select inspection template</option>{activeTemplates.map(t=><option value={t.id} key={t.id}>{t.name} (v{t.current_version})</option>)}</select></label>
    <Button disabled={!selectedVersion||busy} variant="primary" onClick={startInspection}>Begin inspection</Button>
    <div className="expansion-preview"><strong>Recurring inspection</strong><p>Automatically create a new inspection at each due date. A browser does not need to stay open.</p><label>Frequency<select value={inspectionCadence} onChange={e=>setInspectionCadence(e.target.value)}>{['daily','weekly','monthly'].map(v=><option key={v}>{v}</option>)}</select></label><label>First due — facility local time<input type="datetime-local" value={inspectionDue} onChange={e=>setInspectionDue(e.target.value)}/></label><Button disabled={!selectedVersion||!inspectionDue||busy} onClick={()=>perform(async()=>{check(await supabase.rpc('create_project_inspection_schedule',{p_project_id:projectId,p_template_version_id:selectedVersion.id,p_cadence:inspectionCadence,p_local_due:inspectionDue}));},'Recurring inspection scheduled.')}>Schedule inspections</Button>{inspectionSchedules.map(s=><div className="expansion-project-row" key={s.id}><small>{s.frequency}: {shortDate(s.next_due_at)} · {s.active?'active':'paused'}</small><Button disabled={busy} onClick={()=>perform(async()=>{check(await supabase.from('inspection_schedules').update({active:!s.active}).eq('id',s.id));})}>{s.active?'Pause':'Resume'}</Button></div>)}</div>
    {editingInspection&&<div className="expansion-inspection-editor"><h3>{editingInspection.title}</h3>{editingInspection.question_snapshot.map(q=><div key={q.id} className="expansion-question"><InspectionInput question={q} value={responses[q.id]} docs={inspectionDocuments} change={v=>setResponses(r=>({...r,[q.id]:v}))}/>{responses[q.id]==='Fail'&&<label>Required failure note<textarea value={responses[`${q.id}_note`]||''} onChange={e=>setResponses(r=>({...r,[`${q.id}_note`]:e.target.value}))}/></label>}</div>)}<label>Inspector signature (name)<input value={signature} onChange={e=>setSignature(e.target.value)} placeholder="Full name"/></label><div className="quick-buttons"><Button disabled={busy} onClick={()=>saveInspection(false)}>Save draft</Button><Button variant="primary" disabled={busy} onClick={()=>saveInspection(true)}>Sign and submit</Button><Button onClick={()=>setEditingInspection(null)}>Cancel</Button></div></div>}
   </Panel>
   <div className="expansion-span"><Panel title="Inspection history" sub="Submitted answers are immutable; corrections require an amendment.">
    {!inspections.length&&<p className="muted">No inspections yet.</p>}{inspections.map(i=><div className="expansion-project-row" key={i.id}><div><strong>{i.title}</strong><small>{i.status} · {shortDate(i.completed_at||i.created_at)} · {i.signature_name||'Not signed'} · {amendments.filter(a=>a.inspection_id===i.id).length} amendments</small></div><div className="quick-buttons">{i.status==='submitted'&&<Button disabled={busy} onClick={()=>perform(async()=>{check(await supabase.from('inspections').update({status:'approved',approved_by:session.user.id,approved_at:new Date().toISOString()}).eq('id',i.id));},'Approved.')}>Approve</Button>}{['submitted','approved','rejected'].includes(i.status)&&<Button disabled={busy} onClick={()=>{setAmendmentInspection(i.id);setAmendmentReason('');setAmendmentDetail('');}}>Amend</Button>}</div></div>)}
    {amendmentInspection&&<div className="expansion-preview form-stack"><h3>Add inspection amendment</h3><p className="muted">This adds a timestamped correction without altering the signed original.</p><label>Reason<input value={amendmentReason} onChange={e=>setAmendmentReason(e.target.value)}/></label><label>Correction / follow-up<textarea value={amendmentDetail} onChange={e=>setAmendmentDetail(e.target.value)}/></label><div className="quick-buttons"><Button variant="primary" disabled={busy||!amendmentReason.trim()||!amendmentDetail.trim()} onClick={()=>perform(async()=>{check(await supabase.from('inspection_amendments').insert({inspection_id:amendmentInspection,actor_id:session.user.id,reason:amendmentReason.trim(),correction:{note:amendmentDetail.trim()}}));setAmendmentInspection('');},'Amendment recorded.')}>Record amendment</Button><Button onClick={()=>setAmendmentInspection('')}>Cancel</Button></div></div>}
   </Panel></div>
  </div>}
  {tab==='Incidents'&&<div className="two-col"><Panel title="Record incident" sub="Manual issues and failed inspections belong alongside device alarms, not inside readings.">
   <form className="form-stack" onSubmit={e=>{e.preventDefault();perform(async()=>{check(await supabase.from('project_incidents').insert({project_id:projectId,title:incidentForm.title.trim(),description:incidentForm.description,severity:incidentForm.severity,created_by:session.user.id}));setIncidentForm({title:'',description:'',severity:'medium'});});}}>
    <label>Incident title<input required value={incidentForm.title} onChange={e=>setIncidentForm({...incidentForm,title:e.target.value})}/></label><label>Description<textarea value={incidentForm.description} onChange={e=>setIncidentForm({...incidentForm,description:e.target.value})}/></label>
    <label>Severity<select value={incidentForm.severity} onChange={e=>setIncidentForm({...incidentForm,severity:e.target.value})}>{['low','medium','high','critical'].map(s=><option key={s}>{s}</option>)}</select></label>
    <Button variant="primary" type="submit" disabled={busy}>Record incident</Button>
   </form></Panel><Panel title="Incident status" sub="Returning to normal does not automatically close the corrective action workflow.">
    {!incidents.length&&<p className="muted">No incidents recorded.</p>}{incidents.map(i=><div key={i.id} className="expansion-incident"><strong>{i.title}</strong><small>{i.severity} · {shortDate(i.detected_at)}{i.condition_cleared_at?' · Environmental condition cleared '+shortDate(i.condition_cleared_at):''}</small><p>{i.description}</p><div className="inline-actions"><select aria-label={`Status of ${i.title}`} value={i.status} onChange={e=>perform(async()=>{const status=e.target.value;check(await supabase.from('project_incidents').update({status,resolved_at:status==='resolved'||status==='closed'?new Date().toISOString():null}).eq('id',i.id));})}>{['open','acknowledged','in_progress','resolved','closed'].map(s=><option value={s} key={s}>{s.replace('_',' ')}</option>)}</select><Button onClick={()=>{setActionFor(i.id);setActionText('');}}>Add corrective action</Button></div>{actionFor===i.id&&<div className="form-stack"><label>Action taken<textarea value={actionText} onChange={e=>setActionText(e.target.value)}/></label><Button disabled={!actionText.trim()||busy} variant="primary" onClick={()=>perform(async()=>{check(await supabase.from('project_corrective_actions').insert({project_id:projectId,incident_id:i.id,cause:i.category||'Incident',action_taken:actionText,created_by:session.user.id}));setActionFor(null);},'Corrective action recorded.')}>Save action</Button></div>}</div>)}
   </Panel></div>}
  {tab==='Reports'&&<>
   <Panel title="Generate report" sub="Real readings and project assignment history; no simulated measurements. PDF/CSV downloads are server-generated.">
    <div className="form-grid"><label>From<input type="datetime-local" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></label><label>To<input type="datetime-local" value={range.to} onChange={e=>setRange({...range,to:e.target.value})}/></label></div>
    <div className="quick-buttons" style={{marginTop:16}}><Button disabled={busy} onClick={()=>downloadReport('preview')}>Preview data</Button><Button variant="primary" disabled={busy} onClick={()=>downloadReport('pdf')}>Download PDF</Button><Button disabled={busy} onClick={()=>downloadReport('csv')}>Download CSV</Button></div>
    {reportPreview&&<div className="expansion-preview"><strong>Actual monitoring summary</strong><p>{reportPreview.monitoring.readings} readings · {reportPreview.monitoring.assigned_equipment} assigned equipment periods · {reportPreview.incidents.length} incidents · {reportPreview.inspections.length} inspections</p>{reportPreview.monitoring.devices.map(d=><div className="expansion-project-row" key={d.assignment_id}><strong>{d.device_name}</strong><span>{d.no_data?'Missing data':`${d.record_count} readings`}</span></div>)}<small>These are observations against configured limits, not a regulatory certification.</small></div>}
   </Panel>
   <div className="two-col">
    <Panel title="Scheduled PDF email" sub="Opt in. Requires server scheduler and verified email credentials; never depends on a browser tab.">
     <div className="form-stack"><label>Frequency<select value={scheduleForm.cadence} onChange={e=>setScheduleForm({...scheduleForm,cadence:e.target.value})}>{['daily','weekly','monthly'].map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Next delivery (facility local time)<input type="datetime-local" value={scheduleForm.next_due_at} onChange={e=>setScheduleForm({...scheduleForm,next_due_at:e.target.value})}/></label>
      <label>Recipient email<input type="email" value={scheduleForm.email} onChange={e=>setScheduleForm({...scheduleForm,email:e.target.value})} placeholder="infectionprevention@example.org"/></label>
      <Button disabled={busy||!scheduleForm.next_due_at||!scheduleForm.email} variant="primary" onClick={()=>perform(async()=>{check(await supabase.rpc('create_project_report_schedule',{p_project_id:projectId,p_cadence:scheduleForm.cadence,p_recipient:scheduleForm.email,p_local_due:scheduleForm.next_due_at}));},'Schedule saved as inactive. Enable after delivery credentials and scheduler have been verified.')}>Save draft schedule</Button>
      <p className="muted">Drafts are inactive by design until backend email delivery is tested.</p>
     </div>
     {reportSchedules.map(s=><div key={s.id} className="expansion-project-row"><div><strong>{s.title}</strong><small>{s.active?'Active':'Inactive'} · next {shortDate(s.next_due_at)}</small></div><Button disabled={busy} onClick={()=>perform(async()=>{check(await supabase.from('monitoring_report_schedules').update({active:!s.active}).eq('id',s.id));})}>{s.active?'Pause':'Enable'}</Button></div>)}
    </Panel>
    <Panel title="Generated report history" sub="Reports use a locked data snapshot at generation time.">
     {!reportRuns.length&&<p className="muted">No reports generated yet.</p>}{reportRuns.map(r=><div className="expansion-project-row" key={r.id}><div><strong>{r.status}</strong><small>{shortDate(r.created_at)} · {shortDate(r.period_start)} – {shortDate(r.period_end)}</small></div>{r.artifact_path&&<Button onClick={async()=>{try{const response=await reportRequest(session,{project_id:projectId,action:'download',run_id:r.id});const json=await response.json();window.open(json.url,'_blank','noopener,noreferrer');}catch(e){setError(e.message)}}}>Open PDF</Button>}</div>)}
    </Panel>
   </div>
  </>}
  {tab==='Documents'&&<DocumentsPanel session={session} projectId={projectId}/>}
  {tab==='Team'&&<CollaboratorsPanel session={session} projectId={projectId}/>}
  {tab==='Branding'&&<ReportBrandingPanel session={session} companyId={project.company_id}/>}
  {tab==='Closeout'&&<CloseoutPanel session={session} projectId={projectId} onChanged={async()=>{await load();await data.refresh?.();}}/>}
  <p className="muted expansion-footnote">No assumptions about regulatory compliance are made. Thresholds are project-configured. A missing reading is not proof of acceptable environmental conditions.</p>
 </div>;
}
