// Scorekeeper controller logic. Sends intent commands; the server applies them and
// broadcasts the authoritative state back. Look & feel lives in score.css.
import { connect, courtFromPath, sitePrefix, displayNow, clockMs, fmtClock, periodLabel, bindText } from './common.js';

const court = courtFromPath();
const $ = (s) => document.querySelector(s);
const COURT_LABEL = { west: 'West', east: 'East', full: 'Full' };
const SCORE_COURTS = ['west', 'east', 'full'];
const root = document.documentElement;
const SESSION_KEY = `sb-session-${court}`;   // court-scoped session token (12 h) issued after a correct PIN
const PENDING_KEY = `sb-pending-${court}`;   // unsent taps survive closing/reloading the page (QA #6)
const DEVICE_KEY = 'sb-device';              // random per-device id: wrong-PIN counting is per court + device
localStorage.removeItem(`sb-pin-${court}`);  // older builds stored the PIN itself; sessions replace that
const LOADED_KEY = `sb-loaded-${court}`;     // the game this device loaded/resumed (else: offer Resume)
let snap = null, presence = {}, authed = false, lockUntil = 0, lockTimer = null;
let manualCompletingId = null;               // set when user confirms Complete game (goes straight to picker)
let doneSummary = null;                      // shown after P6 0:00 auto-complete until user taps "Pick next game"
// Weekly court QR: /score/<court>?t=<token> signs in once; keep token in memory until auth settles so a mid-handshake drop still retries.
let qrToken = new URLSearchParams(location.search).get('t');
function clearQrFromUrl() { if (location.search) history.replaceState(null, '', location.pathname); }
/** #pin-err text + data-kind (lockout | wrong | info | busy | readonly) for Sage's styles. */
// data-kind: lockout | wrong | info | busy | readonly. data-cause (optional): qr (QR lockout) | revoked (QR replaced).
function setErr(text, kind = 'info', cause = '') { const el = $('#pin-err'); el.textContent = text; el.dataset.kind = text ? kind : ''; if (cause && text) el.dataset.cause = cause; else delete el.dataset.cause; }
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
const device = localStorage.getItem(DEVICE_KEY) || (localStorage.setItem(DEVICE_KEY, uid()), localStorage.getItem(DEVICE_KEY));

// id -> { msg, sentAt }. Replayed after (re)auth and retried until acked; the server dedupes by id.
const pending = new Map((() => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch { return []; } })().map((m) => [m.id, { msg: m, sentAt: 0 }]));
const savePending = () => localStorage.setItem(PENDING_KEY, JSON.stringify([...pending.values()].map((p) => p.msg)));

const conn = connect({
  court, role: 'score',
  onStatus: (st) => {
    root.dataset.conn = st;
    // Also on each screen root (picker, resume, done, dialogs in the top layer, PIN gate), so CSS can dim them offline.
    for (const id of ['picker', 'resume', 'done', 'confirm-dialog', 'court-dialog', 'clock-dialog', 'pin-gate', 'app']) { const el = document.getElementById(id); if (el) el.dataset.conn = st; }
    if (st !== 'online') authed = false; // each new socket must re-authenticate before we send
    if (st === 'online') authenticate();
    render();
  },
  onState: (m) => { snap = m; presence = m.presence || presence; render(); },
  onMessage: (m) => {
    if (m.type === 'ack' && m.loaded) { doneSummary = null; manualCompletingId = null; localStorage.setItem(LOADED_KEY, String(m.loaded)); render(); }
    if (m.type === 'ack' && m.unloaded) { doneSummary = null; manualCompletingId = null; localStorage.removeItem(LOADED_KEY); toast('Returned to game list.', 'info'); render(); }
    if (m.type === 'auth') {
      if (qrToken) { qrToken = null; clearQrFromUrl(); }
      if (m.ok) {
        authed = true; clearLock();
        if (m.session) localStorage.setItem(SESSION_KEY, m.session);
        $('#pin-gate').hidden = true; $('#app').hidden = false; $('#pin').value = '';
        flush(true);
      } else {
        authed = false;
        if (m.locked) startLock(m.retryAfter, m.cause);
        else {
          if (m.needPin) localStorage.removeItem(SESSION_KEY);
          // A replaced QR (old printout scanned, or a signed-in phone after Regenerate) gets the same "revoked" treatment.
          const revoked = m.sessionRevoked || (m.qrInvalid && m.reason === 'revoked');
          const kind = /read-only/.test(m.error || '') ? 'readonly' : revoked ? 'info' : (m.qrInvalid || /Wrong PIN/.test(m.error || '')) ? 'wrong' : 'info';
          showGate(m.error || 'Wrong PIN', kind, revoked ? 'revoked' : '');
        }
      }
    }
    if (m.type === 'ack' && m.buzzer) { toast(m.tvs ? 'Buzzer sent to the court TV.' : 'Buzzer sent, but no court TV is connected.', m.tvs ? 'info' : 'warn'); return; }
    if (m.type === 'ack') { pending.delete(m.id); savePending(); render(); }
    if (m.type === 'error') {
      if (m.id && /game changed|complete/.test(m.error) && pending.has(m.id)) toast(/complete/.test(m.error) ? 'The game is complete; a saved tap was not applied.' : 'A saved tap was for an earlier game and was discarded.', 'warn');
      if (m.id && !/PIN required/.test(m.error)) { pending.delete(m.id); savePending(); } // keep taps refused only for auth; they retry after re-auth
      if (/PIN required/.test(m.error)) { authed = false; authenticate(); }
      else if (!/resyncing/.test(m.error)) toast(m.error, 'error');
      render();
    }
  },
});

