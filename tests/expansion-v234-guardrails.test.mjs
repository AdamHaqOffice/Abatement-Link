import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(path)=>fs.readFileSync(new URL(`../${path}`,import.meta.url),'utf8');

test('automatic excursion-to-incident workflow is opt-in, scoped and does not resolve incidents automatically',()=>{
 const sql=read('database/abatement-link-v2-34-excursion-incidents.sql').toLowerCase();
 assert.match(sql,/auto_incident_on_excursion boolean not null default false/);
 assert.match(sql,/and co\.enabled and co\.auto_incident_on_excursion/);
 assert.match(sql,/a\.assigned_at<=new\.device_ts/);
 assert.match(sql,/project_excursion_states/);
 assert.match(sql,/for update/);
 assert.match(sql,/condition_cleared_at=new\.device_ts/);
 assert.doesNotMatch(sql,/set status='resolved'/);
});
test('document storage is private, signed and project-access controlled in source',()=>{
 const sql=read('database/abatement-link-v2-33-project-operations.sql');
 const js=read('netlify/functions/project-documents.js');
 assert.match(sql,/VALUES \('abatement-project-documents','abatement-project-documents',false/);
 assert.match(sql,/public\.can_access_project\(project_id\)/);
 assert.match(js,/createSignedUploadUrl/);
 assert.match(js,/createSignedUrl/);
 assert.match(js,/canManage:canRead/);
});
test('original Bridgera firmware login path rewrites are preserved',()=>{
 const n=read('netlify.toml');assert.match(n,/from = "\/qa\/login"/);assert.match(n,/from = "\/prod\/login"/);
});
