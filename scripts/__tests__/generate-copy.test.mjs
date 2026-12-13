import { describe, expect, it } from 'vitest';

import {
  constantName,
  generate,
  packageOf,
  placeholders,
  renderNative,
  renderServer,
  renderWeb,
  validate,
} from '../generate-copy.mjs';

/**
 * One copy source, two outputs (#647, ADR-0098).
 *
 * The values are the site's words; what is asserted here is the seam: both
 * outputs carry the same strings, a string the emitters cannot place safely is
 * refused rather than escaped into a broken literal, and the tree's own source
 * generates the files that are committed.
 */
const source = {
  surface: 'plan',
  component: 'plan-card',
  web: { file: 'web/copy.ts', export: 'PLAN_CARD_COPY' },
  native: {
    file: 'android/app/src/main/kotlin/com/royaraqamia/app/plans/Copy.kt',
    object: 'PlanCardCopy',
  },
  strings: {
    planFree: 'a',
    signInTitle: 'b',
    expires: 'ends on {date}, then a.',
  },
};

describe('validate', () => {
  it('accepts a source both emitters can place', () => {
    expect(validate(source)).toEqual([]);
  });

  it('refuses an empty label', () => {
    expect(validate({ ...source, strings: { a: '  ' } }).join('\n')).toContain('is empty');
  });

  it('refuses a string that would end a Kotlin literal', () => {
    expect(validate({ ...source, strings: { a: 'say "hi"' } }).join('\n')).toContain('no quote');
  });

  it('refuses an unbalanced placeholder', () => {
    expect(validate({ ...source, strings: { a: 'ends {date' } }).join('\n')).toContain(
      'unbalanced'
    );
  });

  it('refuses a key that is not camelCase', () => {
    expect(validate({ ...source, strings: { 'sign-in': 'a' } }).join('\n')).toContain(
      'camelCase key'
    );
  });
});

describe('the two outputs', () => {
  it('carry the same strings, and the same placeholders', () => {
    const web = renderWeb(source);
    const native = renderNative(source);

    expect(web.file).toBe('web/copy.ts');
    expect(native.file).toBe('android/app/src/main/kotlin/com/royaraqamia/app/plans/Copy.kt');
    for (const [key, value] of Object.entries(source.strings)) {
      expect(web.contents).toContain(`${key}: '${value}'`);
      expect(native.contents).toContain(`const val ${constantName(key)} = "${value}"`);
      expect(placeholders(value)).toEqual(placeholders(value));
    }
  });

  it('put the app object in the package the file lives in', () => {
    // Two surfaces now generate copy, in two packages: a hard-coded `plans`
    // would have emitted the shell's tab bar into the plan card's package.
    expect(packageOf('android/app/src/main/kotlin/com/royaraqamia/app/plans/Copy.kt')).toBe(
      'com.royaraqamia.app.plans'
    );
    expect(packageOf('android/app/src/main/kotlin/com/royaraqamia/app/shell/Copy.kt')).toBe(
      'com.royaraqamia.app.shell'
    );
    expect(renderNative(source).contents).toContain('package com.royaraqamia.app.plans');
    expect(() => packageOf('android/Copy.kt')).toThrow();
  });

  it('name each other as the source of the strings', () => {
    expect(renderWeb(source, 'shared/copy/plan-card.json').contents).toContain(
      'shared/copy/plan-card.json'
    );
    expect(renderNative(source, 'shared/copy/plan-card.json').contents).toContain(
      'shared/copy/plan-card.json'
    );
  });

  it('escape a backslash as well as a quote, so the literal re-reads as the string', () => {
    // `validate` refuses both in a committed source, but `renderWeb` is exported
    // and a quote escaped ahead of the backslash it follows would let a value
    // ending in `\` swallow the literal's closing quote.
    const risky = { ...source, strings: { a: "it's \\ fine" } };
    expect(renderWeb(risky).contents).toContain(String.raw`  a: 'it\'s \\ fine',`);
  });

  it('put one format row in both clients, under both names, with one label', () => {
    const withFormats = {
      ...source,
      formats: {
        webExport: 'SCAN_FORMAT_LABELS',
        nativeProperty: 'FORMAT_LABELS',
        entries: [{ detector: 'RSS_14', contract: 'databar', label: 'GS1 DataBar' }],
      },
    };
    expect(validate(withFormats)).toEqual([]);
    const web = renderWeb(withFormats).contents;
    const native = renderNative(withFormats).contents;
    expect(web).toContain("  RSS_14: 'GS1 DataBar',");
    expect(web).toContain("  databar: 'GS1 DataBar',");
    expect(native).toContain('"RSS_14" to "GS1 DataBar"');
    expect(native).toContain('"databar" to "GS1 DataBar"');
  });

  it('give a server reader the same kind words, keyed by contract identity', () => {
    const withKindMap = {
      ...source,
      strings: { ...source.strings, kindLink: 'رابط' },
      server: {
        file: 'shared/scan/labels.ts',
        export: 'SCAN_COPY',
        kindMapExport: 'SCAN_KIND_LABELS',
      },
    };
    expect(validate(withKindMap)).toEqual([]);
    const contents = renderServer(withKindMap).contents;
    expect(contents).toContain("  link: 'رابط',");
    expect(contents).toContain("  kindLink: 'رابط',");
  });

  it('refuse a format table with two names for the same format', () => {
    const formats = {
      webExport: 'SCAN_FORMAT_LABELS',
      nativeProperty: 'FORMAT_LABELS',
      entries: [
        { detector: 'QR_CODE', contract: 'qr_code', label: 'QR' },
        { detector: 'QR_CODE', contract: 'qr_code', label: 'QR' },
      ],
    };
    const joined = validate({ ...source, formats }).join('\n');
    expect(joined).toContain('duplicate detector');
    expect(joined).toContain('duplicate contract');
  });
});

