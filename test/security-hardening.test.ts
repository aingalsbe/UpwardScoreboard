// Pre-go-live defensive fixes: ws advisory, client IP, court PIN cap, generic WS errors,
// CSP/Permissions-Policy, admin/PIN session revocation. QR revocation stays version-based.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChildProcess } from 'node:child_process';
import pg from 'pg';
import { WebSocket } from 'ws';
import { clientIp } from '../src/client-ip.js';
import { AdminSessions, makeCourtSession, parseCourtSession } from '../src/session-tokens.js';
import { HttpError } from '../src/logo.js';
import { wsCaughtError, WS_CLIENT_ERROR } from '../src/ws-error.js';
import { startServer } from './_server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('ws dependency is 8.23.0 or newer (GHSA-37g9-w4hg-h9qr)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const want = String(pkg.dependencies.ws).replace(/^[^\d]*/, '');
  const got = lock.packages['node_modules/ws']?.version;
  const ok = (v: string) => {
    const [maj, min, pat] = v.split('.').map(Number);
    return maj > 8 || (maj === 8 && (min > 23 || (min === 23 && pat >= 0)));
  };
  assert.ok(ok(want), `package.json ws ${pkg.dependencies.ws}`);
  assert.ok(got && ok(got), `lockfile ws ${got}`);
});

test('clientIp prefers CF-Connecting-IP when TRUST_PROXY, else XFF, and ignores spoofed headers otherwise', () => {
  const sock = { remoteAddress: '10.0.0.9' } as any;
  const req = (headers: Record<string, string>) => ({ headers, socket: sock }) as any;
  assert.equal(clientIp(req({ 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }), true), '203.0.113.10');
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }), true), '198.51.100.1');
  assert.equal(clientIp(req({ 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '198.51.100.1' }), false), '10.0.0.9');
  assert.equal(clientIp(req({}), true), '10.0.0.9');
});

test('admin tokens bind to session version and password; PIN sessions bind to the court PIN; QR sessions stay versioned', () => {
  const secret = 'test-secret-long-enough';
  const a = new AdminSessions(secret, 'pw-one');
  const t = a.make(1_000);
  assert.equal(a.valid(t, 1_000), true);
  a.bump();
  assert.equal(a.valid(t, 1_000), false, 'logout/version bump revokes');
  const b = new AdminSessions(secret, 'pw-one');
  const t2 = b.make(1_000);
  const rotated = new AdminSessions(secret, 'pw-two');
  assert.equal(rotated.valid(t2, 1_000), false, 'password change revokes');
  assert.equal(b.valid('1000.fakesig', 1_000), false, 'legacy exp.sig tokens rejected');

  const pinSess = makeCourtSession(secret, 'west', '2222', null, 1_000);
  assert.deepEqual(parseCourtSession(secret, pinSess, 'west', '2222', 1_000), { qrVer: null });
  assert.equal(parseCourtSession(secret, pinSess, 'west', '9999', 1_000), null, 'PIN change revokes PIN session');
  const qrSess = makeCourtSession(secret, 'west', '2222', 3, 1_000);
  assert.deepEqual(parseCourtSession(secret, qrSess, 'west', '2222', 1_000), { qrVer: 3 });
  assert.deepEqual(parseCourtSession(secret, qrSess, 'west', '9999', 1_000), { qrVer: 3 }, 'QR session does not depend on PIN');
});

test('wsCaughtError keeps HttpError text and hides internal messages', () => {
  const logged: unknown[] = [];
  assert.equal(wsCaughtError(new HttpError(409, 'This game is complete.'), () => {}), 'This game is complete.');
  assert.equal(wsCaughtError(new Error('relation "games" does not exist'), (_m, e) => logged.push(e)), WS_CLIENT_ERROR);
  assert.equal((logged[0] as Error).message, 'relation "games" does not exist');
});

