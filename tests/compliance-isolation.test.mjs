import test from 'node:test';import assert from 'node:assert/strict';
import {authorizedAssignment,monitoringCsv} from '../netlify/functions/_compliance/report-rules.js';
test('personally-owned project cannot reveal unrelated device history',()=>{
 assert.equal(authorizedAssignment({owner_id:'owner',company_id:null},{owner_id:'someone-else'},null,null),false);
 assert.equal(authorizedAssignment({owner_id:'owner',company_id:null},{owner_id:'owner'},null,null),true);
});
test('company project requires current company link or verified historical assignment snapshot',()=>{
 const p={company_id:'companyA',owner_id:'a'},d={owner_id:'z'};
 assert.equal(authorizedAssignment(p,d,null,null),false);
 assert.equal(authorizedAssignment(p,d,null,{authorization_verified:false,authorized_company_id:'companyA'}),false);
 assert.equal(authorizedAssignment(p,d,null,{authorization_verified:true,authorized_company_id:'companyB'}),false);
 assert.equal(authorizedAssignment(p,d,null,{authorization_verified:true,authorized_company_id:'companyA'}),true);
 assert.equal(authorizedAssignment(p,d,{id:'company-device-link'},null),true);
});
test('CSV sanitizes untrusted labels and includes unknown/no-data equipment',()=>{
 const result=monitoringCsv({project:{id:'p'},monitoring:{devices:[{assignment_id:'a',device_id:'d',serial_number:'X',device_name:'=CMD()',points:[]}]}});
 const lines=result.split('\r\n');assert.equal(lines.length,2);assert.match(lines[1],/"'=CMD\(\)"/);
 assert.equal(lines[0].split(',').length,lines[1].split(',').length);
});
