// Season practice range (settings practice_start/practice_end, written by the season importer from the practice CSVs).
// The lobby idle line and the Practice screens count from the shown day (or ?at=) and never show a practice outside
// the range; with no range (demo data) practice stays weekly. Unit tests always run; the DB + browser part needs
// TEST_DATABASE_URL (own database "<name>_prange", wiped) and Chrome (CHROME_PATH or /usr/bin/google-chrome).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { practiceDisplayOf } from '../src/practice.js';
import { buildSeasonPlan, readSeasonCsvs, practiceRangeOf, formatSeasonReport } from '../src/season-import.js';
import { startServer } from './_server.js';
import { LOCKER_ROOMS, teamLocker, cheerLocker } from '../src/season-config.js';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const noPub = !fs.existsSync(path.join(PUB, 'next-event.js')) && 'public/ not present';
const ev = () => import(path.join(PUB, 'next-event.js'));
const pv = () => import(path.join(PUB, 'practice-view.js'));
const RANGE = { start: '2027-01-04', end: '2027-03-04' };
const week = {
  days: [1, 2, 3, 4].map((day) => ({ day, start: '17:00', end: day === 3 ? '18:00' : '21:00' })),
  basketball: [1, 2, 3, 4].map((day) => ({ day, start: '17:00', court: 'west1' })),
  cheer: [1, 4].map((day) => ({ day, room: 'Room 20' })),
};
const GAME_DAYS = [{ date: '2027-01-15', first: '17:15' }, { date: '2027-01-16', first: '08:00' }, { date: '2027-03-06', first: '08:00' }];

test('importer: practice range = min/max dated practice row (real CSVs: Jan 4 – Mar 4, 2027)', () => {
  const plan = buildSeasonPlan(readSeasonCsvs());
  assert.deepEqual(plan.practiceRange, RANGE);
  assert.match(formatSeasonReport(plan), /Practice dates: 2027-01-04 to 2027-03-04/);
  assert.deepEqual(practiceRangeOf(['2027-02-01', '2027-01-05', '2027-03-01']), { start: '2027-01-05', end: '2027-03-01' });
  assert.throws(() => practiceRangeOf([]), /no dated rows/);
});

test('nextEvent: counts from the shown day; practice only inside the range; nothing after it', { skip: noPub }, async () => {
  const { nextEvent, nextEventText } = await ev();
  const P = { ...week, range: RANGE };
  // The bug: Sat Jan 16 at 20:05 -> Mon Jan 18 (not the real-date Nov 2).
  const sat = nextEvent({ today: '2027-01-16', now: '20:05', gameDays: GAME_DAYS, practice: P });
  assert.deepEqual(sat, { type: 'practice', date: '2027-01-18', time: '17:00' });
  assert.equal(nextEventText(sat, '2027-01-16', true), 'Next: Practice Monday, Jan 18 · 5:00 PM');
  // Before the range: the first practice date, or an earlier game day.
  assert.deepEqual(nextEvent({ today: '2026-10-30', now: '22:00', gameDays: [], practice: P }), { type: 'practice', date: '2027-01-04', time: '17:00' });
  assert.deepEqual(nextEvent({ today: '2026-10-30', now: '22:00', gameDays: GAME_DAYS, practice: P }).date, '2027-01-04');
  assert.deepEqual(nextEvent({ today: '2027-01-02', now: '12:00', gameDays: [{ date: '2027-01-02', first: '13:00' }], practice: P }), { type: 'game', date: '2027-01-02', time: '13:00' });
  // Last practice night: Thu Mar 4 counts until it ends; after that only the Mar 6 games, then nothing (no line).
  assert.deepEqual(nextEvent({ today: '2027-03-04', now: '18:00', practice: P }), { type: 'practice', date: '2027-03-04', time: '17:00', now: true });
  assert.equal(nextEvent({ today: '2027-03-04', now: '21:30', practice: P }), null);
  assert.deepEqual(nextEvent({ today: '2027-03-04', now: '21:30', gameDays: GAME_DAYS, practice: P }), { type: 'game', date: '2027-03-06', time: '08:00' });
  const done = nextEvent({ today: '2027-03-06', now: '20:05', gameDays: GAME_DAYS, practice: P });
  assert.equal(done, null);
  assert.equal(nextEventText(done, '2027-03-06', true), null, 'season over: no next-event line');
  assert.equal(nextEventText(null, '2027-03-06'), 'No games or practices scheduled', 'no range: old text');
  // Kind: cheer is Mon/Thu only -> after Tue Mar 2 the next cheer night is Thu Mar 4; after Thu nothing.
  assert.equal(nextEvent({ today: '2027-03-02', now: '22:00', practice: P, kind: 'cheer' }).date, '2027-03-04');
  assert.equal(nextEvent({ today: '2027-03-05', now: '08:00', practice: P, kind: 'cheer' }), null);
  // No range (demo): weekly forever.
  assert.deepEqual(nextEvent({ today: '2027-03-06', now: '20:05', practice: week }), { type: 'practice', date: '2027-03-08', time: '17:00' });
  assert.deepEqual(nextEvent({ today: '2026-10-30', now: '22:00', practice: week }), { type: 'practice', date: '2026-11-02', time: '17:00' });
});

