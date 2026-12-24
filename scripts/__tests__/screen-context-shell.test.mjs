import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The assistant's eyes start in the shell, before the lazily loaded panel exists
 * (ADR-0181, decision 2). Both clients mount the route provider once; the panel
 * no longer carries its own copy.
 */
describe('the screen context shell mount', () => {
  const web = readFileSync(join(ROOT, 'app', 'layout.tsx'), 'utf8');
  const bundled = readFileSync(join(ROOT, 'app-native', 'app-providers.tsx'), 'utf8');
  const panel = readFileSync(
    join(ROOT, 'frontend', 'ui', 'assistant', 'assistant-panel.tsx'),
    'utf8'
  );

  it('mounts the route provider from the site’s root layout behind Suspense', () => {
    expect(web).toContain(
      "import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';"
    );
    expect(web).toMatch(
      /<Suspense fallback=\{null\}>\s*<ScreenContextPublisher \/>\s*<\/Suspense>/
    );
  });

  it('mounts the same route provider in the bundled app’s shell', () => {
    expect(bundled).toContain(
      "import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';"
    );
    expect(bundled).toContain('<ScreenContextPublisher />');
  });

  it('keeps the route provider out of the panel’s lazy chunk', () => {
    expect(panel).not.toContain("from '@/frontend/ui/ScreenContextPublisher'");
    expect(panel).not.toContain('<ScreenContextPublisher');
  });
});
