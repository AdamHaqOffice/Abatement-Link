import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deviceHealth, expectedIntervalForDevice } from '../src/lib/deviceHealth.mjs';
import { authorizedProjectPreferences } from '../netlify/functions/_p2/projectSubscriptions.mjs';

const text = file => fs.readFileSync(new URL(`../${file}`, import.meta.url),'utf8');
const app = text('src/App.jsx');
const workspace = text('src/ExpansionPages.jsx');
const sql = text('database/abatement-link-v2-37-p2-subscriptions.sql');
const ingest = text('netlify/functions/ingest-device.js');

test('device health never calls missing data good and separates verification, stale and offline', () => {
 const now=Date.parse('2026-12-08T15:00:00Z');
 const verified='2026-12-01T15:00:00Z';
 assert.equal(deviceHealth({verified_at:null}).state,'not_verified');
 assert.equal(deviceHealth({verified_at:verified,last_seen_at:null}).state,'never_connected');
 assert.equal(deviceHealth({verified_at:verified,last_seen_at:new Date(now-60000).toISOString()},60,now).state,'connected');
 assert.equal(deviceHealth({verified_at:verified,last_seen_at:new Date(now-600000).toISOString()},60,now).state,'stale');
 assert.equal(deviceHealth({verified_at:verified,last_seen_at:new Date(now-3600000).toISOString()},60,now).state,'disconnected');
 assert.equal(deviceHealth({verified_at:verified,last_seen_at:'not a timestamp'},60,now).state,'unknown');
 assert.equal(deviceHealth({retired_at:verified,verified_at:verified}).state,'retired');
 assert.equal(expectedIntervalForDevice('dev1',[{device_id:'dev1',project_id:'p1',removed_at:null}],
  [{project_id:'p1',enabled:true,expected_interval_seconds:120}]),120);
 assert.equal(expectedIntervalForDevice('dev1',[{device_id:'dev1',project_id:'p1',removed_at:verified}],
  [{project_id:'p1',enabled:true,expected_interval_seconds:120}]),60);
});

test('project alert permissions exclude removed grants and unaccepted members', () => {
 const projects=[{id:'p1',owner_id:'owner',company_id:'c1',status:'active'}];
 const subscriptions=['owner','inspector','staff','removed','pending','outsider'].map(user_id=>({user_id,project_id:'p1',push_high:true}));
 const grants=[{project_id:'p1',user_id:'inspector',active:true},{project_id:'p1',user_id:'removed',active:false}];
 const members=[{company_id:'c1',user_id:'staff',accepted_at:'2026-12-01'},{company_id:'c1',user_id:'pending',accepted_at:null}];
 const prefs=authorizedProjectPreferences({projects,subscriptions,grants,members});
 assert.deepEqual([...prefs.keys()],['owner','inspector','staff']);
 assert.equal(prefs.get('inspector').push_high,true);
 assert.equal(prefs.has('removed'),false);
});

test('notifications aggregate authorized overlapping projects into one recipient', () => {
 const projects=[{id:'p1',owner_id:'owner',status:'active'},{id:'p2',owner_id:'owner',status:'active'},
 {id:'p3',owner_id:'owner',status:'archived'}];
 const prefs=authorizedProjectPreferences({projects,subscriptions:[
   {user_id:'owner',project_id:'p1',push_high:true,email_high:false},
   {user_id:'owner',project_id:'p2',push_low:true,email_high:true},
   {user_id:'owner',project_id:'p3',push_ok:true},
 ]});
 assert.equal(prefs.size,1);
 assert.deepEqual(prefs.get('owner'),{push_high:true,push_low:true,push_ok:false,email_high:true,email_low:false,email_ok:false});
});

test('project-subscription schema is own-user RLS and includes project access check',()=>{
 assert.match(sql,/CREATE TABLE IF NOT EXISTS public\.project_notification_subscriptions/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/user_id=auth\.uid\(\) AND public\.can_access_project\(project_id\)/);
 assert.match(sql,/UNIQUE\(project_id,user_id\)/);
 assert.doesNotMatch(sql,/USING\s*\(\s*true\s*\)/i);
});

test('device ingestion checks current project assignment and membership rather than granting device history',()=>{
 assert.match(ingest,/\.eq\('device_id', deviceId\)\.is\('removed_at', null\)/);
 assert.match(ingest,/authorizedProjectPreferences/);
 assert.match(ingest,/for \(const id of projectPrefs\.keys\(\)\) eligible\.add\(id\)/);
 assert.match(ingest,/previousUsers\.filter\(\(id\) => eligible\.has\(id\)\)/);
 assert.match(ingest,/if \(contact\.user_id && !eligible\.has\(contact\.user_id\)\) continue/);
});

test('new-user journeys include recovery, optional project setup, central notifications and detailed settings tools',()=>{
 assert.match(app,/resetPasswordForEmail/);
 assert.match(app,/auth\.updateUser\(\{password\}\)/);
 assert.match(app,/path="\/recover"/);
 assert.match(app,/data\.devices\.length === 0 && !data\.loading/);
 assert.match(app,/You don't need a company, location or project to monitor a single device/);
 assert.match(app,/PROJECT_HUB_TABS/);
 assert.match(app,/function ProjectHubPage/);
 assert.match(app,/function LegacyProjectWorkspaceRedirect/);
 assert.match(app,/function NotificationsCenterPage/);
 assert.match(app,/saveProjectPreference/);
 assert.match(app,/function EscalationPanel/);
 assert.match(app,/Restore missing levels/);
 assert.match(app,/Existing organization user \(optional\)/);
 assert.match(app,/className="settings-tool-grid"/);
 assert.match(workspace,/activeTab=null,onTabChange=null/);
});

test('project-map workflow cannot silently create a personal map in project context', () => {
 assert.match(app, /selectedProjectId \? \{company_id:null, project_id:selectedProjectId\}/);
 assert.match(app, /selectedProjectId \? <p className="muted small-note">This map belongs to the current project/);
 assert.match(app, /plan\.project_id !== selectedProjectId/);
 assert.match(app, /selectedProjectId \? <strong className="map-fixed-scope">/);
 assert.match(app, /For an independent map, use Devices → Map/);
});

test('main navigation follows customer tasks rather than schema entities', () => {
 const shell = app.slice(app.indexOf('function AppShell'),app.indexOf('function ConfigMissing'));
 for (const url of ['/devices','/projects','/reports','/escalation','/settings']) {
   assert.ok(shell.includes(`to="${url}"`),`Missing visible customer workflow ${url}`);
 }
 for (const url of ['/companies','/facilities','/ingest']) {
   assert.ok(!shell.includes(`to="${url}"`),`Technical settings ${url} should not be on primary nav`);
 }
 assert.match(app,/Additional workspaces/);
});
