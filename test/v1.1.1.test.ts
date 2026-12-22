// Release v1.1.1 regression & feature tests:
// - START_GAME/REOPEN undo boundaries & isUntouchedGame
// - Wednesday empty basketball hour skipping, Cheer 6:00-7:00 PM + exception times, Practice blackouts
// - Lobby single-slot & whole-day cancellations + nextEvent skipping cancelled days/blackouts
// - High-cut-through arena horn buzzer + Split TV mutePractice
// - Integration API/WS: health, security headers, 60-char coach, logo preservation, cancel/restore single & day,
//   WS unload untouched game, practice blackouts silencing court clock, Festive look toggle, Test Buzzer endpoints.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChildProcess } from 'node:child_process';
import pg from 'pg';
import WebSocket from 'ws';
import { newHistory, initialState, dispatch, undo, isUntouchedGame } from '../src/game.js';
import { slotsForDate } from '../src/practice-clock.js';
import { startServer } from './_server.js';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const noPub = !fs.existsSync(path.join(PUB, 'buzzer.js')) && 'public/ not present (image build)';

test('v1.1.1 game state: START_GAME and REOPEN are undo boundaries; isUntouchedGame tracks virgin active games', () => {
  const T0 = 1_700_000_000_000;
  let h = newHistory(initialState());
  h = dispatch(h, { type: 'START_GAME' }, T0);
  assert.equal(h.past.length, 0, 'START_GAME clears past');
  assert.equal(isUntouchedGame(h), true, 'fresh active game is untouched');

  const scored = dispatch(h, { type: 'SCORE', team: 'home', pts: 2 }, T0 + 1000);
  assert.equal(isUntouchedGame(scored), false, 'scoring marks game touched');
  const undone = undo(scored, T0 + 2000);
  assert.equal(undone.present.status, 'active', 'cannot undo past START_GAME back to scheduled');

  const clocked = dispatch(h, { type: 'CLOCK_START' }, T0 + 1000);
  assert.equal(isUntouchedGame(clocked), false, 'starting clock marks game touched');

  const ended = dispatch(scored, { type: 'END_GAME' }, T0 + 5000);
  const reopened = dispatch(ended, { type: 'REOPEN' }, T0 + 6000);
  assert.equal(reopened.past.length, 0, 'REOPEN clears past so scorekeeper cannot undo across reopen');
  assert.equal(isUntouchedGame(reopened), false, 'reopened game with score is not untouched');
});

test('v1.1.1 practice-view: skips empty basketball hours, shows Cheer 6:00-7:00 PM header & exception times, detects blackouts', { skip: noPub }, async () => {
  const pv = await import(path.join(PUB, 'practice-view.js'));
  const t = (name: string) => ({ name, coach: 'Alex Smith', logo: null });
  const data = {
    days: [
      { day: 1, start: '17:00', end: '21:00', cheerStart: '18:00', cheerEnd: '19:00' },
      { day: 3, start: '17:00', end: '20:00' }, // stale wide Wed window with only 17:00 populated
    ],
    basketball: [{ day: 3, start: '17:00', court: 'west1', team: t('Heat') }],
    cheer: [
      { day: 1, room: 'Room 10', squad: t('Spark') },
      { day: 1, room: 'Room 20', start: '18:30', end: '19:30', squad: t('Spirit Squad') },
    ],
    blackouts: [{ date: '2027-01-06', reason: 'Snow Day' }],
  };
  // Wednesday empty 18:00 & 19:00 hours are skipped; at 17:30 it stays on 17:00 (only 1 page).
  const wed = pv.planPractice(data, 'basketball', 3, '17:30');
  assert.equal(wed.pages.length, 1);
  assert.equal(wed.pages[0].time, '17:00');
  assert.equal(wed.current, 0);

  // Monday cheer uses 6:00-7:00 PM in header and future preview text; Spirit Squad stays open until 7:45 PM (7:30 + 15m).
  const monFuture = pv.planPractice(data, 'cheer', 1, '10:00', 'future');
  assert.equal(monFuture.header, 'MONDAY CHEER · 6:00–7:00 PM');
  assert.equal(monFuture.startsText, 'Starts Monday 6:00 PM');
  assert.deepEqual(monFuture.cheerDefault, { start: '18:00', end: '19:00' });
  assert.equal(pv.timeRangeLabel('18:30', '19:30'), '6:30–7:30 PM');
  assert.equal(pv.planPractice(data, 'cheer', 1, '19:35').mode, 'practice', 'window covers Spirit Squad 7:30 PM end');
  assert.equal(pv.blackoutFor(data, '2027-01-06')?.reason, 'Snow Day');
  assert.equal(pv.blackoutFor(data, '2027-01-07'), null);

  // practice-clock.ts silences blacked-out dates
  assert.deepEqual(slotsForDate(data as any, '2027-01-06'), [], 'blacked-out date produces 0 practice clock slots');
  assert.equal(slotsForDate(data as any, '2027-01-13').length, 1, 'normal Wednesday still produces 1 slot');
});

