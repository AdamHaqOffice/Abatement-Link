import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const DEVICE_TOKEN_PREFIX = 'aldv_';

export function generateDeviceToken() {
  return `${DEVICE_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

export function hashDeviceToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

export function extractDeviceToken(headers = {}) {
  const authorization = String(headers.authorization || headers.Authorization || '').trim();
  const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authorization);
  const token = bearerMatch?.[1] || String(headers['x-device-token'] || headers['X-Device-Token'] || '');
  return /^aldv_[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function constantTimeMatch(a, b) {
  if (!a || !b) return false;
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function sanitizeFirmwarePayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([key]) => !/(secret|token|password|authorization|api.?key|credential)/i.test(key)));
}

export function deviceTokenIsPresent(headers = {}) {
  return Boolean(headers.authorization || headers.Authorization || headers['x-device-token'] || headers['X-Device-Token']);
}
