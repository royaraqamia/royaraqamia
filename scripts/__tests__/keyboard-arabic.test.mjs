import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The Arabic keyboard's two contracts that no web test can see (ADR-0219,
 * ADR-0221): the tashkeel the layout offers, and the process the engine runs in.
 *
 * The engine is vendored, so a change here is easy to make in the wrong place -
 * a mark that is really a letter, a digit that skips the fold, or an app-process
 * import that would open the preference store a second time.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const readJson = (...parts) => JSON.parse(read(...parts));

const LAYOUTS = [
  'android',
  'keyboard',
  'src',
  'main',
  'assets',
  'ime',
  'keyboard',
  'org.florisboard.layouts',
];
const LOCALIZATION = [
  'android',
  'keyboard',
  'src',
  'main',
  'assets',
  'ime',
  'keyboard',
  'org.florisboard.localization',
];

/** The eight the row shows one tap each, in the order the RTL row renders them. */
const TASHKEEL_ROW = [1614, 1615, 1616, 1618, 1617, 1611, 1612, 1613];
/** The six behind the period key's popup. */
const EXTENDED = [1619, 1621, 1620, 1648, 1622, 1600];

describe('the Arabic tashkeel layout', () => {
  it('shows the eight core marks, one key each', () => {
    const row = readJson(...LAYOUTS, 'layouts', 'numericRow', 'arabic_tashkeel.json').flat();
    expect(row.map((key) => key.code)).toEqual(TASHKEEL_ROW);
    // A bare combining mark renders as nothing in a key, so each label carries
    // a dotted circle in front of it.
    for (const key of row) {
      expect(key.label.startsWith('\u25CC')).toBe(true);
    }
  });

  it('keeps the six extended marks reachable from the period key', () => {
    const popups = readJson(...LOCALIZATION, 'popupMappings', 'ar.json');
    const right = popups.all['~right'];
    const codes = right.relevant.map((key) => key.code);
    for (const code of EXTENDED) {
      expect(codes, `${code} must stay reachable`).toContain(code);
    }
    // The row owns these now; a 14-item popup on "." is what made them hard to
    // find and hard to use.
    for (const code of TASHKEEL_ROW) {
      expect(codes).not.toContain(code);
    }
  });

  it('opens the row from one key on the Arabic utility row', () => {
    const modifiers = readJson(...LAYOUTS, 'layouts', 'charactersMod', 'arabic.json').flat();
    const toggle = modifiers.find((key) => key.code === -246);
    expect(toggle, 'the tashkeel key must be on the Arabic modifier row').toBeTruthy();
    expect(toggle.type).toBe('system_gui');
    // One mark is read faster than a word in a utility key, and fits the slot.
    expect(toggle.label).toBe('◌َ');

    const layouts = readJson(...LAYOUTS, 'extension.json');
    const ids = layouts.layouts.numericRow.map((layout) => layout.id);
    expect(ids).toContain('arabic_tashkeel');
  });

  it('types ASCII digits from the Arabic number row', () => {
    const extensions = readJson(...LOCALIZATION, 'extension.json');
    const arabic = extensions.subtypePresets.find((preset) => preset.languageTag === 'ar');
    expect(arabic.preferred.numericRow).toBe('org.florisboard.layouts:western_arabic');
  });

  it('works without a number-row preference to gate it', () => {
    const engine = [
      'android',
      'keyboard',
      'src',
      'main',
      'kotlin',
      'dev',
      'patrickgold',
      'florisboard',
    ];
    const prefs = read(...engine, 'app', 'AppPrefs.kt');
    expect(prefs).not.toContain('keyboard__number_row');
    expect(read(...engine, 'app', 'settings', 'keyboard', 'KeyboardScreen.kt')).not.toContain(
      'prefs.keyboard.numberRow'
    );
    const manager = read(...engine, 'ime', 'keyboard', 'KeyboardManager.kt');
    expect(manager).not.toContain('prefs.keyboard.numberRow');
    expect(manager).toContain(
      'activeState.isTashkeelRowVisible = !activeState.isTashkeelRowVisible'
    );
    const layout = read(...engine, 'ime', 'keyboard', 'LayoutManager.kt');
    expect(layout).toContain('numericRowOverride ?: subtype.layoutMap.numericRow');
  });

  it('draws the glyph, speaks its state and shows which row is on', () => {
    const engine = [
      'android',
      'keyboard',
      'src',
      'main',
      'kotlin',
      'dev',
      'patrickgold',
      'florisboard',
    ];
    const evaluator = read(...engine, 'ime', 'keyboard', 'ComputingEvaluator.kt');
    expect(evaluator).toContain('R.string.key__tashkeel_glyph');
    const keyLayout = read(...engine, 'ime', 'text', 'keyboard', 'TextKeyboardLayout.kt');
    expect(keyLayout).toContain('R.string.key__tashkeel_on');
    expect(keyLayout).toContain('R.string.key__tashkeel_off');
    expect(keyLayout).toContain('contentDescription = spokenState');
    expect(read(...engine, 'ime', 'theme', 'FlorisImeThemeBaseStyle.kt')).toContain(
      'FlorisImeUi.Attr.TashkeelRow to listOf("true")'
    );
    for (const locale of ['values', 'values-ar']) {
      const strings = read('android', 'keyboard', 'src', 'main', 'res', locale, 'strings.xml');
      expect(strings).toContain('name="key__tashkeel_on"');
      expect(strings).toContain('name="key__tashkeel_off"');
    }
  });
});

