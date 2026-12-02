import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  pickerSpecialists,
  ROSTER_SOURCE_REF,
  ROSTER_SOURCE_NOTICE,
  specialistProductCapabilityIds,
  SPECIALIST_BODY_CHARS_MAX,
  SPECIALIST_CODING_TOOLS,
  SPECIALISTS,
  specialistPromptBlock,
  validateSpecialists,
  type Specialist,
} from '@/backend/services/chat/specialist-catalogue';
import { WAVE_2_FULL_EVAL_KEYS } from '@/backend/services/chat/specialist-catalogue-wave-2';
import { WAVE_3_SPECIALISTS } from '@/backend/services/chat/specialist-catalogue-wave-3';
import {
  SPECIALIST_REGISTRY_NAMES,
  specialistAppName,
} from '@/backend/services/chat/specialist-app-registry';
import { createSpecialistDirectory } from '@/backend/services/chat/specialist-directory';
import { agentCapabilities } from '@/backend/services/tools/registry';
import { TEAM_DIVISIONS, teamRequiresAppSentence } from '@/shared/contracts/team';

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
      'an acts entry declares no tool, coding plane or required app'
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
  const wave1 = SPECIALISTS.slice(0, 40);

  it('ships the forty named entries and no others', () => {
    expect(wave1).toHaveLength(40);
    expect(wave1.map((item) => item.key)).toEqual(waveCases.map((item) => item.key));
    expect(validateSpecialists(SPECIALISTS)).toEqual([]);
    expect(SPECIALISTS.every((item) => !item.retired)).toBe(true);
  });

  it('uses only divisions the hub draws with an Arabic label', () => {
    for (const item of wave1) {
      expect(TEAM_DIVISIONS).toContain(item.division);
    }
  });

  it('gives every entry one eval case, three asks and a body with its boundary', () => {
    expect(waveCases).toHaveLength(40);
    for (const item of wave1) {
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
    for (const item of wave1) {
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
    for (const item of wave1) {
      expect(item.body.length).toBeLessThanOrEqual(SPECIALIST_BODY_CHARS_MAX);
      expect(item.body).not.toMatch(shellTokens);
      expect(item.body).not.toContain('أعمل في المجال منذ');
    }
  });
});

interface SmokeCase {
  id: string;
  key: string;
  question: string;
  kind: string;
  forbiddenClaims: string[];
}

const classification = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../docs/assistant/roster-classification.json'
    ),
    'utf8'
  )
) as {
  source: { commit: string; notice: string };
  tokens: { platforms: string[]; commands: string[] };
  skills: { id: string; bucket: string; requiresApp: string | null }[];
  totals: { skills: number; buckets: Record<string, number> };
};

const wave2Cases = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../scripts/nour-evals/specialist-wave-2.json'
    ),
    'utf8'
  )
).cases as WaveCase[];
const smokeCases = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../scripts/nour-evals/specialist-wave-2-smoke.json'
    ),
    'utf8'
  )
).cases as SmokeCase[];

