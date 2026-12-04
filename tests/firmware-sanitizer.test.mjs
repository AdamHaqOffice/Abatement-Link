import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeFirmwareCapture } from '../tools/inspect-firmware-capture.mjs';

test('login capture preserves only safe field-presence information',()=>{
 const raw={request:{method:'POST',url:'https://link.example/api/v1/devices/login?secret=VerySensitive',headers:{Authorization:'Bearer SuperSecret','Content-Type':'application/json; charset=utf-8'},body:{email:'person@example.com',password:'MyLongSecretPassword',only_token:true,unique_id:'serial-should-not-leak'}},response:{status:200,body:{token:'aldv_SUPERSECRET',status:'verified',expires_at:'secret-looking-value'}}};
 const result=summarizeFirmwareCapture(raw);
 const text=JSON.stringify(result);
 for(const secret of ['person@example.com','MyLongSecretPassword','SuperSecret','VerySensitive','serial-should-not-leak','aldv_SUPERSECRET','secret-looking-value'])assert.ok(!text.includes(secret));
 assert.equal(result.request.route,'/api/v1/devices/login');
 assert.equal(result.request.hasAuthorizationHeader,true);
 assert.ok(result.response.recognizedResponseFieldsPresent.includes('token'));
 assert.equal(result.compatibility.startsWith('unconfirmed'),true);
});
test('telemetry metadata distinguishes interval and hardware ALARM without logging readings',()=>{
 const summary=summarizeFirmwareCapture({request:{method:'POST',url:'/.netlify/functions/ingest-device',body:{unique_id:'1234',Count:'3',Event1:'PRESSURE R1 S1 INTERVAL -0.003inWC',Event2:'PRESSURE R1 S1 HIGH ALARM 0.012inWC',Event3:'TEMP R1 S2 INTERVAL 25C'}},response:{statusCode:202}});
 assert.deepEqual(summary.request.eventCounts,{declaredCount:3,interval:2,alarm:1,other:0});
 assert.ok(!JSON.stringify(summary).includes('0.012'));
 assert.equal(summary.response.statusCode,202);
});
test('unknown path does not echo URL or tokens',()=>{
 const data=summarizeFirmwareCapture({request:{url:'https://example.com/private/abcdef?token=secret'}});
 assert.equal(data.request.route,'unrecognized-path');
 assert.ok(!JSON.stringify(data).includes('abcdef'));
});
test('malformed capture still produces safe summary',()=>{
 const result=summarizeFirmwareCapture({request:{body:'{not json',headers:{Authorization:'SUPERSECRET'}},response:{status:'NaN'}});
 assert.equal(result.response.statusCode,null);
 assert.deepEqual(result.request.loginFieldsPresent,[]);
 assert.ok(!JSON.stringify(result).includes('SUPERSECRET'));
});