function authenticate() {
  if (qrToken) {
    if (conn.send({ type: 'auth', qr: qrToken, device })) setErr('Signing in…', 'busy');
    return;
  }
  const session = localStorage.getItem(SESSION_KEY);
  if (session) conn.send({ type: 'auth', session, device });
  else showGate();
}
function showGate(err = '', kind = 'info', cause = '') {
  $('#app').hidden = true; $('#pin-gate').hidden = false;
  if (!lockUntil) setErr(err, kind, cause);
  bindText(document, { court: snap?.court?.name || court });
  render();
}
// Lockout countdown (QA r2-D): visible, ticking, Unlock disabled until it ends.
let lockCause = 'pin';
function startLock(sec, cause) {
  lockCause = cause === 'qr' ? 'qr' : 'pin';
  lockUntil = Date.now() + (sec || 30) * 1000;
  showGate();
  const btn = $('#pin-gate button');
  const tickLock = () => {
    const left = Math.ceil((lockUntil - Date.now()) / 1000);
    if (left <= 0) { clearLock(); setErr('You can try the PIN again now.', 'info'); authenticate(); return; }
    btn.disabled = true;
    setErr(lockCause === 'qr' ? `Too many invalid QR codes on this phone. Try again in ${left} s, then scan this week's code or enter the court PIN.` : `Too many wrong PINs. Try again in ${left} s.`, 'lockout', lockCause === 'qr' ? 'qr' : '');
  };
  clearInterval(lockTimer); tickLock(); lockTimer = setInterval(tickLock, 250);
}
function clearLock() { lockUntil = 0; clearInterval(lockTimer); $('#pin-gate button').disabled = false; }

$('#pin-gate').addEventListener('submit', (e) => {
  e.preventDefault();
  if (lockUntil > Date.now()) return; // button is disabled; countdown is showing
  const pin = $('#pin').value.trim();
  if (!pin) { setErr('Enter the court PIN.', 'info'); return; }
  if (!conn.send({ type: 'auth', pin, device })) setErr('Not connected yet. Reconnecting… try again in a moment.', 'busy');
  else setErr('Checking…', 'busy');
});

function send(type, extra = {}) {
  if (!snap?.game) return;
  const msg = { type, id: uid(), gameId: snap.game.id, ...extra };
  pending.set(msg.id, { msg, sentAt: 0 }); savePending();
  if (navigator.vibrate) navigator.vibrate(15);
  flush();
  render();
}
/** Send queued taps. force = resend everything (after re-auth); otherwise only unsent or unacked > 3 s. */
function flush(force = false) {
  if (!authed) return;
  const now = Date.now();
  for (const p of pending.values()) {
    if (force || now - p.sentAt > 3000) { if (conn.send(p.msg)) p.sentAt = now; }
  }
}
setInterval(() => { if (pending.size) flush(); }, 1000); // never stuck: keeps retrying until acked
window.addEventListener('beforeunload', (e) => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });

document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => send('cmd', { cmd: JSON.parse(b.dataset.cmd) })));
$('#clock-toggle-mini').addEventListener('click', () => {
  const t = $('#clock-toggle');
  if (!t.disabled) send('cmd', { cmd: JSON.parse(t.dataset.cmd) });
});
$('#undo').addEventListener('click', () => send('undo'));
$('#redo').addEventListener('click', () => send('redo'));
$('#banner').addEventListener('click', () => send('cmd', { cmd: { type: 'BANNER', text: snap?.game?.state.banner ? null : 'HALFTIME' } }));
// Release 1: manual buzzer (full court games). Sent once, live only: never queued, so a late retry can't buzz the TV.
$('#buzzer').addEventListener('click', () => {
  if (!snap?.game?.fullCourt) return;
  if (!authed || !conn.send({ type: 'buzzer', id: uid(), gameId: snap.game.id })) toast('Not connected. The buzzer did not play; try again in a moment.', 'warn');
});

// Confirm dialog (Load / Complete game / Back to games / Mid-period Prev & Next). Falls back to confirm() where <dialog> isn't supported.
function confirmBox(text, okLabel, kind = okLabel === 'Load' ? 'load' : 'complete') {
  const d = $('#confirm-dialog');
  if (!d.showModal) return Promise.resolve(confirm(text));
  $('#confirm-text').textContent = text; $('#confirm-ok').textContent = okLabel;
  d.dataset.kind = kind;
  return new Promise((res) => { d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }); d.returnValue = ''; d.showModal(); });
}

// Prev / Next period: confirm if time still remains on the clock so an accidental tap doesn't skip a period.
document.querySelectorAll('[data-period-delta]').forEach((b) => b.addEventListener('click', async () => {
  const g = snap?.game; if (!g) return;
  const delta = Number(b.dataset.periodDelta);
  const s = g.state;
  if (delta > 0 && s.period >= s.rules.periods) return;
  if (delta < 0 && s.period <= 1) return;
  const rem = clockMs(s.clock, displayNow(conn));
  if (rem > 0) {
    const dir = delta > 0 ? `advance to ${periodLabel(s.period + 1, s.rules.periods)}` : `go back to ${periodLabel(s.period - 1, s.rules.periods)}`;
    if (!(await confirmBox(`${fmtClock(rem)} is still on the clock. Really ${dir}?`, delta > 0 ? 'Next period' : 'Prev period', 'period'))) return;
  }
  send('cmd', { cmd: { type: 'PERIOD', delta } });
}));

const matchup = (x) => `${x.label || x.grade ? (x.label || x.grade) + ' · ' : ''}${x.home} vs ${x.away}`;
$('#picker-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-game-id]'); if (!b) return;
  const x = (snap?.today || []).find((t) => String(t.id) === b.dataset.gameId); if (!x) return;
  if (!(await confirmBox(`Load ${matchup(x)} on ${snap.court.name} Court?`, 'Load', 'load'))) return;
  if (!conn.send({ type: 'load', id: uid(), gameId: x.id })) toast('Not connected. Try again in a moment.', 'warn');
});
$('#resume-ok').addEventListener('click', () => { if (snap?.game) { doneSummary = null; localStorage.setItem(LOADED_KEY, String(snap.game.id)); render(); } });
$('#done-next').addEventListener('click', () => { doneSummary = null; render(); });

$('#back-to-games').addEventListener('click', async () => {
  const g = snap?.game; if (!g || !g.untouched) return;
  if (!(await confirmBox(`Return to the game list? ${g.home.name} vs ${g.away.name} has no score or clock time recorded yet.`, 'Back to games', 'unload'))) return;
  if (!conn.send({ type: 'unload', id: uid(), gameId: g.id })) toast('Not connected. Try again in a moment.', 'warn');
});

$('#sign-out').addEventListener('click', () => {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(LOADED_KEY);
  doneSummary = null;
  authed = false;
  showGate('Signed out. Scan a court QR code or enter the PIN to sign back in.', 'info');
});

