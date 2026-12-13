import { describe, expect, it } from 'vitest';

import {
  audit,
  copySentences,
  literals,
  main,
  MIN_SENTENCE,
  readsAsSentence,
  rowKey,
  sentenceKey,
  violations,
} from '../check-copy-literals.mjs';

/**
 * The copy-literal gate, repo-wide (#2459, #2467). The fixture is the pair the
 * gate exists for: a sentence a source owns, typed into a file whose source has
 * never declared a `server` block, in a spelling two bytes away from the
 * source's so no exact-text search sees it.
 */
const PLAN_LIMIT = 'وصلت إلى حدّ التطبيقات في خطتك. افصل تطبيقًا أو ارتقِ بالخطة.';
const UNEXPECTED = 'حدث خطأ غير متُوقَّع. الرَّجاء المحاولة مرَّة أخرى.';

const SENTENCES = copySentences([
  {
    file: 'shared/copy/mcp-store.json',
    source: {
      server: { file: 'backend/x-copy.ts', export: 'X_SERVER_COPY' },
      strings: {
        connectPlanLimit: PLAN_LIMIT,
        more: 'تحميل المزيد',
      },
    },
  },
  {
    // No `server` block: the gate's question is whether the backend restates a
    // source, not whether the source promised the words reach the wire.
    file: 'shared/copy/verify.json',
    source: {
      web: { file: 'frontend/verify-copy.ts', export: 'VERIFY_COPY' },
      strings: {
        unexpected: UNEXPECTED,
      },
    },
  },
]);

const PAIR = (file, value) => ({ file, value, owner: 'shared/copy/verify.json .unexpected' });

describe('check:copy-literals', () => {
  it('reads two spellings of one sentence as the same sentence', () => {
    expect(sentenceKey('تطبيقًا')).toBe(sentenceKey('تطبيقاً'));
    expect(sentenceKey('تعذّر')).toBe(sentenceKey('تعذر'));
    expect(sentenceKey('أحمد')).toBe(sentenceKey('احمد'));
    expect(sentenceKey('على')).toBe(sentenceKey('علي'));
    // The key is normalized by definition; the wire's bytes never are — the
    // violation below reports them unchanged.
    expect(sentenceKey(PLAN_LIMIT)).not.toBe(PLAN_LIMIT);
  });

  it('counts a sentence rather than a word', () => {
    expect(readsAsSentence('تحميل المزيد')).toBe(true);
    expect(readsAsSentence('ملاحظة')).toBe(false);
    expect(readsAsSentence('رابط')).toBe(false);
    expect(MIN_SENTENCE).toBe(10);
  });

  it('indexes every source, declared or not, with sorted owners', () => {
    const sentence = SENTENCES.get(sentenceKey(UNEXPECTED));

    expect(sentence?.owners).toEqual(['shared/copy/verify.json .unexpected']);
    expect(SENTENCES.has(sentenceKey('تحميل المزيد'))).toBe(true);
  });

  it('refuses a sentence typed from an undeclared source, across its spelling', () => {
    const typed = [
      `const a = '${PLAN_LIMIT}';`,
      `const b = 'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.';`,
      'const c = "المحادثة غير موجودة";',
    ].join('\n');

    const found = violations(typed, SENTENCES, 'backend/controllers/thing.ts');

    expect(found).toEqual([
      {
        file: 'backend/controllers/thing.ts',
        line: 1,
        value: PLAN_LIMIT,
        owner: 'shared/copy/mcp-store.json .connectPlanLimit',
      },
      {
        file: 'backend/controllers/thing.ts',
        line: 2,
        value: 'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.',
        owner: 'shared/copy/verify.json .unexpected',
      },
    ]);
    // "المحادثة غير موجودة" is nobody's sentence here, so it is not refused.
    expect(found.map((row) => row.value)).not.toContain('المحادثة غير موجودة');
  });

  it('reads prose about the copy as prose, and a composed sentence as composed', () => {
    const accepted = [
      `// The page answers «${UNEXPECTED}» from its source.`,
      ` * A 401 answers '${UNEXPECTED}' from the module.`,
      'const body = `Prefix ${UNEXPECTED}`;',
      `const longer = 'الرسالة: ${UNEXPECTED}';`,
      '{ whenFailed: { success: false, error: VERIFY_COPY.unexpected } }',
    ].join('\n');

    expect(violations(accepted, SENTENCES, 'backend/controllers/thing.ts')).toEqual([]);
    expect(literals(accepted).length).toBeGreaterThan(0);
  });

  it('passes a pair the debt list carries and refuses one it does not', () => {
    const offenders = [
      {
        file: 'backend/a.ts',
        line: 1,
        value: UNEXPECTED,
        owner: 'shared/copy/verify.json .unexpected',
      },
      {
        file: 'backend/b.ts',
        line: 9,
        value: PLAN_LIMIT,
        owner: 'shared/copy/mcp-store.json .connectPlanLimit',
      },
    ];
    const baseline = {
      rows: [PAIR('backend/a.ts', UNEXPECTED)],
    };

    const { new: fresh, stale } = audit(offenders, baseline, SENTENCES);

    expect(fresh.map((row) => row.file)).toEqual(['backend/b.ts']);
    expect(stale).toEqual([]);
  });

  it('refuses a row whose pair is gone, listed twice, or owned by another source', () => {
    const offenders = [
      {
        file: 'backend/a.ts',
        line: 1,
        value: UNEXPECTED,
        owner: 'shared/copy/verify.json .unexpected',
      },
      {
        file: 'backend/c.ts',
        line: 4,
        value: PLAN_LIMIT,
        owner: 'shared/copy/mcp-store.json .connectPlanLimit',
      },
    ];
    const baseline = {
      rows: [
        PAIR('backend/a.ts', UNEXPECTED),
        PAIR('backend/a.ts', UNEXPECTED),
        {
          file: 'backend/gone.ts',
          value: UNEXPECTED,
          owner: 'shared/copy/verify.json .unexpected',
        },
        { file: 'backend/c.ts', value: PLAN_LIMIT, owner: 'shared/copy/verify.json .unexpected' },
      ],
    };

    const result = audit(offenders, baseline, SENTENCES);

    expect(result.duplicates.map((row) => row.file)).toEqual(['backend/a.ts']);
    expect(result.stale.map((row) => row.file)).toEqual(['backend/gone.ts']);
    expect(result.staleOwners.map((row) => row.file)).toEqual(['backend/c.ts']);
    expect(result.new).toEqual([]);
  });

  it('names the file and normalized sentence as one key', () => {
    expect(rowKey('backend/a.ts', UNEXPECTED)).toBe(
      rowKey('backend/a.ts', 'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.')
    );
    expect(rowKey('backend/a.ts', UNEXPECTED)).not.toBe(rowKey('backend/b.ts', UNEXPECTED));
  });

  it('passes on the tree it ships with, and reports the same rows', async () => {
    const lines = [];
    const code = await main({ log: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(lines[0]).toMatch(
      /^Every copy sentence the server restates is on the debt list; \d+ rows, none new\.$/
    );

    const report = [];
    const reported = await main({ log: (line) => report.push(line), args: ['--report'] });

    expect(reported).toBe(0);
    expect(report.at(-1)).toMatch(/^\d+ pairs: \d+ listed, 0 new, 0 stale\.$/);
  });
});
