import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerformanceStream} from '../netlify/functions/_compliance/stream-performance.js';
import {calculatePerformance} from '../netlify/functions/_compliance/performance.js';
import {zipFiles,crc32} from '../netlify/functions/_compliance/zip.js';
import fs from 'node:fs';
import path from 'node:path';

const baseline={start:'2026-10-01T00:00:00Z',end:'2026-10-01T02:00:00Z',expectedIntervalSeconds:60,gapTolerance:1.5,
 requirements:[{requirement_type:'pressure',lower_limit:-0.06,upper_limit:-0.02,effective_at:'2026-09-01T00:00:00Z'},
 {requirement_type:'pressure',lower_limit:-0.07,upper_limit:-0.03,effective_at:'2026-10-01T00:45:30Z'}]};
function createRows(){
 const rows=[];for(let i=0;i<120;i++){
  if([3,5,12,19,45,46,80].includes(i))continue;
  const at=new Date(Date.parse(baseline.start)+i*60_000).toISOString();
  for(const sensor of [1,2])rows.push({device_id:'d-1',metric:'pressure',room_no:1,sensor_no:sensor,value:((i+sensor)%7===0?-0.08:-0.04),device_ts:at});
 }return rows.sort((a,b)=>Date.parse(a.device_ts)-Date.parse(b.device_ts));
}
test('incremental calculations equal original across gaps, threshold changes and multiple sensors',()=>{
 const rows=createRows(),reference=calculatePerformance({...baseline,readings:rows});
 const s=createPerformanceStream(baseline);for(const r of rows)s.consume(r);
 const got=s.result();assert.equal(got.total_readings,reference.total_readings);
 assert.deepEqual(got.points,reference.points);
 assert.deepEqual(got.totals,reference.totals);
});
test('stream does not confuse no data with good data',()=>{
 const s=createPerformanceStream(baseline);const result=s.result();assert.equal(result.unmonitored,true);assert.equal(result.points.length,0);
});
test('duplicate sensor timestamps do not inflate point sample count',()=>{
 const s=createPerformanceStream(baseline);const r=createRows()[0];s.consume(r);s.consume(r);assert.equal(s.result().points[0].reading_count,1);
});
test('zip writer uses recognized ZIP signatures and a checksum',()=>{
 const z=zipFiles([{name:'project-records.json',data:'{"ok":true}'},{name:'documents/test.txt',data:'hello'}]);
 assert.equal(z.readUInt32LE(0),0x04034b50);assert.equal(z.readUInt32LE(z.length-22),0x06054b50);
 assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
 fs.writeFileSync('/tmp/abatement-zip-smoke.zip',z);
});
test('rejects parent traversal and oversized package',()=>{
 assert.throws(()=>zipFiles([{name:'../outside',data:'x'}]),/Unsafe/);
 assert.throws(()=>zipFiles([{name:'safe.txt',data:'0123456789'}],{maxBytes:2}),/exceeds/);
});

test('stream handles 180,000 real-shaped observations without retaining the input dataset',()=>{
 const start=Date.parse('2026-10-01T00:00:00Z');
 const stream=createPerformanceStream({requirements:[{requirement_type:'pressure',lower_limit:-0.06,upper_limit:-0.01,effective_at:'2026-09-01T00:00:00Z'}],
  start:new Date(start).toISOString(),end:new Date(start+86400_000).toISOString(),expectedIntervalSeconds:60,gapTolerance:1.5});
 let count=0;
 for(let m=0;m<1440;m++){
  const at=new Date(start+m*60_000).toISOString();
  for(let d=0;d<25;d++)for(const metric of ['pressure','temperature','humidity','particles','ach']){
   stream.consume({device_id:`device-${d}`,metric,room_no:1,sensor_no:1,value:metric==='pressure'?-0.04:42,device_ts:at});count++;
  }
 }
 const result=stream.result();assert.equal(count,180_000);assert.equal(result.total_readings,count);
 assert.equal(result.points.length,125);assert.equal(result.points[0].coverage_pct,100);
});