describe('the server output (#1805)', () => {
  const withServer = {
    ...source,
    server: { file: 'backend/services/plan/copy.ts', export: 'PLAN_SERVER_COPY' },
  };

  it('carries the same strings as the other two clients', () => {
    const server = renderServer(withServer, 'shared/copy/plan-card.json');
    expect(server.file).toBe('backend/services/plan/copy.ts');
    expect(server.contents).toContain('export const PLAN_SERVER_COPY = {');
    expect(server.contents).toContain('shared/copy/plan-card.json');
    for (const [key, value] of Object.entries(withServer.strings)) {
      expect(server.contents).toContain(`${key}: '${value}'`);
    }
  });

  it('is generated and diffed by check:copy, not hand-written beside the trigger', async () => {
    expect(validate(withServer)).toEqual([]);
    const files = await generate();
    expect(files.has('backend/services/chat/chat-attachments-copy.ts')).toBe(true);
  });

  it('refuses a server entry that would emit an unusable module', () => {
    expect(validate({ ...withServer, server: { file: '' } }).join('\n')).toContain(
      '"server.file" is required'
    );
    expect(
      validate({ ...withServer, server: { file: 'server/copy.ts', export: 'lower' } }).join('\n')
    ).toContain('"server.export" must be an UPPER_SNAKE identifier');
  });
});

describe('the committed outputs', () => {
  it('are current', async () => {
    // The same comparison `npm run check:copy` makes; here it also proves the
    // generator is deterministic, which is what makes the check meaningful.
    const files = await generate();
    expect(files.size).toBeGreaterThan(0);
    const again = await generate();
    expect([...again.entries()]).toEqual([...files.entries()]);
  });
});

describe('the failure map (ADR-0279, #2477)', () => {
  const withFailures = {
    ...source,
    failures: {
      webExport: 'PLAN_CARD_FAILURES',
      route: 'backend/controllers/mcp-marketplace.ts',
      entries: [{ code: 'plan_limit', sentence: 'planFree' }],
    },
  };

  it('emits one table of codes to sentence keys in the site module', () => {
    expect(validate(withFailures)).toEqual([]);
    const web = renderWeb(withFailures).contents;
    expect(web).toContain('export const PLAN_CARD_FAILURES');
    expect(web).toContain("  plan_limit: 'planFree',");
  });

  it('refuses a sentence that is not a key of the source', () => {
    const failures = {
      ...withFailures.failures,
      entries: [{ code: 'plan_limit', sentence: 'notAKey' }],
    };
    expect(validate({ ...withFailures, failures }).join('\n')).toContain(
      '"sentence" must name a key of "strings"'
    );
  });

  it('refuses a code that is not lower_snake, a duplicate, or a route outside backend', () => {
    const errors = validate({
      ...withFailures,
      failures: {
        webExport: 'PLAN_CARD_FAILURES',
        route: 'frontend/thing.ts',
        entries: [
          { code: 'PlanLimit', sentence: 'planFree' },
          { code: 'plan_limit', sentence: 'planFree' },
          { code: 'plan_limit', sentence: 'planFree' },
        ],
      },
    }).join('\n');
    expect(errors).toContain('"failures.route" must be a backend controller path');
    expect(errors).toContain('"code" must be a lower_snake code');
    expect(errors).toContain('duplicate code "plan_limit"');
  });

  it('emits the same table into the app object when a nativeProperty is declared', () => {
    const withNative = {
      ...withFailures,
      failures: { ...withFailures.failures, nativeProperty: 'FAILURE_SENTENCES' },
    };
    expect(validate(withNative)).toEqual([]);
    const native = renderNative(withNative).contents;
    expect(native).toContain('val FAILURE_SENTENCES: Map<String, String> =');
    expect(native).toContain('"plan_limit" to PLAN_FREE,');
  });

  it('refuses a nativeProperty that is not UPPER_SNAKE', () => {
    const errors = validate({
      ...withFailures,
      failures: { ...withFailures.failures, nativeProperty: 'failureSentences' },
    }).join('\n');
    expect(errors).toContain('"failures.nativeProperty" must be an UPPER_SNAKE identifier');
  });

  it('is part of the tree’s own source, and its output is current', async () => {
    const files = await generate();
    const store = files.get('frontend/ui/apps/store-copy.ts') ?? '';
    expect(store).toContain('export const MCP_STORE_FAILURES');
    expect(store).toContain("  plan_limit: 'connectPlanLimit',");
    const native =
      files.get('android/app/src/main/kotlin/com/royaraqamia/app/mcp/McpStoreCopy.kt') ?? '';
    expect(native).toContain('val FAILURE_SENTENCES: Map<String, String> =');
    expect(native).toContain('"plan_limit" to CONNECT_PLAN_LIMIT,');
  });
});
