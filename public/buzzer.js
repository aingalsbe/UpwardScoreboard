// Release 1 + v1.1.1: court TV arena-horn buzzer. Logic + WebAudio synthesis; look lives in tv.css (.sound-gate).
// - Plays 3 s on period end or manual full-court buzzer, and 5 s on practice DEVO / END.
// - Tuned for flat-panel TV speakers in a loud, crowded gym:
//   high-pass ~220 Hz (drops sub-bass TV speakers can't reproduce), dissonant brassy arena horn cluster (370–1108 Hz),
//   presence peaking EQ boost at 2.8 kHz (+9 dB) for human ear cut-through, low-pass 5.5 kHz, and DynamicsCompressorNode
//   maximizing perceived loudness cleanly without clipping distortion.
// - Always on (no mute). Browsers block audio until first gesture, so .sound-gate prompts until unlocked.

export const BUZZER_MS = 3000;
const ENABLED_KEY = 'sb-buzzer-enabled';

/** Arena horn voice cluster: [frequencyHz, oscillatorType, relativeGain]. Pure export for tests. */
export const BUZZER_VOICES = [
  [370, 'sawtooth', 0.34],
  [440, 'square', 0.30],
  [554, 'sawtooth', 0.28],
  [740, 'square', 0.24],
  [1108, 'sawtooth', 0.18],
];

export function createBuzzer({ gate, root = document.documentElement, AudioCtx = window.AudioContext || window.webkitAudioContext, mutePractice = false } = {}) {
  let ctx = null, playingUntil = 0;
  const seen = new Set(); // buzzer ids already played (a resent message never plays twice)
  const state = () => (ctx ? ctx.state : 'none');
  function ensure() {
    if (!ctx && AudioCtx) { try { ctx = new AudioCtx(); ctx.onstatechange = sync; } catch { ctx = null; } }
    return ctx;
  }
  function sync() {
    const locked = !ctx || ctx.state !== 'running';
    if (gate) {
      gate.hidden = !locked;
      const b = gate.querySelector('b'); if (b) b.textContent = localStorage.getItem(ENABLED_KEY) ? 'Tap to enable sound again' : 'Tap to enable sound';
    }
    root.dataset.sound = locked ? 'locked' : 'on';
    if (!locked) localStorage.setItem(ENABLED_KEY, '1');
  }
  function unlock() {
    const c = ensure(); if (!c) return;
    const p = c.resume && c.resume(); if (p && p.then) p.then(sync, sync); else sync();
  }
  // Any tap or key on the TV unlocks (the gate is just the obvious target).
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'click']) window.addEventListener(ev, unlock, { capture: true, passive: true });
  ensure(); unlock(); // autoplay-allowed TVs come up running without a tap
  setTimeout(sync, 400);

  function pulseVisual(ms) {
    root.classList.add('buzzing');
    playingUntil = Date.now() + ms;
    setTimeout(() => { if (Date.now() >= playingUntil - 5) root.classList.remove('buzzing'); }, ms);
  }

  /** Play arena horn for `ms` milliseconds (default 3 s). */
  function play(ms = BUZZER_MS) {
    const c = ensure();
    pulseVisual(ms);
    window.__buzzerLog = [...(window.__buzzerLog || []), { at: Date.now(), ms, sound: state() }]; // QA hook (e2e/screenshots)
    if (!c || c.state !== 'running') { sync(); return false; }

    const t0 = c.currentTime, end = t0 + ms / 1000;
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.exponentialRampToValueAtTime(0.92, t0 + 0.015);
    out.gain.setValueAtTime(0.92, Math.max(t0 + 0.02, end - 0.05));
    out.gain.exponentialRampToValueAtTime(0.0001, end);

    // Filter chain optimized for TV speakers in a loud gym: HP 220 Hz -> Peaking +9 dB @ 2.8 kHz -> LP 5.5 kHz -> Compressor.
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
    const peak = c.createBiquadFilter(); peak.type = 'peaking'; peak.frequency.value = 2800;
    if (peak.Q) peak.Q.value = 1.2;
    if (peak.gain) peak.gain.value = 9;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5500;

    hp.connect(peak);
    peak.connect(lp);
    if (typeof c.createDynamicsCompressor === 'function') {
      const comp = c.createDynamicsCompressor();
      if (comp.threshold) comp.threshold.value = -12;
      if (comp.knee) comp.knee.value = 6;
      if (comp.ratio) comp.ratio.value = 12;
      if (comp.attack) comp.attack.value = 0.003;
      if (comp.release) comp.release.value = 0.1;
      lp.connect(comp);
      comp.connect(out);
    } else {
      lp.connect(out);
    }
    out.connect(c.destination);

    for (const [f, type, level = 0.25] of BUZZER_VOICES) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = level;
      o.connect(g);
      g.connect(hp);
      o.start(t0);
      o.stop(end + 0.02);
    }
    return true;
  }

  /** A server 'buzzer' message: play once per id, and only if it's fresh (not a stale replay after a reconnect). */
  function onMessage(m, serverNow) {
    if (!m || m.type !== 'buzzer' || seen.has(m.id)) return false;
    seen.add(m.id);
    if (typeof serverNow === 'number' && typeof m.serverNow === 'number' && serverNow - m.serverNow > 2000) return false;
    const ms = m.durationMs || BUZZER_MS;
    // Split TV East half suppresses duplicate practice buzzer audio while keeping the visual flash.
    if (mutePractice && (m.reason === 'practice-devo' || m.reason === 'practice-end')) {
      pulseVisual(ms);
      return true;
    }
    return play(ms), true;
  }
  if (gate) gate.addEventListener('click', unlock);
  return { play, onMessage, unlock, state };
}
