// iPad scorer kiosk: PWA manifest/icons, standalone tags, court switcher, wake lock, and both URL prefixes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChildProcess } from 'node:child_process';
import pg from 'pg';
import { startServer } from './_server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PUB = path.join(ROOT, 'public');
const noPub = !fs.existsSync(path.join(PUB, 'score.html')) && 'public/ not present (image build)';

function pngSize(buf: Buffer): { w: number; h: number } {
  assert.equal(buf.subarray(0, 8).toString('binary'), '\x89PNG\r\n\x1a\n');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

test('score.html is an iPad Home Screen web app with kiosk viewport and court switcher', { skip: noPub }, () => {
  const html = fs.readFileSync(path.join(PUB, 'score.html'), 'utf8');
  assert.match(html, /apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.match(html, /apple-mobile-web-app-title" content="Scorekeeper"/);
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html, /data-root-href="\/manifest.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /user-scalable=no/);
  assert.match(html, /id="switch-court"/);
  assert.match(html, /id="court-dialog"/);
  assert.match(html, /data-court="west"/);
  assert.match(html, /data-court="east"/);
  assert.match(html, /data-court="full"/);
  const js = fs.readFileSync(path.join(PUB, 'score.js'), 'utf8');
  assert.match(js, /switchCourt/);
  assert.match(js, /wakeLock/);
  assert.match(js, /wakePending/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /gesturestart/);
  const css = fs.readFileSync(path.join(PUB, 'score.css'), 'utf8');
  assert.match(css, /overscroll-behavior:\s*none/);
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /user-select:\s*none/);
});

test('manifest and icons are present and sized for iPad Home Screen', { skip: noPub }, () => {
  const man = JSON.parse(fs.readFileSync(path.join(PUB, 'manifest.webmanifest'), 'utf8'));
  assert.equal(man.display, 'standalone');
  assert.equal(man.start_url, '/');
  assert.equal(man.scope, '/');
  assert.equal(man.short_name, 'Scorekeeper');
  assert.ok(Array.isArray(man.icons) && man.icons.length >= 2);
  for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['favicon-32.png', 32]] as const) {
    const buf = fs.readFileSync(path.join(PUB, 'icons', file));
    const { w, h } = pngSize(buf);
    assert.equal(w, size, file);
    assert.equal(h, size, file);
  }
});

test('courtFromPath and sitePrefix handle root and legacy score URLs', { skip: noPub }, async () => {
  const { courtFromPath, sitePrefix } = await import(path.join(PUB, 'common.js'));
  assert.equal(courtFromPath('/score/west'), 'west');
  assert.equal(courtFromPath('/upwardbasketballscores/score/east'), 'east');
  assert.equal(courtFromPath('/upwardbasketballscores/score/full'), 'full');
  assert.equal(sitePrefix('/score/west'), '');
  assert.equal(sitePrefix('/upwardbasketballscores/score/west'), '/upwardbasketballscores');
});

const BASE_URL = process.env.TEST_DATABASE_URL || '';
const skipDb = !BASE_URL ? 'TEST_DATABASE_URL not set' : !/test/i.test(new URL(BASE_URL).pathname) ? 'TEST_DATABASE_URL database name must contain "test"' : false;
let srv: ChildProcess | null = null;
after(() => { srv?.kill(); });

