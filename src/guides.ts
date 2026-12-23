// User-guide PDFs (v1.1.1) served read-only from docs/ so Admin can open them without Google Drive.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOCS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs');

/** Short public names -> repo files. Only these four PDFs are served. */
export const GUIDE_PDFS: Record<string, { rel: string; download: string }> = {
  'admin.pdf': { rel: 'user-guides/UpwardScoreboard-Admin-Guide.pdf', download: 'UpwardScoreboard-Admin-Guide.pdf' },
  'game-day.pdf': { rel: 'user-guides/UpwardScoreboard-Game-Day-Guide.pdf', download: 'UpwardScoreboard-Game-Day-Guide.pdf' },
  'keeping-score.pdf': { rel: 'user-guides/UpwardScoreboard-Keeping-Score-Guide.pdf', download: 'UpwardScoreboard-Keeping-Score-Guide.pdf' },
  'gym-test-checklist.pdf': { rel: 'testing/UpwardScoreboard-Gym-Test-Checklist.pdf', download: 'UpwardScoreboard-Gym-Test-Checklist.pdf' },
};

/** Resolve `/guides/<name>.pdf` to a file under docs/. Returns null for unknown names or missing files. */
export function guideFile(pathname: string, dir = DOCS_DIR): { full: string; download: string } | null {
  const m = /^\/guides\/([a-z0-9-]+\.pdf)$/.exec(pathname);
  if (!m) return null;
  const spec = GUIDE_PDFS[m[1]];
  if (!spec) return null;
  const full = path.resolve(dir, spec.rel);
  if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return { full, download: spec.download };
}