test('v1.1.1 lobby-view & next-event: single-slot & whole-day cancellations, nextEvent skips cancelled days & blackouts', { skip: noPub }, async () => {
  const lv = await import(path.join(PUB, 'lobby-view.js'));
  const ne = await import(path.join(PUB, 'next-event.js'));

  const g = (id: number, court: string, time: string, status: string, cancelReason: string | null = null) => ({
    id, court, time, status, cancelReason,
    home: { name: 'A', coach: null, locker: null, logo: null, score: 0 },
    away: { name: 'B', coach: null, locker: null, logo: null, score: 0 },
  });

  // Whole day cancelled
  const allCanc = lv.planLobby([g(1, 'west', '09:00', 'cancelled', 'Ice storm'), g(2, 'east', '09:00', 'cancelled', 'Ice storm')]);
  assert.equal(allCanc.empty, true);
  assert.equal(allCanc.allCancelled, true);
  assert.equal(allCanc.cancelReason, 'Ice storm');
  assert.equal(lv.idleTitle(true, '2027-01-16', '2027-01-16', true), 'Games cancelled today');

  // One court cancelled at 09:00 while the other court is scheduled at 09:00 -> cancelled card fills the empty half
  const halfCanc = lv.planLobby([g(1, 'west', '09:00', 'scheduled'), g(2, 'east', '09:00', 'cancelled', 'Coach sick')]);
  assert.equal(halfCanc.empty, false);
  assert.equal(halfCanc.next.courts.west.id, 1);
  assert.equal(halfCanc.next.courts.east.status, 'cancelled');

  // nextEvent skips fully-cancelled game days and blacked-out practice nights, and uses cheerStart
  const ev = ne.nextEvent({
    today: '2027-01-16',
    now: '08:00',
    gameDays: [
      { date: '2027-01-16', first: '09:00', games: 6, cancelled: 6 }, // fully cancelled -> skipped
      { date: '2027-01-22', first: '18:00', games: 4, cancelled: 0 },
    ],
    practice: {
      days: [{ day: 1, start: '17:00', end: '21:00', cheerStart: '18:00', cheerEnd: '19:00' }],
      basketball: [{ day: 1, start: '17:00' }],
      cheer: [{ day: 1, room: 'Room 10' }],
      blackouts: [{ date: '2027-01-18', reason: 'MLK Day' }],
    },
    kind: 'cheer',
  });
  assert.deepEqual(ev, { type: 'game', date: '2027-01-22', time: '18:00' }, 'skips cancelled Jan 16 games & MLK Day blackout Jan 18');

  const cheerNext = ne.nextEvent({
    today: '2027-01-17',
    now: '12:00',
    gameDays: [],
    practice: {
      days: [{ day: 1, start: '17:00', end: '21:00', cheerStart: '18:00', cheerEnd: '19:00' }],
      basketball: [],
      cheer: [{ day: 1, room: 'Room 10' }],
      blackouts: [],
    },
    kind: 'cheer',
  });
  assert.deepEqual(cheerNext, { type: 'practice', date: '2027-01-18', time: '18:00' }, 'uses cheerStart 18:00');
});

