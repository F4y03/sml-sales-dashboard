// Google Analytics 4 Data API (read-only) with a service-account key file. The key path and property id come from
// .env (GOOGLE_APPLICATION_CREDENTIALS, GA4_PROPERTY_ID); the key never leaves the server. No extra dependency:
// the OAuth JWT is signed with node:crypto and the access token is cached until shortly before it expires.
import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';

export class GaError extends Error {
  constructor(message, status = 502, code = 'GA_FAILED') { super(message); this.status = status; this.code = code; }
}

export function createGaClient(env = process.env, fetchImpl = globalThis.fetch) {
  const propertyId = String(env.GA4_PROPERTY_ID || '').trim();
  const keyPath = String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  let token = null;
  const configured = () => /^\d+$/.test(propertyId) && !!keyPath;

  async function accessToken() {
    if (token && Date.now() < token.expires) return token.value;
    let key;
    try { key = JSON.parse(readFileSync(keyPath, 'utf8')); } catch { throw new GaError('อ่านไฟล์ key ของ Google Analytics ไม่ได้ — ตรวจ GOOGLE_APPLICATION_CREDENTIALS', 503, 'GA_KEY'); }
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: key.token_uri, iat: now, exp: now + 3600 });
    const jwt = unsigned + '.' + createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
    const r = await fetchImpl(key.token_uri, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.access_token) throw new GaError('เข้าสู่ระบบ Google Analytics ไม่สำเร็จ (key อาจถูกลบหรือหมดอายุ)', 502, 'GA_AUTH');
    token = { value: data.access_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 120000 };
    return token.value;
  }

  // requests: array of runReport bodies (max 5). Returns the reports in the same order.
  async function batch(requests) {
    if (!configured()) throw new GaError('ยังไม่ได้ตั้งค่า Google Analytics (GA4_PROPERTY_ID / GOOGLE_APPLICATION_CREDENTIALS)', 503, 'GA_NOT_CONFIGURED');
    const r = await fetchImpl(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`, {
      method: 'POST', headers: { authorization: 'Bearer ' + await accessToken(), 'content-type': 'application/json' }, body: JSON.stringify({ requests }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) token = null;
    if (!r.ok) throw new GaError(r.status === 403 ? 'บัญชี Service Account ไม่มีสิทธิ์อ่าน Property นี้ใน Google Analytics' : 'ดึงข้อมูล Google Analytics ไม่สำเร็จ กรุณาลองใหม่', r.status === 403 ? 403 : 502);
    return data.reports || [];
  }

  return { configured, batch };
}
