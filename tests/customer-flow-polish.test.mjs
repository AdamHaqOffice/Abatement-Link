import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = relative => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');
const locations = read('src/ExpansionPages.jsx');
const css = read('src/styles.css');
const pkg = JSON.parse(read('package.json'));
const section = (from, until) => app.slice(app.indexOf(from), app.indexOf(until, app.indexOf(from)));

test('signup speaks to a new customer and registration CTA opens the form', () => {
  const signup = section('function AuthPage', 'function PasswordRecoveryPage');
  assert.match(signup, /Create your account/);
  assert.match(signup, /register and monitor your devices/);
  assert.doesNotMatch(signup, /No SSO, no Google login/);
  assert.match(signup, /minLength=\{mode === 'signup' \? 8 : undefined\}/);
  assert.match(app, /to="\/devices\?add=1">Register a monitor/);
  assert.match(app, /defaultOpen=\{searchParams\.get\('add'\) === '1'\}/);
});

test('loading, failed queries, and concurrent refreshes cannot masquerade as an empty workspace', () => {
  assert.match(app, /session && data\.loading\) return <AppShell/);
  assert.match(app, /Some information couldn't be loaded/);
  assert.match(app, /data\.refresh\?\.\(\)/);
  assert.match(app, /data\.devices\.length === 0 && !data\.loading && !data\.errors\?\.length/);
  assert.match(app, /requestSequenceRef\.current/);
  assert.match(app, /requestNumber !== requestSequenceRef\.current/);
  assert.match(app, /notifications\.error, logs\.error/);
});

test('dashboard is an attention overview, not a duplicate Devices grid', () => {
  const dashboard = section('function DashboardPage', 'function DeviceCard');
  assert.match(dashboard, /Devices that need attention/);
  assert.match(dashboard, /attentionDevices\.slice\(0,8\)/);
  assert.match(dashboard, /View all devices/);
  assert.match(dashboard, /'not_verified', 'stale', 'disconnected', 'never_connected'/);
  assert.doesNotMatch(dashboard, /className="device-grid"/);
  assert.doesNotMatch(dashboard, /no page limit/);
});

test('Devices retains grid, technical list and map with intuitive empty/filter actions', () => {
  const devices = section('function DevicesPage', 'async function deviceKeyRequest');
  for (const view of ['list', 'grid', 'map']) assert.match(devices, new RegExp(`'${view}'`));
  assert.match(devices, /Project\s*<select value=\{projectFilter\}/);
  assert.match(devices, /Clear filters/);
  assert.match(devices, /onClick=\{\(\) => selectDeviceRow\(device\)\}/);
  assert.match(css, /device-card\.device-card-alarming/);
});

test('Notifications has one settings path while old links redirect instead of presenting a duplicate page', () => {
  assert.match(app, /function DeviceAlertPreferences/);
  assert.match(app, /function NotificationsCenterPage/);
  assert.match(app, /function LegacyDeviceAlertsRedirect/);
  assert.match(app, /to=\{`\/escalation\?device=\$\{encodeURIComponent\(device\.id\)\}`\}/);
  assert.match(app, /<DeviceAlertPreferences key=\{focusedDeviceId\}/);
  assert.doesNotMatch(app, /function NotificationsPage\(/);
  assert.match(app, /Check delivery setup above/);
  assert.match(app, /setDirty\(true\)/);
});

test('project setup supports a quick one-off location and reusable saved locations', () => {
  const projects = section('function ProjectsPage', 'function ProjectPage');
  assert.match(projects, /Or enter a location name \(optional\)/);
  assert.match(projects, /form\.facility\.trim\(\)/);
  assert.match(projects, /locations\.find\(loc => loc\.id === form\.facility_id\)/);
  assert.match(locations, /Save location/);
  assert.match(locations, /setFacilityId\(saved\.id\)/);
  assert.match(locations, /Manage saved locations and buildings/);
});

test('Project Hub exposes common work first and groups advanced work without removing tabs', () => {
  assert.match(app, /const PROJECT_PRIMARY_TABS/);
  assert.match(app, /const PROJECT_EXTRA_TABS/);
  assert.match(app, /const PROJECT_HUB_TABS = \[\.\.\.PROJECT_PRIMARY_TABS,\.\.\.PROJECT_EXTRA_TABS\]/);
  assert.match(app, /<details className="project-hub-more"/);
  assert.match(app, /<summary>\{PROJECT_EXTRA_TABS\.some/);
  assert.match(app, /'closeout','Closeout'/);
  assert.match(css, /\.project-hub-more-list/);
});

test('Organizations have a useful post-create next step and do not offer retired monitors', () => {
  assert.match(app, /setInvite\(previous => \(\{\.\.\.previous,companyId:company\.id\}\)\)/);
  assert.match(app, /setDeviceLink\(previous => \(\{\.\.\.previous,companyId:company\.id\}\)\)/);
  assert.match(app, /d\.owner_id === session\.user\.id && !d\.retired_at/);
  assert.match(app, /Manage your team and shared devices/);
});

test('normal Settings is for customers; deployment and destructive browser actions require disclosure', () => {
  const settings = section('function SettingsPage', 'export default function App');
  assert.match(settings, /<details className="panel settings-administration">/);
  assert.match(settings, /Administrator deployment information/);
  assert.match(settings, /Troubleshooting a stuck page/);
  assert.match(settings, /window\.confirm\('Clear saved Abatement Link browser data/);
  assert.doesNotMatch(settings, /<h2>Required setup<\/h2>/);
  assert.equal(pkg.name, 'abatement-link');
});
