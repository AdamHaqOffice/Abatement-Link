import test from 'node:test'; import assert from 'node:assert/strict';
import {calculatePerformance,metricWithin,applicableRule} from '../netlify/functions/_compliance/performance.js';
const start='2026-12-01T00:00:00.000Z',end='2026-12-01T00:05:00.000Z';
const rule={requirement_type:'pressure',lower_limit:-0.05,upper_limit:-0.01,effective_at:'2026-11-01T00:00:00Z'};
function reading(min,value,id='d') {return {device_id:id,metric:'pressure',device_ts:`2026-12-01T00:0${min}:00.000Z`,value,room_no:1,sensor_no:1};}
test('missing data is missing, never within configured limits',()=>{
 const report=calculatePerformance({readings:[reading(0,-0.03),reading(1,-0.02)],requirements:[rule],start,end});
 assert.equal(report.points[0].within_ms,120000);assert.equal(report.points[0].missing_ms,180000);
 assert.equal(report.points[0].coverage_pct,40);
});
test('excursions count only observed out-of-limit intervals',()=>{
 const {points:[p]}=calculatePerformance({readings:[reading(0,-0.03),reading(1,0.03),reading(2,0.04),reading(3,-0.03)],requirements:[rule],start,end});
 assert.equal(p.outside_ms,120000);assert.equal(p.excursions,1);assert.equal(p.longest_excursion_ms,120000);
});
test('historical requirements apply at their effective dates',()=>{
 const newRule={...rule,lower_limit:-0.10,upper_limit:0.10,effective_at:'2026-12-01T00:01:30Z'};
 const {points:[p]}=calculatePerformance({readings:[reading(1,0.03)],requirements:[rule,newRule],start,end});
 assert.equal(p.outside_ms,30000);assert.equal(p.within_ms,30000);
});
test('thresholds are not assumed when missing',()=>{
 const {points:[p]}=calculatePerformance({readings:[reading(0,-0.03)],requirements:[],start,end});
 assert.equal(p.within_ms,0);assert.equal(p.unclassified_ms,60000);
});
test('duplicates at same timestamp are not counted twice',()=>{
 const {points:[p]}=calculatePerformance({readings:[reading(0,-0.03),reading(0,-0.03)],requirements:[rule],start,end});
 assert.equal(p.reading_count,1);assert.equal(p.within_ms,60000);
});
test('readings with no usable value do not manufacture coverage',()=>{
 const r=calculatePerformance({readings:[{...reading(0,1),value:null}],requirements:[rule],start,end});
 assert.equal(r.unmonitored,true);
});
test('edge thresholds and timestamps',()=>{
 assert.equal(metricWithin(-0.01,rule),'within');assert.equal(metricWithin(-0.009,rule),'outside');
 assert.equal(applicableRule([rule],'pressure',Date.parse(start)).requirement_type,'pressure');
 assert.throws(()=>calculatePerformance({readings:[],requirements:[],start:end,end:start}),/Invalid/);
});
test('average is weighted by observed duration instead of sample count',()=>{
 const out=calculatePerformance({start,end,expectedIntervalSeconds:120,
 readings:[reading(0,0),reading(1,10)],requirements:[{...rule,lower_limit:0,upper_limit:20}]});
 const p=out.points[0];
 // 0 for 1 minute; 10 for 2 minutes; remaining 2 minutes missing.
 assert.ok(Math.abs(p.avg-6.666666666666667)<1e-8);
 assert.equal(p.missing_ms,120000);
});
