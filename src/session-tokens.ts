// Admin and court session tokens. HMAC material includes a session version and/or credential
// fingerprint so logout and password/PIN rotation invalidate outstanding tokens. QR sessions
// still key off the court's qr_version (Regenerate/Revoke), unchanged.
import crypto from 'node:crypto';

const SESSION_MS = 12 * 3600_000;

export function hmacSign(secret: string, v: string): string {
  return crypto.createHmac('sha256', secret).update(v).digest('base64url');
}

export function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Short fingerprint of a secret credential; never stored in the token itself. */
export function credFingerprint(secret: string, kind: string, value: string): string {
  return hmacSign(secret, `${kind}:${value}`).slice(0, 22);
}

export class AdminSessions {
  ver = 1;
  constructor(private secret: string, private password: string) {}
  bump() { this.ver++; }
  make(now = Date.now()): string {
    const exp = String(now + SESSION_MS);
    const fp = credFingerprint(this.secret, 'admin-pw', this.password);
    return `${this.ver}.${exp}.${hmacSign(this.secret, `admin:${this.ver}:${exp}:${fp}`)}`;
  }
  valid(t: string | undefined, now = Date.now()): boolean {
    if (!t) return false;
    const parts = t.split('.');
    if (parts.length !== 3) return false;
    const [ver, exp, sig] = parts;
    if (ver !== String(this.ver) || !(Number(exp) > now)) return false;
    const fp = credFingerprint(this.secret, 'admin-pw', this.password);
    return safeEq(sig, hmacSign(this.secret, `admin:${this.ver}:${exp}:${fp}`));
  }
}

export function makeCourtSession(secret: string, court: string, pin: string, qrVer: number | null = null, now = Date.now()): string {
  const exp = String(now + SESSION_MS);
  if (qrVer == null) {
    const fp = credFingerprint(secret, `pin:${court}`, pin);
    return `${court}.${exp}.p.${hmacSign(secret, `court:${court}:${exp}:p:${fp}`)}`;
  }
  const how = `q${qrVer}`;
  return `${court}.${exp}.${how}.${hmacSign(secret, `court:${court}:${exp}:${how}`)}`;
}

/** Parsed, signature-checked court session, or null. qrVer is null for PIN sessions. */
export function parseCourtSession(secret: string, t: unknown, court: string, pin: string, now = Date.now()): { qrVer: number | null } | null {
  if (typeof t !== 'string' || t.length > 200 || !t.startsWith(court + '.')) return null;
  const parts = t.slice(court.length + 1).split('.');
  if (parts.length !== 3) return null;
  const [exp, how, sig] = parts;
  if (!(Number(exp) > now) || !/^(p|q\d+)$/.test(how)) return null;
  if (how === 'p') {
    const fp = credFingerprint(secret, `pin:${court}`, pin);
    return safeEq(sig, hmacSign(secret, `court:${court}:${exp}:p:${fp}`)) ? { qrVer: null } : null;
  }
  return safeEq(sig, hmacSign(secret, `court:${court}:${exp}:${how}`)) ? { qrVer: Number(how.slice(1)) } : null;
}
