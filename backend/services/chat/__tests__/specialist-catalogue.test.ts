import { describe, expect, it } from 'vitest';

import {
  pickerSpecialists,
  SPECIALIST_BODY_CHARS_MAX,
  SPECIALISTS,
  validateSpecialists,
  type Specialist,
} from '@/backend/services/chat/specialist-catalogue';

/**
 * The catalogue's contract (ADR-0232 decision 8, #2010).
 *
 * The words in a pinned body reach the model on every turn, so the build fails
 * on the shapes that would make one entry contradict another, name a tool the
 * registry does not have, or spend the turn's context budget on its own.
 *
 * `SPECIALISTS` starts empty: #2010 lands the mechanism, the content waves
 * (#2017, #2015, #2018) are what fill it. The fixtures below prove every rule
 * fires, so an empty catalogue is a passing one rather than an unchecked one.
 */

function entry(overrides: Partial<Specialist> = {}): Specialist {
  return {
    key: 'dentist',
    division: 'healthcare',
    nameAr: 'طبيب أسنان',
    roleAr: 'تشخيص مشكلات الأسنان واللثة وشرح خيارات العلاج.',
    markVariant: 3,
    body: 'أنت مختص في صحة الفم والأسنان. تشرح الأسباب والخيارات بلغة واضحة، ولا تشخّص حالة بعينها ولا تصف دواءً.',
    scope: 'advises',
    tools: [],
    products: ['healthcare'],
    requiredApps: [],
    suggestedAsks: ['كيف أعتني بأسناني؟', 'ما أعراض تسوّس الأسنان؟'],
    evalSlice: ['dentist-advice'],
    retired: false,
    ...overrides,
  };
}

function problemsOf(input: Specialist): string[] {
  return validateSpecialists([input]).map((problem) => problem.problem);
}

describe('the specialist catalogue contract', () => {
  it('accepts the shipped catalogue', () => {
    expect(validateSpecialists(SPECIALISTS)).toEqual([]);
  });

  it('accepts a well-formed entry', () => {
    expect(validateSpecialists([entry()])).toEqual([]);
    expect(
      validateSpecialists([
        entry({
          key: 'bookkeeper',
          scope: 'acts',
          tools: ['notes.list_notes', 'notes.create_note'],
        }),
      ])
    ).toEqual([]);
  });

  it('refuses two keys that collide', () => {
    const problems = validateSpecialists([entry(), entry()]);
    expect(problems.map((problem) => problem.problem)).toContain(
      'the key collides with an earlier entry'
    );
  });

  it('refuses a key that is not kebab-case', () => {
    expect(problemsOf(entry({ key: 'Dentist_One' }))).toContain('the key is not kebab-case');
  });

  it('refuses the key reserved for the general assistant', () => {
    expect(problemsOf(entry({ key: 'default' }))).toContain(
      'the key is reserved for the general assistant'
    );
  });

  it('refuses a mark variant outside 1..12', () => {
    expect(problemsOf(entry({ markVariant: 0 }))).toContain('the mark variant is outside 1..12');
    expect(problemsOf(entry({ markVariant: 13 }))).toContain('the mark variant is outside 1..12');
  });

  it('refuses a tool id the registry does not have', () => {
    expect(
      problemsOf(entry({ scope: 'acts', tools: ['notes.list_notes', 'notes.no_such_tool'] }))
    ).toContain('the tools name an id the registry does not have: notes.no_such_tool');
  });

  it('refuses an acts entry with no tools and no coding plane', () => {
    expect(problemsOf(entry({ scope: 'acts', tools: [] }))).toContain(
      'an acts entry declares no tool and no coding plane'
    );
    expect(validateSpecialists([entry({ scope: 'acts', tools: [], coding: true })])).toEqual([]);
  });

  it('refuses an advises entry that declares tools', () => {
    expect(problemsOf(entry({ tools: ['notes.list_notes'] }))).toContain(
      'an advises entry declares tools'
    );
  });

  it('refuses a body over the pinned ceiling', () => {
    expect(problemsOf(entry({ body: 'ا'.repeat(SPECIALIST_BODY_CHARS_MAX + 1) }))).toContain(
      `the body is ${SPECIALIST_BODY_CHARS_MAX + 1} characters, over ${SPECIALIST_BODY_CHARS_MAX}`
    );
    expect(validateSpecialists([entry({ body: 'ا'.repeat(SPECIALIST_BODY_CHARS_MAX) })])).toEqual(
      []
    );
  });

  it('refuses an empty suggested ask and more than four', () => {
    expect(problemsOf(entry({ suggestedAsks: [''] }))).toContain('a suggested ask is empty');
    expect(problemsOf(entry({ suggestedAsks: ['أ', 'ب', 'ج', 'د', 'ه'] }))).toContain(
      'there are more than 4 suggested asks'
    );
  });

  it('refuses an entry with no eval slice', () => {
    expect(problemsOf(entry({ evalSlice: [] }))).toContain('the entry names no eval slice');
    expect(problemsOf(entry({ evalSlice: [' '] }))).toContain('an eval slice name is empty');
  });

  it('keeps a retired entry out of the picker and a live one in it', () => {
    const roster = [entry(), entry({ key: 'retired-one', retired: true })];

    expect(validateSpecialists(roster)).toEqual([]);
    expect(pickerSpecialists(roster).map((item) => item.key)).toEqual(['dentist']);
  });
});
