import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  constantName,
  copySources,
  declaredStates,
  portedSources,
  validate,
} from '../check-parity.mjs';

/**
 * The pair list, and the five rules that keep a port a pair (#647, ADR-0098).
 *
 * The check itself is asserted here rather than only run in CI: a guard that
 * silently stops guarding is worse than no guard, and every rule below is the
 * failure the plan card actually shipped with — a missing state, a retyped label,
 * a row nobody claimed.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const surfaces = { surfaces: [{ id: 'account-server' }] };

const files = {
  'web/route.tsx': 'export default function Page() { return <PlanView />; }',
  'web/plan-view.tsx': [
    "import { Lock } from 'lucide-react';",
    "import { PLAN_CARD_COPY } from './plan-card-copy';",
    'export function PlanView() {',
    '  return (',
    '    <>',
    '      <Lock className="roy-glyph roy-glyph--md" />',
    '      <div aria-label={PLAN_CARD_COPY.loadingLabel} />',
    '      <p>{PLAN_CARD_COPY.title}</p>',
    '      <p>{PLAN_CARD_COPY.signInTitle}</p>',
    '      <p role="alert">{PLAN_CARD_COPY.failed}</p>',
    '    </>',
    '  );',
    '}',
  ].join('\n'),
  'web/plan-card-copy.ts': 'export const PLAN_CARD_COPY = { title: "a", signInTitle: "b" };',
  'android/PlanCard.kt': [
    'fun PlanCard(state: UsageUiState) {',
    '  Icon(LucideVectors.Lock)',
    '  Text(PlanCardCopy.LOADING_LABEL)',
    '  Text(PlanCardCopy.TITLE)',
    '  Text(PlanCardCopy.SIGN_IN_TITLE)',
    '  Text(PlanCardCopy.FAILED)',
    '}',
  ].join('\n'),
  'android/UsageUiState.kt': [
    'sealed interface UsageUiState {',
    '    data object Loading : UsageUiState',
    '    data class Ready(val model: String) : UsageUiState',
    '    data object SignedOut : UsageUiState',
    '    data object Failed : UsageUiState',
    '}',
  ].join('\n'),
  'android/PlanCardCopy.kt': 'object PlanCardCopy { const val TITLE = "a" }',
  'android/LucideVectors.kt': 'object LucideVectors { val Lock: ImageVector by lazy {} }',
  'shared/copy/plan-card.json': JSON.stringify({
    strings: { loadingLabel: 'x', title: 'a', signInTitle: 'b', failed: 'c' },
  }),
};

const icons = { icons: ['Lock'] };

const manifest = {
  schemaVersion: 1,
  components: [
    {
      id: 'plan-card',
      surface: 'account-server',
      web: {
        route: 'web/route.tsx',
        component: 'web/plan-view.tsx',
        copyModule: 'web/plan-card-copy.ts',
        copyExport: 'PLAN_CARD_COPY',
      },
      native: {
        component: 'android/PlanCard.kt',
        state: 'android/UsageUiState.kt',
        copy: 'android/PlanCardCopy.kt',
        copyObject: 'PlanCardCopy',
      },
      copySource: 'shared/copy/plan-card.json',
      states: [
        { name: 'Loading', copy: 'loadingLabel' },
        { name: 'Ready', copy: 'title' },
        { name: 'SignedOut', copy: 'signInTitle' },
        { name: 'Failed', copy: 'failed' },
      ],
    },
  ],
};

const copies = new Map([
  ['shared/copy/plan-card.json', JSON.parse(files['shared/copy/plan-card.json'])],
]);

function run({
  row = {},
  manifest: doc,
  extraFiles = {},
  extraCopies = copies,
  gate,
  screens,
} = {}) {
  const patched = doc ?? {
    ...manifest,
    components: [{ ...manifest.components[0], ...row }],
  };
  return validate({
    manifest: patched,
    surfaces,
    gate,
    screens,
    copies: extraCopies,
    icons,
    read: (file) => {
      if (file in extraFiles) return extraFiles[file] ?? null;
      return files[file] ?? null;
    },
  });
}

describe('a pair that matches', () => {
  it('has nothing to report', () => {
    expect(run()).toEqual([]);
  });

  it('reads a companion file as the same side of the pair', () => {
    // The screen draws three states; a module it imports draws the fourth.
    const withoutFailed = files['web/plan-view.tsx']
      .split('\n')
      .filter((line) => !line.includes('PLAN_CARD_COPY.failed'))
      .join('\n');
    const companion =
      "import { PLAN_CARD_COPY } from './plan-card-copy';\nexport const Failed = () => <p>{PLAN_CARD_COPY.failed}</p>;";

    expect(run({ extraFiles: { 'web/plan-view.tsx': withoutFailed } }).join('\n')).toContain(
      'key "failed" is not rendered'
    );

    const errors = run({
      row: { web: { ...manifest.components[0].web, also: ['web/plan-rows.tsx'] } },
      extraFiles: {
        'web/plan-view.tsx': withoutFailed,
        'web/plan-rows.tsx': companion,
      },
    });
    expect(errors).toEqual([]);
  });

  it('fails a companion file that is not there', () => {
    const errors = run({
      row: { web: { ...manifest.components[0].web, also: ['web/missing.tsx'] } },
    });
    expect(errors.join('\n')).toContain('web/missing.tsx in "also", which does not exist');
  });

  it('is what the repository itself is', () => {
    const real = validate({
      manifest: JSON.parse(readFileSync(join(ROOT, 'docs', 'mobile', 'parity.json'), 'utf8')),
      surfaces: JSON.parse(readFileSync(join(ROOT, 'perf', 'surfaces.json'), 'utf8')),
      gate: JSON.parse(readFileSync(join(ROOT, 'docs', 'mobile', 'visual-gate.json'), 'utf8')),
      screens: JSON.parse(readFileSync(join(ROOT, 'docs', 'mobile', 'screens.json'), 'utf8')),
      copies: copySources(ROOT),
      icons: JSON.parse(readFileSync(join(ROOT, 'shared', 'icons', 'icons.json'), 'utf8')),
      read: (file) => {
        try {
          return readFileSync(join(ROOT, file), 'utf8');
        } catch {
          return null;
        }
      },
    });
    expect(real).toEqual([]);
  });
});

describe('a pair that drifted', () => {
  it('fails a file that is not there', () => {
    const errors = run({ extraFiles: { 'android/PlanCard.kt': undefined } });
    expect(errors.join('\n')).toContain('android/PlanCard.kt, which does not exist');
  });

  it('fails a state the app declares but the row does not list', () => {
    const errors = run({
      row: {
        states: [
          { name: 'Loading', copy: 'loadingLabel' },
          { name: 'Ready', copy: 'title' },
          { name: 'SignedOut', copy: 'signInTitle' },
        ],
      },
    });
    expect(errors.join('\n')).toContain('declares Failed');
  });

  it('fails a state the row lists but the app does not declare', () => {
    const errors = run({
      row: {
        states: [...manifest.components[0].states, { name: 'Archived', copy: 'title' }],
      },
    });
    expect(errors.join('\n')).toContain('lists states');
  });

  it('fails a state whose string the app does not render', () => {
    const errors = run({
      extraFiles: { 'android/PlanCard.kt': 'fun PlanCard() { Text(PlanCardCopy.TITLE) }' },
    });
    expect(errors.join('\n')).toContain('is not rendered by android/PlanCard.kt');
  });

  it('fails a state whose string the site does not render', () => {
    const errors = run({
      extraFiles: { 'web/plan-view.tsx': "import { PLAN_CARD_COPY } from './plan-card-copy';" },
    });
    expect(errors.join('\n')).toContain('is not rendered by web/plan-view.tsx');
  });

  it('fails copy that only the app reads', () => {
    const errors = run({
      extraCopies: new Map([
        [
          'shared/copy/plan-card.json',
          {
            strings: {
              ...JSON.parse(files['shared/copy/plan-card.json']).strings,
              onlyNative: 'd',
            },
          },
        ],
      ]),
    });
    expect(errors.join('\n')).toContain('key "onlyNative" is not rendered');
  });

  it('fails a copy source no row claims', () => {
    const errors = run({
      extraCopies: new Map([...copies, ['shared/copy/orphan.json', { strings: { a: 'b' } }]]),
    });
    expect(errors.join('\n')).toContain('shared/copy/orphan.json is not claimed');
  });

  it('allows a web-only copy source exempted for a surface with no app screen', () => {
    const errors = run({
      manifest: {
        ...manifest,
        exempt: [
          {
            path: 'shared/copy/printed.json',
            surface: 'quran-page',
            reason: 'web first: the app has no screen for this surface yet',
          },
        ],
      },
      extraFiles: { 'shared/copy/printed.json': '{}' },
      screens: { screens: [] },
      extraCopies: new Map([
        ...copies,
        [
          'shared/copy/printed.json',
          { web: { file: 'web/printed-copy.ts', export: 'PRINTED_COPY' }, strings: { a: 'b' } },
        ],
      ]),
    });
    expect(errors.join('\n')).not.toContain('shared/copy/printed.json');
  });

  it('retires a copy exemption once its surface is switched on', () => {
    const errors = run({
      manifest: {
        ...manifest,
        exempt: [
          {
            path: 'shared/copy/printed.json',
            surface: 'quran-page',
            reason: 'web first: the app has no screen for this surface yet',
          },
        ],
      },
      extraFiles: { 'shared/copy/printed.json': '{}' },
      screens: {
        screens: [{ surface: 'quran-page', native: 'android/QuranPageScreen.kt', enabled: true }],
      },
      extraCopies: new Map([
        ...copies,
        [
          'shared/copy/printed.json',
          { web: { file: 'web/printed-copy.ts', export: 'PRINTED_COPY' }, strings: { a: 'b' } },
        ],
      ]),
    });
    expect(errors.join('\n')).toContain('retire the exemption');
  });

  it('allows a delivery copy that only the server reads', () => {
    const errors = run({
      extraCopies: new Map([
        ...copies,
        [
          'shared/copy/alert.json',
          { server: { file: 'backend/alert-copy.ts', export: 'ALERT_COPY' }, strings: { a: 'b' } },
        ],
      ]),
    });
    expect(errors.join('\n')).not.toContain('shared/copy/alert.json');
  });

  it('fails a surface the app is not allowed to draw', () => {
    const errors = run({ row: { surface: 'nowhere' } });
    expect(errors.join('\n')).toContain('perf/surfaces.json does not have');
  });

  it('fails a row that says neither a surface nor a frame draws it', () => {
    const errors = run({ row: { surface: undefined } });
    expect(errors.join('\n')).toContain('says neither the surface nor the frame that draws it');
  });

  it('fails a row that names both a surface and a frame', () => {
    const errors = run({ row: { frame: 'chrome' } });
    expect(errors.join('\n')).toContain('names both surface "account-server" and frame "chrome"');
  });

  it('fails a frame the visual gate does not have', () => {
    const errors = run({ row: { surface: undefined, frame: 'gone' } });
    expect(errors.join('\n')).toContain('docs/mobile/visual-gate.json does not have');
  });

  it('reads the frame from the gate and its contract, not the surface matrix', () => {
    const errors = run({
      row: { surface: undefined, frame: 'chrome' },
      gate: { frame: { id: 'chrome', contract: 'shared/visual/chrome.json' } },
      extraFiles: { 'shared/visual/chrome.json': '{}' },
    });
    expect(errors).toEqual([]);
  });

  it('fails a component that does not read the generated module', () => {
    const errors = run({ extraFiles: { 'web/plan-view.tsx': 'export function PlanView() {}' } });
    expect(errors.join('\n')).toContain('does not import web/plan-card-copy.ts');
  });

  it('fails an icon the site draws and the app does not', () => {
    const errors = run({
      extraFiles: { 'android/PlanCard.kt': 'fun PlanCard() { }' },
    });
    expect(errors.join('\n')).toContain('does not draw LucideVectors.Lock');
  });

  it('fails an icon the manifest does not list', () => {
    const errors = run({
      extraFiles: {
        'web/plan-view.tsx':
          "import { Lock, Star } from 'lucide-react';\nimport { PLAN_CARD_COPY } from './plan-card-copy';\n" +
          'const a = PLAN_CARD_COPY.loadingLabel, b = PLAN_CARD_COPY.title, c = PLAN_CARD_COPY.signInTitle, d = PLAN_CARD_COPY.failed;',
        'android/PlanCard.kt': 'Icon(LucideVectors.Lock)\nIcon(LucideVectors.Star)',
      },
    });
    expect(errors.join('\n')).toContain('imports the icon Star');
  });

  it('fails a listed icon no ported component draws', () => {
    const errors = validate({
      manifest: { ...manifest, components: [{ ...manifest.components[0] }] },
      surfaces,
      copies,
      icons: { icons: ['Lock', 'Star'] },
      read: (file) => files[file] ?? null,
    });
    expect(errors.join('\n')).toContain('lists Star, which no ported component draws');
  });

  it('does not read the icon type as a glyph', () => {
    // The site's tab bar imports `type LucideIcon` for its own prop, which draws
    // nothing; only the three glyphs beside it are design (#647).
    const errors = run({
      extraFiles: {
        'web/plan-view.tsx':
          "import { Lock, type LucideIcon } from 'lucide-react';\n" +
          "import { PLAN_CARD_COPY } from './plan-card-copy';\n" +
          'const a = PLAN_CARD_COPY.loadingLabel, b = PLAN_CARD_COPY.title, c = PLAN_CARD_COPY.signInTitle, d = PLAN_CARD_COPY.failed;',
        'android/PlanCard.kt': 'Icon(LucideVectors.Lock)',
      },
    });
    expect(errors.join('\n')).not.toContain('LucideIcon');
  });
});

describe('reading a Kotlin state file', () => {
  it('collects the sealed interface cases and nothing else', () => {
    expect(declaredStates(files['android/UsageUiState.kt'])).toEqual([
      'Loading',
      'Ready',
      'SignedOut',
      'Failed',
    ]);
  });

  it('names a constant the way the generator does', () => {
    expect(constantName('signInTitle')).toBe('SIGN_IN_TITLE');
    expect(constantName('failed')).toBe('FAILED');
  });
});

describe('discovering a ported component', () => {
  const sources = [
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt',
      content: 'Recipes.Card.radius',
    },
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlansCopy.kt',
      content: 'internal object PlansCopy { const val TITLE = "ملاحظة جديدة" }',
    },
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/Copy.kt',
      content: 'const val A = "b"',
    },
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/theme/Recipes.kt',
      content: 'object Recipes { val a = 1 }',
    },
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/ui/vectors/LucideVectors.kt',
      content: 'object LucideVectors { val Lock = 1 }',
    },
    {
      path: 'android/app/src/main/kotlin/com/royaraqamia/app/contracts/generated/PlansContracts.kt',
      content: 'LucideVectors.NotReal',
    },
  ];

  it('counts a file that reads the recipe, the glyphs or declares Arabic copy', () => {
    expect(portedSources(sources)).toEqual([
      'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt',
      'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlansCopy.kt',
    ]);
  });

  it('does not count a generated copy object, whose source is already in shared/copy', () => {
    expect(
      portedSources([
        ...sources,
        {
          path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/GeneratedCopy.kt',
          content:
            '// Generated by `npm run copy:generate` from shared/copy/plan-card.json\n' +
            'object GeneratedCopy { const val TITLE = "ملاحظة جديدة" }',
        },
      ])
    ).not.toContain('android/app/src/main/kotlin/com/royaraqamia/app/plans/GeneratedCopy.kt');
  });

  it('fails a port with no row, naming the file', () => {
    const errors = validate({
      manifest: { ...manifest, components: [] },
      surfaces,
      copies,
      icons,
      read: (file) => files[file] ?? null,
      sources,
    });
    expect(errors.join('\n')).toContain('has no row in docs/mobile/parity.json');
  });

  it('passes when the port is exempted with a reason', () => {
    const errors = validate({
      manifest: {
        ...manifest,
        components: [],
        exempt: [
          {
            path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt',
            reason: 'drawn by the debug workbench, not a product surface',
          },
          {
            path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlansCopy.kt',
            reason: 'the debug workbench has no second client to pair its words with',
          },
        ],
      },
      surfaces,
      copies,
      icons,
      read: (file) =>
        file === 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt'
          ? 'Recipes.Card.radius'
          : (files[file] ?? null),
      sources,
    });
    expect(errors.filter((error) => error.includes('has no row'))).toEqual([]);
  });

  it('refuses an exemption whose surface is already enabled', () => {
    const errors = validate({
      manifest: {
        ...manifest,
        components: [],
        exempt: [
          {
            path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt',
            surface: 'account-server',
            reason: 'the port is switched off until the visual gate pairs it',
          },
        ],
      },
      surfaces,
      copies,
      icons,
      read: (file) =>
        file.includes('PlanCard.kt') ? 'Recipes.Card.radius' : (files[file] ?? null),
      sources,
      screens: { screens: [{ surface: 'account-server', enabled: true, native: 'PlanCard.kt' }] },
    });
    expect(errors.join('\n')).toContain('names surface "account-server", which is enabled');
  });

  it('keeps an exemption that names a surface still off', () => {
    const errors = validate({
      manifest: {
        ...manifest,
        components: [],
        exempt: [
          {
            path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt',
            surface: 'account-server',
            reason: 'the port is switched off until the visual gate pairs it',
          },
          {
            path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlansCopy.kt',
            reason: 'the debug workbench has no second client to pair its words with',
          },
        ],
      },
      surfaces,
      copies,
      icons,
      read: (file) =>
        file.includes('PlanCard.kt') || file.includes('PlansCopy.kt')
          ? 'Recipes.Card.radius'
          : (files[file] ?? null),
      sources,
      screens: { screens: [{ surface: 'account-server', native: null }] },
    });
    expect(errors.filter((error) => error.includes('has no row'))).toEqual([]);
  });

  it('refuses an exemption without a reason, or one that is also a row', () => {
    const withoutReason = validate({
      manifest: {
        ...manifest,
        exempt: [{ path: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/PlanCard.kt' }],
      },
      surfaces,
      copies,
      icons,
      read: (file) => files[file] ?? null,
      sources,
    });
    expect(withoutReason.join('\n')).toContain('needs a "path" and a "reason"');

    const both = validate({
      manifest: {
        ...manifest,
        exempt: [
          {
            path: 'android/PlanCard.kt',
            reason: 'nope',
          },
        ],
      },
      surfaces,
      copies,
      icons,
      read: (file) => files[file] ?? null,
      sources,
    });
    expect(both.join('\n')).toContain('is both a row and exempt');
  });
});

describe('a ported surface that stamps time', () => {
  const handWritten = {
    path: 'android/NotesText.kt',
    content: [
      'fun timeAgo(iso: String): String {',
      '  val minutes = Duration.between(then, now).toMinutes()',
      '  if (minutes < 60) return "منذ $minutes دقيقة"',
      '  return date.format(DateTimeFormatter.ofPattern("d MMM yyyy"))',
      '}',
    ].join('\n'),
  };

  const errorsFor = (sources) =>
    validate({
      manifest,
      surfaces,
      copies,
      icons,
      read: (file) => files[file] ?? null,
      sources,
    });

  it('fails a hand-written sentence and a Gregorian fallback (#1747)', () => {
    const errors = errorsFor([handWritten]).join('\n');
    expect(errors).toContain('writes a relative-time sentence without timeAgoParts');
    expect(errors).toContain('stamps a date without PlanDates');
  });

  it('passes when the stamp uses the shared arithmetic and the site calendar', () => {
    expect(
      errorsFor([
        {
          path: handWritten.path,
          content: handWritten.content
            .replace('Duration.between', 'timeAgoParts')
            .replace('DateTimeFormatter.ofPattern("d MMM yyyy")', 'PlanDates.label(iso)'),
        },
      ])
    ).toEqual([]);
  });

  it('ignores a generated copy object, whose words are the shared source', () => {
    expect(
      errorsFor([
        {
          path: 'android/NotesCopy.kt',
          content: '// Generated by `npm run copy:generate`\nconst val AGO_NOW = "منذ لحظات"',
        },
      ])
    ).toEqual([]);
  });
});

/**
 * A failure map is a rendering (#2477, ADR-0279): a sentence the source maps a
 * code to is drawn when that code arrives, so the component names the generated
 * table rather than every word. A table nothing reads is still drift.
 */
