// Court TV buzzer: Aaron's mechanical scoreboard recording, with the v1.1.1 Web Audio horn as fallback.
// - Plays the ~3 s clip on period end or manual full-court buzzer, and at practice DEVO / END.
// - Preloads and decodes on page load so 0:00 playback is immediate. A new trigger restarts the clip.
// - Always on (no mute). Browsers block audio until first gesture, so .sound-gate prompts until unlocked.
// - Asset URLs follow the page: /court-buzzer.mp3 at the root, /upwardbasketballscores/court-buzzer.mp3 on the legacy prefix.

export const BUZZER_MS = 3000;
export const BUZZER_CLIP_MP3 = 'court-buzzer.mp3';
export const BUZZER_CLIP_WAV = 'court-buzzer.wav';
const ENABLED_KEY = 'sb-buzzer-enabled';
const LEGACY_PREFIX = '/upwardbasketballscores';

/** Arena horn voice cluster used only when the recording cannot load or play: [frequencyHz, oscillatorType, relativeGain]. */
export const BUZZER_VOICES = [
  [370, 'sawtooth', 0.34],
  [440, 'square', 0.30],
  [554, 'sawtooth', 0.28],
  [740, 'square', 0.24],
  [1108, 'sawtooth', 0.18],
];

/** Resolve clip URLs for root deploys and the legacy /upwardbasketballscores prefix. */
export function buzzerAssetUrls({
  pathname = typeof location !== 'undefined' ? location.pathname : '/',
  moduleUrl = import.meta.url,
} = {}) {
  const urls = [];
  const add = (u) => { if (u && !urls.includes(u)) urls.push(u); };
  const files = [BUZZER_CLIP_MP3, BUZZER_CLIP_WAV];
  try {
    for (const file of files) add(new URL(`./${file}`, moduleUrl).href);
  } catch { /* Node tests and older browsers still get the path list below. */ }
  const prefixed = pathname === LEGACY_PREFIX || pathname.startsWith(`${LEGACY_PREFIX}/`);
  if (prefixed) for (const file of files) add(`${LEGACY_PREFIX}/${file}`);
  for (const file of files) add(`/${file}`);
  return urls;
}

function decodeAudio(ctx, data) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buf) => { if (!settled) { settled = true; resolve(buf); } };
    const bad = (err) => { if (!settled) { settled = true; reject(err); } };
    try {
      const p = ctx.decodeAudioData(data, ok, bad);
      if (p && typeof p.then === 'function') p.then(ok, bad);
    } catch (err) { bad(err); }
  });
}

export function createBuzzer({
  gate,
  root = document.documentElement,
  AudioCtx = window.AudioContext || window.webkitAudioContext,
  mutePractice = false,
  fetchClip = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  AudioEl = typeof Audio === 'function' ? Audio : null,
  assetUrls = buzzerAssetUrls(),
} = {}) {
  let ctx = null, playingUntil = 0;
  let clipBuffer = null, clipEl = null, clipSource = null, loadState = 'pending';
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
  function primeClipEl() {
    if (!clipEl) return;
    try {
      clipEl.muted = true;
      const p = clipEl.play();
      const done = () => { try { clipEl.pause(); clipEl.currentTime = 0; clipEl.muted = false; } catch { /* ignore */ } };
      if (p && typeof p.then === 'function') p.then(done, () => { try { clipEl.muted = false; } catch { /* ignore */ } });
      else done();
    } catch { try { clipEl.muted = false; } catch { /* ignore */ } }
  }
  function unlock() {
    const c = ensure();
    if (c) {
      const p = c.resume && c.resume(); if (p && p.then) p.then(sync, sync); else sync();
    }
    primeClipEl();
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

  function stopClip() {
    if (clipSource) {
      try { clipSource.stop(); } catch { /* already stopped */ }
      try { clipSource.disconnect(); } catch { /* ignore */ }
      clipSource = null;
    }
    if (clipEl) {
      try { clipEl.pause(); clipEl.currentTime = 0; } catch { /* ignore */ }
    }
  }

  function attachClipEl(url) {
    if (!AudioEl || clipEl) return;
    try {
      clipEl = new AudioEl(url);
      clipEl.preload = 'auto';
      if (typeof clipEl.load === 'function') clipEl.load();
    } catch { clipEl = null; }
  }

  async function preload() {
    const c = ensure();
    if (!fetchClip) { loadState = 'failed'; return; }
    for (const url of assetUrls) {
      try {
        const res = await fetchClip(url);
        if (!res || !res.ok) continue;
        const raw = await res.arrayBuffer();
        if (c && typeof c.decodeAudioData === 'function') {
          try {
            clipBuffer = await decodeAudio(c, raw.slice(0));
            loadState = 'ready';
            return;
          } catch { /* fall through to HTMLAudio for this URL */ }
        }
        attachClipEl(url);
        if (clipEl) { loadState = 'ready'; return; }
      } catch { /* try the next URL / format */ }
    }
    loadState = 'failed';
  }
  const ready = preload();

  function playBuffer(c) {
    if (!clipBuffer || typeof c.createBufferSource !== 'function') return false;
    try {
      const src = c.createBufferSource();
      src.buffer = clipBuffer;
      src.connect(c.destination);
      src.start(0);
      clipSource = src;
      return true;
    } catch { return false; }
  }

  function playHtml(c, ms) {
    if (!clipEl || typeof clipEl.play !== 'function') return false;
    try {
      clipEl.muted = false;
      clipEl.currentTime = 0;
      const p = clipEl.play();
      if (p && typeof p.then === 'function') p.catch(() => { if (c.state === 'running') playSynth(c, ms); });
      return true;
    } catch { return false; }
  }

  /** Fallback arena horn for `ms` milliseconds when the recording is unavailable. */
  function playSynth(c, ms) {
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

  /** Play the mechanical buzzer clip (or the horn fallback) for `ms` milliseconds (default 3 s). */
  function play(ms = BUZZER_MS) {
    const c = ensure();
    pulseVisual(ms);
    window.__buzzerLog = [...(window.__buzzerLog || []), { at: Date.now(), ms, sound: state(), clip: loadState }]; // QA hook (e2e/screenshots)
    if (!c || c.state !== 'running') { sync(); return false; }

    const start = () => {
      stopClip();
      if (playBuffer(c)) return true;
      if (playHtml(c, ms)) return true;
      return playSynth(c, ms);
    };
    // If 0:00 lands while the clip is still decoding, wait for preload instead of falling back to the horn.
    if (loadState === 'pending') {
      ready.then(() => { if (c.state === 'running') start(); });
      return true;
    }
    return start();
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
  return { play, onMessage, unlock, state, ready, loadState: () => loadState };
}
