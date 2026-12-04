import test from 'node:test';
import assert from 'node:assert/strict';
import { projectMonitoringReport } from '../netlify/functions/_compliance/report-data.js';

const actor='00000000-0000-4000-8000-000000000001';
const deviceId='00000000-0000-4000-8000-000000000002';
const projectId='00000000-0000-4000-8000-000000000003';
const begin=new Date('2026-11-01T00:00:00.000Z').getTime();
const rows=[];
let x=0;
for(let minute=0;minute<750;minute++)for(const metric of ['pressure','temperature','humidity']) {
 x++;
 rows.push({id:`00000000-0000-4000-8000-${x.toString(16).padStart(12,'0')}`,
 device_id:deviceId,device_ts:new Date(begin+minute*60_000).toISOString(),received_at:new Date(begin+minute*60_000).toISOString(),
 metric,value:metric==='pressure'?-.02:metric==='temperature'?72:45,room_no:1,sensor_no:1,
 lower_limit:null,upper_limit:null,alarm_state:'ok'});
}
let pageCount=0,cursorCount=0;
const fixtures={
 projects:[{id:projectId,owner_id:actor,company_id:null,project_name:'Test project',project_number:'T-1'}],
 project_asset_assignments:[{id:'00000000-0000-4000-8000-000000000004',project_id:projectId,device_id:deviceId,
 assigned_at:new Date(begin).toISOString(),removed_at:null,device_snapshot:null}],
 project_requirements:[],
 project_compliance_settings:[{project_id:projectId,expected_interval_seconds:60,gap_tolerance_factor:1.5}],
 project_incidents:[], inspections:[],
 devices:[{id:deviceId,serial_number:'1234',nickname:'Lab monitor',model:'PPM4',owner_id:actor}],
 device_readings:rows
};
function queryFor(name){
 const query={name,filters:[],sorting:[],take:null,cursor:null,
 select(){return this;},eq(key,value){this.filters.push(o=>o[key]===value);return this;},
 gte(key,value){this.filters.push(o=>o[key]>=value);return this;},
 lt(key,value){this.filters.push(o=>o[key]<value);return this;},
 lte(key,value){this.filters.push(o=>o[key]<=value);return this;},
 in(key,values){this.filters.push(o=>values.includes(o[key]));return this;},
 order(key){this.sorting.push(key);return this;},
 limit(n){this.take=n;return this;},
 or(expression){this.cursor=expression;cursorCount++;return this;},
 async maybeSingle(){const records=this.get();return {data:records[0]||null,error:null};},
 then(resolve,reject){return Promise.resolve({data:this.get(),error:null}).then(resolve,reject);},
 get(){let found=(fixtures[name]||[]).filter(r=>this.filters.every(f=>f(r)));
 if(this.cursor){
 const m=/^device_ts\.gt\.(.+),and\(device_ts\.eq\.(.+),id\.gt\.([a-f0-9-]{36})\)$/.exec(this.cursor);
 assert.ok(m,'cursor filter has canonical timestamp and UUID');
 const [,afterTs,sameTs,afterId]=m;
 assert.equal(afterTs,sameTs);
 found=found.filter(r=>r.device_ts>afterTs || r.device_ts===sameTs && r.id>afterId);
 }
 for(const key of this.sorting.slice().reverse())found.sort((a,b)=>String(a[key]).localeCompare(String(b[key])));
 if(name==='device_readings'){pageCount++;assert.ok(this.take===1000,'readings use bounded keyset pages');}
 return found.slice(0,this.take??found.length);
 }
 };return query;
}
const db={from:queryFor};

test('long monitoring report pages through all 2250 readings without dropping equal-timestamp sensor values',async()=>{
 const r=await projectMonitoringReport(db,projectId,actor,'2026-11-01T00:00:00.000Z','2026-11-02T00:00:00.000Z');
 assert.equal(r.monitoring.readings,2250);
 assert.equal(r.monitoring.devices.length,1);
 assert.equal(r.monitoring.devices[0].points.length,3);
 assert.deepEqual(r.monitoring.devices[0].points.map(x=>x.reading_count).sort((a,b)=>a-b),[750,750,750]);
 assert.equal(pageCount,3);
 assert.equal(cursorCount,2);
});

test('project outsider receives no reading data',async()=>{
 await assert.rejects(()=>projectMonitoringReport(db,projectId,'00000000-0000-4000-8000-000000000999',
  '2026-11-01T00:00:00.000Z','2026-11-02T00:00:00.000Z'),/not accessible/);
 assert.equal(pageCount,3,'unauthorized request made no additional reading queries');
});
