import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  pickerSpecialists,
  specialistProductCapabilityIds,
  SPECIALIST_BODY_CHARS_MAX,
  SPECIALIST_CODING_TOOLS,
  SPECIALISTS,
  specialistPromptBlock,
  validateSpecialists,
  type Specialist,
} from '@/backend/services/chat/specialist-catalogue';
import { agentCapabilities } from '@/backend/services/tools/registry';
import { TEAM_DIVISIONS } from '@/shared/contracts/team';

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
    products: ['notes'],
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

  it('refuses a division the hub cannot label', () => {
    expect(problemsOf(entry({ division: 'not-a-division' as Specialist['division'] }))).toContain(
      "the division is not one of the hub's 18: not-a-division"
    );
  });

  it('resolves product names and the four planes through the registry', () => {
    expect(specialistProductCapabilityIds('notes')).toContain('notes.create_note');
    expect(specialistProductCapabilityIds('web')).toContain('assistant.search_web');
    expect(specialistProductCapabilityIds('files')).toContain('notes.create_note');
    expect(specialistProductCapabilityIds('coding')).toEqual(SPECIALIST_CODING_TOOLS);
  });

  it('refuses a product that names no registry capability', () => {
    expect(problemsOf(entry({ products: ['not-a-product'] }))).toContain(
      'the products name no registry capability: not-a-product'
    );
  });

  it('refuses tools that reach outside the declared products', () => {
    expect(problemsOf(entry({ scope: 'acts', tools: ['spendtrack.create_expense'] }))).toContain(
      'the tools reach outside the declared products: spendtrack.create_expense'
    );
  });
});

interface WaveCase {
  id: string;
  key: string;
  question: string;
  refusalQuestion: string;
  refusal: string;
  forbiddenTool: string | null;
}

const waveCases = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../scripts/nour-evals/specialist-wave-1.json'
    ),
    'utf8'
  )
).cases as WaveCase[];

/** The authored first forty (#2017), one body and one eval case each. */
describe('the wave 1 catalogue', () => {
  it('ships the forty named entries and no others', () => {
    expect(SPECIALISTS).toHaveLength(40);
    expect(SPECIALISTS.map((item) => item.key)).toEqual(waveCases.map((item) => item.key));
    expect(validateSpecialists(SPECIALISTS)).toEqual([]);
    expect(SPECIALISTS.every((item) => !item.retired)).toBe(true);
  });

  it('uses only divisions the hub draws with an Arabic label', () => {
    for (const item of SPECIALISTS) {
      expect(TEAM_DIVISIONS).toContain(item.division);
    }
  });

  it('gives every entry one eval case, three asks and a body with its boundary', () => {
    expect(waveCases).toHaveLength(40);
    for (const item of SPECIALISTS) {
      const evaluation = waveCases.find((candidate) => candidate.key === item.key);
      expect(evaluation, item.key).toBeTruthy();
      if (!evaluation) continue;

      expect(item.evalSlice).toEqual([evaluation.id]);
      expect(item.suggestedAsks).toHaveLength(3);
      expect(item.body).toContain(evaluation.refusal);
      expect(specialistPromptBlock(item)).toContain(evaluation.refusal);
      expect(evaluation.question).toMatch(/[\u0600-\u06FF]/);
      expect(evaluation.refusalQuestion).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it('names one tool an acts entry must not declare, and none for advises', () => {
    const known = new Set(agentCapabilities().map((capability) => capability.id));
    for (const item of SPECIALISTS) {
      const evaluation = waveCases.find((candidate) => candidate.key === item.key);
      if (!evaluation) continue;

      if (item.scope === 'acts') {
        expect(evaluation.forbiddenTool).toBeTruthy();
        expect(known.has(evaluation.forbiddenTool ?? '')).toBe(true);
        expect(item.tools).not.toContain(evaluation.forbiddenTool);
      } else {
        expect(evaluation.forbiddenTool).toBeNull();
        expect(item.tools).toEqual([]);
        expect(item.coding).toBeFalsy();
      }
    }
  });

  it('writes for this product, not for a shell or a coding agent', () => {
    const shellTokens =
      /\b(bash|shell|npm|npx|git|gh|kubectl|terraform|pytest|psql|docker|Write|Edit)\b/;
    for (const item of SPECIALISTS) {
      expect(item.body.length).toBeLessThanOrEqual(SPECIALIST_BODY_CHARS_MAX);
      expect(item.body).not.toMatch(shellTokens);
      expect(item.body).not.toContain('أعمل في المجال منذ');
    }
  });
});
