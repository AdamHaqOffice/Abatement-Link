// PPM4/RPM physical-login endpoint. Compatible with the vendor-provided
// request format; our response contract is specified in docs/DEVICE-LOGIN-V2-31.md.
// Never log request bodies, passwords, Supabase sessions, or issued device keys.
import { createClient } from '@supabase/supabase-js';
import { generateDeviceToken, hashDeviceToken } from './_devices/auth.js';
import { parseDeviceLoginRequest, loginRateBucket, loginResponse } from './_devices/login.js';

const NO_STORE = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
function respond(statusCode, payload, headers = {}) {
  return { statusCode, headers: { ...NO_STORE, ...headers }, body: JSON.stringify(payload) };
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { ok: false, error: 'Use HTTPS POST.' });
  if (String(event.headers?.['content-type'] || event.headers?.['Content-Type'] || '').toLowerCase().split(';')[0].trim() !== 'application/json') {
    return respond(415, { ok: false, error: 'Content-Type must be application/json.' });
  }
  if (Buffer.byteLength(event.body || '', 'utf8') > 4096) return respond(413, { ok: false, error: 'Request too large.' });
  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return respond(400, { ok: false, error: 'Invalid JSON.' }); }
  const input = parseDeviceLoginRequest(body);
  if (!input) return respond(400, { ok: false, error: 'Expected email, password, only_token: true and unique_id.' });

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const rateKey = process.env.DEVICE_LOGIN_RATE_KEY;
  if (!url || !serviceKey || !publicKey || !rateKey || Buffer.byteLength(rateKey) < 32) {
    return respond(503, { ok: false, error: 'Device login not configured.' });
  }

  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const db = createClient(url, serviceKey, opts);
  // Do not use the service key for email/password auth. This public-key client
  // creates a short-lived session only inside this single serverless request.
  const identity = createClient(url, publicKey, opts);
  const bucket = loginRateBucket(rateKey, 'account-serial', `${input.email}:${input.serial}`);
  const { data: withinLimit, error: rateError } = await db.rpc('consume_device_login_attempt', {
    p_bucket_hash: bucket, p_limit: 8, p_window_seconds: 900,
  });
  if (rateError) return respond(503, { ok: false, error: 'Device login rate limiter unavailable. Apply the v2.31 migration.' });
  if (!withinLimit) return respond(429, { ok: false, error: 'Too many login attempts. Try again in 15 minutes.' }, { 'Retry-After': '900' });
  const clientIp = String(event.headers?.['x-nf-client-connection-ip'] || event.requestContext?.identity?.sourceIp || '').trim();
  if (clientIp) {
    const ipBucket = loginRateBucket(rateKey, 'source-ip', clientIp);
    const { data: allowedIp, error: ipError } = await db.rpc('consume_device_login_attempt', {
      p_bucket_hash: ipBucket, p_limit: 200, p_window_seconds: 900,
    });
    if (ipError) return respond(503, { ok: false, error: 'Device login rate limiter unavailable.' });
    if (!allowedIp) return respond(429, { ok: false, error: 'Too many login attempts from this network.' }, { 'Retry-After': '900' });
  }

  // Authenticate the credentials against the SAME user accounts as the web app.
  let user;
  try {
    const result = await identity.auth.signInWithPassword({ email: input.email, password: input.password });
    if (result.error || !result.data?.user) return respond(401, { ok: false, error: 'Invalid login credentials.' });
    user = result.data.user;
    // Do not silently bypass an account's multi-factor-authentication policy.
    const assurance = await identity.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error || (assurance.data?.nextLevel === 'aal2' && assurance.data?.currentLevel !== 'aal2')) {
      return respond(403, { ok: false, error: 'This account requires additional verification and cannot use password-only device login. Contact your administrator.' });
    }
  } catch {
    return respond(503, { ok: false, error: 'Authentication service unavailable.' });
  }

  const token = generateDeviceToken();
  const expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
  const { data: activation, error: activationError } = await db.rpc('complete_physical_device_login', {
    p_user_id: user.id, p_serial: input.serial, p_token_hash: hashDeviceToken(token),
    p_token_hint: token.slice(0, 13), p_expires_at: expiresAt,
  });
  if (activationError) return respond(503, { ok: false, error: 'Device verification service unavailable. Apply the v2.31 migration.' });
  const status = activation?.status;
  const response = loginResponse(status, input.serial, status === 'verified' ? token : null, activation?.expires_at || expiresAt);
  if (status === 'verified') return respond(200, response);
  if (status === 'pending_takeover') return respond(409, response);
  if (status === 'not_registered') return respond(404, response);
  if (status === 'conflict') return respond(409, response);
  return respond(400, response);
};