test('server: manifest, icons, scorekeeper PWA tags, wake-lock policy, both prefixes', { skip: skipDb || noPub, timeout: 30_000 }, async () => {
  const u = new URL(BASE_URL);
  const name = u.pathname.slice(1) + '_kiosk';
  u.pathname = '/' + name;
  const admin = new pg.Client({ connectionString: BASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const started = await startServer({
    DATABASE_URL: u.toString(),
    ADMIN_PASSWORD: 'kiosk-test',
    TZ: 'America/Chicago',
    SEED: '',
    COURT_PINS: 'full:1111,west:2222,east:3333',
    SESSION_SECRET: 'kiosk-test-secret-long-enough',
  });
  srv = started.srv;
  const BASE = `http://127.0.0.1:${started.port}`;

  for (const prefix of ['', '/upwardbasketballscores']) {
    const manRes = await fetch(`${BASE}${prefix}/manifest.webmanifest`);
    assert.equal(manRes.status, 200, `${prefix}/manifest.webmanifest`);
    assert.match(manRes.headers.get('content-type') || '', /manifest\+json|application\/json/);
    assert.match(manRes.headers.get('permissions-policy') || '', /screen-wake-lock=\(self\)/);
    const man = await manRes.json() as any;
    assert.equal(man.display, 'standalone');
    assert.equal(man.scope, prefix ? `${prefix}/` : '/');
    assert.equal(man.start_url, prefix ? `${prefix}/` : '/');
    assert.ok(man.icons.every((i: any) => String(i.src).startsWith(prefix || '/')));

    for (const icon of ['/icons/apple-touch-icon.png', '/icons/icon-192.png', '/icons/icon-512.png']) {
      const r = await fetch(`${BASE}${prefix}${icon}`);
      assert.equal(r.status, 200, `${prefix}${icon}`);
      assert.equal(r.headers.get('content-type'), 'image/png');
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.subarray(0, 4).toString('binary'), '\x89PNG');
    }

    for (const court of ['west', 'east', 'full'] as const) {
      const manRes = await fetch(`${BASE}${prefix}/manifest-${court}.webmanifest`);
      assert.equal(manRes.status, 200, `${prefix}/manifest-${court}.webmanifest`);
      assert.match(manRes.headers.get('content-type') || '', /manifest\+json|application\/json/);
      const courtMan = await manRes.json() as any;
      const start = `${prefix}/score/${court}`;
      assert.equal(courtMan.start_url, start, `${prefix} ${court} start_url`);
      assert.equal(courtMan.id, start, `${prefix} ${court} id`);
      assert.equal(courtMan.scope, prefix ? `${prefix}/` : '/');
      assert.equal(courtMan.display, 'standalone');
      assert.equal(courtMan.short_name, court === 'west' ? 'Upward West' : court === 'east' ? 'Upward East' : 'Upward Full');
      assert.ok(courtMan.icons.every((i: any) => String(i.src).startsWith(prefix || '/')));
    }

    const score = await fetch(`${BASE}${prefix}/score/west`);
    const html = await score.text();
    assert.equal(score.status, 200, `${prefix}/score/west`);
    assert.match(html, /apple-mobile-web-app-capable/);
    assert.match(html, /Switch court/);
    assert.match(score.headers.get('permissions-policy') || '', /screen-wake-lock=\(self\)/);
    if (prefix) {
      assert.match(html, /href="\/upwardbasketballscores\/manifest-west.webmanifest"/);
      assert.match(html, /data-root-href="\/manifest-west.webmanifest"/);
      assert.equal(html.includes('data-root-href="/upwardbasketballscores/'), false, 'data-root-href is not server-prefixed');
      assert.match(html, /href="\/upwardbasketballscores\/score.css"/);
      assert.match(html, /src="\/upwardbasketballscores\/score.js"/);
      assert.match(html, /apple-mobile-web-app-title" content="Upward West"/);
    } else {
      assert.match(html, /href="\/manifest-west.webmanifest"/);
    }
  }

  const kiosk = await fetch(BASE + '/upwardbasketballscores/guides/ipad-kiosk');
  const kioskHtml = await kiosk.text();
  assert.equal(kiosk.status, 200);
  assert.match(kioskHtml, /href="\/upwardbasketballscores\/admin\/guides"/);
  assert.match(kioskHtml, /href="\/upwardbasketballscores\/admin"/);
  assert.equal(kioskHtml.includes('/upwardbasketballscores/upwardbasketballscores/'), false, 'legacy kiosk links are not double-prefixed');
  assert.match(kioskHtml, /data-root-href="\/admin\/guides"/);
  assert.match(kioskHtml, /iPadOS 16\.4/);
  assert.equal((await fetch(BASE + '/upwardbasketballscores/admin/guides')).status, 200);

  const tv = await fetch(BASE + '/westcourt');
  assert.equal(tv.status, 200);
  const tvHtml = await tv.text();
  assert.match(tvHtml, /data-role="tv"/);
  assert.equal(tvHtml.includes('apple-mobile-web-app-capable'), false, 'TV pages stay browser/kiosk displays');
});
