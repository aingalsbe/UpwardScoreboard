// Lobby TV v2 logic (no styling): picks live + next per court (lobby-view.js) and renders Sage's mockup markup
// (deliverables/mockups/lobby-v2) with its hooks. Live clocks tick from server time like the TV.
import { connect, displayNow, clockMs, fmtClock } from './common.js';
import { mascotHtml, installLogoFallback } from './logo-badge.js';
installLogoFallback(); // broken logo URL -> initial badge
import { planLobby, headerText, ampm, quarter, emptyNote, idleTitle, COURT_LABEL, parseDemo, pickGameDay, demoGames, demoTag, tipOffText, movedText } from './lobby-view.js';
import { nextEvent, nextEventText } from './next-event.js';

// Alias (data-needs.md): /lobby?practice=cheer|basketball opens that practice TV (other query params kept).
{ const pq = new URLSearchParams(location.search), pr = pq.get('practice');
  if (pr === 'cheer' || pr === 'basketball') { pq.delete('practice'); location.replace(`/practice/${pr}${pq.size ? '?' + pq : ''}`); } }
const root = document.documentElement;
const qs = new URLSearchParams(location.search), query = new URLSearchParams();
for (const k of ['day', 'date']) if (qs.get(k)) query.set(k, qs.get(k));
// Demo mode (read-only, client-side): ?at=2026-10-24T11:00 or ?day=sat&at=11:00 -> live/next as if it were that time.
const demo = parseDemo(qs);

// FIT: the stage is a fixed 1920x1080 body; scale it to the viewport (letterboxed, centered) on load and resize.
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  root.style.setProperty('--lobby-scale', String(s));
  root.style.setProperty('--lobby-x', `${Math.max(0, (innerWidth - 1920 * s) / 2)}px`);
  root.style.setProperty('--lobby-y', `${Math.max(0, (innerHeight - 1080 * s) / 2)}px`);
}
fit(); addEventListener('resize', fit);

let gameDays = null, gameDaysAt = 0, gameToday = null;
async function loadGameDays() {
  if (gameDays && Date.now() - gameDaysAt < 5 * 60000) return gameDays;
  try { const j = await (await fetch('/api/public/game-days')).json(); gameDays = j.days || []; gameToday = j.today; gameDaysAt = Date.now(); } catch { gameDays = gameDays || []; }
  try { practice = await (await fetch('/api/public/practice')).json(); } catch {}
  return gameDays;
}
let practice = null;
/** League-local today from the game-day or practice payload (null until one of them has loaded). */
const realToday = () => gameToday || practice?.now?.date || null;
/** Idle line: next game day or practice night, whichever is first, counted from the shown day (and the ?at= time in
 *  demo). A future shown day counts from its start; today from the live clock; a past day from its end.
 *  With a season practice range: no practice outside it, and no line at all once nothing is left (null). */
