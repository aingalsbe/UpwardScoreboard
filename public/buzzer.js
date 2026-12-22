// Court TV mechanical scoreboard buzzer (pure Web Audio synthesis; look lives in tv.css .sound-gate).
// - Modeled directly from the acoustic FFT spectrum of Aaron's real gym mechanical scoreboard horn:
//   59.952 Hz AC electromagnet driving 96 measured harmonics (peaking at 360 Hz, 1.38–1.74 kHz, and the 2.64 kHz horn bell),
//   a lightly detuned reed voice + 3.8 Hz diaphragm micro-drift, 60 Hz AM-modulated 3-band metallic bell rattle,
//   synthetic gym-echo release tail, and DynamicsCompressorNode for loud, distortion-free gym TV playback.
// - Plays 3 s on period end / manual full-court / court Test Buzzer, and 5 s on practice DEVO / END.
// - Always on (no mute). Browsers block audio until first gesture, so .sound-gate prompts until unlocked.

export const BUZZER_MS = 3000;
export const BUZZER_F0 = 59.952;
export const BUZZER_GRIT = 0.55;
export const BUZZER_ECHO = 0.45;
const ENABLED_KEY = 'sb-buzzer-enabled';

/** Exact 96-harmonic Fourier wave measured from the gym mechanical scoreboard buzzer recording. */
export const BUZZER_HARMONICS = {
  real: [
    0.0, 0.001, -0.0452, 0.0068, -0.0369, -0.0645, 0.3858, -0.0106, -0.034, 0.0267, -0.0161, 0.0123,
    0.0947, 0.0496, 0.0502, 0.0532, 0.0803, 0.0099, -0.0288, 0.0925, 0.0541, 0.1106, -0.1887, 0.6042,
    -0.0715, 0.0256, -0.5327, 0.2889, 0.1564, 0.1384, 0.1952, 0.1306, -0.0721, -0.0047, 0.2041, 0.0254,
    -0.0811, 0.0269, -0.2134, -0.1063, -0.3558, -0.2475, -0.3474, 0.249, -0.4705, 0.846, 0.7077, 0.4745,
    0.3093, 0.0786, 0.0821, -0.0176, 0.0001, 0.0171, 0.003, 0.0191, 0.0349, -0.0025, 0.031, 0.1297,
    -0.0704, -0.0173, 0.0288, 0.014, 0.012, -0.0455, -0.0143, -0.0288, 0.0069, -0.0572, 0.009, -0.0257,
    0.0168, 0.0072, 0.001, 0.0049, 0.0022, -0.0112, 0.0414, -0.0527, 0.0795, -0.0484, 0.0504, -0.0097,
    0.0354, -0.0188, 0.0245, -0.0145, 0.0086, 0.004, 0.0071, -0.0109, 0.0232, -0.0007, 0.0044, -0.0022, 0.0009,
  ],
  imag: [
    0.0, 0.001, -0.0295, 0.0049, -0.1406, -0.0009, 0.0846, -0.0326, 0.1269, -0.0037, -0.1574, 0.0258,
    -0.0154, -0.0081, 0.0786, 0.0294, 0.2486, 0.016, 0.1193, -0.0202, 0.1218, 0.0991, -0.0601, 0.4073,
    -0.1121, 0.3088, -0.1471, 0.0453, -0.0898, -0.9474, 0.0211, -0.1221, 0.0434, -0.1453, -0.034, -0.1412,
    0.0877, -0.3249, -0.0096, -0.0261, -0.1407, -0.4761, 0.3053, -0.8606, -1.0, -0.0207, -0.2558, -0.0038,
    -0.1066, 0.2062, -0.0158, 0.0805, 0.0932, 0.017, 0.003, 0.0139, 0.0244, -0.0193, 0.0251, 0.0409,
    -0.0351, -0.0056, -0.0001, -0.0072, 0.0155, -0.0155, -0.0121, 0.0551, -0.0207, -0.0876, -0.1012, 0.0065,
    0.0162, -0.0588, 0.0445, -0.0288, -0.0049, 0.0103, -0.0092, 0.0142, -0.0087, -0.0266, 0.0452, -0.0233,
    0.0351, 0.0126, 0.0219, -0.0189, 0.0222, 0.0001, 0.0128, -0.0043, 0.0037, -0.0136, 0.0052, 0.0041, 0.0102,
  ],
};

