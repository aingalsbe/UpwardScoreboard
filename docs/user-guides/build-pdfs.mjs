import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));

const GUIDES = [
  { html: 'admin-guide.html', pdf: 'UpwardScoreboard-Admin-Guide.pdf' },
  { html: 'game-day-guide.html', pdf: 'UpwardScoreboard-Game-Day-Guide.pdf' },
  { html: 'keeping-score-guide.html', pdf: 'UpwardScoreboard-Keeping-Score-Guide.pdf', expectedPages: 2 },
];

const CHROME = process.env.CHROME_PATH || 'google-chrome';

for (const g of GUIDES) {
  const src = path.join(DIR, g.html);
  const out = path.join(DIR, g.pdf);
  if (!fs.existsSync(src)) {
    console.error(`Missing source HTML: ${src}`);
    process.exit(1);
  }
  execFileSync(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-pdf-header-footer',
    '--print-to-pdf-no-header',
    `--print-to-pdf=${out}`,
    `file://${src}`,
  ], { stdio: 'pipe' });

  let pages = '?';
  try {
    const info = execFileSync('pdfinfo', [out], { encoding: 'utf8' });
    const m = /Pages:\s+(\d+)/.exec(info);
    if (m) pages = Number(m[1]);
  } catch {}
  console.log(`Built ${g.pdf} (${pages} pages, ${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
  if (g.expectedPages && pages !== '?' && pages !== g.expectedPages) {
    console.error(`ERROR: ${g.pdf} has ${pages} pages, expected exactly ${g.expectedPages}!`);
    process.exit(1);
  }
}