function idleLine() {
  const real = realToday();
  const future = !!(real && snap.date > real);
  const now = demo?.at || (future ? '00:00' : (practice?.now?.date === snap.date ? practice.now.hm : '23:59'));
  return nextEventText(nextEvent({ today: snap.date, now, gameDays, practice }), snap.date, !!practice?.range);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = document.querySelector('main');
let snap = null;
const COURT_NAME = { west: 'WEST COURT', east: 'EAST COURT', full: 'FULL COURT' };
const clockText = (g) => (g?.clock ? fmtClock(clockMs(g.clock, displayNow(conn))).replace(/^0(\d):/, '$1:') : '');

/** Locker pill: empty -> data-empty (visibility:hidden in lobby.css, column kept). */
const locker = (v) => `<div class="locker" data-bind="locker"${v ? '' : ' data-empty'}><small>Locker Room</small><b>${esc(v || '')}</b></div>`;
/** Name + "Coach X" line under it (first name from the server; the prefix is added here). */
// Mascot logo (or initial badge) beside the name; the logo URL comes in the schedule payload.
// tip: "Tip-Off: 1:00 PM" under the coach (QA R28: in the score cell it squeezed long names), home row of a promoted game.
const who = (name, coach, logo, tip = null) => `<div class="who">${mascotHtml(logo, name)}<div class="txt"><div class="name" data-bind="name">${esc(name)}</div><div class="coach" data-bind="coach">${coach ? `Coach ${esc(coach)}` : ''}</div>${tip ? `<span class="score tipoff" data-bind="tipoff">${esc(tip)}</span>` : ''}</div></div>`;
function teamRow(g, side, live, tip = null) {
  const t = g[side];
  if (tip && side === 'home') return `<div class="row ${side}" data-row="${side}">${locker(t.locker)}
      ${who(t.name, t.coach, t.logo, tip)}<span></span><span class="side">${side.toUpperCase()}</span></div>`;
  // 2nd Grade and below (g.hideScore): no score, the server sends none (empty span keeps the grid).
  const score = live && !g.hideScore ? `<span class="score" data-bind="${side}-score">${esc(t.score ?? 0)}</span>` : '<span></span>';
  return `<div class="row ${side}" data-row="${side}">${locker(t.locker)}
      ${who(t.name, t.coach, t.logo)}${score}<span class="side">${side.toUpperCase()}</span></div>`;
}
/** One game section. Home is always listed first. */
function gameSection(g, slot, note = 'No game right now') {
  if (!g) return `<section class="game ${slot === 'now' ? 'live' : 'next'}" data-slot="${slot}" data-state="empty"><div class="empty-note">${esc(note)}</div></section>`;
  if (g.status === 'cancelled') {
    const reason = g.cancelReason ? ` · ${esc(g.cancelReason)}` : '';
    return `<section class="game ${slot === 'now' ? 'live' : 'next'} cancelled" data-slot="${slot}" data-state="cancelled" data-game-id="${g.id}"><div class="status"><span class="tag cancelled">✕ CANCELLED${reason}</span></div>${teamRow(g, 'home', false, null)}${teamRow(g, 'away', false, null)}</section>`;
  }
  // Top slot: the live game, or (halftime roll-off) the court's next game shown as upcoming until it starts.
  const top = slot === 'now', live = top && g.status === 'active';
  const status = live ? `<div class="status"><span class="tag live">● LIVE</span><span class="when">${esc(quarter(g.period, g.periods))}</span><span class="clock" data-bind="clock" data-game-id="${g.id}">${esc(clockText(g))}</span></div>`
    : '';
  const tip = tipOffText(g, slot), moved = movedText(g);
  const movedNote = moved ? `<div class="moved-note" data-bind="moved">${esc(moved)}</div>` : '';
  return `<section class="game ${top ? 'live' : 'next'}" data-slot="${slot}" data-state="${live ? 'live' : 'upcoming'}" data-game-id="${g.id}"${moved ? ' data-moved' : ''}>${movedNote}${status}${teamRow(g, 'home', live, tip)}${teamRow(g, 'away', live, tip)}</section>`;
}
const tab = (c) => `<div class="tab"><span>${COURT_NAME[c] || esc(c.toUpperCase() + ' COURT')}</span></div>`;
const nextBar = (hm) => `<section class="next-bar" data-slot="next" data-state="upcoming"><span class="nb-label">🕒 UP NEXT</span><span class="nb-dot">·</span><span class="nb-time">Tip-off <span data-bind="time">${esc(ampm(hm))}</span></span></section>`;
/** Unlabeled full-width cheer row for a slot; omitted when the slot has no squad. */
const cheerBand = (c, slot) => (!c ? '' : `<section class="cheer-band ${slot}" data-court="both" data-slot="${slot}">
<div class="row cheer span" data-row="cheer">${locker(c.locker)}
      ${who(c.name, c.coach, c.logo)}<span class="side">CHEER</span></div></section>`);
const courtsOf = (band) => (band.layout === 'full' ? ['full'] : ['west', 'east']);
const setMainHtml = (cls, html) => {
  if (main.className !== cls) main.className = cls;
  if (main._html !== html) { main.innerHTML = html; main._html = html; return true; }
  return false;
};

function renderIdle(plan) {
  delete root.dataset.density; delete root.dataset.fitScaled; root.style.removeProperty('--fit-k');
  const had = (snap.games || []).length > 0;
  const allCancelled = !!plan?.allCancelled;
  const cancelReason = plan?.cancelReason || '';
  document.querySelector('[data-bind="header"]').textContent = allCancelled ? 'GAMES CANCELLED' : 'UPWARD BASKETBALL AND CHEER';
  const html = `<section class="idle${allCancelled ? ' is-cancelled' : ''}" data-state="${allCancelled ? 'cancelled' : 'idle'}"><div class="idle-title" data-bind="idle-title">${esc(idleTitle(had, snap.date, realToday(), allCancelled))}</div>
${allCancelled && cancelReason ? `<div class="idle-reason" data-bind="cancel-reason">${esc(cancelReason)}</div>` : ''}
<div class="idle-next" data-bind="idle-next">${esc(gameDays ? idleLine() : '')}</div></section>`;
  setMainHtml('idle', html);
  if (!gameDays || Date.now() - gameDaysAt > 5 * 60000) loadGameDays().then(() => {
    const el = main.querySelector('[data-bind="idle-next"]'); if (el) el.textContent = idleLine() || '';
    const t = main.querySelector('[data-bind="idle-title"]'); if (t) t.textContent = idleTitle(had, snap.date, realToday(), allCancelled);
  });
}

function render() {
  const games = demo ? demoGames(snap.games || [], demo.at) : snap.games || [];
  const p = planLobby(games, snap.cheerSlots || []);
  document.querySelector('[data-bind="header"]').textContent = headerText(snap.date, p.header, demo ? undefined : (snap.today || null)); // R26: league date from the same snapshot; unknown -> dated; demo ?at keeps the old one
  document.querySelector('[data-bind="sub"]').textContent = `${snap.church?.name || 'Lenexa Baptist Church'} · Upward Basketball and Cheer`.toUpperCase();
  root.dataset.empty = String(p.empty);
  if (p.empty) return renderIdle(p);
  const allFull = (!p.now || p.now.layout === 'full') && (!p.next || p.next.layout === 'full');
  if (allFull) { // Friday: one Full Court panel, live then the UP NEXT bar then the next game below it
    const html = `<div class="court" data-court="full">${tab('full')}
<div class="pair">${p.now ? gameSection(p.now.courts.full, 'now') : ''}${p.next ? nextBar(p.nextTime) + '\n' + gameSection(p.next.courts.full, 'next') : ''}</div></div>`
      + cheerBand(p.cheer.now, 'now') + cheerBand(p.cheer.next, 'next');
    setMainHtml('full', html);
    fitStage();
    return;
  }
  // Split day: band.now (tabs + live per court), cheer for the live slot, UP NEXT bar, band.next, cheer for the next slot.
  // Mixed day (Full Court and split): next courts have no tabs, so each gets a real text label (WEST COURT / EAST COURT / FULL COURT).
  const label = (c) => `<span class="court-label" data-bind="court">${COURT_LABEL[c] || esc(c.toUpperCase())}</span>`;
  const band = (b, slot, withTabs) => `<div class="band ${slot}">\n${courtsOf(b).map((c) => `<div class="court" data-court="${c}">${withTabs ? tab(c) : ''}${slot === 'next' && p.mixed ? label(c) : ''}${gameSection(b.courts[c], slot, emptyNote(p, c))}</div>`).join('\n')}\n</div>`;
  const html = (p.now ? band(p.now, 'now', true) + cheerBand(p.cheer.now, 'now') : '')
    + (p.next ? '\n' + nextBar(p.nextTime) + '\n' + band(p.next, 'next', !p.now) + cheerBand(p.cheer.next, 'next') : '');
  setMainHtml('split', html);
  fitStage();
}

/**
 * QA R29 fit-to-height: every band (top, cheer rows, UP NEXT + its cheer rows) must fit the 1920x1080 stage.
 * 3+ bands start at the compact density (smaller locker pills); then step compact -> tight while main overflows;
 * if tight still overflows, scale <main> down (top-centred) by the missing ratio. Layout px are stage px (the body
 * transform scales the whole stage uniformly), so the result is the same at every viewport.
 */
const STAGE_H = 1080, FIT_MARGIN = 12;
function mainBottom() {
  const b = main.offsetTop + main.scrollHeight;
  const last = main.lastElementChild;
  return last ? Math.max(b, main.offsetTop + last.offsetTop + last.offsetHeight) : b;
}
function fitStage() {
  root.style.removeProperty('--fit-k'); delete root.dataset.fitScaled;
  const bands = main.querySelectorAll('.band, .cheer-band, .full .pair > .game, .next-bar').length;
  const steps = bands >= 3 ? ['compact', 'tight'] : ['', 'compact', 'tight'];
  for (const d of steps) {
    if (d) root.dataset.density = d; else delete root.dataset.density;
    if (mainBottom() <= STAGE_H - FIT_MARGIN) return;
  }
  const k = Math.max(0.5, (STAGE_H - FIT_MARGIN - main.offsetTop) / main.scrollHeight);
  root.style.setProperty('--fit-k', k.toFixed(4)); root.dataset.fitScaled = 'true';
}
if (document.fonts?.ready) {
  const refit = () => { if (snap && !root.dataset.empty?.startsWith('t')) fitStage(); };
  document.fonts.ready.then(refit);
  document.fonts.addEventListener?.('loadingdone', refit);
}

let conn = { isOpen: () => false, lastServerNow: () => Date.now() };
async function start() {
  if (demo) {
    const date = demo.date || pickGameDay(demo.day || 'sat', await loadGameDays(), gameToday || '');
    if (date) { query.delete('day'); query.set('date', date); }
    root.dataset.demo = 'true';
    const tag = document.createElement('div'); tag.className = 'demo-tag'; tag.dataset.bind = 'demo';
    tag.textContent = demoTag(date || demo.date || new Date().toISOString().slice(0, 10), demo.at); document.body.append(tag);
  }
  conn = connect({
    court: '*', role: 'schedule', query: query.toString(),
    onState: (m) => { if (m.kind === 'schedule') { snap = m; render(); } },
    onStatus: (st) => { root.dataset.conn = st; },
  });
}
start();

function tick() { // live clocks from server time (frozen while offline)
  if (snap && !demo) for (const el of document.querySelectorAll('[data-bind="clock"][data-game-id]')) {
    const g = snap.games.find((x) => String(x.id) === el.dataset.gameId);
    const t = clockText(g); if (t && el.textContent !== t) el.textContent = t;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