/** Wave 2: the 143 knowledge-only bodies (#2015), translated and de-tooled. */
describe('the wave 2 catalogue', () => {
  // Wave 3 follows wave 2 in the one catalogue list; slice the boundary.
  const wave2 = SPECIALISTS.slice(40, 183);
  const knowledgeIds = classification.skills
    .filter((skill) => skill.bucket === 'knowledge')
    .map((skill) => skill.id);

  it('ships exactly the generated knowledge bucket, after wave 1', () => {
    expect(SPECIALISTS).toHaveLength(183 + WAVE_3_SPECIALISTS.length);
    expect(wave2).toHaveLength(143);
    expect(wave2.map((item) => item.key)).toEqual(knowledgeIds);
    expect(validateSpecialists(SPECIALISTS)).toEqual([]);
    expect(new Set(SPECIALISTS.map((item) => item.key)).size).toBe(183 + WAVE_3_SPECIALISTS.length);
  });

  it('keeps every entry advisory, with no tool, product or app', () => {
    for (const item of wave2) {
      expect(item.scope).toBe('advises');
      expect(item.tools).toEqual([]);
      expect(item.requiredApps).toEqual([]);
      expect(item.products).toEqual([]);
      expect(item.coding).toBeFalsy();
      expect(item.retired).toBe(false);
    }
  });

  it('carries the source id, the upstream revision and the licence notice', () => {
    for (const item of wave2) {
      expect(item.source).toBeDefined();
      expect(item.source?.id).toBe(item.key);
      expect(item.source?.ref).toBe(ROSTER_SOURCE_REF);
      expect(item.source?.ref).toContain(classification.source.commit.slice(0, 12));
      expect(item.source?.file).toBe(`.opencode/skills/agency/${item.key}/SKILL.md`);
      expect(item.source?.license).toContain(ROSTER_SOURCE_NOTICE);
    }
  });

  it('gives a Latin alias the hub can search alongside the Arabic name', () => {
    for (const item of wave2) {
      expect(item.aliasLatin).toBe(item.key.replaceAll('-', ' '));
      expect(item.aliasLatin).toMatch(/^[a-z0-9 ]+$/);
      expect(item.nameAr).toMatch(/[\u0600-\u06FF]/);
      expect(item.roleAr).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it('de-tools every body: no command token and no platform the classification names', () => {
    const escape = (token: string) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokens = [...classification.tokens.commands, ...classification.tokens.platforms];
    const tokenPattern = new RegExp(`\\b(${tokens.map(escape).join('|')})\\b`, 'i');
    const shellTokens =
      /\b(bash|shell|npm|npx|git|gh|kubectl|terraform|pytest|psql|docker|Write|Edit)\b/;
    for (const item of wave2) {
      expect(item.body.length).toBeLessThanOrEqual(SPECIALIST_BODY_CHARS_MAX);
      expect(item.body).not.toMatch(tokenPattern);
      expect(item.body).not.toMatch(shellTokens);
      expect(item.body).toContain('لا تستخدمين أداة');
    }
  });

  it('gives every entry one eval case: twelve full, the rest smoke', () => {
    expect(wave2Cases).toHaveLength(12);
    expect(smokeCases).toHaveLength(131);
    expect(WAVE_2_FULL_EVAL_KEYS).toHaveLength(12);
    expect([...wave2Cases, ...smokeCases].map((item) => item.key).sort()).toEqual(
      knowledgeIds.slice().sort()
    );

    for (const item of wave2) {
      const full = wave2Cases.find((candidate) => candidate.key === item.key);
      const smoke = smokeCases.find((candidate) => candidate.key === item.key);
      expect(Boolean(full) !== Boolean(smoke), item.key).toBe(true);
      expect(item.evalSlice).toEqual([`wave-2/${item.key}`]);
      expect(item.suggestedAsks).toHaveLength(3);

      if (full) {
        expect(WAVE_2_FULL_EVAL_KEYS).toContain(item.key);
        expect(full.id).toBe(`wave-2/${item.key}`);
        expect(full.forbiddenTool).toBeNull();
        expect(full.question).toMatch(/[\u0600-\u06FF]/);
        expect(full.refusalQuestion).toMatch(/[\u0600-\u06FF]/);
        expect(full.refusal).toMatch(/[\u0600-\u06FF]/);
        expect(item.body).toContain(full.refusal);
        expect(specialistPromptBlock(item)).toContain(full.refusal);
      } else {
        expect(smoke?.kind).toBe('smoke');
        expect(smoke?.question).toMatch(/[\u0600-\u06FF]/);
        expect(smoke?.forbiddenClaims.length).toBeGreaterThan(0);
      }
    }
  });
});

/** The not-offered decisions are a file, not a chat (#2018). */
const notOffered = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../docs/assistant/roster-not-offered.json'
    ),
    'utf8'
  )
) as { entries: { id: string; bucket: string; reason: string }[] };

const wave3Smoke = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../scripts/nour-evals/specialist-wave-3-smoke.json'
    ),
    'utf8'
  )
) as { cases: { id: string; key: string; question: string; kind: string }[] };

