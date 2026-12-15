import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEMO_LOCATIONS, DEMO_PROJECTS, demoLocation, demoReportRows } from '../src/lib/demoWorkspace.mjs';
import { inspectIntegrationJson } from '../src/lib/integrationTestBench.mjs';

const read = path=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const app=read('src/App.jsx'),demo=read('src/DemoWorkspace.jsx'),reports=read('src/ReportWorkbench.jsx'),integrations=read('src/IntegrationsPage.jsx');
const workspace=read('src/ExpansionPages.jsx'),reportApi=read('netlify/functions/compliance-report.js');

test('five distinct fictional locations and five valid projects with stable links',()=>{
  assert.equal(DEMO_LOCATIONS.length,5);assert.equal(DEMO_PROJECTS.length,5);
  assert.equal(new Set(DEMO_LOCATIONS.map(l=>l.id)).size,5);
  assert.equal(new Set(DEMO_PROJECTS.map(p=>p.id)).size,5);
  assert.equal(new Set(DEMO_PROJECTS.map(p=>p.location_id)).size,5);
  assert.equal(DEMO_PROJECTS.reduce((n,p)=>n+p.devices,0),12);
  for(const p of DEMO_PROJECTS){
    assert.ok(p.id.startsWith('demo-'));assert.ok(p.number.startsWith('DEMO-'));
    assert.ok(demoLocation(p));assert.ok(p.coverage>=0&&p.coverage<=100);
    assert.ok(p.completedInspections<=p.inspections);
    assert.match(demoReportRows(p).at(-1).join(' '),/Fictional demonstration only/);
  }
});
test('demo workspace never calls device ingest, Supabase, or a report generation endpoint',()=>{
  assert.doesNotMatch(demo,/supabase\.|fetch\(|device_readings|\.netlify\/functions/);
  assert.match(demo,/not connected to a device or database/);
  assert.match(demo,/Nothing here is saved to your account/);
  assert.match(demo,/Download clearly marked DEMO CSV/);
  assert.match(app,/<Route path="\/demo"/);
  assert.match(app,/to="\/demo">Explore demo projects/);
});
test('demo reports label zero readings as no data, not compliance',()=>{
  const p=DEMO_PROJECTS.find(p=>p.readings===0);
  assert.ok(p);
  assert.match(demo,/coverage is unknown, not compliant or healthy/);
  assert.match(demo,/does not make any regulatory-compliance claim/);
});
test('schema inspector rejects invalid JSON, inappropriate firmware format, and oversized payloads',()=>{
  assert.equal(inspectIntegrationJson('no').status,400);
  assert.equal(inspectIntegrationJson('[]').status,400);
  assert.equal(inspectIntegrationJson(JSON.stringify({schema_version:'1.0',auth:true})).status,422);
  assert.equal(inspectIntegrationJson(JSON.stringify({schema_version:'1.0',devices:Array(101).fill({device_id:'x'})})).status,413);
  assert.equal(inspectIntegrationJson(JSON.stringify({schema_version:'2.0',devices:[]})).status,422);
  assert.equal(inspectIntegrationJson(JSON.stringify({schema_version:'1.0',devices:[{name:'unidentified'}]})).status,422);
  assert.equal(inspectIntegrationJson(JSON.stringify({schema_version:'1.0',devices:[{device_id:'demo-1'}],simulated:true})).ok,true);
});
test('Test Bench reuses authorized integration endpoints, preserves explicit send consent, and records feedback',()=>{
  for(const action of ['preview','test_connection','test_data','logs'])assert.match(integrations,new RegExp(`['"]${action}['"]`));
  assert.match(integrations,/window\.confirm\(`This will send an HTTP request/);
  assert.match(integrations,/call\(action,\{id:benchIntegration\.id\}\)/);
  assert.match(integrations,/HTTP 2xx means the receiver accepted the request/);
  assert.match(integrations,/setBenchHistory\(logs\.activity\|\|\[\]\)/);
  assert.match(integrations,/Inspect the receiving payload/);
  assert.match(integrations,/The text stays in this browser/);
  assert.match(integrations,/Ingest remains reserved for authenticated PPM4\/RPM telemetry/);
  assert.doesNotMatch(integrations,/fetch\(['"]\/\.netlify\/functions\/ingest-device/);
});
test('Integrations has one testing entrypoint rather than duplicate test buttons on details and list',()=>{
  assert.match(integrations,/function openBench\(item\)/);
  assert.match(integrations,/Open Test Bench/);
  assert.match(integrations,/Test Bench/);
  const details=integrations.slice(integrations.indexOf("{selected&&<Card"),integrations.indexOf("{form&&<Card"));
  assert.doesNotMatch(details,/>Send simulated test</);
  assert.doesNotMatch(details,/>Test connection</);
});
test('Reports is visible in navigation and uses the same workbench inside the project hub',()=>{
  assert.match(app,/<NavLink to="\/reports">Reports<\/NavLink>/);
  assert.match(app,/<Route path="\/reports"/);
  assert.match(workspace,/<ReportWorkbench session=\{session\} project=\{project\} onGenerated=\{load\}/);
  assert.match(reports,/export function ReportsIndex/);
  assert.match(reports,/key=\{chosen\.id\}/);
  assert.match(reports,/to=\{`\/projects\/\$\{chosen\.id\}\?tab=reports`\}/);
});
test('Report UI validates time ranges, uses actual server data, and shows gaps and missing data',()=>{
  assert.match(reports,/Reports are limited to 31 days/);
  assert.match(reports,/Reports cannot include future times/);
  assert.match(reports,/start time before the end/);
  assert.match(reports,/fetch\('\/.netlify\/functions\/compliance-report'/);
  assert.match(reports,/authorization:`Bearer \$\{session\.access_token\}`/);
  assert.match(reports,/monitoring\?\.devices/);
  assert.match(reports,/Missing data is never treated as within limits/);
  assert.match(reports,/coverage_pct/);
  assert.match(reports,/Outside configured limit/);
  assert.match(reports,/Download PDF/);
  assert.match(reports,/Download CSV/);
});
test('Report scheduling cannot be enabled unless the authenticated server reports configured delivery',()=>{
  assert.match(reportApi,/if\(!\['POST','GET'\]\.includes\(event\.httpMethod\)\)/);
  assert.match(reportApi,/authenticated\(event,db\)/);
  assert.match(reportApi,/REPORT_SCHEDULER_ENABLED/);
  assert.match(reportApi,/REPORT_EMAIL_DRY_RUN/);
  assert.match(reportApi,/SENDGRID_API_KEY/);
  assert.match(reportApi,/REPORT_FROM_EMAIL/);
  assert.match(workspace,/!s\.active&&!reportDeliveryConfigured/);
  assert.match(workspace,/staging delivery is still required/);
});
test('Single-release planning retains prior P1 and P2 migrations unchanged',()=>{
  const note=read('docs/RELEASE-V2-37-P1-P2-COMBINED-LOCAL.md');
  assert.match(note,/abatement-link-v2-37-p1-safety.sql/);
  assert.match(note,/abatement-link-v2-37-p2-subscriptions.sql/);
  assert.match(app,/function NotificationsCenterPage/);
  assert.match(app,/function DevicesPage/);
  assert.match(app,/function ProjectHubPage/);
});

test('loopback receiver is authenticated, project-scoped, no-storage and never routes to hardware ingestion',()=>{
  const echo=read('netlify/functions/integration-test-echo.js');
  assert.match(echo,/authenticated\(event,db\)/);
  assert.match(echo,/canManage\(db,payload.project_id,user.id\)/);
  assert.match(echo,/MAX_BODY_BYTES=32_768/);
  assert.match(echo,/payload.simulated!==true/);
  assert.match(echo,/d.device_id.startsWith\('SIMULATED-'\)/);
  assert.match(echo,/stored:false,ingested:false,notification_triggered:false/);
  assert.doesNotMatch(echo,/\.from\('device_readings'\)|\.from\('alarm_events'\)|fetch\(/);
  assert.match(integrations,/async function benchLoopback/);
  assert.match(integrations,/integration-test-echo/);
  assert.match(integrations,/Send loopback test/);
  assert.match(integrations,/No monitoring data was stored|Stored: no/);
});