describe('the language key the member can reach', () => {
  const engine = [
    'android',
    'keyboard',
    'src',
    'main',
    'kotlin',
    'dev',
    'patrickgold',
    'florisboard',
  ];

  it('sits immediately left of the spacebar in both character layouts', () => {
    for (const mod of ['default.json', 'arabic.json']) {
      const row = readJson(...LAYOUTS, 'layouts', 'charactersMod', mod).find((keys) =>
        keys.some((key) => key.code === 32)
      );
      const codes = row.map((key) => key.code);
      expect(codes[codes.indexOf(-227) + 1], `${mod}: language key must touch space`).toBe(32);
      expect(row.find((key) => key.code === -227).type).toBe('system_gui');
    }
  });

  it('seeds English and Arabic so the key is live on a fresh install', () => {
    const seed = read(...engine, 'ime', 'core', 'SubtypeSeed.kt');
    expect(seed).toContain(`FlorisLocale.from("en", "US")`);
    expect(seed).toContain(`FlorisLocale.from("ar")`);
    expect(seed).toContain(`extCoreLayout("qwerty")`);
    expect(seed).toContain(`extCoreLayout("arabic")`);

    const application = read(...engine, 'FlorisApplication.kt');
    expect(application).toContain('seedSubtypesIfNeeded()');
    expect(application).toContain('prefs.localization.subtypesSeeded.get()');
  });

  it('draws a short language tag and opens the subtype list on long-press', () => {
    const evaluator = read(...engine, 'ime', 'keyboard', 'ComputingEvaluator.kt');
    expect(evaluator).toContain('KeyCode.LANGUAGE_SWITCH -> {');
    expect(evaluator).toContain('"ar" -> "ع"');
    const prefs = read(...engine, 'app', 'AppPrefs.kt');
    expect(prefs).toContain('default = SwipeAction.SHOW_SUBTYPE_PICKER');
  });

  it('refreshes the account switch when the shell resumes', () => {
    const main = read(
      'android',
      'app',
      'src',
      'main',
      'java',
      'com',
      'royaraqamia',
      'app',
      'MainActivity.java'
    );
    expect(main).toContain("new Event('roy:keyboard-state')");
    // The picker is a dialog: focus returns without a resume, and the secure
    // settings can change while the document is still on screen.
    expect(main).toContain('onWindowFocusChanged(boolean hasFocus)');
    expect(main).toContain('Settings.Secure.DEFAULT_INPUT_METHOD');
    expect(main).toContain('Settings.Secure.ENABLED_INPUT_METHODS');
    expect(main).toContain('registerContentObserver');
    expect(main).toContain('unregisterContentObserver');
    expect(read('frontend', 'shared', 'keyboard.ts')).toContain(
      "KEYBOARD_STATE_EVENT = 'roy:keyboard-state'"
    );
  });
});