test('practiceDisplayDay == practiceDisplayOf with a range: before -> Mon Jan 4 preview; after Mar 4 -> over', { skip: noPub }, async () => {
  const { practiceDisplayDay, planPractice } = await pv();
  const P = { ...week, range: RANGE };
  const cases: [string, number, string | null, object][] = [
    ['2026-10-30', 5, null, { date: '2027-01-04', dow: 1, today: false }],
    ['2026-10-30', 5, 'cheer', { date: '2027-01-04', dow: 1, today: false }],
    ['2027-01-02', 6, 'basketball', { date: '2027-01-04', dow: 1, today: false }],
    ['2027-01-04', 1, 'basketball', { date: '2027-01-04', dow: 1, today: true }],
    ['2027-01-16', 6, 'basketball', { date: '2027-01-18', dow: 1, today: false }],
    ['2027-01-16', 6, 'cheer', { date: '2027-01-18', dow: 1, today: false }],
    ['2027-03-04', 4, 'basketball', { date: '2027-03-04', dow: 4, today: true }],
    ['2027-03-03', 3, 'cheer', { date: '2027-03-04', dow: 4, today: false }],
    ['2027-03-05', 5, 'basketball', { date: '2027-03-05', dow: 5, today: true, over: true }],
    ['2027-03-06', 6, null, { date: '2027-03-06', dow: 6, today: true, over: true }],
  ];
  for (const [today, dow, kind, want] of cases) {
    assert.deepEqual(practiceDisplayDay(P, kind, today, dow), want, `js ${today} ${kind}`);
    assert.deepEqual(practiceDisplayOf(P as any, kind as any, today, dow), want, `ts ${today} ${kind}`);
  }
  // No range: unchanged weekly behaviour.
  assert.deepEqual(practiceDisplayDay(week, 'basketball', '2027-03-06', 6), { date: '2027-03-08', dow: 1, today: false });
  assert.deepEqual(practiceDisplayOf(week as any, null, '2026-10-30', 5), { date: '2026-11-02', dow: 1, today: false });
  // 'over' plans idle even on a weekday that has slots.
  const data = { ...P, basketball: P.basketball.map((x) => ({ ...x, team: { name: 'T' } })) };
  assert.equal(planPractice(data, 'basketball', 1, '17:30', 'over').mode, 'idle');
  assert.equal(planPractice(data, 'basketball', 1, '17:30', 'future').mode, 'practice');
});

test('previewDateLabel: dated header only for a preview 7+ days ahead (QA R28 N2)', async () => {
  const { previewDateLabel } = await pv();
  assert.equal(previewDateLabel('2027-01-04', '2026-10-30'), 'MON JAN 4');
  assert.equal(previewDateLabel('2027-01-11', '2027-01-04'), 'MON JAN 11');
  assert.equal(previewDateLabel('2027-01-04', '2027-01-01'), null, 'Fri -> Mon is this coming week');
  assert.equal(previewDateLabel('2027-01-04', '2027-01-04'), null);
  assert.equal(previewDateLabel(null, '2027-01-04'), null);
});

