#!/usr/bin/env node
/**
 * Builds the isolated document host's self-contained renderer assets
 * (ADR-0297 Phase 3) with Vite and copies them beside the `:fileviewer`
 * module's manifest. The output is generated and ignored; `npm run
 * android:sync` and `npm run document:build` keep it fresh before Gradle.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VITE = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const OUT = path.join(ROOT, 'android', 'fileviewer', 'src', 'main', 'assets', 'document');

export function buildDocumentViewer(root = ROOT) {
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  execFileSync(process.execPath, [vite, 'build', '--config', 'vite.document.config.ts'], {
    cwd: root,
    stdio: 'inherit',
  });
  const index = path.join(
    root,
    'android',
    'fileviewer',
    'src',
    'main',
    'assets',
    'document',
    'index.html'
  );
  if (!existsSync(index)) throw new Error('document viewer build emitted no index.html');
  const fonts = path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts');
  if (existsSync(fonts)) {
    cpSync(fonts, path.join(OUT, 'pdfjs', 'standard_fonts'), { recursive: true });
  }
  return { index, bytes: statSync(index).size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildDocumentViewer();
}
