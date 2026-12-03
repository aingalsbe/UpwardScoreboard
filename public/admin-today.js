// Admin "Today" games list: pure helpers (no DOM), shared with the unit tests.

/**
 * Which date the Today tab focuses on: `today` if any dated game falls on `today`,
 * otherwise the soonest future date with games, otherwise null (no upcoming dated games).
 * @param dateOf iso -> 'YYYY-MM-DD' in the league time zone
 */
export function todayTargetDate(games, today, dateOf) {
  const dates = [...new Set(games.filter((g) => g.scheduled_at).map((g) => dateOf(g.scheduled_at)))].sort();
  if (dates.includes(today)) return today;
  return dates.find((d) => d > today) || null;
}

/**
 * Which games the Today list shows and in what order:
 * - Any currently active game (even if from another date, so a live game is never hidden), PLUS
 * - All games on the target game day (`today` if today has games, else the soonest upcoming game day),
 *   including scheduled, active, completed, and cancelled games on that day.
 * - If no dated games exist on or after today, falls back to undated non-complete games.
 * Order: time slot, then court (the courts list order), then id; undated games last.
 * @param dateOf iso -> 'YYYY-MM-DD' in the league time zone
 */
export function todayGames(games, courts, today, dateOf) {
  const courtIdx = new Map(courts.map((c, i) => [c.id, i]));
  const t = (g) => (g.scheduled_at ? new Date(g.scheduled_at).getTime() : Infinity);
  const target = todayTargetDate(games, today, dateOf);
  return games
    .filter((g) => {
      if (g.status === 'active') return true;
      if (target) return !!g.scheduled_at && dateOf(g.scheduled_at) === target;
      return !g.scheduled_at && g.status !== 'complete';
    })
    .sort((a, b) => t(a) - t(b) || (courtIdx.get(a.court_id) ?? 99) - (courtIdx.get(b.court_id) ?? 99) || a.id - b.id);
}

/** Inline result: complete -> final (or tie; K-2nd hides 0-0), active -> live, cancelled -> cancelled, scheduled -> ''. Home score first. */
export function resultOf(g) {
  if (g.status === 'cancelled') return { kind: 'cancelled', score: '—', winner: '' };
  const hs = g.home_score ?? 0, as = g.away_score ?? 0, score = `${hs}–${as}`;
  if (g.status === 'complete') {
    if (g.hide_score) return { kind: 'final', score: 'K–2nd', winner: '', hideScore: true };
    return { kind: hs === as ? 'tie' : 'final', score, winner: hs > as ? 'home' : as > hs ? 'away' : 'tie' };
  }
  if (g.status === 'active') {
    if (g.hide_score) return { kind: 'live', score: 'K–2nd', winner: '', hideScore: true };
    return { kind: 'live', score, winner: '' };
  }
  return { kind: '', score, winner: '' };
}
