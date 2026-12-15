import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

const METRICS = [['pressure','Pressure'],['temperature','Temperature'],['humidity','Humidity'],['particles','Particles'],['velocity','Velocity'],['ach','ACH / airflow']];
const DAY=86400000;
function localInput(date){const d=new Date(date.getTime()-date.getTimezoneOffset()*60000);return d.toISOString().slice(0,16);}
function initialRange(){const end=new Date();return {from:localInput(new Date(end.getTime()-DAY)),to:localInput(end)};}
function setPreset(name){const end=new Date();const days=name==='7d'?7:name==='24h'?1:0;const from=days?new Date(end.getTime()-days*DAY):new Date(end.getFullYear(),end.getMonth(),end.getDate());return {from:localInput(from),to:localInput(end)};}
export function validateReportPeriod(from,to,now=Date.now()){
  const start=new Date(from),end=new Date(to);
  if(!Number.isFinite(+start)||!Number.isFinite(+end)||start>=end)return 'Select a start time before the end time.';
  if(end-start>31*DAY)return 'Reports are limited to 31 days at a time.';
  if(+end>now+5*60000)return 'Reports cannot include future times.';
  return null;
}
function downloadBlob(blob,name){const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),5000);}
function number(value){return Number(value||0).toLocaleString();}
function coverageLabel(point){return Number.isFinite(Number(point.coverage_pct))?`${Math.round(Number(point.coverage_pct))}%`:'Unknown';}
function pointFlag(point){return Number(point.missing_ms)>0?'Missing data':Number(point.outside_ms)>0?'Outside configured limit':Number(point.unclassified_ms)>0?'No active limit':'Observations available';}
export default function ReportWorkbench({session,project,onGenerated}){
  const [range,setRange]=useState(initialRange);
  const [metrics,setMetrics]=useState(METRICS.map(v=>v[0]));
  const [preview,setPreview]=useState(null);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const projectId=project?.id||'';
  const issue=useMemo(()=>validateReportPeriod(range.from,range.to),[range]);
  useEffect(()=>{setPreview(null);setError('');setNotice('');},[projectId,range.from,range.to,metrics.join(',')]);
  async function execute(format){
    setError('');setNotice('');
    if(!projectId)return setError('Choose a project first.');
    if(issue)return setError(issue);
    if(!metrics.length)return setError('Select at least one measurement.');
    setBusy(format);
    try{
      const response=await fetch('/.netlify/functions/compliance-report',{
        method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${session.access_token}`},
        body:JSON.stringify({project_id:projectId,from:new Date(range.from).toISOString(),to:new Date(range.to).toISOString(),metrics,format})
      });
      if(!response.ok){const payload=await response.json().catch(()=>({}));throw new Error(payload.error||`Report request failed (${response.status}).`);}
      if(format==='preview'){
        const report=await response.json();
        setPreview(report);
        setNotice('Preview loaded from the server’s historical monitoring records.');
      }else{
        const name=String(project.project_number||project.project_name||'project').replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,50);
        downloadBlob(await response.blob(),`abatement-${name}-${range.from.slice(0,10)}.${format}`);
        setNotice(`${format.toUpperCase()} downloaded for the selected period.`);
        await onGenerated?.();
      }
    }catch(e){setError(e.message||'Report unavailable.');}
    finally{setBusy('');}
  }
  const equipment=preview?.monitoring?.devices||[];
  const pointRows=equipment.flatMap(d=>(d.points||[]).map(point=>({device:d,point})));
  const gaps=pointRows.filter(row=>Number(row.point.missing_ms)>0).length;
  return <section className="panel report-workbench">
    <div className="section-head"><div><h2>Generate a monitoring report</h2><p className="muted">Server-calculated device history and project assignment periods, not dashboard samples.</p></div>{project&&<span className="status-pill">{project.project_number||project.project_name}</span>}</div>
    <div className="report-presets" aria-label="Reporting period presets"><span>Quick period:</span>{[['today','Today'],['24h','Last 24 hours'],['7d','Last 7 days']].map(([key,label])=><button type="button" key={key} className="secondary-button slim" onClick={()=>setRange(setPreset(key))}>{label}</button>)}</div>
    <div className="form-grid"><label>From (your browser's local time)<input aria-label="Report start" type="datetime-local" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></label><label>To (your browser's local time)<input aria-label="Report end" type="datetime-local" value={range.to} onChange={e=>setRange({...range,to:e.target.value})}/></label></div>
    <fieldset className="report-metric-fields"><legend>Measurements to include</legend><div className="report-metric-list">{METRICS.map(([key,label])=><label key={key}><input type="checkbox" checked={metrics.includes(key)} onChange={e=>setMetrics(v=>e.target.checked?[...v,key]:v.filter(k=>k!==key))}/>{label}</label>)}</div></fieldset>
    {issue&&<p className="report-inline-warning" role="alert">{issue}</p>}
    <div className="quick-buttons"><button type="button" className="secondary-button" disabled={!!busy||!projectId||!!issue||!metrics.length} onClick={()=>execute('preview')}>{busy==='preview'?'Loading…':'Preview results'}</button><button type="button" className="primary-button" disabled={!!busy||!projectId||!!issue||!metrics.length} onClick={()=>execute('pdf')}>{busy==='pdf'?'Preparing…':'Download PDF'}</button><button type="button" className="secondary-button" disabled={!!busy||!projectId||!!issue||!metrics.length} onClick={()=>execute('csv')}>{busy==='csv'?'Preparing…':'Download CSV'}</button></div>
    {error&&<div className="alert danger" role="alert">{error}</div>}{notice&&<div className="alert info" role="status">{notice}</div>}
    {preview&&<section className="report-preview" aria-label="Historical report preview">
      <h3>Observed results — {new Date(preview.period.from).toLocaleString()} to {new Date(preview.period.to).toLocaleString()}</h3>
      <div className="demo-kpi-grid"><div><strong>{number(preview.monitoring?.readings)}</strong><span>Readings</span></div><div><strong>{equipment.length}</strong><span>Equipment periods</span></div><div><strong>{preview.inspections?.length||0}</strong><span>Inspections</span></div><div><strong>{preview.incidents?.length||0}</strong><span>Incidents</span></div></div>
      {!equipment.length&&<div className="alert info">No authorized device assignments overlap the selected dates. No monitoring conclusion can be drawn.</div>}
      {equipment.some(d=>d.no_data)&&<div className="alert info">One or more assigned devices have no usable readings. Missing data is never treated as within limits.</div>}
      {gaps>0&&<p className="report-inline-warning">{gaps} sensor/metric series contain missing coverage. Review the gaps before interpreting any within-limit percentages.</p>}
      <div className="expansion-table report-table-wrap"><table><thead><tr><th>Device</th><th>Metric</th><th>Readings</th><th>Observed coverage</th><th>Outside-limit periods</th><th>Data quality</th></tr></thead><tbody>
        {equipment.map(d=>d.no_data?<tr key={d.assignment_id}><td>{d.device_name||d.serial_number}</td><td>—</td><td>0</td><td>Unknown</td><td>—</td><td>Missing data</td></tr>:null)}
        {pointRows.map(({device:d,point:p},i)=><tr key={`${d.assignment_id}-${p.key||i}`}><td>{d.device_name||d.serial_number}</td><td>{p.metric} · room {p.room_no} / sensor {p.sensor_no}</td><td>{number(p.reading_count)}</td><td>{coverageLabel(p)}</td><td>{number(p.excursions)} excursions</td><td>{pointFlag(p)}</td></tr>)}
      </tbody></table></div>
      <details><summary>Methodology and limitations</summary><p className="muted">Expected interval: {preview.methodology?.expected_interval_seconds||'—'} seconds. Coverage means observations were available during an assigned period; it is not a certification. Gaps and measurements without effective limits are explicitly separated.</p><p className="muted">{preview.disclaimer}</p></details>
    </section>}
    <p className="muted small-note">Selecting a report or downloading a PDF does not enable scheduled email delivery. Automatic reports require separately verified server configuration.</p>
  </section>;
}

export function ReportsIndex({session,data}){
  const [selectedId,setSelectedId]=useState('');
  const projects=data.projects||[];
  const chosen=projects.find(p=>p.id===selectedId)||null;
  return <div className="report-center"><div className="expansion-heading"><div><p className="eyebrow">Historical monitoring</p><h1>Reports</h1><p className="muted">Choose a project, preview data coverage, then export an evidence-based PDF or CSV.</p></div><Link to="/demo?tab=report" className="secondary-button">See a sample report</Link></div>
    <section className="panel"><label>Project<select aria-label="Choose project for report" value={selectedId} onChange={e=>setSelectedId(e.target.value)}><option value="">Choose a project</option>{projects.map(p=><option key={p.id} value={p.id}>{p.project_name} · {p.project_number||'No number'}</option>)}</select></label>{!projects.length&&<p className="muted">No projects yet. You can export an individual monitor’s history from its device page, or <Link to="/projects">create a project</Link> for consolidated reports.</p>}</section>
    {chosen&&<><ReportWorkbench key={chosen.id} session={session} project={chosen}/><section className="panel"><p>For scheduled delivery, full report history, and compliance documentation, <Link to={`/projects/${chosen.id}?tab=reports`}>open the project’s Reports tab</Link>.</p></section></>}
  </div>;
}
