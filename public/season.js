// Season colors + Festive look on every screen (Aaron: season colors only, no screen-specific colors).
// The server injects the current values into each HTML page (<style id="season-vars">) so the first paint is right;
// this keeps them live: a read-only role=season WebSocket gets the colors on connect and after every season save.
// Sets on <html>: --season-light (home), --season-dark (away), --season-cheer-primary / --season-cheer-secondary,
// each with -fg (#000 or #fff, whichever reads best) and -on-dark (the color on black, else white),
// plus data-calm="true" when festive === false and dynamic --spirit-* SVG variables derived from L and D.
// Fires window 'season' (detail = { name, dark, light, cheerPrimary, cheerSecondary, festive }).
(function () {
  'use strict';
  const root = document.documentElement;
  const HEX = /^#[0-9a-f]{6}$/i;
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const fg = (h) => (lum(h) > 0.179 ? '#000000' : '#FFFFFF'); // whichever contrasts more: always >= 4.58:1
  const onDark = (h) => ((lum(h) + 0.05) / 0.05 >= 4.5 ? h : '#FFFFFF'); // season-colored text on black, else white
  const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

  function setSpiritVars(L, D) {
    const confetti = `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='260'><rect x='14' y='12' width='14' height='6' rx='2' fill='${L}' transform='rotate(25 21 15)'/><rect x='70' y='40' width='12' height='5' rx='2' fill='${D}' stroke='#fff' stroke-width='.8' transform='rotate(-40 76 42)'/><circle cx='96' cy='18' r='4' fill='#fff' opacity='.85'/><polygon points='40,64 42.6,70.4 49.5,70.9 44.3,75.4 45.9,82.1 40,78.5 34.1,82.1 35.7,75.4 30.5,70.9 37.4,70.4' fill='${L}' transform='rotate(12 40 74)'/><rect x='84' y='96' width='14' height='6' rx='2' fill='${L}' transform='rotate(70 91 99)'/><circle cx='22' cy='122' r='4.5' fill='${D}' stroke='${L}' stroke-width='1'/><rect x='52' y='140' width='12' height='5' rx='2' fill='#fff' opacity='.85' transform='rotate(-15 58 142)'/><polygon points='92,162 94.1,167.1 99.6,167.5 95.4,171.1 96.7,176.5 92,173.6 87.3,176.5 88.6,171.1 84.4,167.5 89.9,167.1' fill='#fff' transform='rotate(-10 92 170)'/><rect x='16' y='196' width='14' height='6' rx='2' fill='${D}' stroke='#fff' stroke-width='.8' transform='rotate(50 23 199)'/><circle cx='70' cy='214' r='3.5' fill='${L}'/><polygon points='34,237 35.9,241.5 40.7,241.8 37,245 38.1,249.7 34,247.2 29.9,249.7 31,245 27.3,241.8 32.1,241.5' fill='${L}' transform='rotate(30 34 244)'/><rect x='88' y='236' width='12' height='5' rx='2' fill='${L}' transform='rotate(-60 94 238)'/></svg>`;
    const bunting = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='46'><path d='M0 4 Q40 12 80 4 Q120 12 160 4' fill='none' stroke='#fff' stroke-width='2' opacity='.8'/><path d='M14 7 L66 7 L40 44Z' fill='${L}' stroke='${D}' stroke-width='1.5'/><path d='M94 7 L146 7 L120 44Z' fill='${D}' stroke='${L}' stroke-width='1.5'/><polygon points='40,13 41.6,16.8 45.7,17.1 42.6,19.8 43.5,23.9 40,21.7 36.5,23.9 37.4,19.8 34.3,17.1 38.4,16.8' fill='${D}'/><polygon points='120,13 121.6,16.8 125.7,17.1 122.6,19.8 123.5,23.9 120,21.7 116.5,23.9 117.4,19.8 114.3,17.1 118.4,16.8' fill='${L}'/></svg>`;
    const pom = (c1, c2) => {
      const rays = [];
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12, r1 = 26, r2 = i % 2 ? 80 : 110;
        rays.push(`<line x1='${(120 + r1 * Math.cos(a)).toFixed(1)}' y1='${(120 + r1 * Math.sin(a)).toFixed(1)}' x2='${(120 + r2 * Math.cos(a)).toFixed(1)}' y2='${(120 + r2 * Math.sin(a)).toFixed(1)}' stroke='${i % 2 ? c2 : c1}' stroke-width='${i % 2 ? 7 : 9}' stroke-linecap='round'/>`);
      }
      return `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'>${rays.join('')}<circle cx='120' cy='120' r='30' fill='${c1}'/></svg>`;
    };
    const sparkle = `<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><path d='M60 20 L66 54 L100 60 L66 66 L60 100 L54 66 L20 60 L54 54Z' fill='#fff' opacity='.9'/><path d='M150 110 L154 134 L178 138 L154 142 L150 166 L146 142 L122 138 L146 134Z' fill='${L}'/><path d='M40 150 L43 165 L58 168 L43 171 L40 186 L37 171 L22 168 L37 165Z' fill='${L}' opacity='.9'/></svg>`;
    root.style.setProperty('--spirit-confetti', svgUrl(confetti));
    root.style.setProperty('--spirit-bunting', svgUrl(bunting));
    root.style.setProperty('--spirit-pom-light', svgUrl(pom(L, D)));
    root.style.setProperty('--spirit-pom-dark', svgUrl(pom(D, L)));
    root.style.setProperty('--spirit-sparkle', svgUrl(sparkle));
  }

  let current = null;
  function apply(s) {
    if (!s || !HEX.test(s.light || '') || !HEX.test(s.dark || '')) return;
    const L = s.light.toUpperCase(), D = s.dark.toUpperCase();
    const P = HEX.test(s.cheerPrimary || '') ? s.cheerPrimary.toUpperCase() : L; // missing/invalid cheer -> season pair
    const S = HEX.test(s.cheerSecondary || '') ? s.cheerSecondary.toUpperCase() : D;
    const festive = s.festive !== false;
    if (current && current.light === L && current.dark === D && current.cheerPrimary === P && current.cheerSecondary === S && current.festive === festive) return;
    current = { name: s.name, light: L, dark: D, cheerPrimary: P, cheerSecondary: S, festive };
    root.style.setProperty('--season-light', L); root.style.setProperty('--season-dark', D);
    root.style.setProperty('--season-light-fg', fg(L)); root.style.setProperty('--season-dark-fg', fg(D));
    root.style.setProperty('--season-light-on-dark', onDark(L)); root.style.setProperty('--season-dark-on-dark', onDark(D));
    root.style.setProperty('--season-cheer-primary', P); root.style.setProperty('--season-cheer-secondary', S);
    root.style.setProperty('--season-cheer-primary-fg', fg(P)); root.style.setProperty('--season-cheer-secondary-fg', fg(S));
    root.style.setProperty('--season-cheer-primary-on-dark', onDark(P)); root.style.setProperty('--season-cheer-secondary-on-dark', onDark(S));
    setSpiritVars(L, D);
    root.dataset.seasonLight = L; root.dataset.seasonDark = D;
    root.dataset.seasonCheerPrimary = P; root.dataset.seasonCheerSecondary = S;
    if (festive) delete root.dataset.calm; else root.dataset.calm = 'true';
    window.dispatchEvent(new CustomEvent('season', { detail: { ...current } }));
  }
  window.Season = { apply, get: () => current && { ...current } };
  let backoff = 1000, ws = null;
  function open() {
    if (ws && ws.readyState <= 1) return;
    try {
      const prefix = location.pathname === '/upwardbasketballscores' || location.pathname.startsWith('/upwardbasketballscores/') ? '/upwardbasketballscores' : '';
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${prefix}/ws?court=*&role=season`);
    } catch { return setTimeout(open, backoff); }
    ws.onopen = () => { backoff = 1000; };
    ws.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.kind === 'season') apply(m.season); } catch {} };
    ws.onclose = () => { setTimeout(open, backoff); backoff = Math.min(backoff * 2, 15000); };
  }
  open();
  window.addEventListener('online', () => { backoff = 1000; open(); });
  // Back from sleep / hidden tab: ask again (the socket may have missed a save).
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'resync' })); });
})();