const BASE_URL = process.env.TEST_DATABASE_URL || '';
const skipDb = !BASE_URL ? 'TEST_DATABASE_URL not set' : !/test/i.test(new URL(BASE_URL).pathname) ? 'TEST_DATABASE_URL database name must contain "test"' : false;
const servers: ChildProcess[] = [];
after(() => { for (const s of servers) s.kill(); });

async function withDb(suffix: string) {
  const u = new URL(BASE_URL);
  const name = u.pathname.slice(1) + suffix;
  u.pathname = '/' + name;
  const admin = new pg.Client({ connectionString: BASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  return u.toString();
}

function openScore(port: number, court: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?court=${court}&role=score`);
  const msgs: any[] = [];
  ws.on('message', (raw) => msgs.push(JSON.parse(String(raw))));
  const opened = new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); });
  const wait = (pred: (m: any) => boolean, ms = 4000) => new Promise<any>((res, rej) => {
    const t0 = Date.now();
    const tick = () => {
      const hit = msgs.find(pred);
      if (hit) return res(hit);
      if (Date.now() - t0 > ms) return rej(new Error('timeout waiting for ws message'));
      setTimeout(tick, 15);
    };
    tick();
  });
  return { ws, msgs, opened, wait };
}

test('server: headers, CF IP login cap, court PIN cap, logout/PIN revocation, QR still works, health unchanged', { skip: skipDb, timeout: 40_000 }, async () => {
  const db = await withDb('_sechard');
  const env = {
    DATABASE_URL: db,
    ADMIN_PASSWORD: 'sec-admin',
    SESSION_SECRET: 'sec-hardening-secret-long',
    COURT_PINS: 'full:1111,west:2222,east:3333',
    TZ: 'America/Chicago',
    SEED: 'true',
    TRUST_PROXY: 'true',
    PIN_COURT_BACKSTOP: '8',
    RATE_LIMIT_BASE_MS: '1500',
  };
  const started = await startServer(env);
  servers.push(started.srv);
  const BASE = `http://127.0.0.1:${started.port}`;

  const health = await fetch(BASE + '/api/health');
  const healthBody = await health.json() as any;
  assert.equal(health.status, 200);
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.version, '1.1.1');
  assert.equal(health.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(health.headers.get('content-security-policy-report-only') || '', /default-src 'self'/);
  assert.match(health.headers.get('permissions-policy') || '', /camera=\(\)/);
  assert.match(health.headers.get('permissions-policy') || '', /microphone=\(\)/);
  assert.match(health.headers.get('permissions-policy') || '', /screen-wake-lock=\(self\)/);
  assert.equal(health.headers.get('content-security-policy'), null, 'CSP is report-only');

  const page = await fetch(BASE + '/admin');
  assert.match(page.headers.get('content-security-policy-report-only') || '', /script-src/);
  assert.match(page.headers.get('permissions-policy') || '', /geolocation=\(\)/);

  // Spoofed first XFF hop must not reset the Cloudflare client IP's login limiter.
  for (let i = 0; i < 5; i++) {
    const r = await fetch(BASE + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': `198.51.100.${i}` },
      body: JSON.stringify({ password: 'nope' }),
    });
    assert.equal(r.status, i < 4 ? 401 : 429, `fail ${i}`);
  }
  const locked = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '198.51.100.99' },
    body: JSON.stringify({ password: 'sec-admin' }),
  });
  assert.equal(locked.status, 429, 'same CF IP stays locked despite rotating XFF');
  const otherIp = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.77' },
    body: JSON.stringify({ password: 'sec-admin' }),
  });
  assert.equal(otherIp.status, 200);
  const token = ((await otherIp.json()) as any).token as string;
  assert.ok(token);
  assert.equal((await fetch(BASE + '/api/me', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  assert.equal((await fetch(BASE + '/api/logout', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  assert.equal((await fetch(BASE + '/api/me', { headers: { authorization: `Bearer ${token}` } })).status, 401, 'logout revokes copied admin token');

  // Per-court PIN cap: 8 wrong PINs across fake device IDs lock East; West is unaffected.
  for (let i = 0; i < 8; i++) {
    const s = openScore(started.port, 'east');
    await s.opened;
    s.ws.send(JSON.stringify({ type: 'auth', pin: '0000', device: `fakedevid${i}xx` }));
    await s.wait((m) => m.type === 'auth');
    s.ws.close();
  }
  const east = openScore(started.port, 'east');
  await east.opened;
  east.ws.send(JSON.stringify({ type: 'auth', pin: '3333', device: 'realdevice01' }));
  const eastAuth = await east.wait((m) => m.type === 'auth');
  east.ws.close();
  assert.equal(eastAuth.ok, false);
  assert.equal(eastAuth.locked, true, 'court cap throttles fake device IDs');
  const west = openScore(started.port, 'west');
  await west.opened;
  west.ws.send(JSON.stringify({ type: 'auth', pin: '2222', device: 'realdevice02' }));
  const westAuth = await west.wait((m) => m.type === 'auth' && m.ok);
  assert.equal(westAuth.how, 'pin');
  const pinSession = westAuth.session as string;
  west.ws.close();

  // Internal WS errors are generic (unknown message stays explicit).
  const leak = openScore(started.port, 'west');
  await leak.opened;
  leak.ws.send(JSON.stringify({ type: 'auth', pin: '2222', device: 'realdevice03' }));
  await leak.wait((m) => m.type === 'auth' && m.ok);
  leak.ws.send(JSON.stringify({ type: 'load', id: 'x1', gameId: 'nope' }));
  const loadErr = await leak.wait((m) => m.type === 'error' && m.id === 'x1');
  leak.ws.close();
  assert.equal(loadErr.error.includes('syntax') || /invalid input|pg_|relation /.test(loadErr.error), false);
  assert.ok(['server error', 'game not found'].includes(loadErr.error) || /game|court|scheduled|PIN|required/i.test(loadErr.error));

  // QR sign-in still works; PIN session reconnects.
  const login = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.88' }, body: JSON.stringify({ password: 'sec-admin' }) });
  const adminTok = ((await login.json()) as any).token as string;
  const courts = await (await fetch(BASE + '/api/courts', { headers: { authorization: `Bearer ${adminTok}` } })).json() as any[];
  const westCourt = courts.find((c) => c.slug === 'west');
  const qr = await (await fetch(BASE + `/api/courts/${westCourt.id}/qr`, { headers: { authorization: `Bearer ${adminTok}` } })).json() as any;
  const qrTok = new URL(qr.url).searchParams.get('t');
  const qrSock = openScore(started.port, 'west');
  await qrSock.opened;
  qrSock.ws.send(JSON.stringify({ type: 'auth', qr: qrTok, device: 'qrdevice001' }));
  const qrAuth = await qrSock.wait((m) => m.type === 'auth' && m.ok);
  assert.equal(qrAuth.how, 'qr');
  qrSock.ws.close();

  started.srv.kill();
  servers.pop();

  // Restart with a new West PIN: old PIN session dies; QR versioning still governs QR sessions.
  const restarted = await startServer({ ...env, COURT_PINS: 'full:1111,west:9999,east:3333' });
  servers.push(restarted.srv);
  const again = openScore(restarted.port, 'west');
  await again.opened;
  again.ws.send(JSON.stringify({ type: 'auth', session: pinSession, device: 'realdevice02' }));
  const stale = await again.wait((m) => m.type === 'auth');
  again.ws.close();
  assert.equal(stale.ok, false, 'PIN rotation revokes old PIN sessions');
  const fresh = openScore(restarted.port, 'west');
  await fresh.opened;
  fresh.ws.send(JSON.stringify({ type: 'auth', pin: '9999', device: 'realdevice04' }));
  assert.equal((await fresh.wait((m) => m.type === 'auth')).ok, true);
  fresh.ws.close();
});
