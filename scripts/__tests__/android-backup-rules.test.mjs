import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Backup rules are a file the compiler checks the schema of and nothing checks
 * the substance of: drop one `<exclude>` and every build stays green while the
 * signed-in session starts travelling to a new device again (#1643). So the
 * exclusions themselves are the assertion.
 *
 * The literal strings here are deliberate. A rule names a path, and so does the
 * code that writes the store - the test fails when either side is renamed, which
 * is the only moment the pair can drift apart.
 */

const read = (path) => readFileSync(path, 'utf8');
const withoutComments = (xml) => xml.replace(/<!--[\s\S]*?-->/g, '');
const attributes = (text) =>
  Object.fromEntries([...text.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]));

const manifest = withoutComments(read('android/app/src/main/AndroidManifest.xml'));
const modern = withoutComments(read('android/app/src/main/res/xml/backup_rules.xml'));
const legacy = withoutComments(read('android/app/src/main/res/xml/backup_rules_legacy.xml'));
const tokenStore = read(
  'android/app/src/main/kotlin/com/royaraqamia/app/session/AndroidTokenStores.kt'
);

/** The directory the WebView keeps its cookies, Local Storage and IndexedDB in. */
const WEBVIEW_DATA_DIRECTORY = 'app_webview';
/** `SharedPreferencesStorage.PREFERENCES_FILE`, with the suffix the domain uses. */
const SESSION_PREFERENCES = 'rr-session.xml';

const application = attributes(manifest.match(/<application\b([^>]*)>/)?.[1] ?? '');

function section(xml, name) {
  const body = xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1];
  if (body === undefined) throw new Error(`no <${name}> section`);
  return body;
}

function excludes(xml, sectionName) {
  const body = sectionName ? section(xml, sectionName) : xml;
  return [...body.matchAll(/<exclude\b([^>]*?)\/?>/g)].map((match) => {
    const parsed = attributes(match[1]);
    return { domain: parsed.domain, path: parsed.path };
  });
}

const MODES = ['cloud-backup', 'device-transfer'];

describe('the manifest hands the platform both rule files', () => {
  it('keeps backup on, so the local-first rows still travel', () => {
    expect(application['android:allowBackup']).toBe('true');
  });

  it('names the Android 12+ rules and the legacy content rules', () => {
    expect(application['android:dataExtractionRules']).toBe('@xml/backup_rules');
    expect(application['android:fullBackupContent']).toBe('@xml/backup_rules_legacy');
  });
});

describe('the Android 12+ rules', () => {
  it('excludes the WebView data directory from cloud backup and device transfer', () => {
    for (const mode of MODES) {
      expect(excludes(modern, mode)).toContainEqual({
        domain: 'root',
        path: WEBVIEW_DATA_DIRECTORY,
      });
    }
  });

  it('excludes the native session token from both modes', () => {
    for (const mode of MODES) {
      expect(excludes(modern, mode)).toContainEqual({
        domain: 'sharedpref',
        path: SESSION_PREFERENCES,
      });
    }
  });

  it('leaves the default set whole, so a new Local Store table is backed up', () => {
    expect(modern).not.toMatch(/<include\b/);
  });
});

describe('the legacy rules', () => {
  it('excludes the same data the Android 12+ rules exclude', () => {
    const excluded = excludes(legacy);
    expect(excluded).toContainEqual({ domain: 'root', path: WEBVIEW_DATA_DIRECTORY });
    expect(excluded).toContainEqual({ domain: 'sharedpref', path: SESSION_PREFERENCES });
  });

  it('leaves the default set whole, like the Android 12+ rules', () => {
    expect(legacy).not.toMatch(/<include\b/);
  });
});

describe('what a restore keeps', () => {
  it('never excludes the databases or files domains the Local Store lives in', () => {
    for (const xml of [modern, legacy]) {
      const domains = excludes(xml).map((exclude) => exclude.domain);
      expect(domains).not.toContain('database');
      expect(domains).not.toContain('file');
      expect(domains).not.toContain('external');
    }
  });
});

describe('the token store and the rule name one file', () => {
  it('is the preferences file the rules exclude', () => {
    const constant = tokenStore.match(/PREFERENCES_FILE\s*=\s*"([^"]+)"/)?.[1];
    expect(`${constant}.xml`).toBe(SESSION_PREFERENCES);
  });
});
