// Admin Today list (public/admin-today.js): which games show, order, inline result. Skipped without public/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const skip = !fs.existsSync(path.join(PUB, 'admin-today.js')) && 'public/ not present (image build)';
const load = () => import(path.join(PUB, 'admin-today.js'));
const dateOf = (iso: string) => iso.slice(0, 10);
const courts = [{ id: 1, slug: 'full' }, { id: 2, slug: 'west' }, { id: 3, slug: 'east' }];
const G = (id: number, at: string | null, court_id: number, status: string, hs = 0, as = 0, extra: Record<string, unknown> = {}) => ({ id, scheduled_at: at, court_id, status, home_score: hs, away_score: as, ...extra });

test('A1 + v1.1.1: Today scopes to active games + today (excluding future dates/undated), order = time then court', { skip }, async () => {
  const v = await load();
  const games = [
    G(1, '2026-10-17T10:00:00Z', 3, 'scheduled'), G(2, '2026-10-17T09:00:00Z', 3, 'complete', 12, 16),
    G(3, '2026-10-17T09:00:00Z', 2, 'complete', 20, 20), G(4, '2026-10-17T10:00:00Z', 2, 'active', 7, 3),
    G(5, '2026-10-16T18:00:00Z', 1, 'complete', 31, 27), G(6, null, 2, 'scheduled'), G(7, '2026-10-18T09:00:00Z', 2, 'scheduled'),
    G(8, '2026-10-17T11:00:00Z', 1, 'cancelled'),
  ];
  assert.equal(v.todayTargetDate(games, '2026-10-17', dateOf), '2026-10-17');
  assert.deepEqual(v.todayGames(games, courts, '2026-10-17', dateOf).map((g: any) => g.id), [3, 2, 4, 1, 8]);
  // Mid-week with no games today -> focuses on the soonest upcoming game day (2026-10-17), not later weekends.
  const multiWeekend = [
    G(10, '2027-01-15T18:00:00Z', 1, 'scheduled'),
    G(11, '2027-01-16T09:00:00Z', 2, 'scheduled'),
    G(12, '2027-01-22T18:00:00Z', 1, 'scheduled'),
  ];
  assert.equal(v.todayTargetDate(multiWeekend, '2027-01-12', dateOf), '2027-01-15');
  assert.deepEqual(v.todayGames(multiWeekend, courts, '2027-01-12', dateOf).map((g: any) => g.id), [10]);
});

test('A1 + v1.1.1: inline result — FINAL (home first), TIE, LIVE, CANCELLED, K-2nd hide_score, scheduled', { skip }, async () => {
  const v = await load();
  assert.deepEqual(v.resultOf(G(1, null, 1, 'complete', 24, 18)), { kind: 'final', score: '24–18', winner: 'home' });
  assert.deepEqual(v.resultOf(G(1, null, 1, 'complete', 12, 16)), { kind: 'final', score: '12–16', winner: 'away' });
  assert.deepEqual(v.resultOf(G(1, null, 1, 'complete', 20, 20)), { kind: 'tie', score: '20–20', winner: 'tie' });
  assert.deepEqual(v.resultOf(G(1, null, 1, 'complete', 0, 0, { hide_score: true })), { kind: 'final', score: 'K–2nd', winner: '', hideScore: true });
  assert.deepEqual(v.resultOf(G(1, null, 1, 'active', 7, 3)), { kind: 'live', score: '7–3', winner: '' });
  assert.deepEqual(v.resultOf(G(1, null, 1, 'cancelled')), { kind: 'cancelled', score: '—', winner: '' });
  assert.equal(v.resultOf(G(1, null, 1, 'scheduled')).kind, '');
});
