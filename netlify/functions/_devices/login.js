import { createHmac } from 'node:crypto';

export function parseDeviceLoginRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const email = String(body.email || '').trim().toLowerCase();
  const password = body.password;
  const serial = String(body.unique_id || '').trim();
  if (body.only_token !== true || typeof password !== 'string' || password.length < 1 || password.length > 1024 ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      serial.length < 1 || serial.length > 128 || !/^[\w.:-]+$/.test(serial)) return null;
  return { email, password, serial };
}

export function loginRateBucket(secret, type, value) {
  if (!secret || Buffer.byteLength(String(secret)) < 32) throw new Error('Device login rate key not configured.');
  return createHmac('sha256', String(secret)).update(`${type}:${value}`, 'utf8').digest('hex');
}

export function loginResponse(status, serial, token, expiresAt) {
  if (status === 'verified') {
    return { ok: true, status: 'verified', unique_id: serial, only_token: true,
      token_type: 'Bearer', token, expires_at: expiresAt,
      ingest_endpoint: '/.netlify/functions/ingest-device' };
  }
  if (status === 'pending_takeover') {
    return { ok: false, status: 'pending_takeover',
      error: 'Device login succeeded, but an authorized owner must finish the existing registration transfer in Abatement Link before monitoring can begin.' };
  }
  if (status === 'not_registered') return { ok: false, error: 'This device is not registered to your account or an accessible company.' };
  if (status === 'conflict') return { ok: false, error: 'This serial is already registered. Contact the company administrator or Abatement Link support to review ownership.' };
  return { ok: false, error: 'Unable to verify this device.' };
}
