// Deterministic, time-weighted monitoring summaries. Never infer that missing data is OK.
export const UNITS = { pressure: 'inWC', temperature: 'F', humidity: '%', particles: 'µg/m³', velocity: 'm/s', ach: 'm/s' };
export const MINUTE = 60_000;
export function validUtc(t) { const n = Date.parse(t); return Number.isFinite(n) ? n : null; }
export function metricWithin(value, rule) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'unknown';
  if (!rule || (rule.lower_limit === null || rule.lower_limit === undefined) && (rule.upper_limit === null || rule.upper_limit === undefined)) return 'unclassified';
  const v = Number(value);
  if (rule.lower_limit !== null && rule.lower_limit !== undefined && v < Number(rule.lower_limit)) return 'outside';
  if (rule.upper_limit !== null && rule.upper_limit !== undefined && v > Number(rule.upper_limit)) return 'outside';
  return 'within';
}
export function applicableRule(rules, metric, instant) {
  return (rules || []).filter(r => r.requirement_type === metric && validUtc(r.effective_at) !== null && validUtc(r.effective_at) <= instant)
    .sort((a,b) => validUtc(b.effective_at) - validUtc(a.effective_at))[0] || null;
}
function sumTotals(parts) {
  const result = {within_ms:0,outside_ms:0,unclassified_ms:0,missing_ms:0,excursions:0,longest_excursion_ms:0};
  for (const item of parts) for (const k of Object.keys(result)) { if(k==='longest_excursion_ms')result[k]=Math.max(result[k],item[k]||0); else result[k] += item[k] || 0; }
  return result;
}
// A reading represents at most gapTolerance * expectedInterval. A long gap is always missing.
// Threshold changes split the reading-covered segment, with the historical rule applied to each piece.
export function calculatePerformance({ readings, requirements, start, end, expectedIntervalSeconds=60, gapTolerance=1.5 }) {
  const startMs=validUtc(start), endMs=validUtc(end);
  if (startMs===null || endMs===null || startMs>=endMs) throw new Error('Invalid reporting window');
  if (endMs-startMs > 93*24*3600_000) throw new Error('Report window exceeds 93 days');
  if (!Number.isFinite(expectedIntervalSeconds) || expectedIntervalSeconds<10 || expectedIntervalSeconds>86400) throw new Error('Invalid sampling interval');
  const expectedMs=expectedIntervalSeconds*1000, maxGapMs=expectedMs*gapTolerance;
  if (!Number.isFinite(maxGapMs) || gapTolerance < 1 || gapTolerance>10) throw new Error('Invalid gap tolerance');
  const rows=(readings||[]).filter(r => validUtc(r.device_ts)!==null && r.value !== null && r.value !== undefined && Number.isFinite(Number(r.value)))
    .map(r => ({...r, ts:validUtc(r.device_ts)})).filter(r=>r.ts>=startMs && r.ts<endMs)
    .sort((a,b)=>a.ts-b.ts);
  const grouped=new Map();
  for(const r of rows) { const key=`${r.device_id||''}:${r.metric}:${r.room_no??1}:${r.sensor_no??1}`; if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(r); }
  const points=[];
  for(const [key,records] of grouped.entries()) {
    const first=records[0], unique=[];
    for(const r of records) if(!unique.length || r.ts !== unique.at(-1).ts)unique.push(r);
    let within=0,outside=0,unclassified=0,weightedValue=0,excursions=0,longest=0,continuousExcursion=0;
    const min=Math.min(...unique.map(r=>Number(r.value))),max=Math.max(...unique.map(r=>Number(r.value)));
    let avg=null;
    const intervals=[];
    for(let i=0;i<unique.length;i++) {
      const row=unique[i], nextTs = unique[i+1]?.ts ?? endMs;
      // The last reading only contributes one expected interval, not an indefinite period.
      const coveredEnd=Math.min(endMs,row.ts+maxGapMs,row.ts+expectedMs,nextTs);
      if(coveredEnd<=row.ts)continue;
      const thresholds=(requirements||[]).filter(r=>r.requirement_type===row.metric && validUtc(r.effective_at)>row.ts && validUtc(r.effective_at)<coveredEnd).map(r=>validUtc(r.effective_at));
      const cuts=[row.ts,...thresholds.sort((a,b)=>a-b),coveredEnd];
      for(let j=0;j<cuts.length-1;j++) {
        const from=cuts[j],to=cuts[j+1];
        const result=metricWithin(row.value,applicableRule(requirements,row.metric,from));
        const span=to-from; weightedValue += Number(row.value)*span; if(result==='within')within+=span; else if(result==='outside')outside+=span;else unclassified+=span;
        intervals.push({from,to,result});
      }
    }
    const totalCovered=within+outside+unclassified;
    avg=totalCovered?weightedValue/totalCovered:null;
    // Count contiguous outside segments as one excursion, resetting across any gap.
    let lastOutsideEnd=null;
    for(const seg of intervals) {
      if(seg.result==='outside') {
        if(lastOutsideEnd!==seg.from){ excursions++; continuousExcursion=0; }
        continuousExcursion+=seg.to-seg.from;
        longest=Math.max(longest,continuousExcursion);
        lastOutsideEnd=seg.to;
      } else {lastOutsideEnd=null;continuousExcursion=0;}
    }
    const total=endMs-startMs;
    points.push({key,device_id:first.device_id,metric:first.metric,room_no:first.room_no??1,sensor_no:first.sensor_no??1,
      units:UNITS[first.metric]||null,reading_count:unique.length,min,max,avg,
      within_ms:within,outside_ms:outside,unclassified_ms:unclassified,missing_ms:Math.max(0,total-totalCovered),
      coverage_pct:100*totalCovered/total,within_observed_pct:totalCovered?100*within/totalCovered:null,
      outside_observed_pct:totalCovered?100*outside/totalCovered:null,excursions,longest_excursion_ms:longest });
  }
  return {window:{start:new Date(startMs).toISOString(),end:new Date(endMs).toISOString()},expected_interval_seconds:expectedIntervalSeconds,gap_tolerance:gapTolerance,
    points, devices:[...new Set(points.map(p=>p.device_id))].length, total_readings:rows.length,unmonitored:!points.length,
    totals:sumTotals(points)};
}
