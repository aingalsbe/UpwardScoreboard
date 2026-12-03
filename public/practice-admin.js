// Practice schedule & blackout editor (/admin/practice).
// Loads GET /api/practice, edits in memory, saves the whole week with PUT /api/practice.
// Also manages 1-click practice night cancellations via GET/POST/DELETE /api/practice/blackouts.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
const COURTS = [['west1', 'West 1'], ['west2', 'West 2'], ['east1', 'East 1'], ['east2', 'East 2']];
const toMin = (hm) => { const [h, m] = String(hm || '00:00').split(':').map(Number); return h * 60 + m; };
const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const ampm = (v) => { const [h, m] = String(v).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const slots = (d) => { const o = []; if (!d) return o; for (let t = toMin(d.start); t + 60 <= toMin(d.end); t += 60) o.push(hm(t)); return o; };
const fmtDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString([], { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
};

let teams = [], squads = [], blackouts = [], week = { days: [], basketball: [], cheer: [] }, cur = 1;
let dirty = false;

function setDirty(v) {
  dirty = v;
  const btn = $('#save');
  if (btn) {
    btn.classList.toggle('pa-dirty', v);
    btn.textContent = v ? 'Save week • unsaved changes' : 'Save week';
  }
}
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

function msg(t, bad = false) { const m = $('#msg'); m.textContent = t; m.className = 'msg ' + (bad ? 'bad' : 'ok'); }
async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts, headers: { 'content-type': 'application/json' } });
  const b = await r.json().catch(() => ({}));
  if (r.status === 401) { msg('Please log in on the Admin page first (link at the top), then reload.', true); throw new Error('login'); }
  if (!r.ok) throw Object.assign(new Error(b.error || r.statusText), { errors: b.errors });
  return b;
}

let saved = [], savedCheer = [];
const offHours = {}; // a night's hours while it is unchecked, restored on re-check
function fromServer(b) {
  teams = b.teams || teams; squads = b.squads || squads;
  if (Array.isArray(b.blackouts)) blackouts = b.blackouts;
  saved = b.basketball.map((x) => ({ ...x })); savedCheer = b.cheer.map((x) => ({ ...x }));
  week = {
    days: b.days.map((d) => ({ day: d.day, start: d.start, end: d.end, cheerStart: d.cheerStart || '', cheerEnd: d.cheerEnd || '' })),
    basketball: b.basketball.map((x) => ({ day: x.day, start: x.start, court: x.court, teamId: x.teamId })),
    cheer: b.cheer.map((x) => ({ day: x.day, room: x.room, squadId: x.squadId, start: x.start || '', end: x.end || '' })),
  };
  setDirty(false);
}

const teamLabel = (t) => `${[t.grade, t.gender].filter(Boolean).join(' ')} · ${t.name}${t.coach ? ' (Coach ' + t.coach + ')' : ''}`.trim();

/** Upcoming Mon-Thu dates (next 14 days) for 1-click weather/holiday cancellations. */
function upcomingPracticeDates() {
  const out = [];
  const base = new Date();
  for (let i = 0; i < 14 && out.length < 8; i++) {
    const dt = new Date(base.getTime() + i * 86400_000);
    const dow = dt.getDay();
    if (dow >= 1 && dow <= 4) {
      const ymd = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      out.push(ymd);
    }
  }
  return out;
}

function renderBlackouts() {
  const byDate = new Map(blackouts.map((b) => [b.date, b]));
  const quick = $('#blackout-quick');
  if (quick) {
    quick.innerHTML = upcomingPracticeDates().map((d) => {
      const ex = byDate.get(d);
      return `<button type="button" class="${ex ? 'is-out' : ''}" data-quick-blackout="${d}">${ex ? '✕ Cancelled: ' : 'Cancel '}${esc(fmtDate(d))}</button>`;
    }).join('');
  }
  const list = $('#blackout-list');
  if (list) {
    list.innerHTML = blackouts.length
      ? blackouts.map((b) => `<li><strong>${esc(fmtDate(b.date))}</strong> (${esc(b.date)})${b.reason ? ` — ${esc(b.reason)}` : ''} <button type="button" data-restore-blackout="${esc(b.date)}">Restore</button></li>`).join('')
      : '<li style="background:transparent;border-color:#2d3554;color:#8890aa;">No cancelled practice nights.</li>';
  }
}

