// Mechanical court-buzzer recording: URL prefixes, decode/play, restart on repeat, horn fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const noPub = !fs.existsSync(path.join(PUB, 'buzzer.js')) && 'public/ not present (image build)';

function stubBrowser() {
  const store = new Map<string, string>();
  const g = globalThis as any;
  g.window = { addEventListener() {}, AudioContext: undefined };
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
}

test('buzzer asset URLs cover root and legacy /upwardbasketballscores prefixes', { skip: noPub }, async () => {
  stubBrowser();
  const { buzzerAssetUrls } = await import(pathToFileURL(path.join(PUB, 'buzzer.js')).href);
  const root = buzzerAssetUrls({ pathname: '/westcourt', moduleUrl: 'https://upward.hipfog.com/buzzer.js' });
  assert.ok(root.includes('https://upward.hipfog.com/court-buzzer.mp3'));
  assert.ok(root.includes('/court-buzzer.mp3'));
  assert.equal(root.some((u: string) => u.includes('/upwardbasketballscores/')), false);

  const legacy = buzzerAssetUrls({ pathname: '/upwardbasketballscores/westcourt', moduleUrl: 'https://hipfog.com/upwardbasketballscores/buzzer.js' });
  assert.ok(legacy.includes('https://hipfog.com/upwardbasketballscores/court-buzzer.mp3'));
  assert.ok(legacy.includes('/upwardbasketballscores/court-buzzer.mp3'));
  assert.ok(legacy.includes('/court-buzzer.mp3'), 'root path remains a fallback');
  assert.ok(legacy.indexOf('/upwardbasketballscores/court-buzzer.mp3') < legacy.indexOf('/court-buzzer.wav') || legacy.includes('/upwardbasketballscores/court-buzzer.wav'));
});

test('decoded recording plays immediately, restarts cleanly, and mutePractice stays silent', { skip: noPub }, async () => {
  stubBrowser();
  const { createBuzzer } = await import(pathToFileURL(path.join(PUB, 'buzzer.js')).href + '?clip');
  const started: number[] = [];
  let stops = 0, oscCount = 0;
  class ClipCtx {
    state = 'running'; currentTime = 0; destination = {}; onstatechange: any = null;
    resume() { return Promise.resolve(); }
    decodeAudioData(data: ArrayBuffer, ok?: (b: unknown) => void) {
      const buf = { duration: 3.04, byteLength: data.byteLength };
      if (ok) ok(buf);
      return Promise.resolve(buf);
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        connect() {},
        start(t: number) { started.push(t); },
        stop() { stops++; },
        disconnect() {},
      };
    }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    createBiquadFilter() { return { type: '', frequency: { value: 0 }, connect() {} }; }
    createOscillator() { oscCount++; return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; }
  }
  const fetched: string[] = [];
  const root = { dataset: {} as any, classList: { add() {}, remove() {} } };
  const b = createBuzzer({
    root,
    AudioCtx: ClipCtx,
    assetUrls: ['/upwardbasketballscores/court-buzzer.mp3', '/court-buzzer.mp3'],
    fetchClip: async (url: string) => {
      fetched.push(url);
      if (url.includes('court-buzzer.mp3')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
      return { ok: false };
    },
  });
  await b.ready;
  assert.equal(b.loadState(), 'ready');
  assert.deepEqual(fetched, ['/upwardbasketballscores/court-buzzer.mp3']);
  assert.equal(b.play(3000), true);
  assert.equal(started.length, 1, 'clip starts without oscillator synthesis');
  assert.equal(oscCount, 0);
  assert.equal(b.play(3000), true);
  assert.equal(started.length, 2, 'repeat trigger starts a fresh clip');
  assert.ok(stops >= 1, 'previous clip is stopped instead of overlapping');

  started.length = 0; oscCount = 0;
  const muted = createBuzzer({
    root, AudioCtx: ClipCtx, mutePractice: true,
    assetUrls: ['/court-buzzer.mp3'],
    fetchClip: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) }),
  });
  await muted.ready;
  assert.equal(muted.onMessage({ type: 'buzzer', id: 'p1', reason: 'practice-devo', serverNow: 1000, durationMs: 5000 }, 1050), true);
  assert.equal(started.length, 0, 'practice audio suppressed on muted Split half');
  assert.equal(oscCount, 0);
});

test('failed clip load falls back to the Web Audio horn', { skip: noPub }, async () => {
  stubBrowser();
  const { createBuzzer, BUZZER_VOICES } = await import(pathToFileURL(path.join(PUB, 'buzzer.js')).href + '?fallback');
  let oscCount = 0;
  class FallbackCtx {
    state = 'running'; currentTime = 0; destination = {}; onstatechange: any = null;
    resume() { return Promise.resolve(); }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect() {} }; }
    createOscillator() { oscCount++; return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; }
  }
  const root = { dataset: {} as any, classList: { add() {}, remove() {} } };
  const b = createBuzzer({
    root, AudioCtx: FallbackCtx,
    fetchClip: async () => { throw new Error('offline'); },
  });
  await b.ready;
  assert.equal(b.loadState(), 'failed');
  assert.equal(b.play(3000), true);
  assert.equal(oscCount, BUZZER_VOICES.length);
});
