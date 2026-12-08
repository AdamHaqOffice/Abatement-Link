import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDeviceToken, hashDeviceToken, extractDeviceToken, sanitizeFirmwarePayload, constantTimeMatch, deviceTokenIsPresent } from '../netlify/functions/_devices/auth.js';

test('generated device tokens are long and unique; DB stores only hash', () => {
  const a = generateDeviceToken();
  const b = generateDeviceToken();
  assert.match(a, /^aldv_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
  assert.match(hashDeviceToken(a), /^[a-f0-9]{64}$/);
  assert.notEqual(hashDeviceToken(a), a);
});
test('recognizes device Bearer tokens and device header', () => {
  const token = generateDeviceToken();
  assert.equal(extractDeviceToken({ authorization: `Bearer ${token}` }), token);
  assert.equal(extractDeviceToken({ 'x-device-token': token }), token);
  assert.equal(extractDeviceToken({ authorization: 'Bearer hello-world' }), null);
  assert.equal(deviceTokenIsPresent({ authorization: 'Bearer malformed' }), true);
});
test('headers with invalid key cannot be interpreted as legacy mode', () => {
  assert.equal(deviceTokenIsPresent({ authorization: 'Bearer malformed', 'x-ingest-secret': 'legacy-secret' }), true);
});
test('secret fields are discarded before telemetry persistence', () => {
  const payload = { unique_id: '0805', JobNo: 'JOB-31', Event: 'PRESSURE R1S1 HIGH ALARM 0.08 inWC', secret: 'abc', accessToken: 'secret', firmware_password: 'oops', validation_code: '123456' };
  const output = sanitizeFirmwarePayload(payload);
  assert.equal(output.secret, undefined);
  assert.equal(output.accessToken, undefined);
  assert.equal(output.firmware_password, undefined);
  assert.equal(output.unique_id, '0805');
  assert.equal(output.validation_code, '123456'); // needed for the legacy verification flow, removed before persistence
});
test('shared secret comparison is length safe', () => {
  assert.equal(constantTimeMatch('a', 'a'), true);
  assert.equal(constantTimeMatch('a', 'b'), false);
  assert.equal(constantTimeMatch('a', 'abc'), false);
  assert.equal(constantTimeMatch(null, null), false);
});
