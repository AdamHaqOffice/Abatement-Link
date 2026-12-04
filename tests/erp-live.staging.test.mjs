// Optional staging-only HTTP smoke tests. They never create an integration.
// Run with: TEST_ERP_SITE=https://YOUR-STAGING.netlify.app TEST_ERP_READ_KEY=abl_... npm test
import test from 'node:test';
import assert from 'node:assert/strict';
const site = process.env.TEST_ERP_SITE;
const key = process.env.TEST_ERP_READ_KEY;
const maybeSkip = !site || !key;
const base = site ? site.replace(/\/$/,'') : '';
test('staging Pull endpoints reject missing credentials', { skip: !site }, async () => {
  const response=await fetch(`${base}/api/v1/integrations/devices`);
  assert.equal(response.status,401);
});
test('staging Pull API only returns scoped project devices', { skip: maybeSkip }, async () => {
  const response=await fetch(`${base}/api/v1/integrations/devices`, {headers:{authorization:`Bearer ${key}`}});
  if(response.status!==200) throw new Error(`Expected 200, got ${response.status}: ${await response.text()}`);
  const result=await response.json();
  assert.ok(Array.isArray(result.devices));
  if(process.env.TEST_ERP_ALLOWED_DEVICE_IDS){
    const allowed=new Set(process.env.TEST_ERP_ALLOWED_DEVICE_IDS.split(','));
    for(const d of result.devices) assert.ok(allowed.has(d.device_id),`Out-of-scope device ${d.device_id}`);
  }
});
test('staging Pull API rejects invalid key', { skip: !site }, async () => {
  const response=await fetch(`${base}/api/v1/integrations/projects`,{headers:{authorization:'Bearer abl_intentionally_invalid_integration_key'}});
  assert.equal(response.status,401);
});
