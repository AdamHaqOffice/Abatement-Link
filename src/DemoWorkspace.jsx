import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DEMO_LOCATIONS, DEMO_PROJECTS, demoLocation, demoReportRows } from './lib/demoWorkspace.mjs';

const PANES = ['Overview','Devices','Compliance','Report sample'];
function csvCell(value){const text=String(value??'');return `"${text.replaceAll('"','""')}"`;}
function downloadDemoCsv(project){
  const csv='\uFEFF'+demoReportRows(project).map(row=>row.map(csvCell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=`DEMO-${project.number}.csv`;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function DemoWorkspace(){
  const [selectedId,setSelectedId]=useState(DEMO_PROJECTS[0].id);
  const [pane,setPane]=useState(()=>new URLSearchParams(window.location.search).get('tab')==='report'?'Report sample':'Overview');
  const project=useMemo(()=>DEMO_PROJECTS.find(p=>p.id===selectedId)||DEMO_PROJECTS[0],[selectedId]);
  const location=demoLocation(project);
  return <div className="demo-page">
    <div className="expansion-heading"><div><p className="eyebrow">Interactive example · No real data</p><h1>Explore a sample workspace</h1>
      <p className="muted">Five fictional projects at five fictional locations. See how devices, incidents, inspections and reports fit together before creating anything.</p></div><Link to="/projects" className="secondary-button">Return to real projects</Link></div>
    <div className="alert info" role="status"><strong>DEMO — not connected to a device or database.</strong> These are fixed example records, not live readings, regulatory evidence or actual projects. Nothing here is saved to your account.</div>
    <section className="demo-summary" aria-label="Demo inventory"><div><strong>5</strong><span>Sample locations</span></div><div><strong>5</strong><span>Sample projects</span></div><div><strong>12</strong><span>Fictional monitors</span></div><div><strong>0</strong><span>Real database writes</span></div></section>
    <div className="demo-layout"><aside className="panel demo-project-selector"><h2>Example projects</h2><p className="muted">Select a job to inspect its workflow.</p>
      {DEMO_PROJECTS.map(p=><button type="button" key={p.id} className={`demo-project-option ${p.id===project.id?'selected':''}`} onClick={()=>{setSelectedId(p.id);setPane('Overview');}} aria-pressed={p.id===project.id}><strong>{p.name}</strong><small>{demoLocation(p)?.name} · {p.status}</small></button>)}
    </aside><main className="panel demo-main"><div className="demo-project-heading"><div><p className="eyebrow">{project.number} · {project.type}</p><h2>{project.name}</h2><p>{location?.name} · {location?.building}</p></div><span className="status-pill">DEMO · {project.status}</span></div>
      <div className="expansion-tabs" role="tablist" aria-label="Example project sections">{PANES.map(name=><button key={name} type="button" role="tab" aria-selected={pane===name} className={pane===name?'active':''} onClick={()=>setPane(name)}>{name}</button>)}</div>
      {pane==='Overview'&&<><div className="demo-kpi-grid"><div><strong>{project.devices}</strong><span>Devices</span></div><div><strong>{project.alarms}</strong><span>Example alarms</span></div><div><strong>{project.inspections}</strong><span>Inspections</span></div><div><strong>{project.incidents}</strong><span>Incidents</span></div></div><h3>Why this project exists</h3><p>Link monitoring equipment to a particular job, keep responsibility and incident records together, and produce a time-bounded report without changing the permanent device registration.</p><p><strong>Responsible role:</strong> {project.responsible}</p><p><strong>Example activity:</strong> {project.lastEvent}</p><p><strong>Location reuse:</strong> The same saved location can host other projects in the future.</p></>}
      {pane==='Devices'&&<><h3>Assigned equipment</h3><p className="muted">Illustrative assignments, not serial numbers you can claim.</p><div className="expansion-table"><table><thead><tr><th>Monitor</th><th>Metric</th><th>Example value</th></tr></thead><tbody>{Array.from({length:project.devices},(_,i)=><tr key={i}><td>DEMO-PPM-{String(i+1).padStart(2,'0')}</td><td>{project.metric}</td><td>{project.value}</td></tr>)}</tbody></table></div><p className="muted">In a real project, assignment dates determine which device readings belong in that project's reports.</p></>}
      {pane==='Compliance'&&<><h3>Example documentation workflow</h3><div className="demo-kpi-grid"><div><strong>{project.completedInspections}/{project.inspections}</strong><span>Inspections completed</span></div><div><strong>{project.incidents}</strong><span>Incidents documented</span></div></div><p>Inspection answers, signatures, incidents and corrective actions are attached to the job. Closing the project preserves the historical record.</p><p className="muted">This illustration does not make any regulatory-compliance claim.</p></>}
      {pane==='Report sample'&&<><h3>Example report contents</h3><p className="muted">A real report calculates data coverage and gaps from the server's historical readings and assignment periods. These values are fictional.</p>
        <div className="demo-kpi-grid"><div><strong>{project.readings.toLocaleString()}</strong><span>Sample readings</span></div><div><strong>{project.readings?`${project.coverage}%`:'No data'}</strong><span>Example coverage</span></div></div>
        {project.readings===0&&<div className="alert info">No readings: coverage is unknown, not compliant or healthy.</div>}
        <div className="expansion-table"><table><tbody>{demoReportRows(project).map(([k,v])=><tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table></div><button type="button" className="secondary-button" onClick={()=>downloadDemoCsv(project)}>Download clearly marked DEMO CSV</button><p className="muted">For real PDF and CSV reports, open Reports from an actual project.</p></>}
    </main></div>
    <section className="panel"><h2>Saved locations in this example</h2><div className="demo-location-grid">{DEMO_LOCATIONS.map(f=><div key={f.id}><strong>{f.name}</strong><small>{f.type} · {f.building} · {f.city}</small></div>)}</div></section>
  </div>;
}
