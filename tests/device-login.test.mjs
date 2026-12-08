import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseDeviceLoginRequest, loginRateBucket, loginResponse } from '../netlify/functions/_devices/login.js';
import { generateDeviceToken, hashDeviceToken } from '../netlify/functions/_devices/auth.js';

const fixture = { email: ' USER@Example.COM ', password: 'secret password', only_token: true, unique_id: '0805' };

test('manufacturer physical-login JSON validates and normalizes serial/account', () => {
  assert.deepEqual(parseDeviceLoginRequest(fixture), { email: 'user@example.com', password: fixture.password, serial: '0805' });
  assert.equal(parseDeviceLoginRequest({ ...fixture, only_token: false }), null);
  assert.equal(parseDeviceLoginRequest({ ...fixture, unique_id: '0805\nmalicious' }), null);
  assert.equal(parseDeviceLoginRequest({ ...fixture, password: '' }), null);
  assert.equal(parseDeviceLoginRequest({ ...fixture, unique_id: '' }), null);
  assert.equal(parseDeviceLoginRequest({ ...fixture, email: 'not-email' }), null);
  assert.equal(parseDeviceLoginRequest(['email', 'password']), null);
});

test('rate-limit buckets use keyed HMAC rather than exposing email/IP', () => {
  const secret = 'r'.repeat(64);
  const a = loginRateBucket(secret, 'account-serial', 'user@example.com:0805');
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.ok(!a.includes('user@example.com'));
  assert.notEqual(a, loginRateBucket(secret, 'account-serial', 'user@example.com:0806'));
  assert.notEqual(a, loginRateBucket('s'.repeat(64), 'account-serial', 'user@example.com:0805'));
  assert.throws(() => loginRateBucket('weak', 'x', 'y'));
});

test('successful login returns device key but never web-user session or password', () => {
  const token = generateDeviceToken();
  const body = loginResponse('verified', '0805', token, '2027-10-27T00:00:00Z');
  assert.deepEqual(Object.keys(body).sort(), ['expires_at','ingest_endpoint','ok','only_token','status','token','token_type','unique_id'].sort());
  assert.equal(body.token, token);
  assert.equal(body.token_type, 'Bearer');
  assert.equal(body.ingest_endpoint, '/.netlify/functions/ingest-device');
  assert.equal(JSON.stringify(body).includes('password'), false);
  assert.equal(JSON.stringify(body).includes('refresh_token'), false);
  assert.notEqual(hashDeviceToken(token), token);
});

test('pending takeover and unauthorized registrations never expose a token', () => {
  for (const status of ['pending_takeover', 'not_registered', 'conflict', 'invalid_request']) {
    const result = loginResponse(status, '0805', 'SHOULD_NOT_RETURN', new Date().toISOString());
    assert.equal(result.ok, false);
    assert.equal('token' in result, false);
    assert.equal(JSON.stringify(result).includes('SHOULD_NOT_RETURN'), false);
  }
});

test('login endpoint uses public-key Supabase authentication and MFA check', () => {
  const server = fs.readFileSync(new URL('../netlify/functions/device-login.js', import.meta.url), 'utf8');
  const sql = fs.readFileSync(new URL('../database/abatement-link-v2-31-physical-login.sql', import.meta.url), 'utf8');
  const ingest = fs.readFileSync(new URL('../netlify/functions/ingest-device.js', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(server, /identity\.auth\.signInWithPassword/);
  assert.match(server, /identity\.auth\.mfa\.getAuthenticatorAssuranceLevel/);
  assert.match(server, /complete_physical_device_login/);
  assert.match(server, /consume_device_login_attempt/);
  assert.match(sql, /cm\.accepted_at is not null/);
  assert.match(sql, /cm\.role in \('owner','admin'\)/);
  assert.match(sql, /grant execute on function public\.complete_physical_device_login.*to service_role/i);
  assert.match(sql, /enforce_server_device_verification/);
  assert.doesNotMatch(ingest, /legacy && parsed\.validationCode/);
  assert.doesNotMatch(app, /verifyDeviceForTesting/);
});
