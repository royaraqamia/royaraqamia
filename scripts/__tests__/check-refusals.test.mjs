import { describe, expect, it } from 'vitest';

import { EXEMPT, isExempt, main, violations } from '../check-refusals.mjs';

/**
 * The refusal gate (#2360). The fixture content below is the shape the old
 * controllers carried: an inline 401/403, the shadda spelling, and the English
 * `unauthorized`. Each must be refused, so a pull request cannot reintroduce
 * one and pass because the sentence happened to be spelled differently.
 */
describe('check:refusals', () => {
  it('refuses an inline 401 and an inline 403', () => {
    const inline = [
      "return jsonResult(401, { success: false, error: 'غير مصرح' });",
      "return jsonResult(403, { success: false, error: 'طلب غير مسموح' });",
      'return toNextResponse(jsonResult(403, { success: false }));',
    ].join('\n');

    expect(violations(inline).map((row) => row.rule)).toEqual([
      'inline-refusal',
      'inline-refusal',
      'inline-refusal',
    ]);
  });

  it('accepts the module helpers and every other status', () => {
    const accepted = [
      'return unauthorized();',
      "return unauthorized({ code: 'session_expired' });",
      "return forbidden({ code: 'cross_origin' });",
      "return forbidden({ extra: { state: 'not_following' } });",
      "return jsonResult(400, { success: false, error: 'بيانات غير صالحة' });",
      'return jsonResult(4010, { ok: true });',
    ].join('\n');

    expect(violations(accepted)).toEqual([]);
  });

  it('refuses the sentences typed into a body, in every spelling', () => {
    const typed = [
      "{ error: 'غير مصرح' }",
      "{ error: 'غير مصرّح' }",
      "{ error: 'طلب غير مسموح' }",
      "{ error: 'unauthorized' }",
    ].join('\n');

    expect(violations(typed).map((row) => row.rule)).toEqual([
      'hand-typed-sentence',
      'hand-typed-sentence',
      'hand-typed-sentence',
      'hand-typed-sentence',
    ]);
  });

  it('reads a comment as prose, not as a refusal', () => {
    const comment = [
      '// A 401 answers «غير مصرح. يرجى تسجيل الدُّخول.» from the copy source.',
      ' * `jsonResult(401, …)` and `jsonResult(403, …)` belong to the module.',
      'const note = "غير مصرح";',
    ].join('\n');

    expect(violations(comment)).toEqual([]);
  });

  it('exempts the owner, its generated words and the OAuth challenge', () => {
    expect(isExempt('backend/transport/refusal.ts')).toBe(true);
    expect(isExempt('backend/transport/refusal-copy.ts')).toBe(true);
    expect(isExempt('backend/middleware/mcp-auth.ts')).toBe(true);
    expect(isExempt('backend/controllers/chat.ts')).toBe(false);
  });

  it('passes on the tree it ships with', () => {
    const lines = [];
    const code = main({ log: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(lines).toEqual(['Every 401/403 refusal comes from backend/transport/refusal.ts.']);
  });
});

describe('check:refusals exemption surface', () => {
  it('lists only the three paths with a reason', () => {
    expect(EXEMPT).toEqual([
      'backend/transport/refusal.ts',
      'backend/transport/refusal-copy.ts',
      'backend/middleware/mcp-auth.ts',
    ]);
  });
});
