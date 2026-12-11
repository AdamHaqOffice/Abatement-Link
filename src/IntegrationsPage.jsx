import { Link } from 'react-router-dom';
import { inspectIntegrationJson } from './lib/integrationTestBench.mjs';
import React, { useEffect, useMemo, useState } from 'react';

const INITIAL = { name:'',project_id:'',device_scope:'all',device_id:'',method:'push',destination_system:'',destination_url:'',auth_type:'none',auth_header:'x-api-key',auth_secret:'',frequency:'manual',fields:['device_info','pressure','active_alarms','project_info'],expires_days:90 };
const FIELDS = [
  ['device_info','Device information','Name, serial, model, online status, location'],
  ['pressure','Pressure','Room pressure readings'],
  ['temperature','Temperature','Temperature readings'],
  ['humidity','Relative humidity','Humidity readings'],
  ['particles','Particles','Particle readings'],
  ['velocity','Air velocity','Airflow velocity readings'],
  ['ach','Air changes / airflow','ACH readings as reported by the monitor'],
  ['other','Other recorded measurements','Only measurements received from your devices'],
  ['active_alarms','Active alarms','Current HIGH / LOW alarms'],
  ['alarm_history','Alarm history','Alarm events and timestamps'],
  ['project_info','Project information','Project name, number, facility'],
];
const FREQUENCIES = [['manual','Manual only'],['m15','Every 15 minutes'],['hourly','Every hour'],['daily','Once daily']];
const REST_ENDPOINTS=['devices','readings','alerts','projects'];
function Card({children,className=''}) { return <section className={`erp-card ${className}`}>{children}</section>; }
function formatTime(value) { return value ? new Date(value).toLocaleString() : 'Never'; }
function getMetrics(devices,readings) {
  const actual=new Set();
  const deviceIds=new Set(devices.map(d=>d.id));
  for(const row of readings||[]) if(deviceIds.has(row.device_id)&&row.metric) actual.add(row.metric);
  for(const d of devices) {
    const latest=d.latest_metrics||{};
    for(const point of latest._points||[]) if(point.metric) actual.add(point.metric);
    for(const k of Object.keys(latest)) if(FIELDS.some(f=>f[0]===k)) actual.add(k);
  }
  return actual;
}
function styleButton(active) { return active ? 'erp-choice selected' : 'erp-choice'; }
export default function IntegrationsPage({session,data}) {
  const [items,setItems]=useState([]);
  const [permitted,setPermitted]=useState([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [form,setForm]=useState(null);
  const [step,setStep]=useState(1);
  const [projectSearch,setProjectSearch]=useState('');
  const [selected,setSelected]=useState(null);
  const [projectDevices,setProjectDevices]=useState(null);
  const [history,setHistory]=useState(null);
  const [reveal,setReveal]=useState(null);
  const [preview,setPreview]=useState(null);
  const [showAdvanced,setShowAdvanced]=useState(false);
  const [section,setSection]=useState(()=>new URLSearchParams(window.location.search).get('view')==='test-bench'?'test-bench':'integrations');
  const [benchId,setBenchId]=useState('');
  const [benchResult,setBenchResult]=useState(null);
  const [benchHistory,setBenchHistory]=useState(null);
  const [benchPayload,setBenchPayload]=useState('');
  const [benchInspection,setBenchInspection]=useState(null);
  const [benchRunning,setBenchRunning]=useState(false);
  const [csvForm,setCsvForm]=useState({project_id:'',device_scope:'all',device_id:'',from:new Date(Date.now()-86400e3).toISOString().slice(0,16),to:new Date().toISOString().slice(0,16),fields:['pressure','temperature','humidity']});
  const projects=useMemo(()=>data.projects.filter(p=>permitted.includes(p.id)),[data.projects,permitted]);
  const assigned=useMemo(()=>{
    const projectId=form?.project_id||csvForm.project_id;
    const ids=new Set((data.projectAssets||[]).filter(a=>a.project_id===projectId&&!a.removed_at).map(a=>a.device_id));
    return data.devices.filter(d=>ids.has(d.id));
  },[form?.project_id,csvForm.project_id,data.projectAssets,data.devices]);
  const currentDevices=projectDevices!==null&&form?.project_id?projectDevices:assigned;
  const chosenDevices=form?.device_scope==='one'?currentDevices.filter(d=>d.id===form?.device_id):currentDevices;
  const activeMetrics=getMetrics(chosenDevices,data.readings);
  async function call(action,payload={}) {
    const response=await fetch('/.netlify/functions/erp-manage',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${session.access_token}`},body:JSON.stringify({action,...payload})});
    if(action==='csv') {
      if(!response.ok){ const r=await response.json();throw new Error(r.error||'Export failed.'); }
      return response.blob();
    }
    const result=await response.json().catch(()=>({error:'Server response was not JSON.'}));
    if(!response.ok) throw new Error(result.error||`Request failed (${response.status}).`);
    return result;
  }
  async function refresh() {
    try { const result=await call('list');setItems(result.integrations||[]);setPermitted(result.manageable_project_ids||[]); }
    catch(e) {setError(e.message);}finally{setLoading(false);}
  }
  useEffect(()=>{refresh();},[session.access_token]);
  async function withAction(job,success) {
    setBusy(true);setError('');setNotice('');
    try {const result=await job();if(success) setNotice(success);return result;}
    catch(e){setError(e.message);return null;}
    finally{setBusy(false);}
  }
  async function loadProjectDevices(projectId) {
    setProjectDevices(null);
    if(!projectId)return;
    const result=await withAction(()=>call('project_devices',{project_id:projectId}));
    if(result) setProjectDevices(result.devices||[]);
  }
  function openCreate(item=null) {
    setForm(item?{...INITIAL,...item,auth_secret:'',expires_days:90}:({...INITIAL,project_id:projects[0]?.id||''}));
    setProjectDevices(null);setPreview(null);setSelected(null);setReveal(null);setStep(item?3:1);setShowAdvanced(false);setError('');setNotice('');
    if(item)loadProjectDevices(item.project_id);
  }
  async function saveForm() {
    const action=form.id?'edit':'create';
    const result=await withAction(()=>call(action,{...form,id:form.id}),action==='edit'?'Integration updated.':'Integration created.');
    if(result){setForm(null);await refresh();if(result.credential) setReveal(result.credential);}
  }
  async function loadDetails(item){ setSelected(item);setPreview(null);const r=await withAction(()=>call('logs',{id:item.id}));if(r)setHistory(r); }
  async function run(item,action) {
    const result=await withAction(()=>call(action,{id:item.id}));
    if(!result)return;
    if(result.ok===false){setError(result.message||'Destination did not accept the request.');return;}
    if(action==='preview'){setPreview(result.preview);setSelected(item);}
    else if(action==='test_connection'||action==='test_data'||action==='send_now') setNotice(result.message||'Request completed.');
    else setNotice('Integration updated.');
    if(['pause','resume','delete','send_now'].includes(action)){await refresh();if(action==='delete'){setSelected(null);setHistory(null);}}
    if(selected?.id===item.id) {const logs=await call('logs',{id:item.id}).catch(()=>null);if(logs)setHistory(logs);}
  }
  async function credentialAction(item,action,credentialId) {
    const result=await withAction(()=>call(action,{id:item.id,credential_id:credentialId,expires_days:90}));
    if(!result)return;
    if(result.credential) setReveal(result.credential);
    setNotice(action==='revoke_key'?'Credential revoked.':'New key generated. Copy it now; it will not be shown again.');
    const r=await call('logs',{id:item.id});setHistory(r);
  }
  async function exportCsv() {
    const result=await withAction(()=>call('csv',{...csvForm,from:new Date(csvForm.from).toISOString(),to:new Date(csvForm.to).toISOString()}));
    if(!result)return;
    const href=URL.createObjectURL(result);
    const link=document.createElement('a'); link.href=href;link.download='abatement-project-readings.csv'; link.click(); setTimeout(()=>URL.revokeObjectURL(href),3000);setNotice('CSV export downloaded.');
  }
  const benchIntegration=items.find(i=>i.id===benchId)||null;
  function openBench(item){setBenchId(item.id);setSection('test-bench');setForm(null);setSelected(null);setBenchResult(null);setBenchPayload('');setBenchHistory(null);setBenchInspection(null);}
  async function benchLoopback(){
    if(!benchIntegration)return;
    setBenchRunning(true);setBenchResult(null);setError('');
    try{
      const response=await fetch('/.netlify/functions/integration-test-echo',{
        method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${session.access_token}`},
        body:JSON.stringify({schema_version:'1.0',simulated:true,type:'simulated_test',project_id:benchIntegration.project_id,
          devices:[{device_id:'SIMULATED-LOOPBACK',readings:[{metric:'pressure',value:-0.012,unit:'inWC'}]}]})
      });
      const result=await response.json().catch(()=>({error:'Receiver did not return JSON.'}));
      setBenchResult({action:'loopback',result:{...result,ok:response.ok&&result.ok===true,status:response.status,message:result.message||result.error},at:new Date().toISOString()});
    }catch(e){setBenchResult({action:'loopback',result:{ok:false,error:e.message},at:new Date().toISOString()});}
    finally{setBenchRunning(false);}
  }
  async function benchAction(action){
    if(!benchIntegration)return;
    if(['test_connection','test_data'].includes(action)&&!window.confirm(`This will send an HTTP request to ${benchIntegration.destination_url}.\nOnly fictional test data will be sent. Continue?`))return;
    setBenchRunning(true);setBenchResult(null);setError('');
    try{
      const result=await call(action,{id:benchIntegration.id});
      if(action==='preview')setBenchPayload(JSON.stringify(result.preview,null,2));
      setBenchResult({action,result,at:new Date().toISOString()});
      if(action!=='preview'){const logs=await call('logs',{id:benchIntegration.id});setBenchHistory(logs.activity||[]);}
    }catch(e){setBenchResult({action,result:{ok:false,error:e.message},at:new Date().toISOString()});}
    finally{setBenchRunning(false);}
  }
  async function benchRefresh(){
    if(!benchIntegration)return;
    setBenchRunning(true);setError('');
    try{const logs=await call('logs',{id:benchIntegration.id});setBenchHistory(logs.activity||[]);}
    catch(e){setError(e.message);}finally{setBenchRunning(false);}
  }
  const filteredProjects=projects.filter(p=>[p.project_name,p.project_number,p.facility].join(' ').toLowerCase().includes(projectSearch.toLowerCase()));
  return <div className="erp-page">
    <div className="erp-heading"><div><h1>ERP & External Systems</h1><p>Connect project monitoring data to your business software.</p></div><button className="primary-button" onClick={()=>openCreate()}>+ New Integration</button></div>
    <div className="erp-tabs"><button className={section==='integrations'?'active':''} onClick={()=>setSection('integrations')}>Integrations</button><button className={section==='exports'?'active':''} onClick={()=>setSection('exports')}>CSV Export</button><button className={section==='test-bench'?'active':''} onClick={()=>setSection('test-bench')}>Test Bench</button></div>
    {error&&<div className="alert danger" role="alert">{error}</div>}{notice&&<div className="alert info" role="status">{notice}</div>}
    {reveal&&<Card className="erp-secret"><h3>Copy your new API key now</h3><p>For your security, it is shown only once. Store it in your ERP credential manager.</p><textarea readOnly rows={3} value={reveal.key}/><div className="erp-actions"><button onClick={()=>navigator.clipboard.writeText(reveal.key)}>Copy key</button><button onClick={()=>setReveal(null)}>I saved it</button></div><small>Expires: {formatTime(reveal.expires_at)||'Never'}</small></Card>}
    {section==='test-bench'&&!form&&<div className="erp-test-bench">
      <Card><h2>Integration Test Bench</h2><p className="muted">Check the two sides of a data connection: what Abatement Link would export and what the destination accepts. This is <strong>not</strong> the physical device Ingest endpoint.</p>
        <label>Choose an integration<select aria-label="Test integration" value={benchId} onChange={e=>{setBenchId(e.target.value);setBenchResult(null);setBenchPayload('');setBenchHistory(null);setBenchInspection(null);}}><option value="">Select a configured integration</option>{items.map(i=><option value={i.id} key={i.id}>{i.name} · {i.method==='push'?'Push':'Pull'}</option>)}</select></label>
        {!items.length&&<p className="muted">You need a configured integration on a project you manage. <button type="button" className="secondary-button slim" onClick={()=>{setSection('integrations');openCreate();}}>Create an integration</button></p>}
        {benchIntegration&&<div className="erp-bench-steps"><div className="erp-bench-step"><strong>1. Preview what would leave Abatement Link</strong><p>Server-generated data for the selected project and authorized devices. No external request.</p><button type="button" disabled={benchRunning} className="secondary-button" onClick={()=>benchAction('preview')}>Preview outgoing JSON</button></div>
          <div className="erp-bench-step"><strong>2. Send to the protected Abatement Link test receiver</strong><p>Send fictional integration JSON to a separate authenticated endpoint and inspect the HTTP result. Nothing is inserted into device readings, alarms or reports.</p><button type="button" className="secondary-button" disabled={benchRunning} onClick={benchLoopback}>Send loopback test</button></div>
          <div className="erp-bench-step"><strong>3. Check a receiver</strong><p>{benchIntegration.method==='push'?'These buttons send HTTP POST requests to your configured external URL. Connection tests and fictional events are marked simulated.':'Pull clients fetch data through an authenticated API key; no push request is made.'}</p>
            {benchIntegration.method==='push'?<div className="erp-actions"><button type="button" disabled={benchRunning} onClick={()=>benchAction('test_connection')}>Send connection test</button><button type="button" className="secondary-button" disabled={benchRunning} onClick={()=>benchAction('test_data')}>Send fictional test event</button></div>:<p>Use the Details panel on the Integrations tab to generate a limited-scope API key and copy the documented Pull URL.</p>}
            {benchIntegration.destination_url&&<p className="muted small-note">Destination: <code>{benchIntegration.destination_url}</code></p>}</div>
          <div className="erp-bench-step"><strong>4. Inspect delivery and response</strong><p>HTTP 2xx means the receiver accepted the request; it does not prove the external system imported the data.</p><button type="button" className="secondary-button" disabled={benchRunning} onClick={benchRefresh}>Refresh delivery activity</button></div></div>}
        {benchResult&&<div className={benchResult.result.ok===false||benchResult.result.error?'alert danger':'alert info'} role="status"><strong>{benchResult.action.replaceAll('_',' ')}:</strong> {benchResult.result.error||benchResult.result.message||(benchResult.action==='preview'?'Server preview ready; no data sent.':'Completed')} {Number.isInteger(benchResult.result.status)?`· HTTP ${benchResult.result.status}`:''}{benchResult.action==='loopback'&&benchResult.result.ok===true?` · Received ${benchResult.result.device_count} simulated device · Stored: no · Alarms: no`:''}</div>}
        {benchHistory&&<div className="erp-log"><h3>Recorded HTTP delivery attempts</h3>{benchHistory.length?benchHistory.slice(0,20).map(e=><div key={e.id}><span>{formatTime(e.created_at)}</span><strong>{e.action}</strong><span>{e.http_status||'No HTTP response'}</span><span className={e.success?'erp-success':'erp-small-error'}>{e.success?'HTTP accepted':e.detail||'Not accepted'}</span></div>):<p>No requests recorded yet.</p>}</div>}
      </Card>
      <Card><h2>Inspect the receiving payload</h2><p>Paste a JSON response or integration event to validate its structure locally. The text stays in this browser; nothing is uploaded or inserted into monitoring history.</p>
        <textarea aria-label="Inbound integration JSON for local validation" rows={8} value={benchPayload} onChange={e=>{setBenchPayload(e.target.value);setBenchInspection(null);}} placeholder='{ "schema_version": "1.0", "simulated": true, "devices": [] }'/>
        <div className="erp-actions"><button type="button" className="secondary-button" onClick={()=>setBenchInspection(inspectIntegrationJson(benchPayload))}>Validate locally</button><Link className="secondary-button" to="/ingest">Device Ingest diagnostics</Link></div>
        {benchInspection&&<div className={benchInspection.ok?'alert info':'alert danger'} role="status"><strong>Local check {benchInspection.status}:</strong> {benchInspection.message}</div>}
        <p className="muted small-note">For a true end-to-end receiver test, configure a public HTTPS endpoint you control, then run the simulated POST above and inspect its delivery log. Ingest remains reserved for authenticated PPM4/RPM telemetry.</p>
      </Card>
    </div>}
    {section==='exports'&&!form&&<Card><h2>Download project readings</h2><p className="muted">Export monitoring history without configuring an ERP. Maximum 31-day range per download.</p><div className="erp-grid"><label>Project<select value={csvForm.project_id} onChange={e=>setCsvForm(f=>({...f,project_id:e.target.value,device_id:''}))}><option value="">Choose project</option>{projects.map(p=><option key={p.id} value={p.id}>{p.project_name}</option>)}</select></label><label>Devices<select value={csvForm.device_scope} onChange={e=>setCsvForm(f=>({...f,device_scope:e.target.value}))}><option value="all">All assigned devices</option><option value="one">One device</option></select></label>{csvForm.device_scope==='one'&&<label>Device<select value={csvForm.device_id} onChange={e=>setCsvForm(f=>({...f,device_id:e.target.value}))}><option value="">Choose device</option>{assigned.map(d=><option value={d.id} key={d.id}>{d.nickname} · {d.serial_number}</option>)}</select></label>}<label>Start<input type="datetime-local" value={csvForm.from} onChange={e=>setCsvForm(f=>({...f,from:e.target.value}))}/></label><label>End<input type="datetime-local" value={csvForm.to} onChange={e=>setCsvForm(f=>({...f,to:e.target.value}))}/></label></div><div className="erp-field-grid">{FIELDS.filter(f=>['pressure','temperature','humidity','particles','ach','velocity','other'].includes(f[0])).map(([k,label])=><label className="erp-check" key={k}><input type="checkbox" checked={csvForm.fields.includes(k)} onChange={e=>setCsvForm(f=>({...f,fields:e.target.checked?[...f.fields,k]:f.fields.filter(x=>x!==k)}))}/>{label}</label>)}</div><button className="primary-button" disabled={busy||!csvForm.project_id} onClick={exportCsv}>Download CSV</button></Card>}
    {section==='integrations'&&!form&&<>
      {loading?<Card>Loading integrations…</Card>:!items.length?<Card className="erp-empty"><h2>No integrations yet</h2><p>Choose a project, pick one or all devices, then connect to an ERP by Push or Pull API.</p><button className="primary-button" onClick={()=>openCreate()}>+ New Integration</button></Card>:<div className="erp-list">{items.map(item=>{
        const project=data.projects.find(p=>p.id===item.project_id);
        return <Card key={item.id}><div className="erp-list-top"><div><h3>{item.name}</h3><p>{project?.project_name||'Project'} · {item.destination_system||'Other system'}</p></div><span className={`erp-status ${item.status}`}>{item.status}</span></div><div className="erp-meta"><span>{item.method==='push'?'Send data (Push)':'ERP retrieves (Pull)'}</span><span>{item.device_scope==='all'?'All assigned devices':'One device'}</span><span>{FREQUENCIES.find(f=>f[0]===item.frequency)?.[1]}</span><span>Last successful sync: {formatTime(item.last_success_at)}</span><span>Next: {formatTime(item.next_due_at)}</span></div>{item.last_error&&<p className="erp-small-error">{item.last_error}</p>}
        <div className="erp-actions"><button onClick={()=>loadDetails(item)}>Details & activity</button><button onClick={()=>openCreate(item)}>Edit</button><button disabled={busy} onClick={()=>run(item,item.status==='active'?'pause':'resume')}>{item.status==='active'?'Pause':'Resume'}</button>{item.method==='push'&&<button disabled={busy} onClick={()=>openBench(item)}>Test Bench</button>}<button className="erp-delete" onClick={()=>window.confirm(`Delete ${item.name}? All stored integration keys will be revoked.`)&&run(item,'delete')}>Delete</button></div></Card>;
      })}</div>}
      {selected&&<Card className="erp-details"><div className="erp-list-top"><div><h2>{selected.name}</h2><p>Activity, testing and credentials</p></div><button onClick={()=>{setSelected(null);setHistory(null);setPreview(null);}}>Close ×</button></div>
        {selected.method==='push'?<div className="erp-actions"><button onClick={()=>openBench(selected)}>Open Test Bench</button><button className="primary-button" disabled={busy||selected.status!=='active'} onClick={()=>run(selected,'send_now')}>{selected.last_error?'Retry / Send now':'Send now'}</button></div>:<><div className="erp-endpoints"><p>Your ERP can make <strong>GET</strong> requests with <code>Authorization: Bearer YOUR_KEY</code></p>{REST_ENDPOINTS.map(r=><div className="erp-endpoint" key={r}><code>{window.location.origin}/api/v1/integrations/{r}</code><button onClick={()=>navigator.clipboard.writeText(`${window.location.origin}/api/v1/integrations/${r}`)}>Copy</button></div>)}</div><div className="erp-actions"><button onClick={()=>credentialAction(selected,'new_key')}>+ Generate key</button><button onClick={()=>window.confirm('Rotate keys? All existing credentials will stop working immediately.')&&credentialAction(selected,'rotate_key')}>Rotate all keys</button></div>{history?.credentials?.map(c=><div className="erp-credential" key={c.id}>Key {c.token_prefix}… · {c.revoked_at?'Revoked':c.expires_at&&new Date(c.expires_at)<new Date()?'Expired':'Active'} · last used {formatTime(c.last_used_at)} {!c.revoked_at&&<button onClick={()=>credentialAction(selected,'revoke_key',c.id)}>Revoke</button>}</div>)}</>}
        {preview&&<div><h3>Real data preview — not sent</h3><pre className="erp-json">{JSON.stringify(preview,null,2)}</pre></div>}
        <h3>Recent activity</h3>{!history?.activity?.length?<p className="muted">No activity yet.</p>:<div className="erp-log">{history.activity.map(x=><div key={x.id}><span>{formatTime(x.created_at)}</span><strong>{x.action}</strong><span>{x.device_count??'—'} devices</span><span>{x.http_status??'—'}{x.next_due_at?` · next ${formatTime(x.next_due_at)}`:''}</span><span className={x.success?'erp-success':'erp-small-error'}>{x.success?'Accepted':x.detail||'Failed'}</span></div>)}</div>}
      </Card>}
    </>}
    {form&&<Card className="erp-wizard"><div className="erp-list-top"><div><p className="erp-step">Step {step} of 4</p><h2>{form.id?'Edit integration':'New integration'}</h2></div><button onClick={()=>setForm(null)}>Cancel ×</button></div><div className="erp-progress">{[1,2,3,4].map(n=><span className={step>=n?'current':''} key={n}/>)}</div>
      {step===1&&<><h3>Choose a project</h3><p className="muted">Only projects you can manage are shown.</p><input placeholder="Search projects" value={projectSearch} onChange={e=>setProjectSearch(e.target.value)}/><div className="erp-project-list">{filteredProjects.map(p=><button className={styleButton(form.project_id===p.id)} key={p.id} onClick={()=>{setForm(f=>({...f,project_id:p.id,device_id:''}));loadProjectDevices(p.id)}}><strong>{p.project_name}</strong><small>{p.project_number||p.facility||'Project'}</small></button>)}{!filteredProjects.length&&<p>No manageable projects found. Create a project first, or ask a company admin for permission.</p>}</div></>}
      {step===2&&<><h3>Which devices?</h3><div className="erp-options"><button className={styleButton(form.device_scope==='all')} onClick={()=>setForm(f=>({...f,device_scope:'all',device_id:''}))}><strong>All devices in this project</strong><small>Automatically updates when devices are added or removed</small></button><button className={styleButton(form.device_scope==='one')} onClick={()=>setForm(f=>({...f,device_scope:'one'}))}><strong>One device</strong><small>Only share a specific monitor</small></button></div>{form.device_scope==='one'&&<label>Choose device<select value={form.device_id||''} onChange={e=>setForm(f=>({...f,device_id:e.target.value}))}><option value="">Select monitor</option>{currentDevices.map(d=><option value={d.id} key={d.id}>{d.nickname} · {d.serial_number}</option>)}</select></label>}<p className="erp-count">{chosenDevices.length} included: {chosenDevices.map(d=>d.nickname||d.serial_number).join(', ')||'No devices assigned yet'}</p></>}
      {step===3&&<><h3>How should the connection work?</h3><div className="erp-options"><button disabled={!!form.id&&form.method!=='push'} className={styleButton(form.method==='push')} onClick={()=>setForm(f=>({...f,method:'push'}))}><strong>Send data to my ERP</strong><small>Abatement Link sends updates automatically (Push)</small></button><button disabled={!!form.id&&form.method!=='pull'} className={styleButton(form.method==='pull')} onClick={()=>setForm(f=>({...f,method:'pull',frequency:'manual'}))}><strong>Let my ERP access data</strong><small>Your software securely requests information (Pull API)</small></button></div><div className="erp-grid"><label>Integration name<input value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="Hospital monitoring to ERP"/></label><label>Destination system<input value={form.destination_system} onChange={e=>setForm(f=>({...f,destination_system:e.target.value}))} placeholder="ERP or business software"/></label></div>
        {form.method==='push'?<><label>Receiving URL (HTTPS)<input type="url" value={form.destination_url||''} onChange={e=>setForm(f=>({...f,destination_url:e.target.value}))} placeholder="https://your-erp.example.com/webhook"/></label><p className="muted">Ask your ERP administrator for a webhook or receiving endpoint. URLs must be publicly reachable over HTTPS.</p><label>Send frequency<select value={form.frequency} onChange={e=>setForm(f=>({...f,frequency:e.target.value}))}>{FREQUENCIES.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label><details open={showAdvanced} onToggle={e=>setShowAdvanced(e.target.open)}><summary>Advanced settings · Authentication</summary><div className="erp-grid"><label>Authentication<select value={form.auth_type} onChange={e=>setForm(f=>({...f,auth_type:e.target.value}))}><option value="none">None (public test endpoint only)</option><option value="api_key">API key</option><option value="bearer">Bearer token</option></select></label>{form.auth_type==='api_key'&&<label>Header<input value={form.auth_header||'x-api-key'} onChange={e=>setForm(f=>({...f,auth_header:e.target.value}))}/></label>}{form.auth_type!=='none'&&<label>Secret<input type="password" autoComplete="off" value={form.auth_secret||''} onChange={e=>setForm(f=>({...f,auth_secret:e.target.value}))} placeholder={form.id?'Leave blank to keep existing':'Paste your ERP credential'}/></label>}</div></details></>:<div className="erp-hint"><strong>Secure read-only API</strong><p>After saving, we'll generate a key to give your ERP administrator. Only data from this project's selected devices can be retrieved.</p><label>Key expiration<select value={form.expires_days} onChange={e=>setForm(f=>({...f,expires_days:Number(e.target.value)}))}><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option><option value={0}>No expiration</option></select></label></div>}</>}
      {step===4&&<><h3>Choose information to share</h3><p className="muted">Only values actually received from your monitors will be included. Missing measurements stay missing.</p><div className="erp-field-grid">{FIELDS.filter(([key])=>!['pressure','temperature','humidity','particles','ach','velocity','other'].includes(key)||activeMetrics.size===0||activeMetrics.has(key)||key==='other'&&[...activeMetrics].some(x=>!['pressure','temperature','humidity','particles','ach','velocity'].includes(x))).map(([key,label,help])=><label className="erp-check" key={key}><input type="checkbox" checked={form.fields.includes(key)} onChange={e=>setForm(f=>({...f,fields:e.target.checked?[...f.fields,key]:f.fields.filter(x=>x!==key)}))}/><span><strong>{label}</strong><small>{help}</small></span></label>)}</div><p className="erp-hint">{form.device_scope==='all'?'All devices in project': 'One device'} · {form.method==='push'?'Push':'Pull'} · {form.fields.length} categories selected</p>
        <button disabled={busy||!form.fields.length} onClick={async()=>{const r=await withAction(()=>call('preview_setup',form));if(r)setPreview(r.preview);}}>Preview real data — nothing sent</button>
        {preview&&<pre className="erp-json">{JSON.stringify(preview,null,2)}</pre>}
        <small>Connection tests and simulated data will not send real device measurements.</small></>}
      <div className="erp-actions erp-wizard-actions"><button disabled={busy} onClick={()=>step===1?setForm(null):setStep(step-1)}>{step===1?'Cancel':'Back'}</button>{step<4?<button className="primary-button" disabled={busy||step===1&&!form.project_id||step===2&&form.device_scope==='one'&&!form.device_id||step===3&&(!form.name||form.method==='push'&&!form.destination_url)} onClick={()=>{if(step===1)loadProjectDevices(form.project_id);setStep(step+1);}}>Continue</button>:<button className="primary-button" disabled={busy||!form.fields.length} onClick={saveForm}>{busy?'Saving…':form.id?'Save changes':'Create integration'}</button>}</div>
    </Card>}
  </div>;
}