test('v1.1.1 buzzer: mechanical scoreboard horn (PeriodicWave, 3-band rattle, gym echo, compressor) and Split TV mutePractice', { skip: noPub }, async () => {
  const store = new Map<string, string>();
  const g = globalThis as any;
  g.window = { addEventListener() {}, AudioContext: undefined };
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  const { createBuzzer, BUZZER_F0, BUZZER_HARMONICS, BUZZER_RATTLE_BANDS } = await import(path.join(PUB, 'buzzer.js'));
  assert.ok(BUZZER_F0 > 59 && BUZZER_F0 < 61, '60 Hz AC mechanical fundamental');
  assert.equal(BUZZER_HARMONICS.real.length, 97, '96 measured harmonics');
  assert.equal(BUZZER_HARMONICS.imag.length, 97, '96 measured harmonics');
  assert.equal(BUZZER_RATTLE_BANDS.length, 3, '3 horn-bell rattle resonators');

  const filters: string[] = [];
  let compressed = 0, oscCount = 0, periodicWaves = 0, convolvers = 0, stops = 0;
  const stopTimes: number[] = [];
  class RichCtx {
    state = 'running'; currentTime = 0; sampleRate = 44100; destination = {}; onstatechange: any = null;
    resume() { return Promise.resolve(); }
    createPeriodicWave(r: Float32Array, im: Float32Array) { periodicWaves++; return { r, im }; }
    createBuffer(ch: number, len: number) {
      const chs = Array.from({ length: ch }, () => new Float32Array(len));
      return { numberOfChannels: ch, length: len, getChannelData: (i: number) => chs[i] };
    }
    createBufferSource() { return { buffer: null as any, loop: false, connect() {}, start() {}, stop() { stops++; } }; }
    createConvolver() { convolvers++; return { buffer: null as any, connect() {} }; }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} }, connect() {} }; }
    createBiquadFilter() { const f = { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect() { filters.push(this.type); } }; return f; }
    createDynamicsCompressor() { compressed++; return { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, connect() {} }; }
    createOscillator() {
      oscCount++;
      return {
        type: '', frequency: { value: 0 },
        setPeriodicWave() {},
        connect() {},
        start() {},
        stop(t: number) { stops++; stopTimes.push(t); },
      };
    }
  }
  const root = { dataset: {} as any, classList: { list: new Set<string>(), add(c: string) { this.list.add(c); }, remove(c: string) { this.list.delete(c); } } };
  const b = createBuzzer({ root, AudioCtx: RichCtx });
  assert.equal(b.play(3000), true);
  assert.equal(periodicWaves, 1, 'caches PeriodicWave for measured harmonics');
  assert.deepEqual(filters, ['bandpass', 'bandpass', 'bandpass'], '3-band mechanical bell rattle');
  assert.equal(convolvers, 1, 'uses ConvolverNode for gym echo tail');
  assert.equal(compressed, 1, 'uses DynamicsCompressorNode');
  assert.equal(oscCount, 4, '2 PeriodicWave voices + drift LFO + 60 Hz rattle AM LFO');

  // 5-second practice buzzer sustains full 5 s and stops previous buzz cleanly without overlap
  const prevStops = stops;
  stopTimes.length = 0;
  assert.equal(b.play(5000), true);
  assert.ok(stops > prevStops + 4, 'previous buzz nodes stopped on repeat trigger');
  assert.ok(stopTimes.some((t) => t > 4.9), '5 s practice duration applied to synth nodes');
  assert.equal(periodicWaves, 1, 'reuses cached PeriodicWave');

  // Split TV East half mutes practice buzzer audio while keeping visual .buzzing pulse
  oscCount = 0;
  const muted = createBuzzer({ root, AudioCtx: RichCtx, mutePractice: true });
  assert.equal(muted.onMessage({ type: 'buzzer', id: 'p1', reason: 'practice-devo', serverNow: 1000, durationMs: 5000 }, 1050), true);
  assert.equal(oscCount, 0, 'practice audio suppressed on muted Split half');
  assert.equal(root.classList.list.has('buzzing'), true, 'visual pulse still fires');
});

// ---- Integration DB + API + WS tests ----
const BASE_URL = process.env.TEST_DATABASE_URL || '';
const skipDb = !BASE_URL ? 'TEST_DATABASE_URL not set' : !/test/i.test(new URL(BASE_URL).pathname) ? 'TEST_DATABASE_URL must contain "test"' : false;
let srv: ChildProcess | null = null;
let URL_ = '', BASE = '', token = '';
const ADMIN = 'v111-admin-pw';
const PIN_FULL = '1111';

const api = async (p: string, method = 'GET', body?: unknown) => {
  const r = await fetch(BASE + p, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  let b: any; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, headers: r.headers, body: b };
};

