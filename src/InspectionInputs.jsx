import React from 'react';
const noValue='';
function isChoice(q){return q.type==='checkboxes'||q.type==='multiple_choice';}
export function InspectionInput({question:q,value,change,docs=[]}){
 const v=value??noValue;
 const select=(arr)=> <select value={typeof v==='string'?v:''} onChange={e=>change(e.target.value)}><option value="">Select</option>{arr.map(x=><option value={x} key={x}>{x}</option>)}<option value="Not Applicable">Not Applicable</option></select>;
 const types={
  pass_fail:()=>select(['Pass','Fail']),yes_no:()=>select(['Yes','No']),
  multiple_choice:()=>select(q.options||[]),
  number:()=> <input type="number" value={v} onChange={e=>change(e.target.value)} step="any" />,
  date:()=> <input type="date" value={v} onChange={e=>change(e.target.value)}/>,
  signature:()=> <input value={v} placeholder="Type your full name" onChange={e=>change(e.target.value)}/>,
  checkboxes:()=> <div className="expansion-checkboxes">{(q.options||[]).map(o=><label key={o}><input type="checkbox" checked={Array.isArray(v)&&v.includes(o)} onChange={e=>change(e.target.checked?[...new Set([...(Array.isArray(v)?v:[]),o])]:(Array.isArray(v)?v:[]).filter(x=>x!==o))}/>{o}</label>)}</div>,
  photo:()=>select(docs.filter(d=>d.status==='ready'&&d.mime_type?.startsWith('image/')).map(d=>d.id)),
  document:()=>select(docs.filter(d=>d.status==='ready').map(d=>d.id)),
  text:()=> <textarea value={v} onChange={e=>change(e.target.value)} />
 };
 if(q.type==='photo'||q.type==='document')return <div><label>{q.text} {q.required?'*':''}<select value={v} onChange={e=>change(e.target.value)}><option value="">Choose an uploaded {q.type}</option>{docs.filter(d=>d.status==='ready'&&(q.type!=='photo'||d.mime_type?.startsWith('image/'))).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><small>Upload files using the Documents tab before completing this inspection.</small></div>;
 return <label>{q.text} {q.required?'*':''}{(types[q.type]||types.text)()}</label>;
}
export const supportedQuestionTypes=[['pass_fail','Pass / Fail'],['yes_no','Yes / No'],['multiple_choice','Multiple choice'],['checkboxes','Checkboxes'],['number','Number'],['date','Date'],['text','Text'],['photo','Photo attachment'],['document','Document attachment'],['signature','Typed signature']];
export function isMissing(value){return value===undefined||value===null||value===''||Array.isArray(value)&&!value.length;}
