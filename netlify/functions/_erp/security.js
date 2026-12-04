import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { lookup } from 'node:dns/promises';

export const json = (body, status = 200, extra = {}) => ({ statusCode: status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }, body: JSON.stringify(body) });
export const failure = (message, status = 400) => json({ error: message }, status);
export const digest = token => createHash('sha256').update(token).digest('hex');
export const newToken = () => 'abl_' + randomBytes(32).toString('base64url');
function key() {
  const raw = process.env.INTEGRATION_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error('INTEGRATION_ENCRYPTION_KEY must contain 64 hex characters (32 random bytes).');
  return Buffer.from(raw, 'hex');
}
export function seal(value) {
  if (!value) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}
export function unseal(value) {
  if (!value) return null;
  const data = Buffer.from(value, 'base64');
  if (data.length < 29) throw new Error('Invalid encrypted secret');
  const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
}
const privateV4 = ip => {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a,b,c] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 192 && b === 0 || a === 192 && b === 88 && c === 99 || a === 198 && b >= 18 && b <= 19 || a === 198 && b === 51 && c === 100 || a === 203 && b === 0 && c === 113;
};
export function publicIp(ip) {
  if (!ip || ip.includes('%')) return false;
  if (ip.includes(':')) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('::ffff:')) return publicIp(lower.slice(7));
    return !(lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || /^fe[89ab]/.test(lower) || lower.startsWith('2001:db8') || lower.startsWith('2001:') || lower.startsWith('ff'));
  }
  return !privateV4(ip);
}
export function validateDestination(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('Enter a valid HTTPS destination URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port && url.port !== '443') throw new Error('Destination must use HTTPS on port 443 without embedded credentials.');
  const name = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!name.includes('.') || name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal') || name.endsWith('.test') || name.endsWith('.invalid') || name.endsWith('.example') || name.endsWith('.onion') || name.endsWith('.home.arpa') || name.includes('..')) throw new Error('The destination must be a public DNS hostname.');
  // Literal IPs are not allowed: use a DNS hostname with public A/AAAA records.
  if (/^[\d.]+$/.test(name) || name.includes(':') || name.startsWith('[')) throw new Error('IP address destinations are not supported.');
  for(const param of url.searchParams.keys())if(/^(api[_-]?key|token|access_token|secret|password|authorization|auth)$/i.test(param))throw new Error('Put API keys in authentication headers, not in the URL.');
  return url;
}
export async function safeOutbound(urlText, payload, headers = {}, timeoutMs = 8000) {
  const url = validateDestination(urlText);
  const records = await lookup(url.hostname, { all: true, verbatim: true });
  if (!records.length || records.some(rec => !publicIp(rec.address))) throw new Error('Destination DNS contains a blocked or private network address.');
  const pinned = records[0];
  // Pin the DNS result for the socket itself so a DNS rebinding between validation
  // and the connection cannot redirect requests into a private network.
  const { Agent } = await import('undici');
  const agent = new Agent({ connect: { lookup: (_hostname, _opts, cb) => cb(null, pinned.address, pinned.family) }, connections: 1 });
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      dispatcher: agent,
      headers: { 'content-type': 'application/json', 'user-agent': 'AbatementLink-ERP/1.0', ...headers },
      body: JSON.stringify(payload),
    });
    // Do not read or log external response bodies. Cancel the stream so closing
    // the per-request pinned DNS agent does not wait for an unread body.
    await response.body?.cancel().catch(()=>{});
    return { status: response.status, accepted: response.status >= 200 && response.status < 300, redirected: response.status >= 300 && response.status < 400 };
  } finally { await agent.close(); }
}
