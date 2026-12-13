import { describe, expect, it } from 'vitest';

import {
  declaredSources,
  EXEMPT,
  generatedFiles,
  isExempt,
  main,
  MIN_SENTENCE,
  sentenceIndex,
  violations,
} from '../check-copy-literals.mjs';

/**
 * The copy-literal gate (#2459). The fixture is the shape the MCP store carried:
 * a sentence the source owns, typed into a controller, one byte away from the
 * source's spelling so no exact-text test on either side could see it.
 */
const PLAN_LIMIT = 'وصلت إلى حدّ التطبيقات في خطتك. افصل تطبيقًا أو ارتقِ بالخطة.';

const INDEX = sentenceIndex([
  { file: 'shared/copy/mcp-store.json', key: 'connectPlanLimit', value: PLAN_LIMIT },
  { file: 'shared/copy/mcp-store.json', key: 'more', value: 'تحميل المزيد' },
]);

describe('check:copy-literals', () => {
  it('refuses the sentence typed into a body, with the source that owns it', () => {
    const typed = [
      `{ whenFailed: { success: false, error: '${PLAN_LIMIT}' } }`,
      `throw new McpConnectError('plan_limit', "${PLAN_LIMIT}");`,
      `const sentence = \`${PLAN_LIMIT}\`;`,
    ].join('\n');

    expect(violations(typed, INDEX).map((row) => row.owner)).toEqual([
      'shared/copy/mcp-store.json .connectPlanLimit',
      'shared/copy/mcp-store.json .connectPlanLimit',
      'shared/copy/mcp-store.json .connectPlanLimit',
    ]);
  });

  it('reads the generated import and a composed sentence as correct', () => {
    const accepted = [
      '{ whenFailed: { success: false, error: MCP_STORE_SERVER_COPY.connectPlanLimit } }',
      `\`\${request.full_name} — ${PLAN_LIMIT}\``,
      `// The store answers «${PLAN_LIMIT}» from the generated module.`,
    ].join('\n');

    expect(violations(accepted, INDEX)).toEqual([]);
  });

  it('does not read a longer literal as the sentence it ends with', () => {
    expect(violations(`const body = 'الرسالة: ${PLAN_LIMIT}';`, INDEX)).toEqual([]);
  });

  it('only takes sentences a source declares to the server', () => {
    const declared = declaredSources([
      {
        file: 'shared/copy/pair.json',
        source: {
          web: { file: 'frontend/x-copy.ts', export: 'X_COPY' },
          strings: { label: 'تحميل المزيد', screenOnly: 'هذه جملة لا يرسلها الخادم.' },
        },
      },
      {
        file: 'shared/copy/delivered.json',
        source: {
          server: { file: 'backend/x-copy.ts', export: 'X_SERVER_COPY' },
          strings: { refusal: PLAN_LIMIT },
        },
      },
    ]);

    expect(declared).toEqual([
      { file: 'shared/copy/delivered.json', key: 'refusal', value: PLAN_LIMIT },
    ]);
    expect(
      generatedFiles([
        { source: { server: { file: 'backend/x-copy.ts', export: 'X_SERVER_COPY' } } },
        { source: { web: { file: 'frontend/x-copy.ts', export: 'X_COPY' } } },
      ])
    ).toEqual(['backend/x-copy.ts']);
  });

  it('leaves a one-word value to the vocabularies that share it', () => {
    const declared = declaredSources([
      {
        file: 'shared/copy/mcp-store.json',
        source: {
          server: { file: 'backend/x-copy.ts', export: 'X_SERVER_COPY' },
          strings: { more: 'المزيد', loading: 'جاري التحميل' },
        },
      },
    ]);

    expect(declared.map((row) => row.key)).toEqual(['loading']);
    expect(MIN_SENTENCE).toBeGreaterThan(1);
  });

  it('exempts a coincidence by file and value, and nothing wider', () => {
    const [row] = EXEMPT;

    expect(isExempt(row.file, row.value)).toBe(true);
    expect(isExempt('backend/controllers/chat.ts', row.value)).toBe(false);
    expect(isExempt(row.file, PLAN_LIMIT)).toBe(false);
    expect(row.reason.length).toBeGreaterThan(0);
  });

  it('passes on the tree it ships with', async () => {
    const lines = [];
    const code = await main({ log: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(lines).toEqual([
      'Every sentence a copy source declares for the server is read from its module.',
    ]);
  });
});
