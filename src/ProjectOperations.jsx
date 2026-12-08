import React, {useCallback,useEffect,useState} from 'react';
import {supabase} from './lib/supabaseClient.js';

async function api(session,resource,body){
 const response=await fetch(`/.netlify/functions/${resource}`,{method:'POST',headers:{authorization:`Bearer ${session.access_token}`,'content-type':'application/json'},body:JSON.stringify(body)});
 if(!response.ok){const json=await response.json().catch(()=>({}));throw new Error(json.error||`Request failed (${response.status})`);}
 return response;
}
function ErrorNote({error,success}){return <>{error&&<p className="alert danger" role="alert">{error}</p>}{success&&<p className="alert info" role="status">{success}</p>}</>}
const nameDate=(d)=>d?new Date(d).toLocaleString():'—';
function useFeedback(){const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');async function execute(fn,label='Saved'){setBusy(true);setError('');setSuccess('');try{await fn();setSuccess(label);}catch(e){setError(e.message);}finally{setBusy(false);}}return {busy,error,success,execute};}

export function DocumentsPanel({session,projectId}){
 const [docs,setDocs]=useState([]),[file,setFile]=useState(null),[category,setCategory]=useState('other'),[notes,setNotes]=useState(''),[replaceId,setReplaceId]=useState('');
 const state=useFeedback();
 const load=useCallback(async()=>{const r=await api(session,'project-documents',{action:'list',project_id:projectId});setDocs((await r.json()).documents||[]);},[projectId,session.access_token]);
 useEffect(()=>{load().catch(()=>{});},[load]);
 async function upload(){if(!file)throw new Error('Choose a file.');
  const start=await api(session,'project-documents',{action:'init',project_id:projectId,name:file.name,mime_type:file.type||({pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',csv:'text/csv',txt:'text/plain'}[file.name.split('.').pop().toLowerCase()]||'application/octet-stream'),size_bytes:file.size,category,notes,replaces_id:replaceId||undefined});
  const {document_id,path,token}=await start.json();
  const {error:storageError}=await supabase.storage.from('abatement-project-documents').uploadToSignedUrl(path,token,file,{contentType:file.type,upsert:false});
  if(storageError)throw new Error(`Upload failed: ${storageError.message}`);
  await api(session,'project-documents',{action:'finalize',project_id:projectId,document_id});
  setFile(null);setNotes('');setReplaceId('');
  const input=document.getElementById(`project-doc-file-${projectId}`);if(input)input.value='';
  await load();
 }
 async function open(doc){const r=await api(session,'project-documents',{action:'download',project_id:projectId,document_id:doc.id});const {url}=await r.json();window.open(url,'_blank','noopener,noreferrer');}
 return <div className="two-col">
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Upload project document</h2><p className="muted">Private storage. Files are visible only to people with access to this project.</p></div>
   <div className="form-stack">
    <label>File — PDF, PNG, JPG, TXT or CSV (maximum 15 MB)<input id={`project-doc-file-${projectId}`} type="file" accept=".pdf,.png,.jpg,.jpeg,.txt,.csv" onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
    <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}>{[['permit','Permit'],['risk_assessment','Risk assessment'],['policy','Facility policy'],['floorplan','Floorplan'],['calibration','Calibration certificate'],['maintenance','Maintenance'],['photo','Photo'],['corrective_action','Corrective action'],['inspection','Inspection'],['report','Report'],['other','Other']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    <label>Replace an existing document (optional)<select value={replaceId} onChange={e=>setReplaceId(e.target.value)}><option value="">Upload new document</option>{docs.filter(d=>d.status==='ready').map(d=><option key={d.id} value={d.id}>{d.name} (v{d.version})</option>)}</select></label>
    <label>Notes<input value={notes} maxLength={1000} onChange={e=>setNotes(e.target.value)} placeholder="Optional description"/></label>
    <button className="primary-button" disabled={!file||state.busy} onClick={()=>state.execute(upload,'Document uploaded and stored privately.')}>{state.busy?'Uploading…':'Upload document'}</button><ErrorNote {...state}/>
   </div>
  </section>
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Documents and versions</h2><p className="muted">The original version remains available when a new revision is uploaded.</p></div>
   <div className="expansion-project-list">{!docs.length&&<p className="muted">No documents yet.</p>}
    {docs.map(d=><div className="expansion-project-row" key={d.id}><div><strong>{d.name}</strong><small>{d.category.replaceAll('_',' ')} · v{d.version} · {nameDate(d.created_at)} · {d.status}{d.expires_at?' · expires '+nameDate(d.expires_at):''}</small></div><div className="quick-buttons"><button className="secondary-button" disabled={state.busy} onClick={()=>state.execute(()=>open(d),'Secure download link opened.')}>Open</button>{d.status==='ready'&&<button className="secondary-button" disabled={state.busy} onClick={()=>state.execute(async()=>{if(!window.confirm(`Archive ${d.name}? The original will be preserved.`))return;await api(session,'project-documents',{action:'archive',project_id:projectId,document_id:d.id});await load();},'Document archived.')}>Archive</button>}</div></div>)}
   </div>
  </section>
 </div>;
}

export function CollaboratorsPanel({session,projectId}){
 const [people,setPeople]=useState([]),[email,setEmail]=useState(''),[role,setRole]=useState('viewer');const state=useFeedback();
 const load=useCallback(async()=>{const r=await api(session,'project-access',{action:'list',project_id:projectId});setPeople((await r.json()).collaborators||[]);},[projectId,session.access_token]);
 useEffect(()=>{load().catch(()=>{});},[load]);
 return <div className="two-col">
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Project collaborators</h2><p className="muted">Give an existing Abatement Link user access to this project only. They do not join the owning company.</p></div>
   <form className="form-stack" onSubmit={e=>{e.preventDefault();state.execute(async()=>{await api(session,'project-access',{action:'invite',project_id:projectId,email,role});setEmail('');await load();},'Project permission granted.');}}>
    <label>User email<input required type="email" value={email} placeholder="contractor@example.com" onChange={e=>setEmail(e.target.value)}/></label>
    <label>Access<select value={role} onChange={e=>setRole(e.target.value)}><option value="viewer">View project</option><option value="inspector">Inspection collaborator</option><option value="project_manager">Project manager</option></select></label>
    <button className="primary-button" type="submit" disabled={state.busy||!email}>Grant access</button>
   </form><p className="muted">An invited user must already have an Abatement Link account. Direct device ownership and company settings remain separate.</p><ErrorNote {...state}/>
  </section>
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Access list</h2></div>
   {!people.length&&<p className="muted">No project-specific collaborators.</p>}
   {people.map(p=><div className="expansion-project-row" key={p.id}><div><strong>{p.name||p.email||p.user_id}</strong><small>{p.role.replace('_',' ')} · {p.active?'Active':'Revoked'}</small></div>{p.active&&<button className="secondary-button" disabled={state.busy} onClick={()=>state.execute(async()=>{if(!window.confirm('Revoke project access for this person?'))return;await api(session,'project-access',{action:'revoke',project_id:projectId,grant_id:p.id});await load();},'Access revoked.')}>Revoke</button>}</div>)}
  </section>
 </div>;
}

export function CloseoutPanel({session,projectId,onChanged}){
 const [result,setResult]=useState(null);const state=useFeedback();
 const load=useCallback(async()=>{const r=await api(session,'project-closeout',{action:'preview',project_id:projectId});setResult(await r.json());},[projectId,session.access_token]);
 useEffect(()=>{load().catch(()=>{});},[load]);
 async function close(){if(!result?.can_close)throw new Error('Resolve all required items before closing.');
  if(!window.confirm('Archive this project? This preserves records and pauses reporting/inspection schedules.'))return;
  const {error}=await supabase.rpc('finish_project_closeout',{p_project_id:projectId});if(error)throw error;await load();await onChanged?.();
 }
 async function reopen(){if(!window.confirm('Reopen the archived project? Recurring schedules remain paused.'))return;
  const {error}=await supabase.rpc('reopen_project_closeout',{p_project_id:projectId});if(error)throw error;await load();await onChanged?.();
 }
 async function downloadPackage(){const response=await api(session,'project-closeout',{action:'package',project_id:projectId});const file=await response.blob();const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download=`abatement-closeout-${projectId.slice(0,8)}.zip`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);}
 return <div className="two-col">
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Project closeout</h2><p className="muted">Keep completed monitoring history, incident records and signed inspections available after the job ends.</p></div>
   {!result?<p className="muted">Loading closeout checks…</p>:<div className="expansion-stats"><div><small>Inspections unfinished</small><strong>{result.incomplete_inspections}</strong></div><div><small>Incidents unresolved</small><strong>{result.unresolved_incidents}</strong></div><div><small>Documents</small><strong>{result.documents_uploaded}</strong></div><div><small>Reports</small><strong>{result.generated_reports}</strong></div></div>}
   {result?.archive?.status==='closed'?<div><p>Archived on {nameDate(result.archive.closed_at)}. Reports and history remain accessible.</p><button className="secondary-button" disabled={state.busy} onClick={()=>state.execute(reopen,'Project reopened.')}>Reopen project</button></div>:
    <div><p className="muted">Incomplete inspections or unresolved incidents must be addressed before archiving. Reports and documents are preserved.</p><button className="primary-button" disabled={state.busy||!result?.can_close} onClick={()=>state.execute(close,'Project archived. Scheduled activities paused.')}>Archive project</button></div>}
   <ErrorNote {...state}/>
  </section>
  <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Documentation package</h2><p className="muted">Download project details, phase/assignment history, inspection and incident records, audit activity, and small original project documents.</p></div>
   <button className="secondary-button" disabled={state.busy} onClick={()=>state.execute(downloadPackage,'ZIP downloaded.')}>Download project package (ZIP)</button>
   <p className="muted">Small package limit: 4 MB of originals. Larger files and detailed environmental history should be downloaded separately from Documents and Reports. This is a factual records package, not a certification.</p>
  </section>
 </div>;
}

export function ReportBrandingPanel({session,companyId}){
 const [form,setForm]=useState({display_name:'',report_header:'',report_footer:'',accent_hex:'#0B6FC6'});const state=useFeedback();
 useEffect(()=>{if(!companyId)return;let active=true;supabase.from('organization_report_branding').select('*').eq('company_id',companyId).maybeSingle().then(({data,error})=>{if(active&&!error&&data)setForm({display_name:data.display_name||'',report_header:data.report_header||'',report_footer:data.report_footer||'',accent_hex:data.accent_hex||'#0B6FC6'});});return()=>{active=false;};},[companyId]);
 if(!companyId)return <section className="panel"><h2>Report branding</h2><p className="muted">Add this project to a company to customize its report branding.</p></section>;
 return <section className="panel expansion-panel"><div className="expansion-panel-head"><h2>Report branding</h2><p className="muted">These settings affect newly generated PDFs, not reports already issued.</p></div><div className="form-stack">
  <label>Organization display name<input value={form.display_name} onChange={e=>setForm({...form,display_name:e.target.value})} maxLength={120}/></label>
  <label>PDF header<input value={form.report_header} onChange={e=>setForm({...form,report_header:e.target.value})} maxLength={120}/></label>
  <label>PDF footer<input value={form.report_footer} onChange={e=>setForm({...form,report_footer:e.target.value})} maxLength={300}/></label>
  <label>Accent colour<input type="color" value={form.accent_hex} onChange={e=>setForm({...form,accent_hex:e.target.value})}/></label>
  <button className="primary-button" disabled={state.busy} onClick={()=>state.execute(async()=>{const {error}=await supabase.from('organization_report_branding').upsert({...form,company_id:companyId,updated_by:session.user.id,updated_at:new Date().toISOString()},{onConflict:'company_id'});if(error)throw error;},'Report branding saved.')}>Save branding</button><ErrorNote {...state}/>
 </div></section>;
}
