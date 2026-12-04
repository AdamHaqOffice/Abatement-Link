import test from 'node:test';
import assert from 'node:assert/strict';
import { selection, scopeDevices, nextSync } from '../netlify/functions/_erp/rules.js';
import { validateDestination, publicIp, seal, unseal, newToken, digest } from '../netlify/functions/_erp/security.js';

const ids=[{id:'aaa'},{id:'bbb'},{id:'ccc'}];
test('one device cannot escape its assigned project scope',()=>{
  assert.deepEqual(scopeDevices({device_scope:'one',device_id:'bbb'},ids),[ids[1]]);
  assert.deepEqual(scopeDevices({device_scope:'one',device_id:'outside'},ids),[]);
});
test('all scope follows current assignments dynamically',()=>{
  const integration={device_scope:'all'};
  assert.equal(scopeDevices(integration,ids).length,3);
  assert.deepEqual(scopeDevices(integration,[ids[0],ids[2]]),[ids[0],ids[2]]);
  assert.deepEqual(scopeDevices(integration,[...ids,{id:'ddd'}]).map(x=>x.id),['aaa','bbb','ccc','ddd']);
});
test('only supported categories can be selected',()=>{
  assert.deepEqual(selection(['pressure','pressure','private_data','active_alarms']),['pressure','active_alarms']);
  assert.throws(()=>selection(['private_data']),/Choose at least one/);
});
test('schedule honors manual, 15m, hourly and daily',()=>{
  const t=new Date('2026-10-16T00:00:00Z');
  assert.equal(nextSync('manual',t),null);
  assert.equal(nextSync('m15',t),'2026-10-16T00:15:00.000Z');
  assert.equal(nextSync('hourly',t),'2026-10-16T01:00:00.000Z');
  assert.equal(nextSync('daily',t),'2026-10-17T00:00:00.000Z');
});
test('reject internal URLs, bad ports, and redirects / raw IP targets',()=>{
  for(const url of ['http://webhook.site/test','https://127.0.0.1/','https://localhost/','https://api.internal/','https://metadata.google.internal/','https://example.com:8443/','https://user:pass@example.com/']) assert.throws(()=>validateDestination(url));
  assert.equal(validateDestination('https://webhook.site/abc').hostname,'webhook.site');
  assert.equal(publicIp('169.254.169.254'),false);
  assert.equal(publicIp('10.0.0.1'),false);
  assert.equal(publicIp('192.168.1.4'),false);
  assert.equal(publicIp('8.8.8.8'),true);
});
test('read-only integration credentials use unpredictable token hashes',()=>{
  const a=newToken(), b=newToken();
  assert.notEqual(a,b);
  assert.match(a,/^abl_/);
  assert.notEqual(digest(a),a);
  assert.notEqual(digest(a),digest(b));
});
test('AES-256-GCM protects outbound authentication credentials and detects alteration',()=>{
  process.env.INTEGRATION_ENCRYPTION_KEY='11'.repeat(32);
  const cipher=seal({type:'bearer',secret:'top-secret'});
  assert.ok(!cipher.includes('top-secret'));
  assert.deepEqual(unseal(cipher),{type:'bearer',secret:'top-secret'});
  const changed=Buffer.from(cipher,'base64');changed[changed.length-1]^=1;
  assert.throws(()=>unseal(changed.toString('base64')));
});
import { managerAccess, readerAccess, usableKey, nextRetry, csvCell } from '../netlify/functions/_erp/rules.js';
test('company viewers may read project but cannot manage integrations',()=>{
 const p={owner_id:'user-1',company_id:'co-1'};
 const viewer={role:'viewer',accepted_at:'2026-10-01T00:00:00Z'};
 const admin={role:'admin',accepted_at:'2026-10-01T00:00:00Z'};
 assert.equal(managerAccess(p,'user-1'),true);
 assert.equal(managerAccess(p,'user-2',viewer),false);
 assert.equal(readerAccess(p,'user-2',viewer),true);
 assert.equal(managerAccess(p,'user-2',admin),true);
 assert.equal(managerAccess(p,'intruder',null),false);
 assert.equal(readerAccess(p,'intruder',null),false);
 assert.equal(managerAccess(p,'invited',{role:'admin',accepted_at:null}),false);
});
test('revoked, expired or paused pull credentials cannot retrieve data',()=>{
 const now=new Date('2026-10-16T10:00:00Z');
 const good={id:'id',expires_at:'2026-10-20T00:00:00Z',revoked_at:null};
 const cfg={method:'pull',status:'active'};
 assert.equal(usableKey(good,cfg,now),true);
 assert.equal(usableKey({...good,revoked_at:'2026-10-15'},cfg,now),false);
 assert.equal(usableKey({...good,expires_at:'2026-10-14'},cfg,now),false);
 assert.equal(usableKey(good,{...cfg,status:'paused'},now),false);
 assert.equal(usableKey(good,{...cfg,method:'push'},now),false);
});
test('bounded retries use exponential delay',()=>{
 const t=new Date('2026-10-16T10:00:00Z');
 assert.equal(nextRetry(1,t),'2026-10-16T10:01:00.000Z');
 assert.equal(nextRetry(2,t),'2026-10-16T10:02:00.000Z');
 assert.equal(nextRetry(3,t),'2026-10-16T10:04:00.000Z');
 assert.equal(nextRetry(4,t),null);
});
test('CSV export escapes formulas and delimiters',()=>{
 assert.equal(csvCell('=CMD()'),'"\'=CMD()"');
 assert.equal(csvCell('a,"b"'),'"a,""b"""');
 assert.equal(csvCell(null),'""');
 assert.equal(csvCell('-0.012'),'"-0.012"');
});
