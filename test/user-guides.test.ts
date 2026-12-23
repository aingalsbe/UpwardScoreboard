// Admin User Guides: allowlisted PDFs from docs/, Admin nav link, and both URL prefixes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChildProcess } from 'node:child_process';
import pg from 'pg';
import { GUIDE_PDFS, guideFile, DOCS_DIR } from '../src/guides.js';
import { startServer } from './_server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PUB = path.join(ROOT, 'public');
const noPub = !fs.existsSync(path.join(PUB, 'admin.html')) && 'public/ not present (image build)';
const noDocs = !fs.existsSync(path.join(DOCS_DIR, 'user-guides/UpwardScoreboard-Admin-Guide.pdf')) && 'docs PDFs not present';

test('guideFile resolves only the four allowlisted PDFs under docs/', { skip: noDocs }, () => {
  assert.deepEqual(Object.keys(GUIDE_PDFS).sort(), ['admin.pdf', 'game-day.pdf', 'gym-test-checklist.pdf', 'keeping-score.pdf']);
  for (const name of Object.keys(GUIDE_PDFS)) {
    const g = guideFile(`/guides/${name}`);
    assert.ok(g, name);
    assert.equal(g!.download, GUIDE_PDFS[name].download);
    assert.ok(g!.full.startsWith(DOCS_DIR + path.sep), g!.full);
    const buf = fs.readFileSync(g!.full);
    assert.equal(buf.subarray(0, 4).toString(), '%PDF', name);
  }
  for (const p of ['/guides/secret.pdf', '/guides/../user-guides/UpwardScoreboard-Admin-Guide.pdf', '/guides/admin.pdf.exe', '/admin.pdf', '/guides/', '/guides/admin.PDF']) {
    assert.equal(guideFile(p), null, p);
  }
});

test('Admin HTML links to User Guides; guides page lists the four PDFs', { skip: noPub }, () => {
  const admin = fs.readFileSync(path.join(PUB, 'admin.html'), 'utf8');
  assert.match(admin, /href="\/admin\/guides"[^>]*>User Guides/);
  assert.match(admin, /data-root-href="\/admin\/guides"/);
  const practice = fs.readFileSync(path.join(PUB, 'practice-admin.html'), 'utf8');
  assert.match(practice, /href="\/admin\/guides"/);
  const guides = fs.readFileSync(path.join(PUB, 'guides.html'), 'utf8');
  for (const href of ['/guides/admin.pdf', '/guides/game-day.pdf', '/guides/keeping-score.pdf', '/guides/gym-test-checklist.pdf']) {
    assert.ok(guides.includes(`href="${href}"`), href);
    assert.ok(guides.includes(`data-root-href="${href}"`), href);
  }
  assert.match(guides, /target="_blank"/);
  assert.match(guides, /upwardbasketballscores/);
  assert.match(guides, /href="\/guides\/ipad-kiosk"/);
  assert.match(guides, /iPad Scorer Kiosk Setup/);
  const kiosk = fs.readFileSync(path.join(PUB, 'ipad-kiosk.html'), 'utf8');
  assert.match(kiosk, /Add to Home Screen/);
  assert.match(kiosk, /Guided Access/);
  assert.match(kiosk, /Switch court/);
  assert.match(kiosk, /Full Court/);
  assert.match(kiosk, /iPadOS 16\.4/);
  assert.match(kiosk, /Auto-Lock/);
});

const BASE_URL = process.env.TEST_DATABASE_URL || '';
const skipDb = !BASE_URL ? 'TEST_DATABASE_URL not set' : !/test/i.test(new URL(BASE_URL).pathname) ? 'TEST_DATABASE_URL database name must contain "test"' : false;
let srv: ChildProcess | null = null;
after(() => { srv?.kill(); });

test('server: User Guides page and PDFs on root and legacy prefixes', { skip: skipDb || noDocs, timeout: 30_000 }, async () => {
  const u = new URL(BASE_URL);
  const name = u.pathname.slice(1) + '_guides';
  u.pathname = '/' + name;
  const admin = new pg.Client({ connectionString: BASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const started = await startServer({
    DATABASE_URL: u.toString(),
    ADMIN_PASSWORD: 'guides-test',
    TZ: 'America/Chicago',
    SEED: '',
    COURT_PINS: 'full:1111,west:2222,east:3333',
    SESSION_SECRET: 'guides-test-secret-long-enough',
  });
  srv = started.srv;
  const BASE = `http://127.0.0.1:${started.port}`;

  const pages = ['/admin/guides', '/admin/guides/', '/upwardbasketballscores/admin/guides', '/upwardbasketballscores/admin/guides/'];
  for (const p of pages) {
    const r = await fetch(BASE + p);
    const body = await r.text();
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type') || '', /text\/html/);
    assert.ok(body.includes('User Guides'), p);
    assert.ok(body.includes('/guides/admin.pdf'), p);
    assert.ok(body.includes('Keeping Score Guide'), p);
    assert.ok(body.includes('iPad Scorer Kiosk Setup'), p);
  }

  for (const p of ['/guides/ipad-kiosk', '/guides/ipad-kiosk/', '/upwardbasketballscores/guides/ipad-kiosk']) {
    const r = await fetch(BASE + p);
    const body = await r.text();
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type') || '', /text\/html/);
    assert.match(body, /Add to Home Screen/);
    assert.match(body, /Guided Access/);
    assert.match(body, /triple-click/i);
    assert.match(body, /iPadOS 16\.4/);
    if (p.startsWith('/upwardbasketballscores')) {
      assert.match(body, /href="\/upwardbasketballscores\/admin\/guides"/);
      assert.equal(body.includes('/upwardbasketballscores/upwardbasketballscores/'), false, p);
    }
  }

  const adminHtml = await (await fetch(BASE + '/admin')).text();
  assert.ok(adminHtml.includes('User Guides'), 'Admin nav includes User Guides');
  const adminLegacyRes = await fetch(BASE + '/upwardbasketballscores/admin');
  const adminLegacy = await adminLegacyRes.text();
  assert.equal(adminLegacyRes.status, 200);
  assert.ok(adminLegacy.includes('Admin · Upward Basketball and Cheer'), 'legacy /upwardbasketballscores/admin serves Admin, not a court TV');
  assert.ok(adminLegacy.includes('User Guides'), 'legacy Admin nav includes User Guides');

  for (const prefix of ['', '/upwardbasketballscores']) {
    for (const name of Object.keys(GUIDE_PDFS)) {
      const r = await fetch(`${BASE}${prefix}/guides/${name}`);
      assert.equal(r.status, 200, `${prefix}/guides/${name}`);
      assert.equal(r.headers.get('content-type'), 'application/pdf');
      assert.match(r.headers.get('content-disposition') || '', /inline/);
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.subarray(0, 4).toString(), '%PDF');
      assert.ok(buf.length > 1000, name);
    }
  }

  for (const p of ['/guides/nope.pdf', '/guides/../user-guides/UpwardScoreboard-Admin-Guide.pdf', '/upwardbasketballscores/guides/nope.pdf', '/guides/admin.html']) {
    assert.equal((await fetch(BASE + p)).status, 404, p);
  }
});
