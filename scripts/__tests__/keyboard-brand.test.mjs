import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The keyboard is the product, not the fork (#keyboard, ADR-0219).
 *
 * Three things can only rot silently: the name Android's keyboard list shows,
 * the settings screen that name leads to, and the floor the IME needs. Each is
 * checked as source text, like the other shell contracts, because none of them
 * is visible in a web test or a rendered frame.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The product's brand, in NFC (ADR-0063). The two mark orders render the same
 * name, but only this one survives an exact-text match, so `unicode/no-non-nfc`
 * refuses the other and the test pins the canonical bytes.
 */
const BRAND = '\u0631\u0624\u064A\u064E\u0629 \u0631\u0642\u064E\u0645\u064A\u064E\u0651\u0629';

const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

describe('the keyboard wears the product name', () => {
  it('labels the IME with the brand Android shows', () => {
    const gradle = read('android', 'keyboard', 'build.gradle');
    expect(gradle).toContain(`resValue 'string', 'floris_app_name', '${BRAND}'`);
    expect(gradle).not.toContain("'floris_app_name', 'FlorisBoard'");
  });

  it('uses the same string in the account row', () => {
    expect(read('frontend', 'ui', 'account', 'keyboard-section.tsx')).toContain(BRAND);
  });

  it('never lets a vendored locale label Android with the upstream name', () => {
    const res = join(ROOT, 'android', 'keyboard', 'src', 'main', 'res');
    const files = readdirSync(res)
      .filter((name) => name.startsWith('values'))
      .map((name) => join(res, name, 'strings.xml'))
      .filter((path) => {
        try {
          readFileSync(path);
          return true;
        } catch {
          return false;
        }
      });
    let labelled = 0;
    for (const path of files) {
      const match = readFileSync(path, 'utf8').match(/<string name="app_name">([^<]*)<\/string>/);
      if (!match) continue;
      labelled += 1;
      expect(match[1], `${path} must use the product name`).toBe(BRAND);
    }
    expect(labelled).toBeGreaterThanOrEqual(41);
  });
});

describe('the settings screen Android offers', () => {
  it('declares the activity and points settingsActivity at it', () => {
    const manifest = read('android', 'keyboard', 'src', 'main', 'AndroidManifest.xml');
    const method = read('android', 'keyboard', 'src', 'main', 'res', 'xml', 'method.xml');
    expect(manifest).toContain('dev.patrickgold.florisboard.app.FlorisAppActivity');
    expect(manifest).toContain('@style/FlorisAppTheme.Splash');
    expect(method).toContain(
      'android:settingsActivity="dev.patrickgold.florisboard.app.FlorisAppActivity"'
    );
    // The alias is toggled by the show-app-icon preference, so it must exist,
    // but the settings entry must not depend on a component a preference can
    // disable.
    expect(manifest).toContain('dev.patrickgold.florisboard.SettingsLauncherAlias');
    expect(method).not.toContain('SettingsLauncherAlias');
  });
});

describe('one Android floor', () => {
  it('is 26 in the one place it is declared', () => {
    const variables = read('android', 'variables.gradle');
    expect(variables).toMatch(/minSdkVersion\s*=\s*26/);
    expect(variables).not.toMatch(/minSdkVersion\s*=\s*24/);
  });

  it('leaves no merge override behind', () => {
    for (const path of [
      ['android', 'app', 'src', 'main', 'AndroidManifest.xml'],
      ['android', 'app', 'src', 'debug', 'AndroidManifest.xml'],
    ]) {
      expect(read(...path)).not.toContain('overrideLibrary');
    }
  });
});