function renderCoverage() {
  const box = $('#coverage'); if (!box || !teams.length) return;
  const placedIds = new Set(week.basketball.map((b) => b.teamId));
  const unplaced = teams.filter((t) => !placedIds.has(t.id));
  const cheerPlaced = new Set(week.cheer.map((c) => c.squadId));
  const cheerUnplaced = squads.filter((q) => !cheerPlaced.has(q.id));
  box.innerHTML = `<span class="${unplaced.length ? 'cov-warn' : 'cov-ok'}">${placedIds.size} of ${teams.length} basketball teams placed</span>`
    + (squads.length ? ` · <span class="${cheerUnplaced.length ? 'cov-warn' : 'cov-ok'}">${cheerPlaced.size} of ${squads.length} cheer squads placed</span>` : '')
    + (unplaced.length ? `<details><summary>Show ${unplaced.length} unplaced team${unplaced.length === 1 ? '' : 's'}</summary><div class="hint">${unplaced.map((t) => esc(teamLabel(t))).join(' · ')}</div></details>` : '');
}

function updateDupRoomHighlights() {
  const seen = new Map();
  for (const c of week.cheer.filter((x) => x.day === cur)) {
    const k = c.room.trim().toLowerCase();
    if (k) seen.set(k, (seen.get(k) || 0) + 1);
  }
  document.querySelectorAll('.pa-cheer-row').forEach((row) => {
    const inp = row.querySelector('[data-room]');
    const k = (inp?.value || '').trim().toLowerCase();
    row.classList.toggle('bad', !!k && (seen.get(k) || 0) > 1);
  });
}

