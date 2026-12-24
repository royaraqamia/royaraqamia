import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The viewer's PDF renderer runs in the browser, so it needs a worker the
 * browser can load from our own origin: the site's CSP allows `worker-src
 * 'self' blob:` and nothing else. The worker and the standard-font data ship
 * inside `pdfjs-dist`, which is installed by npm and never committed, so copy
 * them into `public/` at install time. The output is generated and gitignored
 * like the other copied browser workers.
 */
const source = join(process.cwd(), 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
const target = join(process.cwd(), 'public', 'pdf.worker.min.mjs');
const fontsSource = join(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts');
const fontsTarget = join(process.cwd(), 'public', 'pdfjs', 'standard_fonts');

if (!existsSync(source)) {
  throw new Error('pdfjs-dist is missing; run npm ci before copying its worker');
}

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
if (existsSync(fontsSource)) {
  mkdirSync(dirname(fontsTarget), { recursive: true });
  cpSync(fontsSource, fontsTarget, { recursive: true });
}