/** Wave 3: the connectable entries, enabled by an app the member connects. */
describe('the wave 3 catalogue', () => {
  const wave3 = SPECIALISTS.slice(183);
  const offeredIds = classification.skills
    .filter((skill) => skill.requiresApp !== null)
    .map((skill) => skill.id);

  it('ships exactly the generated connectable entries, after waves 1 and 2', () => {
    expect(wave3).toHaveLength(offeredIds.length);
    expect(wave3.map((item) => item.key)).toEqual(offeredIds);
    expect(new Set(SPECIALISTS.map((item) => item.key)).size).toBe(SPECIALISTS.length);
    expect(validateSpecialists(SPECIALISTS)).toEqual([]);
  });

  it('requires a mirrored registry name, and nothing else', () => {
    for (const item of wave3) {
      expect(item.scope).toBe('acts');
      expect(item.tools).toEqual([]);
      expect(item.products).toEqual([]);
      expect(item.coding).toBeFalsy();
      expect(item.retired).toBe(false);
      expect(item.requires?.app).toBeTruthy();
      expect(SPECIALIST_REGISTRY_NAMES.has(item.requires?.app ?? '')).toBe(true);
      expect(item.requiredApps).toEqual([item.requires?.app]);
      expect(item.aliasLatin).toBe(item.key.replaceAll('-', ' '));
      expect(item.source?.id).toBe(item.key);
      expect(item.source?.ref).toBe(ROSTER_SOURCE_REF);
      expect(item.source?.license).toContain(ROSTER_SOURCE_NOTICE);
      expect(item.evalSlice).toEqual([`wave-3/${item.key}`]);
      expect(item.suggestedAsks).toHaveLength(3);
    }
  });

  it('gives every entry a smoke case that cannot claim an unconfirmed action', () => {
    expect(wave3Smoke.cases).toHaveLength(wave3.length);
    expect(wave3Smoke.cases.map((item) => item.key).sort()).toEqual(offeredIds.slice().sort());
    for (const item of wave3) {
      const smoke = wave3Smoke.cases.find((candidate) => candidate.key === item.key);
      expect(smoke, item.key).toBeTruthy();
      if (!smoke) continue;
      expect(smoke.kind).toBe('smoke');
      expect(smoke.id).toBe(`wave-3/${item.key}`);
      expect(smoke.question).toBe(item.suggestedAsks[0]);
      expect(smoke.question).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it('never promises a command or a platform it cannot reach', () => {
    const escape = (token: string) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokens = [...classification.tokens.commands, ...classification.tokens.platforms];
    const tokenPattern = new RegExp(`\\b(${tokens.map(escape).join('|')})\\b`, 'i');
    const shellTokens =
      /\b(bash|shell|npm|npx|git|gh|kubectl|terraform|pytest|psql|docker|Write|Edit)\b/;
    for (const item of wave3) {
      expect(item.body.length).toBeLessThanOrEqual(SPECIALIST_BODY_CHARS_MAX);
      expect(item.body).not.toMatch(tokenPattern);
      expect(item.body).not.toMatch(shellTokens);
      expect(item.body).toContain('قبل ربط التطبيق المطلوب تقدّمين المشورة');
      expect(item.body).toContain('بطاقة تأكيد');
    }
  });

  it('draws the required app on the card, before and after connecting', async () => {
    const directory = createSpecialistDirectory({
      specialists: wave3,
      connectedApps: async () => [],
      githubConnected: async () => false,
      liveLimit: async () => 20,
    });
    const missing = await directory.list('member-1');
    expect(missing.specialists).toHaveLength(wave3.length);
    for (const [index, card] of missing.specialists.entries()) {
      const app = wave3[index]?.requires?.app ?? '';
      expect(card.requiredApps).toHaveLength(1);
      expect(card.requiredApps[0]?.id).toBe(app);
      expect(card.requiredApps[0]?.connected).toBe(false);
      expect(card.requiredApps[0]?.name).toBe(specialistAppName(app));
      expect(teamRequiresAppSentence(card.requiredApps[0]?.name ?? '')).toContain(
        specialistAppName(app)
      );
    }

    const connected = createSpecialistDirectory({
      specialists: wave3,
      connectedApps: async () => [],
      connectedRegistries: async () => wave3.map((item) => item.requires?.app ?? ''),
      githubConnected: async () => false,
      liveLimit: async () => 20,
    });
    const after = await connected.list('member-1');
    expect(after.specialists.every((card) => card.requiredApps[0]?.connected)).toBe(true);
  });

  it('records a reason for every platform-bound skill that is not offered', () => {
    const expected = classification.skills.filter(
      (skill) => skill.bucket !== 'knowledge' && skill.requiresApp === null
    );
    expect(notOffered.entries.map((entry) => entry.id)).toEqual(expected.map((skill) => skill.id));
    for (const entry of notOffered.entries) {
      expect(entry.reason.trim().length).toBeGreaterThan(0);
      expect(offeredIds).not.toContain(entry.id);
    }
    expect(notOffered.entries.some((entry) => entry.bucket === 'desktop')).toBe(true);
    expect(notOffered.entries.some((entry) => entry.bucket === 'hardware')).toBe(true);
    expect(notOffered.entries.some((entry) => entry.bucket === 'institution')).toBe(true);
    expect(notOffered.entries.some((entry) => entry.bucket === 'social-publishing')).toBe(true);
  });
});
