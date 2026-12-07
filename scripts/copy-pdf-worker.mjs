import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The viewer's PDF renderer runs in the browser, so it needs a worker the
 * browser can load from our own origin: the site's CSP allows `worker-src
 * 'self' blob:` and nothing else. The worker ships inside `pdfjs-dist`, which
 * is installed by npm and never committed, so copy it into `public/` at
 * install time. The output is generated and gitignored like the other copied
 * browser workers.
 */
const source = join(process.cwd(), 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
const target = join(process.cwd(), 'public', 'pdf.worker.min.mjs');

if (!existsSync(source)) {
  throw new Error('pdfjs-dist is missing; run npm ci before copying its worker');
}

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