function render() {
  renderBlackouts();
  renderCoverage();
  $('.tabs').innerHTML = [1, 2, 3, 4].map((d) => `<button type="button" role="tab" data-day="${d}" aria-selected="${d === cur}">${DAYS[d]}</button>`).join('');
  $('#copyTo').innerHTML = [1, 2, 3, 4].filter((d) => d !== cur).map((d) => `<label><input type="checkbox" value="${d}"> ${DAYS[d].slice(0, 3)}</label>`).join(' ');
  const d = week.days.find((x) => x.day === cur);
  const dupTeam = new Set(), dupRoom = new Set();
  for (const s of slots(d)) { const seen = new Set(); for (const b of week.basketball.filter((x) => x.day === cur && x.start === s)) { if (seen.has(b.teamId)) dupTeam.add(s + b.teamId); seen.add(b.teamId); } }
  { const seen = new Set(); for (const c of week.cheer.filter((x) => x.day === cur)) { const k = c.room.trim().toLowerCase(); if (k && seen.has(k)) dupRoom.add(k); if (k) seen.add(k); } }
  const opt = (list, sel, label) => `<option value="">${esc(label)}</option>` + list.map((t) => `<option value="${t.id}"${t.id === sel ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
  const tl = teams.map((t) => ({ id: t.id, label: teamLabel(t) })), sl = squads.map((q) => ({ id: q.id, label: q.name + (q.coach ? ` (Coach ${q.coach})` : '') }));
  $('#day').innerHTML = `
  <h2>${DAYS[cur]}</h2>
  <div class="pa-hours">
    <label><input type="checkbox" id="on"${d ? ' checked' : ''}> Practice night</label>
    ${d ? `<label>Basketball <input type="time" id="start" value="${esc(d.start)}" step="1800"> to <input type="time" id="end" value="${esc(d.end)}" step="1800"></label>
    <label>Cheer default <input type="time" id="cheerStart" value="${esc(d.cheerStart || '')}" step="1800"> to <input type="time" id="cheerEnd" value="${esc(d.cheerEnd || '')}" step="1800"></label>` : ''}
  </div>
  ${d ? `<h3>Basketball (1-hour slots)</h3><table class="pa-grid"><tr><th>Time</th>${COURTS.map(([, n]) => `<th>${n}</th>`).join('')}</tr>
    ${slots(d).map((s) => `<tr><th>${ampm(s)}</th>${COURTS.map(([c]) => { const b = week.basketball.find((x) => x.day === cur && x.start === s && x.court === c);
      return `<td class="${b && dupTeam.has(s + b.teamId) ? 'bad' : ''}"><select data-slot="${s}" data-court="${c}">${opt(tl, b?.teamId, 'Open')}</select></td>`; }).join('')}</tr>`).join('')}</table>
  <h3>Cheer (rooms &amp; optional exception times)</h3>
  <div class="pa-cheer">
    <div class="pa-cheer-hdr"><span>Room</span><span>Squad</span><span>Exception start</span><span>Exception end</span><span></span></div>
    ${week.cheer.map((c, i) => c.day !== cur ? '' : `<div class="pa-cheer-row${dupRoom.has(c.room.trim().toLowerCase()) ? ' bad' : ''}">
      <input data-room="${i}" value="${esc(c.room)}" maxlength="40" placeholder="Room (e.g. Room 28/30)">
      <select data-squad="${i}">${opt(sl, c.squadId, 'Squad')}</select>
      <input type="time" data-cheer-start="${i}" value="${esc(c.start || '')}" step="1800" title="Leave blank for night's default cheer time">
      <input type="time" data-cheer-end="${i}" value="${esc(c.end || '')}" step="1800" title="Leave blank for night's default cheer time">
      <button type="button" class="sm" data-del="${i}">Remove</button>
    </div>`).join('')}
    <div><button type="button" id="addCheer">+ Add cheer room</button></div>
  </div>` : '<p class="muted">No practice scheduled on this night.</p>'}`;
}

async function addBlackout(date, reason) {
  const r = await api('/api/practice/blackouts', { method: 'POST', body: JSON.stringify({ date, reason }) });
  blackouts = r.blackouts || blackouts;
  renderBlackouts();
  msg(`Practice cancelled for ${fmtDate(date)}${reason ? ` (${reason})` : ''}. Practice TVs and court clocks updated.`);
}
async function removeBlackout(date) {
  const r = await api(`/api/practice/blackouts/${encodeURIComponent(date)}`, { method: 'DELETE' });
  blackouts = r.blackouts || blackouts;
  renderBlackouts();
  msg(`Practice restored for ${fmtDate(date)}.`);
}

$('#blackout-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const date = $('#blackout-date').value, reason = $('#blackout-reason').value.trim();
  if (!date) return;
  try {
    await addBlackout(date, reason);
    $('#blackout-reason').value = '';
  } catch (err) { if (err.message !== 'login') msg(err.message, true); }
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.quickBlackout) {
    const date = t.dataset.quickBlackout;
    const exists = blackouts.some((b) => b.date === date);
    try {
      if (exists) {
        if (!confirm(`Restore practice on ${fmtDate(date)}?`)) return;
        await removeBlackout(date);
      } else {
        const reason = prompt(`Cancel practice on ${fmtDate(date)} (${date})?\nOptional reason (shown on Practice TVs, e.g. Weather / Holiday):`, 'Weather');
        if (reason === null) return;
        await addBlackout(date, reason.trim());
      }
    } catch (err) { if (err.message !== 'login') msg(err.message, true); }
    return;
  }
  if (t.dataset.restoreBlackout) {
    try { await removeBlackout(t.dataset.restoreBlackout); }
    catch (err) { if (err.message !== 'login') msg(err.message, true); }
    return;
  }
  if (t.dataset.day) { cur = Number(t.dataset.day); render(); }
  if (t.dataset.del) { week.cheer.splice(Number(t.dataset.del), 1); setDirty(true); render(); }
  if (t.id === 'addCheer') { week.cheer.push({ day: cur, room: '', squadId: 0, start: '', end: '' }); setDirty(true); render(); }
  if (t.id === 'copy') {
    const to = [...document.querySelectorAll('#copyTo input:checked')].map((x) => Number(x.value));
    if (!to.length || !confirm(`Copy ${DAYS[cur]} to ${to.map((d) => DAYS[d]).join(', ')}? Their schedule is replaced.`)) return;
    const d = week.days.find((x) => x.day === cur);
    week.days = week.days.filter((x) => !to.includes(x.day)).concat(d ? to.map((day) => ({ ...d, day })) : []);
    week.basketball = week.basketball.filter((x) => !to.includes(x.day)).concat(...to.map((day) => week.basketball.filter((x) => x.day === cur).map((x) => ({ ...x, day }))));
    week.cheer = week.cheer.filter((x) => !to.includes(x.day)).concat(...to.map((day) => week.cheer.filter((x) => x.day === cur).map((x) => ({ ...x, day }))));
    setDirty(true);
    msg('Copied. Change the teams for the other nights, then Save.'); render();
  }
  if (t.id === 'save') save();
});

// Update room name in-place without re-rendering DOM (keeps keyboard focus intact)
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset?.room != null) {
    week.cheer[Number(t.dataset.room)].room = t.value;
    setDirty(true);
    updateDupRoomHighlights();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  // QA r17: unchecking a night keeps its teams in the UI state; Save lists and confirms anything it would remove.
  if (t.id === 'on') {
    const d = week.days.find((x) => x.day === cur);
    if (d) offHours[cur] = { ...d };
    week.days = week.days.filter((x) => x.day !== cur);
    if (t.checked) week.days.push(offHours[cur] || { day: cur, start: '17:00', end: '21:00', cheerStart: '18:00', cheerEnd: '19:00' });
    setDirty(true); render();
  }
  if (t.id === 'start' || t.id === 'end') { const d = week.days.find((x) => x.day === cur); if (d) { d[t.id] = t.value; setDirty(true); render(); } }
  if (t.id === 'cheerStart' || t.id === 'cheerEnd') { const d = week.days.find((x) => x.day === cur); if (d) { d[t.id] = t.value; setDirty(true); } }
  if (t.dataset.court) {
    week.basketball = week.basketball.filter((x) => !(x.day === cur && x.start === t.dataset.slot && x.court === t.dataset.court));
    if (t.value) week.basketball.push({ day: cur, start: t.dataset.slot, court: t.dataset.court, teamId: Number(t.value) });
    setDirty(true); render();
  }
  if (t.dataset.room != null) { week.cheer[Number(t.dataset.room)].room = t.value; setDirty(true); updateDupRoomHighlights(); }
  if (t.dataset.squad != null) { week.cheer[Number(t.dataset.squad)].squadId = Number(t.value); setDirty(true); renderCoverage(); }
  if (t.dataset.cheerStart != null) { week.cheer[Number(t.dataset.cheerStart)].start = t.value; setDirty(true); }
  if (t.dataset.cheerEnd != null) { week.cheer[Number(t.dataset.cheerEnd)].end = t.value; setDirty(true); }
});

const tname = (id) => teams.find((t) => t.id === id)?.name || 'team';
const sname = (id) => squads.find((q) => q.id === id)?.name || 'squad';
/** Saved slots the next week no longer has (exported shape for tests via the same rule as the server's droppedSlots). */
function removedList(next) {
  const d3 = (d) => DAYS[d].slice(0, 3);
  return [...saved.filter((b) => !next.basketball.some((x) => x.day === b.day && x.start === b.start && x.court === b.court && x.teamId === b.teamId)).map((b) => `${d3(b.day)} ${ampm(b.start)} ${b.court}: ${tname(b.teamId)}`),
    ...savedCheer.filter((c) => !next.cheer.some((x) => x.day === c.day && x.squadId === c.squadId && x.room.trim().toLowerCase() === c.room.trim().toLowerCase())).map((c) => `${d3(c.day)} cheer ${c.room}: ${sname(c.squadId)}`)];
}

async function save() {
  $('#errors').innerHTML = '';
  const night = (day) => week.days.find((d) => d.day === day);
  const next = {
    days: week.days.map((d) => ({ day: d.day, start: d.start, end: d.end, ...(d.cheerStart ? { cheerStart: d.cheerStart } : {}), ...(d.cheerEnd ? { cheerEnd: d.cheerEnd } : {}) })),
    basketball: week.basketball.filter((b) => slots(night(b.day)).includes(b.start)),
    cheer: week.cheer.filter((c) => night(c.day)).map((c) => ({ day: c.day, room: c.room, squadId: c.squadId, ...(c.start ? { start: c.start } : {}), ...(c.end ? { end: c.end } : {}) })),
  };
  const removed = removedList(next);
  if (removed.length && !confirm(`This save removes ${removed.length} practice slot(s):\n\n${removed.join('\n')}\n\nRemove them and save? (Cancel to keep them.)`)) {
    msg('Not saved: nothing was removed.', true); $('#errors').innerHTML = removed.map((x) => `<li>${esc(x)} would be removed</li>`).join(''); return;
  }
  week = next;
  const body = { ...week, ...(removed.length ? { confirmRemove: true } : {}) };
  try {
    fromServer({ teams, squads, blackouts, ...(await api('/api/practice', { method: 'PUT', body: JSON.stringify(body) })) });
    msg('Saved. The practice TVs update within a minute.');
    render();
  } catch (e) {
    if (e.message === 'login') return;
    msg('Not saved: fix the items below.', true);
    $('#errors').innerHTML = (e.errors || [e.message]).map((x) => `<li>${esc(x)}</li>`).join('');
  }
}

api('/api/practice').then((b) => { fromServer(b); render(); }).catch(() => {});
