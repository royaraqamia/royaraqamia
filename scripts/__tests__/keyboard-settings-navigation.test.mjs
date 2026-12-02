import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The engine settings open from the keyboard's settings key. In a minified APK
 * the type-safe navigation graph resolves its enum arguments by class name, so
 * an enum R8 renamed made the whole screen die before Compose drew a frame
 * (device logcat, 2026-12-02). Keep every such enum by name.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const KEYBOARD = [
  'android',
  'keyboard',
  'src',
  'main',
  'kotlin',
  'dev',
  'patrickgold',
  'florisboard',
];

const sources = [];
function walk(dir) {
  for (const entry of readdirSync(join(ROOT, ...dir))) {
    const path = [...dir, entry];
    if (statSync(join(ROOT, ...path)).isDirectory()) {
      walk(path);
    } else if (entry.endsWith('.kt')) {
      sources.push({ path, text: read(...path) });
    }
  }
}

describe('settings navigation after minification', () => {
  it('keeps every enum used as a route argument', () => {
    const routes = read(...KEYBOARD, 'app', 'Routes.kt');
    walk(KEYBOARD);
    const args = [...routes.matchAll(/data class \w+\([^)]*?val \w+: (\w+)/g)].map(
      (match) => match[1]
    );
    const enums = args.filter((type) =>
      sources.some(({ text }) => text.includes(`enum class ${type}`))
    );

    expect(enums.length).toBeGreaterThanOrEqual(5);
    for (const type of enums) {
      const declaration = sources.find(({ text }) => text.includes(`enum class ${type}`));
      expect(declaration.text, `${type} must carry @Keep`).toMatch(
        new RegExp(`@Keep\\s+enum class ${type}\\b`)
      );
    }
  });
});