describe('the ASCII digit rule on the commit path', () => {
  const source = read(
    'android',
    'keyboard',
    'src',
    'main',
    'kotlin',
    'dev',
    'patrickgold',
    'florisboard',
    'ime',
    'editor',
    'AbstractEditorInstance.kt'
  );

  it('folds in the one function every committed string passes through', () => {
    const start = source.indexOf('private fun commitTextInternal');
    const end = source.indexOf('open fun finalizeComposingText', start);
    const body = source.slice(start, end);
    // Both branches (raw and rich editor) commit from here, after the fold.
    expect([...body.matchAll(/ic\.commitText\(/g)]).toHaveLength(2);
    expect(body).toContain('sanitizeCommittedText()');
    expect(source.slice(0, start) + source.slice(end)).not.toContain('ic.commitText(');
  });

  it('folds a candidate before it completes the composing region', () => {
    const start = source.indexOf('open fun finalizeComposingText');
    const end = source.indexOf('protected suspend fun deleteAroundCursor', start);
    expect(source.slice(start, end)).toContain('sanitizeCommittedText()');
  });
});

describe('the engine process', () => {
  it('runs the IME, its spell checker and its settings in :ime', () => {
    const manifest = read('android', 'keyboard', 'src', 'main', 'AndroidManifest.xml');
    for (const name of [
      'dev.patrickgold.florisboard.FlorisImeService',
      'dev.patrickgold.florisboard.FlorisSpellCheckerService',
      'dev.patrickgold.florisboard.app.FlorisAppActivity',
    ]) {
      const tag = manifest.match(
        new RegExp(
          `<(?:service|activity)\\s[^>]*android:name="${name.replaceAll('.', '\\.')}"[^>]*>`
        )
      );
      expect(tag, `${name} must be declared`).toBeTruthy();
      expect(tag[0], `${name} must run in :ime`).toContain('android:process=":ime"');
    }
  });

  it('gives the shell the engine Application class, not a parallel host', () => {
    const app = read(
      'android',
      'app',
      'src',
      'main',
      'kotlin',
      'com',
      'royaraqamia',
      'app',
      'RoyApplication.kt'
    );
    expect(app).toContain('class RoyApplication : FlorisApplication()');
  });

  it('keeps the app process out of the engine preference store', () => {
    const root = join(ROOT, 'android', 'app', 'src', 'main');
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(kt|java)$/.test(entry)) files.push(path);
      }
    };
    walk(root);

    const imports = new Set();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, `${file} must not open the engine's preference store`).not.toContain(
        'FlorisPreferenceStore'
      );
      for (const match of source.matchAll(/^import (dev\.patrickgold\.florisboard\.[\w.]+)/gm)) {
        imports.add(match[1]);
      }
    }
    // Two are deliberate: the host class the shell extends, and the credential
    // the account page stores. The rest of the engine must stay in :ime.
    expect([...imports].sort()).toEqual([
      'dev.patrickgold.florisboard.FlorisApplication',
      'dev.patrickgold.florisboard.ime.rewrite.RewriteCredentialStore',
    ]);
  });

  it('does not install the engine crash handler or call the unbuilt native library', () => {
    const application = read(
      'android',
      'keyboard',
      'src',
      'main',
      'kotlin',
      'dev',
      'patrickgold',
      'florisboard',
      'FlorisApplication.kt'
    );
    expect(application).not.toContain('CrashUtility.install');
    expect(application).not.toContain('dummyAdd');
    expect(application).toContain('fun ensureEngineReady()');
  });
});
