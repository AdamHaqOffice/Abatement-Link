// Read-only source preflight. This is NOT a substitute for a Vite build or Supabase migrations.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const problems=[];const notes=[];
const requiredMigrations=[28,29,30,31,32,33,34,35];
const patches={28:'abatement-link-v2-28-alarm-escalation-patch.sql',
29:'abatement-link-v2-29-erp-integrations.sql',30:'abatement-link-v2-30-device-auth.sql',
31:'abatement-link-v2-31-physical-login.sql',32:'abatement-link-v2-32-expansion-foundation.sql',
33:'abatement-link-v2-33-project-operations.sql',34:'abatement-link-v2-34-excursion-incidents.sql',
35:'abatement-link-v2-35-release-hardening.sql'};
for(const n of requiredMigrations)if(!fs.existsSync(path.join(root,'database',patches[n])))problems.push(`Missing v2.${n} database migration`);
// v2.36 is additive; never remove source, device-auth, or historical migrations.
for(const file of ['src/components/DeviceConnectionReadiness.jsx', 'src/components/DeviceConnectionReadiness.css', 'src/lib/deviceConnectionReadiness.mjs', 'tools/inspect-firmware-capture.mjs'])
 if(!fs.existsSync(path.join(root,file)))problems.push(`Missing v2.36 firmware-readiness module: ${file}`);

// Combined P1+P2 release must carry both staged migrations and authorization helpers.
for(const file of [
 'database/abatement-link-v2-37-p1-safety.sql',
 'database/abatement-link-v2-37-p2-subscriptions.sql',
 'src/lib/deviceHealth.mjs',
 'netlify/functions/_p2/projectSubscriptions.mjs',
 'docs/RELEASE-V2-37-P1-P2-COMBINED-LOCAL.md'
]) if(!fs.existsSync(path.join(root,file))) problems.push(`Missing v2.37 P1+P2 release file: ${file}`);
// P3 unifies the demo, reporting and integration test journeys.
for(const file of [
 'src/lib/demoWorkspace.mjs','src/DemoWorkspace.jsx',
 'src/lib/integrationTestBench.mjs','src/ReportWorkbench.jsx',
 'netlify/functions/integration-test-echo.js','tests/p3-ecosystem.test.mjs',
 'docs/RELEASE-V2-37-P1-P2-P3-LOCAL.md'
]) if(!fs.existsSync(path.join(root,file))) problems.push(`Missing v2.37 P3 release file: ${file}`);
const config=fs.readFileSync(path.join(root,'netlify.toml'),'utf8');
for(const route of ['/qa/login','/prod/login','/api/v1/devices/login'])if(!config.includes(`from = "${route}"`))problems.push(`Firmware route missing: ${route}`);
for(const fn of ['ingest-device','device-login','compliance-report','compliance-report-scheduler','alarm-escalation-scheduler','erp-manage','erp-pull'])
 if(!fs.existsSync(path.join(root,'netlify/functions',fn+'.js')))problems.push(`Missing backend function: ${fn}`);
const deps=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).dependencies;
for(const [name,version] of Object.entries(deps))if(!version||version==='latest'||version==='*')problems.push(`Unbounded dependency: ${name}`);
function eachFile(directory){return fs.readdirSync(directory,{withFileTypes:true}).flatMap(d=>d.isDirectory()?eachFile(path.join(directory,d.name)):[path.join(directory,d.name)]);}
for(const file of eachFile(path.join(root,'netlify')).concat(eachFile(path.join(root,'scripts'))).filter(f=>/\.(js|mjs)$/.test(f))){
 const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
 if(result.status!==0)problems.push(`Invalid JavaScript syntax: ${path.relative(root,file)}`);
 const source=fs.readFileSync(file,'utf8');
 for(const m of source.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)){
  const resolved=path.resolve(path.dirname(file),m[1]);if(!fs.existsSync(resolved)&&!fs.existsSync(resolved+'.js')&&!fs.existsSync(resolved+'.mjs'))
   problems.push(`Missing import in ${path.relative(root,file)}: ${m[1]}`);
 }
}
const patch=fs.readFileSync(path.join(root,'database',patches[35]),'utf8');
if(!patch.includes('DROP POLICY IF EXISTS')||!patch.includes('floorplans_private_create'))problems.push('Map access reset is missing.');
const envNames=['VITE_SUPABASE_URL','VITE_SUPABASE_ANON_KEY','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_ANON_KEY','DEVICE_LOGIN_RATE_KEY','INTEGRATION_ENCRYPTION_KEY'];
if(process.argv.includes('--runtime')){
 for(const name of envNames)if(!process.env[name]||/^YOUR_|PLACEHOLDER/i.test(process.env[name]))problems.push(`Missing runtime variable: ${name}`);
 for(const name of ['DEVICE_LOGIN_RATE_KEY','INTEGRATION_ENCRYPTION_KEY'])
  if(process.env[name]&&!/^[0-9a-f]{64}$/i.test(process.env[name]))problems.push(`${name} must contain 64 hex characters`);
}
notes.push('This check does not compile React, connect to Supabase, or simulate a physical PPM4.');
notes.push('The scheduled email worker is disabled until explicit deployment verification.');
console.log(`Abatement Link v2.37 P1+P2+P3 preflight: ${problems.length?'FAILED':'PASS'} (${problems.length} source issues)`);
for(const msg of problems)console.error(`ERROR: ${msg}`);
for(const msg of notes)console.log(`NOTE: ${msg}`);
process.exitCode=problems.length?1:0;