test('locker rooms: fixed court rule (Cheer 1; West/Full CH-5; East 2-3); a stored locker overrides', () => {
  assert.deepEqual(LOCKER_ROOMS, { cheer: '1', west: { home: 'CH', away: '5' }, east: { home: '2', away: '3' }, full: { home: 'CH', away: '5' } });
  assert.equal(teamLocker('west', 'home'), 'CH'); assert.equal(teamLocker('west', 'away'), '5');
  assert.equal(teamLocker('east', 'home', null), '2'); assert.equal(teamLocker('east', 'away', ''), '3');
  assert.equal(teamLocker('full', 'home'), 'CH'); assert.equal(teamLocker('full', 'away'), '5');
  assert.equal(teamLocker(null, 'home'), null); assert.equal(teamLocker('nope', 'away'), null);
  assert.equal(teamLocker('east', 'home', '7'), '7', 'override wins');
  assert.equal(cheerLocker(null), '1'); assert.equal(cheerLocker(' '), '1'); assert.equal(cheerLocker('4'), '4');
  // QA R28 N3: a stored "0" (or blank) means none -> the rule; "10" is a real room.
  assert.equal(teamLocker('west', 'away', '0'), '5'); assert.equal(teamLocker('east', 'home', ' 00 '), '2'); assert.equal(teamLocker('east', 'home', '\t'), '2');
  assert.equal(teamLocker('east', 'home', '10'), '10'); assert.equal(cheerLocker('0'), '1'); assert.equal(cheerLocker('20'), '20');
});

// ---------------------------------------------------------------- DB + server + browser
const BASE_URL = process.env.TEST_DATABASE_URL || '';
const skip = !BASE_URL ? 'TEST_DATABASE_URL not set' : !/test/i.test(new URL(BASE_URL).pathname) ? 'TEST_DATABASE_URL database name must contain "test" (it is wiped)' : false;
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
let db: typeof import('../src/db.js');
let srv: ChildProcess | null = null;
let URL_ = '';

before(async () => {
  if (skip) return;
  const u = new URL(BASE_URL); const name = u.pathname.slice(1) + '_prange'; u.pathname = '/' + name; URL_ = u.toString();
  const admin = new pg.Client({ connectionString: BASE_URL }); await admin.connect();
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rowCount) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  process.env.DATABASE_URL = URL_; process.env.TZ = 'America/Chicago';
  db = await import('../src/db.js');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
});
after(async () => { srv?.kill(); await db?.pool.end(); });