describe('a failure map', () => {
  const base = JSON.parse(files['shared/copy/plan-card.json']);

  function withFailures(source) {
    return new Map([['shared/copy/plan-card.json', source]]);
  }

  const mapped = {
    ...base,
    strings: { ...base.strings, planLimit: 'd' },
    failures: {
      webExport: 'PLAN_CARD_FAILURES',
      route: 'backend/controllers/mcp-marketplace.ts',
      entries: [{ code: 'plan_limit', sentence: 'planLimit' }],
    },
  };

  const readingTable = files['web/plan-view.tsx'].replace(
    '      <p role="alert">{PLAN_CARD_COPY.failed}</p>',
    [
      '      <p role="alert">{PLAN_CARD_COPY.failed}</p>',
      '      <p role="alert">{PLAN_CARD_COPY[PLAN_CARD_FAILURES.plan_limit ?? \'failed\']}</p>',
    ].join('\n')
  );

  it('counts a mapped sentence as rendered when the component reads the table', () => {
    const errors = run({
      extraFiles: { 'web/plan-view.tsx': readingTable },
      extraCopies: withFailures(mapped),
    });
    expect(errors).toEqual([]);
  });

  it('fails a mapped sentence the component does not read', () => {
    const errors = run({ extraCopies: withFailures(mapped) });
    expect(errors.join('\n')).toContain('does not read PLAN_CARD_FAILURES');
  });

  it('still fails a sentence no table and no component draws', () => {
    const errors = run({
      extraCopies: withFailures({ ...base, strings: { ...base.strings, planLimit: 'd' } }),
    });
    expect(errors.join('\n')).toContain('key "planLimit" is not rendered');
  });
});