function markCourtButtons() {
  document.querySelectorAll('[data-court]').forEach((b) => {
    if (b.dataset.court === court) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  });
}
function scoreUrl(slug) {
  return `${sitePrefix()}/score/${encodeURIComponent(slug)}`;
}
async function switchCourt(slug) {
  if (!SCORE_COURTS.includes(slug) || slug === court) return;
  const dest = COURT_LABEL[slug] || slug;
  const here = snap?.court?.name || COURT_LABEL[court] || court;
  const live = root.dataset.view === 'game' || root.dataset.view === 'resume';
  const pendingNote = pending.size ? ` ${pending.size} tap${pending.size === 1 ? '' : 's'} ${pending.size === 1 ? 'is' : 'are'} still sending.` : '';
  const text = live
    ? `A game is loaded on ${here} Court. Switch this iPad to ${dest} Court?${pendingNote}`
    : `Switch this iPad to ${dest} Court? You will enter that court's PIN if this iPad is not already signed in there.${pendingNote}`;
  if (!(await confirmBox(text, `Switch to ${dest}`, 'switch'))) return;
  location.assign(scoreUrl(slug));
}
function openCourtDialog() {
  const d = $('#court-dialog');
  markCourtButtons();
  if (d?.showModal) d.showModal();
}
$('#switch-court')?.addEventListener('click', openCourtDialog);
$('#court-cancel')?.addEventListener('click', () => { const d = $('#court-dialog'); if (d?.open) d.close(); });
document.querySelectorAll('[data-court]').forEach((b) => b.addEventListener('click', () => {
  const d = $('#court-dialog');
  if (d?.open) d.close();
  switchCourt(b.dataset.court);
}));
markCourtButtons();

$('#complete-game').addEventListener('click', async () => {
  const g = snap?.game; if (!g) return;
  const s = g.state;
  const what = g.hideScore ? `${g.home.name} vs ${g.away.name} (no score is kept for K–2nd Grade)` : `The final score ${g.home.name} ${s.home.score} – ${s.away.score} ${g.away.name} will be locked.`;
  if (await confirmBox(`Complete this game? ${what}`, 'Complete game', 'complete')) {
    manualCompletingId = g.id;
    send('cmd', { cmd: { type: 'END_GAME' } });
  }
});

// Modal Set clock dialog (replaces native prompt(), handles <1:00 and presets cleanly).
const clockDlg = $('#clock-dialog');
const mmIn = $('#clock-mm'), ssIn = $('#clock-ss'), clockErr = $('#clock-dlg-err');
$('#set-clock').addEventListener('click', () => {
  if (!snap?.game) return;
  const ms = clockMs(snap.game.state.clock, displayNow(conn));
  const totalSec = Math.ceil(ms / 1000);
  mmIn.value = String(Math.floor(totalSec / 60));
  ssIn.value = String(totalSec % 60).padStart(2, '0');
  clockErr.hidden = true; clockErr.textContent = '';
  if (clockDlg.showModal) { clockDlg.showModal(); mmIn.focus(); mmIn.select(); }
});
clockDlg.querySelectorAll('[data-preset]').forEach((btn) => btn.addEventListener('click', () => {
  const ms = Number(btn.dataset.preset);
  send('cmd', { cmd: { type: 'CLOCK_SET', ms } });
  if (clockDlg.open) clockDlg.close();
}));
$('#clock-cancel').addEventListener('click', () => { if (clockDlg.open) clockDlg.close(); });
$('#clock-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const mm = Number(mmIn.value), ss = Number(ssIn.value);
  if (!Number.isInteger(mm) || !Number.isInteger(ss) || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
    clockErr.textContent = 'Enter minutes (0–59) and seconds (0–59).';
    clockErr.hidden = false;
    return;
  }
  send('cmd', { cmd: { type: 'CLOCK_SET', ms: (mm * 60 + ss) * 1000 } });
  if (clockDlg.open) clockDlg.close();
});