/** Bandpass horn-bell rattle resonators: [centerHz, Q, relativeGain]. */
export const BUZZER_RATTLE_BANDS = [
  [2640, 3.0, 1.45],
  [1600, 2.4, 0.36],
  [6400, 1.1, 0.24],
];

function makeNoiseBuffer(c, seconds = 1.2) {
  const sr = c.sampleRate || 44100;
  const len = Math.floor(sr * seconds);
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let s = 0x1234567;
  for (let i = 0; i < len; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    d[i] = (s / 2147483648) - 1;
  }
  return buf;
}

function makeGymReverbIR(c, seconds = 1.35) {
  const sr = c.sampleRate || 44100;
  const len = Math.floor(sr * seconds);
  const buf = c.createBuffer(2, len, sr);
  let seed = 0x9e3779b9;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 2147483648) - 1; };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = t < 0.014 ? 0 : Math.exp(-(t - 0.014) / 0.34);
      const n = rand() * env;
      lp = lp * 0.62 + n * 0.38;
      d[i] = lp;
    }
  }
  return buf;
}

export function createBuzzer({
  gate,
  root = document.documentElement,
  AudioCtx = window.AudioContext || window.webkitAudioContext,
  mutePractice = false,
  grit = BUZZER_GRIT,
  echo = BUZZER_ECHO,
} = {}) {
  let ctx = null, playingUntil = 0;
  let cachedWave = null, cachedNoise = null, cachedIr = null;
  let activeStop = null;
  const seen = new Set(); // buzzer ids already played (a resent message never plays twice)
  const state = () => (ctx ? ctx.state : 'none');

  function ensure() {
    if (!ctx && AudioCtx) {
      try {
        ctx = new AudioCtx();
        ctx.onstatechange = sync;
        cachedWave = cachedNoise = cachedIr = null;
      } catch { ctx = null; }
    }
    return ctx;
  }

  function sync() {
    const locked = !ctx || ctx.state !== 'running';
    if (gate) {
      gate.hidden = !locked;
      const b = gate.querySelector('b');
      if (b) b.textContent = localStorage.getItem(ENABLED_KEY) ? 'Tap to enable sound again' : 'Tap to enable sound';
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

  function stopActive() {
    if (!activeStop) return;
    try { activeStop(); } catch { /* ignore */ }
    activeStop = null;
  }

  /** Play the synthesized mechanical scoreboard buzzer for `ms` milliseconds (3 s game, 5 s practice). */
  function play(ms = BUZZER_MS) {
    const c = ensure();
    pulseVisual(ms);
    window.__buzzerLog = [...(window.__buzzerLog || []), { at: Date.now(), ms, sound: state() }]; // QA hook (e2e/screenshots)
    if (!c || c.state !== 'running') { sync(); return false; }

    stopActive();
    const t0 = c.currentTime + 0.005;
    const end = t0 + ms / 1000;
    const nodes = [];

    // Fast 8 ms electromagnetic strike, steady hold, crisp 14 ms relay cutoff
    const dryGate = c.createGain();
    dryGate.gain.setValueAtTime(0.0001, t0);
    dryGate.gain.exponentialRampToValueAtTime(1.0, t0 + 0.008);
    dryGate.gain.setValueAtTime(1.0, Math.max(t0 + 0.02, end - 0.014));
    dryGate.gain.exponentialRampToValueAtTime(0.0001, end);

    // 1. Periodic 59.952 Hz AC mechanical horn core using the measured 96-harmonic PeriodicWave
    if (!cachedWave && typeof c.createPeriodicWave === 'function') {
      cachedWave = c.createPeriodicWave(
        new Float32Array(BUZZER_HARMONICS.real),
        new Float32Array(BUZZER_HARMONICS.imag),
        { disableNormalization: false },
      );
    }

    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    if (cachedWave && typeof osc1.setPeriodicWave === 'function') {
      osc1.setPeriodicWave(cachedWave);
      osc2.setPeriodicWave(cachedWave);
    } else {
      osc1.type = 'sawtooth';
      osc2.type = 'square';
    }
    osc1.frequency.value = BUZZER_F0;
    osc2.frequency.value = BUZZER_F0 + 0.16;

    // Subtle 3.8 Hz mechanical diaphragm wobble so 5 s sustains sound organic
    const driftLfo = c.createOscillator();
    driftLfo.frequency.value = 3.8;
    const driftGain = c.createGain();
    driftGain.gain.value = 0.075;
    driftLfo.connect(driftGain);
    driftGain.connect(osc1.frequency);

    const gOsc1 = c.createGain(); gOsc1.gain.value = 0.72;
    const gOsc2 = c.createGain(); gOsc2.gain.value = 0.16;
    osc1.connect(gOsc1); gOsc1.connect(dryGate);
    osc2.connect(gOsc2); gOsc2.connect(dryGate);

    osc1.start(t0); osc1.stop(end + 0.02);
    osc2.start(t0); osc2.stop(end + 0.02);
    driftLfo.start(t0); driftLfo.stop(end + 0.02);
    nodes.push(osc1, osc2, driftLfo);

    // 2. Mechanical horn-bell rattle (60 Hz AM-modulated noise across the 3 measured resonant bands)
    if (grit > 0.01 && typeof c.createBuffer === 'function' && typeof c.createBufferSource === 'function') {
      if (!cachedNoise) cachedNoise = makeNoiseBuffer(c, 1.2);
      const noise = c.createBufferSource();
      noise.buffer = cachedNoise;
      noise.loop = true;

      const amGain = c.createGain();
      amGain.gain.value = 0.55;
      const amLfo = c.createOscillator();
      amLfo.type = 'sawtooth';
      amLfo.frequency.value = BUZZER_F0;
      const amDepth = c.createGain();
      amDepth.gain.value = 0.42;
      amLfo.connect(amDepth);
      amDepth.connect(amGain.gain);
      noise.connect(amGain);

      for (const [freq, q, rel] of BUZZER_RATTLE_BANDS) {
        const bp = c.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        if (bp.Q) bp.Q.value = q;
        const g = c.createGain();
        g.gain.value = rel * grit;
        amGain.connect(bp);
        bp.connect(g);
        g.connect(dryGate);
      }

      noise.start(t0); noise.stop(end + 0.02);
      amLfo.start(t0); amLfo.stop(end + 0.02);
      nodes.push(noise, amLfo);
    }

    // 3. Dry + synthetic gym reverb echo tail into DynamicsCompressorNode
    const outGain = c.createGain();
    outGain.gain.value = 0.88;
    let mixDest = outGain;
    if (typeof c.createDynamicsCompressor === 'function') {
      const comp = c.createDynamicsCompressor();
      if (comp.threshold) comp.threshold.value = -11;
      if (comp.knee) comp.knee.value = 6;
      if (comp.ratio) comp.ratio.value = 8;
      if (comp.attack) comp.attack.value = 0.003;
      if (comp.release) comp.release.value = 0.09;
      comp.connect(outGain);
      mixDest = comp;
    }

    dryGate.connect(mixDest);
    if (echo > 0.02 && typeof c.createConvolver === 'function' && typeof c.createBuffer === 'function') {
      if (!cachedIr) cachedIr = makeGymReverbIR(c, 1.35);
      const conv = c.createConvolver();
      conv.buffer = cachedIr;
      const wet = c.createGain();
      wet.gain.value = 0.58 * echo;
      dryGate.connect(conv);
      conv.connect(wet);
      wet.connect(mixDest);
    }
    outGain.connect(c.destination);

    activeStop = () => {
      if (typeof outGain.gain.setTargetAtTime === 'function') {
        outGain.gain.setTargetAtTime(0.0001, c.currentTime, 0.015);
      } else {
        outGain.gain.setValueAtTime(0.0001, c.currentTime);
      }
      for (const n of nodes) { try { n.stop(c.currentTime + 0.04); } catch { /* already stopped */ } }
    };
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