test('DB: importer writes practice_start/end; /api/public/practice + lobby/practice screens use them (test clock, ?at=)', { skip, timeout: 240_000 }, async () => {
  const season = await import('../src/seed-season.js');
  await db.migrate();
  const settings = async () => Object.fromEntries((await db.pool.query(`SELECT key, value FROM settings WHERE key IN ('season_data','practice_start','practice_end')`)).rows.map((r) => [r.key, r.value]));
  assert.deepEqual(await settings(), {}, 'no range before the import');
  const dry = await season.seedSeason({ dryRun: true });
  assert.match(dry.report, /Practice dates: 2027-01-04 to 2027-03-04/);
  assert.deepEqual(await settings(), {}, 'dry run writes no range');
  await season.seedSeason({});
  assert.deepEqual(await settings(), { season_data: '2027', practice_start: '2027-01-04', practice_end: '2027-03-04' });

  const run = async (now: string) => {
    srv?.kill();
    const s = await startServer({ DATABASE_URL: URL_, ADMIN_PASSWORD: 'prange-admin', TZ: 'America/Chicago', SEED: '', SCOREBOARD_TEST_CLOCK: '1', SCOREBOARD_TEST_NOW: now });
    srv = s.srv; return `http://127.0.0.1:${s.port}`;
  };
  const getJson = async (u: string) => { const r = await fetch(u); assert.equal(r.status, 200); return r.json() as Promise<any>; };

  // Fri Oct 30, 2026 (before the range): server display = Mon Jan 4.
  let base = await run('2026-10-30T22:00:00-05:00');
  let pr = await getJson(base + '/api/public/practice');
  assert.deepEqual(pr.range, RANGE);
  assert.deepEqual(pr.display, { date: '2027-01-04', dow: 1, today: false });

  // Lockers: the imported season stores none (the CSVs have no locker column); every payload derives them.
  assert.equal(Number((await db.pool.query(`SELECT count(*)::int n FROM games WHERE home_locker IS NOT NULL OR away_locker IS NOT NULL`)).rows[0].n), 0);
  assert.equal(Number((await db.pool.query(`SELECT count(*)::int n FROM cheer_slots WHERE locker IS NOT NULL`)).rows[0].n), 0);
  for (const date of ['2027-01-15', '2027-01-16']) {
    const sc = await getJson(base + '/api/public/schedule?date=' + date);
    assert.ok(sc.games.length > 0);
    for (const g of sc.games) {
      assert.equal(g.home.locker, (LOCKER_ROOMS as any)[g.court].home, `${g.id} ${g.court} home`);
      assert.equal(g.away.locker, (LOCKER_ROOMS as any)[g.court].away, `${g.id} ${g.court} away`);
    }
    assert.ok(sc.cheerSlots.every((c: any) => c.locker === '1'));
    if (date === '2027-01-16') assert.ok(sc.cheerSlots.length > 0, 'Saturday has cheer'); // Friday has none in the CSV
  }
  // A stored per-game locker overrides the rule (then put back).
  const g0 = (await getJson(base + '/api/public/schedule?date=2027-01-16')).games.find((g: any) => g.court === 'east');
  await db.pool.query(`UPDATE games SET home_locker = '9' WHERE id = $1`, [g0.id]);
  assert.equal((await getJson(base + '/api/public/schedule?date=2027-01-16')).games.find((g: any) => g.id === g0.id).home.locker, '9');
  await db.pool.query(`UPDATE games SET home_locker = NULL WHERE id = $1`, [g0.id]);

  const browserOk = fs.existsSync(CHROME);
  let pw: any = null; try { pw = await import('playwright-core' as string); } catch { /* optional */ }
  if (browserOk && pw) {
    const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const text = async (url: string, sel: string, want?: RegExp) => {
      await page.goto(url);
      if (want) await page.waitForFunction(([s, w]: [string, string]) => new RegExp(w).test(document.querySelector(s)?.textContent || ''), [sel, want.source], { timeout: 15_000 });
      else await page.waitForSelector(sel, { timeout: 15_000 });
      await page.waitForTimeout(500);
      return ((await page.textContent(sel)) || '').trim();
    };
    // The bug: Jan 16 at 20:05 (real clock Oct 30) said "Next: Practice Monday, Nov 2".
    assert.equal(await text(base + '/lobby?date=2027-01-16&at=20:05', '[data-bind="idle-next"]', /Next:/), 'Next: Practice Monday, Jan 18 · 5:00 PM');
    assert.equal(await text(base + '/lobby?date=2027-01-16&at=20:05', '[data-bind="idle-title"]'), 'No more games');
    // Lobby cards: Sat 8:10 split (West CH/5, East 2/3, cheer 1); Full (CH/5); pill text = textContent; tip-off band keeps lockers.
    const lockers = async (url: string) => {
      await page.goto(url); await page.waitForSelector('[data-row="home"]', { timeout: 15_000 }); await page.waitForTimeout(800);
      return page.$$eval('[data-row]', (rows: any[]) => rows.map((r) => `${r.dataset.row}:${[...(r.querySelector('[data-bind="locker"]')?.children || [])].map((c: any) => c.textContent.trim()).join(' ')}`).join(' | '));
    };
    assert.equal(await lockers(base + '/lobby?date=2027-01-16&at=08:10'), 'home:Locker Room CH | away:Locker Room 5 | home:Locker Room 2 | away:Locker Room 3 | cheer:Locker Room 1 | home:Locker Room CH | away:Locker Room 5 | home:Locker Room 2 | away:Locker Room 3 | cheer:Locker Room 1');
    assert.equal(await lockers(base + '/lobby?date=2027-01-16&at=08:20'), 'home:Locker Room CH | away:Locker Room 5 | home:Locker Room 2 | away:Locker Room 3 | cheer:Locker Room 1 | home:Locker Room CH | away:Locker Room 5 | home:Locker Room 2 | away:Locker Room 3 | cheer:Locker Room 1', 'tip-off band');
    assert.match(await lockers(base + '/lobby?date=2027-01-16&at=14:10'), /^home:Locker Room CH \| away:Locker Room 5( \| cheer:Locker Room 1)? \| home:Locker Room CH \| away:Locker Room 5/);
    // QA R28: tip-off sits under the coach (not in the score cell); long names + coaches are never clipped/wrapped.
    for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 1024 }, { width: 1080, height: 1920 }]) {
      await page.setViewportSize(vp);
      await page.goto(base + '/lobby?date=2027-01-16&at=12:50'); await page.waitForSelector('[data-bind="tipoff"]', { timeout: 15_000 }); await page.waitForTimeout(800);
      const r: any[] = await page.$$eval('[data-bind="tipoff"]', (els: any[]) => els.map((e) => {
        const row = e.closest('.row'); const nm = row.querySelector('.name'); const co = row.querySelector('.coach');
        return { inWho: !!e.closest('.who .txt'), text: e.textContent, name: nm.textContent, clipped: nm.scrollWidth > nm.clientWidth + 1,
          coachLines: Math.round(co.getBoundingClientRect().height / parseFloat(getComputedStyle(co).lineHeight || '0') || 1) };
      }));
      assert.ok(r.length >= 2, JSON.stringify(r));
      for (const x of r) {
        assert.ok(x.inWho, 'tip-off under the name block');
        assert.equal(x.text, 'Tip-Off: 1:00 PM');
        assert.equal(x.clipped, false, `${x.name} clipped at ${vp.width}x${vp.height}`);
      }
      assert.deepEqual(r.map((x) => x.name).sort(), ['Lady Bearcats', 'Lady Cardinals']);
    }
    // QA R29 (B1) fit-to-height: every band fits the stage (no element below 1080 stage px) and no name is clipped.
    const fit = async (date: string, at: string) => {
      await page.goto(`${base}/lobby?date=${date}&at=${at}`);
      await page.waitForFunction(() => document.documentElement.dataset.empty !== undefined && document.fonts.status === 'loaded', null, { timeout: 15_000 });
      await page.waitForTimeout(400);
      return page.evaluate(() => {
        const br = document.body.getBoundingClientRect(); const k = br.height / 1080; let bottom = 0;
        for (const el of document.querySelectorAll('main *')) { const r = el.getBoundingClientRect(); if (r.height) bottom = Math.max(bottom, (r.bottom - br.top) / k); }
        return { slack: Math.round(1080 - bottom), empty: document.documentElement.dataset.empty === 'true', rows: document.querySelectorAll('main [data-row]').length,
          density: document.documentElement.dataset.density || 'normal', k: document.documentElement.style.getPropertyValue('--fit-k') || '',
          names: [...document.querySelectorAll('main [data-row]')].map((r: any) => r.querySelector('.name')?.textContent),
          pills: [...document.querySelectorAll('main [data-bind="locker"]:not([data-empty])')].map((p: any) => [...p.children].map((c: any) => c.textContent.trim()).join(' ')),
          pillClip: [...document.querySelectorAll('main [data-bind="locker"]:not([data-empty]) *')].filter((e: any) => e.scrollWidth > e.clientWidth + 1).map((e: any) => e.textContent),
          clipped: [...document.querySelectorAll('main .who .name')].filter((n: any) => n.scrollWidth > n.clientWidth + 1).map((n: any) => n.textContent) };
      });
    };
    const VPS = [[1920, 1080], [1366, 768], [3840, 2160], [1280, 1024], [1080, 1920]];
    for (const [width, height] of VPS) {
      await page.setViewportSize({ width, height });
      for (const at of ['13:05', '14:05']) {
        const m = await fit('2027-01-16', at);
        assert.ok(m.slack >= 0, `${at} ${width}x${height} overflows by ${-m.slack}px (${m.density} ${m.k})`);
        assert.deepEqual(m.clipped, [], `${at} ${width}x${height} clipped names`);
        assert.ok(m.names.includes('Cheer Angels'), `${at} ${width}x${height} shows the up-next cheer row`);
        if (at === '14:05') assert.ok(m.names.includes('Firecrackers'), `14:05 ${width}x${height} shows the 2nd cheer squad`);
        assert.deepEqual(m.pillClip, [], `${at} ${width}x${height} pill text clipped`);
        assert.ok(m.pills.includes('Locker Room CH') && m.pills.includes('Locker Room 5') && m.pills.includes('Locker Room 1'), `${at} pills: ${m.pills.join(',')}`);
        assert.ok(m.pills.every((t: string) => /^Locker Room \w+$/.test(t)), m.pills.join(','));
      }
    }
    // Slack scan: every Saturday hour 8:00-20:00 (:00 :05 :35 :50) + Friday 17:00-21:00, at 1920x1080 and 1366x768.
    const scan: any[] = [];
    const hrs = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i).flatMap((h) => ['00', '05', '35', '50'].map((mm) => `${String(h).padStart(2, '0')}:${mm}`));
    for (const [width, height] of [[1920, 1080], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      for (const [date, times] of [['2027-01-16', hrs(8, 20)], ['2027-01-15', hrs(17, 21)]] as [string, string[]][]) for (const at of times) {
        const m = await fit(date, at); if (m.empty) continue;
        scan.push({ vp: `${width}x${height}`, date, at, pills: m.pills, pillClip: m.pillClip, slack: m.slack, density: m.density, k: m.k, rows: m.rows, clipped: m.clipped });
        assert.ok(m.slack >= 0, `${date} ${at} ${width}x${height} overflows by ${-m.slack}px`);
        assert.deepEqual(m.clipped, [], `${date} ${at} ${width}x${height} clipped names`);
        assert.deepEqual(m.pillClip, [], `${date} ${at} ${width}x${height} pill text clipped`);
      }
    }
    if (process.env.FIT_SCAN_OUT) fs.writeFileSync(process.env.FIT_SCAN_OUT, JSON.stringify(scan, null, 1));
    await page.setViewportSize({ width: 1920, height: 1080 });
    // Mar 6 after the last game: no practice left, no game left -> no line.
    await page.goto(base + '/lobby?date=2027-03-06&at=20:05');
    await page.waitForSelector('[data-bind="idle-title"]', { timeout: 15_000 }); await page.waitForTimeout(1500);
    assert.equal(((await page.textContent('[data-bind="idle-next"]')) || '').trim(), '');
    // Mar 5 (Fri) at 20:05 has games on Mar 6 -> the game line, never a practice.
    await page.goto(base + '/lobby?date=2027-03-05&at=21:30'); await page.waitForTimeout(2500);
    const mar5 = ((await page.textContent('[data-bind="idle-next"]').catch(() => '')) || '').trim();
    assert.ok(!/Practice/.test(mar5), mar5);
    // Practice screen before the range: Monday Jan 4 preview.
    await page.goto(base + '/practice/basketball'); await page.waitForTimeout(2500);
    assert.match(await page.textContent('body'), /Starts Monday 5:00 PM/);
    assert.equal(await page.getAttribute('body', 'data-mode'), 'practice');
    assert.equal(await page.getAttribute('body', 'data-day'), 'mon');
    // QA R28 N2: a preview in a later week carries the date (lobby style).
    assert.match(((await page.textContent('[data-bind="header"]')) || '').trim(), /^MON JAN 4 · \d{1,2}:00 PM$/);
    await page.goto(base + '/practice/cheer'); await page.waitForTimeout(2500);
    assert.equal(((await page.textContent('[data-bind="header"]')) || '').trim(), 'MON JAN 4 CHEER · 6:00–7:00 PM');

    // Fri Mar 5, 2027 (after the last practice): idle, no next practice (next line is the Mar 6 games).
    base = await run('2027-03-05T18:00:00-06:00');
    pr = await getJson(base + '/api/public/practice');
    assert.equal(pr.display.over, true);
    for (const kind of ['basketball', 'cheer']) {
      await page.goto(base + '/practice/' + kind); await page.waitForTimeout(2500);
      assert.equal(await page.getAttribute('body', 'data-mode'), 'idle', kind);
      const next = ((await page.textContent('[data-bind="next"]').catch(() => '')) || '').trim();
      assert.equal(next, 'Next: Games Saturday, Mar 6 · First tip-off 8:00 AM', kind);
    }
    // Sun Mar 7: nothing left at all -> idle, no next line.
    base = await run('2027-03-07T12:00:00-06:00');
    await page.goto(base + '/practice/basketball'); await page.waitForTimeout(2500);
    assert.equal(await page.getAttribute('body', 'data-mode'), 'idle');
    assert.equal(await page.$('[data-bind="next"]'), null);
    await browser.close();
  }

  // Demo reset clears the range (and the marker): weekly behaviour again.
  srv?.kill(); srv = null;
  await db.seedDemo('reset', Date.parse('2026-10-30T22:00:00-05:00'));
  assert.deepEqual(await settings(), {}, 'demo reset clears season_data + practice range');
  base = await run('2026-10-30T22:00:00-05:00');
  pr = await getJson(base + '/api/public/practice');
  assert.equal(pr.range, null, 'no range -> null');
});