function toast(t, kind = 'info') {
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.dataset.kind = kind;
  el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 3000);
}
const STATUS_LABEL = { scheduled: 'Scheduled', active: 'Active', complete: 'Complete' };
/** Picker / resume / done / game: which part of the app this device shows. */
function renderMode() {
  const g = snap?.game;
  const loadedId = localStorage.getItem(LOADED_KEY);
  if (!g) {
    if (loadedId && snap?.lastFinal && String(snap.lastFinal.id) === loadedId && manualCompletingId !== snap.lastFinal.id) {
      doneSummary = snap.lastFinal;
    }
    localStorage.removeItem(LOADED_KEY);
    manualCompletingId = null;
  } else {
    doneSummary = null;
  }
  const mode = g
    ? (loadedId === String(g.id) || [...pending.values()].some((p) => p.msg.gameId === g.id) ? 'game' : 'resume')
    : (doneSummary ? 'done' : 'picker');
  root.dataset.view = mode;
  $('#picker').hidden = mode !== 'picker';
  $('#resume').hidden = mode !== 'resume';
  $('#done').hidden = mode !== 'done';
  $('main.grid').hidden = mode !== 'game';
  $('footer.foot').hidden = mode !== 'game';
  $('#sticky-bar').hidden = mode !== 'game';
  $('#back-to-games').hidden = !(mode === 'game' && g?.untouched === true);
  $('#sign-out').hidden = !authed || mode === 'game';
  if (mode === 'resume') $('#resume-text').textContent = `${matchup({ grade: g.grade, label: g.label, home: g.home.name, away: g.away.name })} is active on ${snap.court.name} Court.`;
  if (mode === 'done' && doneSummary) {
    $('#done-matchup').textContent = matchup(doneSummary);
    $('#done-score').textContent = doneSummary.hideScore
      ? 'K–2nd Grade · No score recorded'
      : `${doneSummary.home} ${doneSummary.final_home ?? 0} – ${doneSummary.final_away ?? 0} ${doneSummary.away}`;
  }
  if (mode === 'picker') {
    const list = snap?.today || [];
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = list.map((x) => `<li><button type="button" class="pick" data-game-id="${x.id}" data-status="${x.status}"><span class="pick-time">${x.is_today === false && x.day ? esc(x.day) + ' · ' : ''}${esc(x.time)}</span> <span class="pick-grade">${esc(x.label || x.grade || '')}</span> <span class="pick-matchup">${esc(x.home)} vs ${esc(x.away)}</span> <span class="status-badge" data-status="${x.status}">${STATUS_LABEL[x.status] || esc(x.status)}</span></button></li>`).join('');
    if ($('#picker-list').innerHTML !== html) $('#picker-list').innerHTML = html;
    $('#picker-empty').hidden = list.length > 0;
  }
}