before(async () => {
  if (skipDb) return;
  const u = new URL(BASE_URL);
  const name = u.pathname.slice(1) + '_v111';
  u.pathname = '/' + name;
  URL_ = u.toString();
  const a = new pg.Client({ connectionString: BASE_URL });
  await a.connect();
  if (!(await a.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rowCount) {
    await a.query(`CREATE DATABASE "${name}"`);
  }
  await a.end();
  const clean = new pg.Client({ connectionString: URL_ });
  await clean.connect();
  await clean.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await clean.end();
  const started = await startServer({
    DATABASE_URL: URL_,
    ADMIN_PASSWORD: ADMIN,
    COURT_PINS: `full:${PIN_FULL},west:2222,east:3333`,
    TZ: 'America/Chicago',
    SEED: '',
    SCOREBOARD_TEST_CLOCK: '1',
    SCOREBOARD_TEST_NOW: '2027-01-15T18:00:00-06:00',
  });
  srv = started.srv;
  BASE = `http://127.0.0.1:${started.port}`;
  token = (await api('/api/login', 'POST', { password: ADMIN })).body.token;
  assert.ok(token);
});

after(async () => { srv?.kill(); });

test('v1.1.1 API: health, security headers, 60-char coach, logo preservation, cancel/restore, unload, blackouts, festive toggle, test buzzers', { skip: skipDb }, async () => {
  // 1. Health & security headers
  const h = await api('/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.body.version, '1.1.1');
  assert.equal(h.body.tzMatch, true);
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(h.headers.get('x-frame-options'), 'SAMEORIGIN');

  // 2. Team: 60-char coach & logo_url preservation on partial PUT
  const t1 = await api('/api/teams', 'POST', {
    name: 'LongCoachHawks', grade: '5th-6th Grade', gender: 'Boys',
    coach: 'Christopher Alexander Montgomery-Jenkins',
    logo_url: '/team-logos/teams/2027-hawks.png',
  });
  assert.equal(t1.status, 201, JSON.stringify(t1.body));
  const t2 = await api('/api/teams', 'POST', { name: 'Eagles', grade: '5th-6th Grade', gender: 'Boys', coach: 'Sarah Connor' });
  assert.equal(t2.status, 201);
  // Partial PUT without logo_url must preserve existing logo_url
  const upd = await api(`/api/teams/${t1.body.id}`, 'PUT', { name: 'LongCoachHawks', grade: '5th-6th Grade', gender: 'Boys', coach: 'Christopher Alexander Montgomery-Jenkins' });
  assert.equal(upd.status, 200);
  const listed = (await api('/api/teams')).body.find((x: any) => x.id === t1.body.id);
  assert.equal(listed.logo_url, '/team-logos/teams/2027-hawks.png', 'partial team PUT preserves logo_url');

  // 3. Create Full court and two games on Fri 2027-01-15
  let full = (await api('/api/courts')).body.find((c: any) => c.slug === 'full');
  if (!full) full = (await api('/api/courts', 'POST', { name: 'Full', location: 'Main Gym' })).body;
  const g1 = (await api('/api/games', 'POST', { court_id: full.id, home_team_id: t1.body.id, away_team_id: t2.body.id, scheduled_at: '2027-01-15T18:00' })).body;
  const g2 = (await api('/api/games', 'POST', { court_id: full.id, home_team_id: t2.body.id, away_team_id: t1.body.id, scheduled_at: '2027-01-15T19:00' })).body;
  assert.ok(g1.id && g2.id);

  // 4. Cancel single game -> excluded from courtSnapshot.today, refused by start, shown in schedule
  const c1 = await api(`/api/games/${g1.id}/cancel`, 'POST', { reason: 'Weather' });
  assert.equal(c1.status, 200);
  const startBlocked = await api(`/api/games/${g1.id}/start`, 'POST');
  assert.equal(startBlocked.status, 409, 'cancelled game cannot be started');
  const courtPub = (await api('/api/public/court/full')).body;
  assert.equal(courtPub.today.some((x: any) => x.id === g1.id), false, 'cancelled game hidden from scorekeeper picker');
  const sched = (await api('/api/public/schedule?date=2027-01-15')).body;
  const sg1 = sched.games.find((x: any) => x.id === g1.id);
  assert.equal(sg1.status, 'cancelled');
  assert.equal(sg1.cancelReason, 'Weather');

  // Restore single game -> playable again
  assert.equal((await api(`/api/games/${g1.id}/restore`, 'POST')).status, 200);
  const courtPub2 = (await api('/api/public/court/full')).body;
  assert.equal(courtPub2.today.some((x: any) => x.id === g1.id), true);

  // 5. Whole-day cancel & restore
  const cd = await api('/api/games/cancel-day', 'POST', { date: '2027-01-15', reason: 'Snowstorm' });
  assert.equal(cd.status, 200);
  assert.equal(cd.body.cancelled, 2);
  const gd = (await api('/api/public/game-days')).body;
  const jan15 = gd.days.find((d: any) => d.date === '2027-01-15');
  assert.equal(jan15.games, 2);
  assert.equal(jan15.cancelled, 2);
  const rd = await api('/api/games/restore-day', 'POST', { date: '2027-01-15' });
  assert.equal(rd.status, 200);
  assert.equal(rd.body.restored, 2);

  // 6. Scorekeeper WS unload: allowed when untouched, rejected once scored
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws?court=full&role=score`);
  const inbox: any[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
  const waitMsg = (pred: (m: any) => boolean) => new Promise<any>((res, rej) => {
    const start = Date.now();
    const check = () => {
      const i = inbox.findIndex(pred);
      if (i >= 0) return res(inbox.splice(i, 1)[0]);
      if (Date.now() - start > 5000) return rej(new Error('ws timeout'));
      setTimeout(check, 20);
    };
    check();
  });
  ws.send(JSON.stringify({ type: 'auth', pin: PIN_FULL, device: 'v111-test-dev' }));
  assert.equal((await waitMsg((m) => m.type === 'auth')).ok, true);
  // Load g1 -> untouched: true -> unload succeeds
  ws.send(JSON.stringify({ type: 'load', id: 'l1', gameId: g1.id }));
  assert.equal((await waitMsg((m) => m.type === 'ack' && m.id === 'l1')).loaded, g1.id);
  const activeState = await waitMsg((m) => m.type === 'state' && m.game?.id === g1.id);
  assert.equal(activeState.game.untouched, true);
  ws.send(JSON.stringify({ type: 'unload', id: 'u1', gameId: g1.id }));
  assert.equal((await waitMsg((m) => m.type === 'ack' && m.id === 'u1')).unloaded, g1.id);
  // Load g1 again, score +2, then unload must be refused
  ws.send(JSON.stringify({ type: 'load', id: 'l2', gameId: g1.id }));
  assert.equal((await waitMsg((m) => m.type === 'ack' && m.id === 'l2')).loaded, g1.id);
  ws.send(JSON.stringify({ type: 'cmd', id: 'c1', gameId: g1.id, cmd: { type: 'SCORE', team: 'home', pts: 2 } }));
  assert.equal((await waitMsg((m) => m.type === 'ack' && m.id === 'c1')).type, 'ack');
  ws.send(JSON.stringify({ type: 'unload', id: 'u2', gameId: g1.id }));
  const u2err = await waitMsg((m) => m.type === 'error' && m.id === 'u2');
  assert.match(u2err.error, /already started/i);
  ws.close();

  // 7. Delete active game frees court cleanly
  assert.equal((await api(`/api/games/${g1.id}`, 'DELETE')).status, 200);
  const afterDel = (await api('/api/public/court/full')).body;
  assert.equal(afterDel.game, null);

  // 8. Practice blackouts API
  const pb1 = await api('/api/practice/blackouts', 'POST', { date: '2027-01-18', reason: 'MLK Day' });
  assert.equal(pb1.status, 200);
  assert.ok(pb1.body.blackouts.some((b: any) => b.date === '2027-01-18' && b.reason === 'MLK Day'));
  const pubP = (await api('/api/public/practice')).body;
  assert.ok(pubP.blackouts.some((b: any) => b.date === '2027-01-18'));
  assert.equal((await api('/api/practice/blackouts/2027-01-18', 'DELETE')).status, 200);

  // 9. Festive look toggle -> HTML data-calm="true" injection
  assert.equal((await api('/api/settings/season', 'PUT', { name: '2027', dark: '#800000', light: '#FFC72C', festive: false })).status, 200);
  assert.equal((await api('/api/public/season')).body.festive, false);
  const lobbyHtmlOff = await (await fetch(`${BASE}/lobby`)).text();
  assert.match(lobbyHtmlOff, /<html[^>]*data-calm="true"/);
  assert.equal((await api('/api/settings/season', 'PUT', { name: '2027', dark: '#800000', light: '#FFC72C', festive: true })).status, 200);
  const lobbyHtmlOn = await (await fetch(`${BASE}/lobby`)).text();
  assert.doesNotMatch(lobbyHtmlOn, /data-calm="true"/);

  // 10. Manual Test Buzzer endpoints
  const tb1 = await api(`/api/courts/${full.id}/buzzer`, 'POST');
  assert.equal(tb1.status, 200);
  assert.equal(tb1.body.ok, true);
  const tb2 = await api('/api/practice/clock/buzzer', 'POST');
  assert.equal(tb2.status, 200);
  assert.equal(tb2.body.ok, true);
});
