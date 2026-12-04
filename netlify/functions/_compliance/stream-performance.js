// Streaming, constant-memory environmental time-weighted calculations.
// Preserves the v2.32 semantics of 1 expected interval of coverage per reading,
// with explicit missing time and threshold effective-date splits.
import { UNITS, validUtc, metricWithin } from './performance.js';

export function createPerformanceStream({requirements=[],start,end,expectedIntervalSeconds=60,gapTolerance=1.5}){
 const begin=validUtc(start),finish=validUtc(end);
 if(begin===null || finish===null || begin>=finish)throw new Error('Invalid reporting window');
 if(finish-begin>93*86400_000)throw new Error('Reporting window exceeds 93 days');
 if(!Number.isFinite(expectedIntervalSeconds)||expectedIntervalSeconds<10||expectedIntervalSeconds>86400)throw new Error('Invalid sampling interval');
 if(!Number.isFinite(gapTolerance)||gapTolerance<1||gapTolerance>10)throw new Error('Invalid gap tolerance');
 const expectedMs=expectedIntervalSeconds*1000,maximumSpan=expectedMs*gapTolerance;
 const sorted=new Map();
 for(const r of requirements){
  const t=validUtc(r.effective_at);if(t===null)continue;
  if(!sorted.has(r.requirement_type))sorted.set(r.requirement_type,[]);
  sorted.get(r.requirement_type).push({...r,at:t});
 }
 for(const values of sorted.values())values.sort((a,b)=>a.at-b.at);
 const points=new Map();let validRows=0;
 function targetRule(metric,at){const a=sorted.get(metric)||[];let found=null;for(const r of a){if(r.at>at)break;found=r;}return found;}
 function applyInterval(p,nextTs){
  const row=p.last;if(!row)return;
  const to=Math.min(finish,row.ts+expectedMs,row.ts+maximumSpan,nextTs);
  if(to<=row.ts)return;
  const rules=sorted.get(p.metric)||[];
  const changes=rules.filter(r=>r.at>row.ts&&r.at<to).map(r=>r.at);
  const cuts=[row.ts,...new Set(changes),to];
  for(let i=0;i<cuts.length-1;i++){
   const from=cuts[i],endTime=cuts[i+1],span=endTime-from;
   if(span<=0)continue;
   const result=metricWithin(row.value,targetRule(p.metric,from));
   p.weightedValue+=row.value*span;
   if(result==='within')p.within_ms+=span;
   else if(result==='outside')p.outside_ms+=span;
   else p.unclassified_ms+=span;
   if(result==='outside'){
    if(p.lastOutsideEnd!==from){p.excursions+=1;p.currentExcursion=0;}
    p.currentExcursion+=span;
    p.longest_excursion_ms=Math.max(p.longest_excursion_ms,p.currentExcursion);
    p.lastOutsideEnd=endTime;
   }else{p.currentExcursion=0;p.lastOutsideEnd=null;}
  }
 }
 return {
  consume(record){
   const t=validUtc(record.device_ts),v=record.value;
   if(t===null||t<begin||t>=finish||v===null||v===undefined||!Number.isFinite(Number(v)))return;
   validRows++;
   const key=`${record.device_id||''}:${record.metric}:${record.room_no??1}:${record.sensor_no??1}`;
   if(!points.has(key))points.set(key,{key,device_id:record.device_id,metric:record.metric,room_no:record.room_no??1,sensor_no:record.sensor_no??1,
    within_ms:0,outside_ms:0,unclassified_ms:0,excursions:0,longest_excursion_ms:0,currentExcursion:0,lastOutsideEnd:null,
    weightedValue:0,reading_count:0,min:Infinity,max:-Infinity,last:null});
   const p=points.get(key);
   if(p.last && t<p.last.ts)throw new Error('Reading stream must be sorted by device timestamp');
   if(p.last && t===p.last.ts)return; // stable duplicate timestamp behavior
   if(p.last)applyInterval(p,t);
   const value=Number(v);p.last={ts:t,value};p.min=Math.min(p.min,value);p.max=Math.max(p.max,value);p.reading_count++;
  },
  result(){
   const all=[];
   for(const p of points.values()){
    applyInterval(p,finish);
    const observed=p.within_ms+p.outside_ms+p.unclassified_ms,total=finish-begin;
    all.push({key:p.key,device_id:p.device_id,metric:p.metric,room_no:p.room_no,sensor_no:p.sensor_no,
     units:UNITS[p.metric]||null,reading_count:p.reading_count,min:p.min,max:p.max,
     avg:observed?p.weightedValue/observed:null,
     within_ms:p.within_ms,outside_ms:p.outside_ms,unclassified_ms:p.unclassified_ms,
     missing_ms:Math.max(0,total-observed),coverage_pct:100*observed/total,
     within_observed_pct:observed?100*p.within_ms/observed:null,
     outside_observed_pct:observed?100*p.outside_ms/observed:null,
     excursions:p.excursions,longest_excursion_ms:p.longest_excursion_ms});
   }
   const totals={within_ms:0,outside_ms:0,unclassified_ms:0,missing_ms:0,excursions:0,longest_excursion_ms:0};
   for(const p of all)for(const key of Object.keys(totals)){
    if(key==='longest_excursion_ms')totals[key]=Math.max(totals[key],p[key]);
    else totals[key]+=p[key];
   }
   return {window:{start:new Date(begin).toISOString(),end:new Date(finish).toISOString()},expected_interval_seconds:expectedIntervalSeconds,
    gap_tolerance:gapTolerance,points:all,devices:new Set(all.map(p=>p.device_id)).size,total_readings:validRows,unmonitored:!all.length,totals};
  }
 };
}