function render() {
  const online = conn.isOpen();
  const g = snap?.game, s = g?.state;
  root.classList.toggle('no-game', !g);
  root.classList.toggle('score-hidden', !!g?.hideScore);
  root.classList.toggle('is-final', s?.status === 'complete');
  renderMode();
  const p = $('#pending'); p.hidden = pending.size === 0; p.textContent = `${pending.size} tap${pending.size === 1 ? '' : 's'} sending…`;
  const view = {
    court: snap?.court?.name || court,
    title: g ? `${[g.label || g.grade, `${g.home.name} vs ${g.away.name}`].filter(Boolean).join(' · ')} · ${snap.court.name}` : `Upward Basketball and Cheer · ${snap?.court?.name || court}`,
    grade: g?.label || g?.grade || '',
    connText: online ? '● Online' : '● Offline · reconnecting…',
    // Presence is stale while this phone is offline: don't show a green "TV connected" from before the drop.
    tvText: !online ? '○ TV status unknown (reconnecting)' : presence.displays ? `● TV connected${presence.controllers > 1 ? ` · ${presence.controllers} scorekeepers` : ''}` : '○ No TV connected',
  };
  const stale = !online;
  const twoCtrl = !stale && presence.controllers > 1;
  root.classList.toggle('presence-stale', stale); // hook for Sage: grey the TV pill
  const tvPill = document.querySelector('.pill.tv'); if (tvPill) { if (stale) tvPill.dataset.stale = 'true'; else delete tvPill.dataset.stale; }
  root.classList.toggle('tv-off', !stale && !presence.displays);
  root.classList.toggle('two-controllers', twoCtrl);
  $('#two-ctrl-warn').hidden = !twoCtrl;
  if (g) {
    const side = (k) => ({
      ...g[k], ...s[k],
      toText: `${s[k].timeoutsLeft} left${s.rules.timeoutsPerHalf ? ' this half' : ''}`, // full court only (1 per half)
    });
    Object.assign(view, {
      home: side('home'), away: side('away'),
      period: periodLabel(s.period, s.rules.periods), periods: s.rules.periods,
      // 2nd Grade and below: clock, period, possession only (no score or timeouts).
      scoreNote: g.hideScore ? ' · K–2nd Grade: clock, period & possession only' : '',
      possText: s.possession ? (s.possession === 'home' ? `◀ ${g.home.name}` : `${g.away.name} ▶`) : 'not set',
      undoText: g.canUndo && s.lastLabel ? `last: ${s.lastLabel}` : '',
    });
    root.dataset.homeSide = g.homeSide || 'light'; // for a small light/dark chip (no cheer data here)
    root.style.setProperty('--home-color', g.home.color); root.style.setProperty('--home-accent', g.home.accent);
    root.style.setProperty('--away-color', g.away.color); root.style.setProperty('--away-accent', g.away.accent);
    const t = $('#clock-toggle'), tm = $('#clock-toggle-mini');
    t.dataset.cmd = JSON.stringify({ type: s.clock.running ? 'CLOCK_STOP' : 'CLOCK_START' });
    t.textContent = s.clock.running ? '■ STOP CLOCK' : '▶ START CLOCK';
    t.classList.toggle('stop', s.clock.running);
    tm.textContent = s.clock.running ? '■ STOP' : '▶ START';
    tm.classList.toggle('stop', s.clock.running);
    // K-2nd Grade (hideScore): no points or timeouts. Those buttons and the score are hidden + disabled
    // (data-team-stat, hidden by score.css under .score-hidden); the server refuses them too. Undo/Redo stay for
    // clock/period/possession; Undo is disabled when the last change is a score/foul/timeout (server refuses it).
    const hid = !!g.hideScore;
    root.classList.toggle('score-hidden', hid);
    document.querySelectorAll('[data-cmd]').forEach((b) => {
      if (!/"type":"(SCORE|FOUL|TIMEOUT)"/.test(b.dataset.cmd || '')) return;
      b.dataset.teamStat = ''; b.disabled = hid; b.hidden = hid;
    });
    document.querySelectorAll('.panel.team .sc').forEach((el) => { el.dataset.teamStat = ''; el.hidden = hid; });
    // Release 1: fouls are gone; timeouts and the buzzer button only on full court games (Full court or 5th-6th Grade).
    const fc = !!g.fullCourt;
    root.classList.toggle('full-court', fc);
    document.querySelectorAll('[data-full-court]').forEach((b) => {
      const off = !fc || ('teamStat' in b.dataset && hid);
      b.hidden = off;
      b.disabled = off;
    });
    // Disable Timeout when 0 remaining so taps aren't wasted.
    if (fc && !hid) {
      $('#to-home').disabled = s.home.timeoutsLeft <= 0;
      $('#to-away').disabled = s.away.timeoutsLeft <= 0;
    }
    $('#undo').disabled = !g.canUndo || (hid && /^(Home|Away) /.test(s.lastLabel || '')); $('#redo').disabled = !g.canRedo || (hid && /^(Home|Away) /.test(g.redoLabel || ''));
    $('#banner').textContent = s.banner === 'HALFTIME' ? 'Hide "Halftime"' : 'Show "Halftime"';
    // At 0:00 (stopped) START would do nothing: say why instead of looking hung (halftime bug, Release 1).
    const atZero = !s.clock.running && s.clock.remainingMs <= 0 && s.status !== 'complete';
    t.disabled = atZero;
    tm.disabled = atZero;
    $('#prev-period').disabled = s.period <= 1;
    $('#next-period').disabled = s.period >= s.rules.periods; // no overtime (Aaron, Release 1): Next stops at the last period
    const hint = $('#clock-hint');
    hint.hidden = !atZero;
    hint.textContent = atZero ? (s.period >= s.rules.periods ? 'Clock at 0:00. Complete the game.' : 'Clock at 0:00. Press Next ▶ or Set clock… to go on.') : '';
  }
  bindText(document, view);
}

function tick() {
  const el = $('[data-clock]'), mini = $('[data-clock-mini]');
  if (el && snap?.game) {
    const ms = clockMs(snap.game.state.clock, displayNow(conn)), t = fmtClock(ms);
    if (el.textContent !== t) el.textContent = t;
    if (mini && mini.textContent !== t) mini.textContent = t;
    // Release 1: red at 1:00 or less (score.css [data-low]).
    const low = ms <= 60000;
    for (const c of [el, mini]) {
      if (!c) continue;
      if (low !== (c.dataset.low === 'true')) { if (low) c.dataset.low = 'true'; else delete c.dataset.low; }
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
// Keep the screen awake on iPads/phones. Re-acquire after sleep/tab hide; ignore unsupported browsers.
if ('wakeLock' in navigator) {
  let wakeSentinel = null, wakePending = false;
  const lock = () => {
    if (document.hidden || wakePending) return;
    if (wakeSentinel && !wakeSentinel.released) return;
    wakePending = true;
    navigator.wakeLock.request('screen').then((s) => {
      wakeSentinel = s;
      s.addEventListener('release', () => { if (wakeSentinel === s) wakeSentinel = null; });
    }).catch(() => {}).finally(() => { wakePending = false; });
  };
  lock();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lock(); });
  window.addEventListener('pointerdown', lock, { passive: true });
}

// Scorer-table kiosk: block pinch-zoom and iOS gesture zoom without slowing button taps.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
