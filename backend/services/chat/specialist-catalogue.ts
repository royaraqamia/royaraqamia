import { agentCapabilities } from '@/backend/services/tools/registry';
import { ASSISTANT_KEY_DEFAULT } from '@/shared/contracts/assistant-identity';
import { TEAM_DIVISIONS, type TeamDivision } from '@/shared/contracts/team';

import { isSpecialistRegistryName } from './specialist-app-registry';
import { WAVE_1_SPECIALISTS } from './specialist-catalogue-wave-1';
import { WAVE_2_SPECIALISTS, type SpecialistSource } from './specialist-catalogue-wave-2';
import { WAVE_3_SPECIALISTS } from './specialist-catalogue-wave-3';

export {
  ROSTER_SOURCE_NOTICE,
  ROSTER_SOURCE_REF,
  rosterSource,
  type SpecialistSource,
} from './specialist-catalogue-wave-2';

/**
 * The product's specialist catalogue (ADR-0232, #2010).
 *
 * The catalogue is code, not a table: a thread stores only `specialist_key`
 * and resolves the name, the pinned body and the declared scope here. No
 * database read and no file walk at request time, so the words that reach the
 * model are reviewed in a pull request and gated by the contract test beside
 * this module.
 *
 * A retired key stays in this module with `retired: true`, so an old thread
 * still resolves and answers; the picker hides it through `pickerSpecialists`.
 * A key with no entry at all — a rolled-back deploy — degrades to the general
 * assistant and leaves one line in the thread (ADR-0232 decision 7).
 *
 * The waves that author the bodies (#2017, #2015, #2018) extend `SPECIALISTS`;
 * they do not add a second resolver.
 */

/** Whether a turn of this type declares tools, or only advises. */
export type SpecialistScope = 'acts' | 'advises';

export interface Specialist {
  /** Kebab-case, stable forever, never reused; the thread stores it. */
  key: string;
  /** One of the roster's 18 divisions, for the hub's grouping. */
  division: TeamDivision;
  /** The name the card, the row and the thread draw. */
  nameAr: string;
  /** One line: what this specialist is for. */
  roleAr: string;
  /** The deterministic fallback face, 1-12 (ADR-0228). */
  markVariant: number;
  /** Authored Arabic: the pinned role and its own scope line. */
  body: string;
  /** `acts` declares tools; `advises` declares none and never claims an action. */
  scope: SpecialistScope;
  /** Registry capability ids (ADR-0183) this entry may declare. */
  tools: readonly string[];
  /** The coverage owners, for grouping and search. */
  products: readonly string[];
  /** Capability ids whose connected app a tool needs. */
  requiredApps: readonly string[];
  /**
   * A wave-3 entry's mirrored registry name (#2018). The card names the app,
   * and the turn declares that app's tools only after the member connects it.
   */
  requires?: { app: string };
  /** Up to four opening questions, Arabic, drawn on the thread's first screen. */
  suggestedAsks: readonly string[];
  /** The eval cases that gate this body and its persona. */
  evalSlice: readonly string[];
  /**
   * A Latin search alias, for a member who types a roster name instead of an
   * Arabic one. The hub matches it alongside `nameAr` (#2015).
   */
  aliasLatin?: string;
  /** Provenance of a body derived from the vendored MIT roster (#2015). */
  source?: SpecialistSource;
  /** The picker hides it; every existing thread keeps answering with it. */
  retired: boolean;
  /**
   * An `acts` entry may declare the coding plane without listing every coding
   * tool id, because the plane is a capability (ADR-0219, ADR-0232 decision 6).
   */
  coding?: boolean;
}

/** The ceiling a pinned body may spend, in characters (ADR-0232). */
export const SPECIALIST_BODY_CHARS_MAX = 4_000;

/** The most opening questions the first screen draws (spec/team.md). */
export const SPECIALIST_SUGGESTED_ASKS_MAX = 4;

/** The mark variants the roster's deterministic faces cover (ADR-0228). */
export const SPECIALIST_MARK_VARIANTS_MIN = 1;
export const SPECIALIST_MARK_VARIANTS_MAX = 12;

/** The coding tools an `acts` entry declares when it names the plane. */
export const SPECIALIST_CODING_TOOLS: readonly string[] = [
  'assistant.start_coding_task',
  'assistant.coding_task_status',
  'assistant.coding_task_diff',
  'assistant.approve_coding_step',
  'assistant.reject_coding_step',
];

/**
 * The four names in the waves' "products / plane" column that are not product
 * owners. `web`, `visual` and `coding` resolve to registry capabilities;
 * `files` is the member's attachment plane — the turn already reads an attached
 * document, and Notes is where a saved counterpart lives — so it resolves to
 * the note reads and writes rather than to a tool id that does not exist.
 */
export const SPECIALIST_PLANES = ['files', 'web', 'visual', 'coding'] as const;

export type SpecialistPlane = (typeof SPECIALIST_PLANES)[number];

export const SPECIALIST_PLANE_CAPABILITIES: Record<SpecialistPlane, readonly string[]> = {
  files: ['notes.list_notes', 'notes.get_note', 'notes.create_note', 'notes.update_note'],
  web: ['assistant.search_web', 'assistant.read_url'],
  visual: ['assistant.render_visual'],
  coding: SPECIALIST_CODING_TOOLS,
};

/** The registry shape the product-name resolver needs. */
interface CapabilityRef {
  id: string;
  owner: string;
}

/**
 * Resolve a named product or plane to the capability ids that back it. The
 * catalogue writes `notes`, not `notes.create_note`; the registry is the only
 * place that decides which ids that name covers (ADR-0183).
 */
export function specialistProductCapabilityIds(
  product: string,
  capabilities: readonly CapabilityRef[] = agentCapabilities()
): readonly string[] {
  if ((SPECIALIST_PLANES as readonly string[]).includes(product)) {
    return SPECIALIST_PLANE_CAPABILITIES[product as SpecialistPlane].filter((id) =>
      capabilities.some((capability) => capability.id === id)
    );
  }
  return capabilities.filter((capability) => capability.owner === product).map((c) => c.id);
}

/**
 * The one line a thread whose key has no entry says before the general
 * assistant answers (ADR-0232 decision 7). It is the server's own line, never
 * the model's: a rolled-back deploy must not be narrated as a guess.
 */
export const UNKNOWN_SPECIALIST_LINE = 'تعذّر العثور على هذا المختص، فأجاب المساعد العام.';

/**
 * The authored catalogue. Wave 1 is the first forty bodies (#2017); later
 * waves append their own reviewed entries here. `SPECIALISTS` is the only list
 * a wave extends — no second resolver and no table.
 */
export const SPECIALISTS: readonly Specialist[] = [
  ...WAVE_1_SPECIALISTS,
  ...WAVE_2_SPECIALISTS,
  ...WAVE_3_SPECIALISTS,
];

/** One entry by key, retired included; `null` is not in the catalogue. */
export function specialistByKey(key: string): Specialist | null {
  return SPECIALISTS.find((entry) => entry.key === key) ?? null;
}

/** The roster the picker draws: a retired entry answers an old thread, not a new one. */
export function pickerSpecialists(
  entries: readonly Specialist[] = SPECIALISTS
): readonly Specialist[] {
  return entries.filter((entry) => !entry.retired);
}

/**
 * The system block a specialist thread pins on every turn. The body is the
 * role and its scope line; the header names the entry so the model can tell
 * the pinned role apart from the standing prompt above it.
 */
export function specialistPromptBlock(
  entry: Pick<Specialist, 'nameAr' | 'scope' | 'body'>
): string {
  const scope = entry.scope === 'acts' ? 'تنفيذ الأدوات الممنوحة' : 'مشورة فقط';
  return [`[دور المختص — ${entry.nameAr}]`, `النطاق: ${scope}`, entry.body].join('\n');
}

/**
 * The agent tool names an entry may declare, mapped from registry capability
 * ids. An `advises` entry answers with none; a coding entry also declares the
 * coding plane, whose ids it need not list one by one.
 */
export function specialistToolAgentNames(entry: Specialist): ReadonlySet<string> {
  if (entry.scope === 'advises') return new Set();

  const byId = new Map(
    agentCapabilities().map((capability) => [capability.id, capability.agentName])
  );
  const names = new Set<string>();
  for (const id of [...entry.tools, ...(entry.coding ? SPECIALIST_CODING_TOOLS : [])]) {
    const name = byId.get(id);
    if (name) names.add(name);
  }
  return names;
}

/** One failed invariant, named by the entry rather than by an index. */
export interface SpecialistProblem {
  key: string;
  problem: string;
}

const KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The contract the catalogue must hold before its words reach the model
 * (ADR-0232 decision 8). The test beside this module runs it over
 * `SPECIALISTS`, and the same function is what a wave's fixture is checked
 * against.
 */
export function validateSpecialists(entries: readonly Specialist[]): SpecialistProblem[] {
  const problems: SpecialistProblem[] = [];
  const seen = new Set<string>();
  const registry = agentCapabilities();
  const known = new Set(registry.map((capability) => capability.id));
  const divisions = new Set<string>(TEAM_DIVISIONS);
  const pickerKeys = new Set(pickerSpecialists(entries).map((entry) => entry.key));

  for (const entry of entries) {
    const fail = (problem: string) => problems.push({ key: entry.key, problem });

    if (seen.has(entry.key)) fail('the key collides with an earlier entry');
    seen.add(entry.key);

    if (!KEY_PATTERN.test(entry.key)) fail('the key is not kebab-case');
    if (entry.key === ASSISTANT_KEY_DEFAULT) fail('the key is reserved for the general assistant');
    // `agent_turn_skills.skill_id` stores the pinned key (1..80 in the schema).
    if (entry.key.length < 1 || entry.key.length > 80) {
      fail('the key is outside 1..80 characters');
    }
    if (!divisions.has(entry.division))
      fail(`the division is not one of the hub's 18: ${entry.division}`);
    if (!entry.nameAr.trim()) fail('the name is empty');
    if (!entry.roleAr.trim()) fail('the role line is empty');

    if (
      !Number.isInteger(entry.markVariant) ||
      entry.markVariant < SPECIALIST_MARK_VARIANTS_MIN ||
      entry.markVariant > SPECIALIST_MARK_VARIANTS_MAX
    ) {
      fail('the mark variant is outside 1..12');
    }

    const unknownTools = entry.tools.filter((id) => !known.has(id));
    if (unknownTools.length > 0) {
      fail(`the tools name an id the registry does not have: ${unknownTools.join(', ')}`);
    }
    const unknownApps = entry.requiredApps.filter(
      (id) => !known.has(id) && !isSpecialistRegistryName(id)
    );
    if (unknownApps.length > 0) {
      fail(
        `a required app is neither a capability nor a mirrored registry name: ${unknownApps.join(', ')}`
      );
    }

    if (entry.requires) {
      if (!isSpecialistRegistryName(entry.requires.app)) {
        fail(`requires.app is not a mirrored registry name: ${entry.requires.app}`);
      }
      if (entry.requiredApps.length !== 1 || entry.requiredApps[0] !== entry.requires.app) {
        fail('requiredApps must be exactly the app the entry requires');
      }
    }

    // Products and planes are names, not tool ids: the registry decides what
    // each name covers, and an entry may only declare tools its own names cover.
    const unresolvable = entry.products.filter(
      (product) => specialistProductCapabilityIds(product, registry).length === 0
    );
    if (unresolvable.length > 0) {
      fail(`the products name no registry capability: ${unresolvable.join(', ')}`);
    }
    const covered = new Set([
      ...entry.products.flatMap((product) => specialistProductCapabilityIds(product, registry)),
      // `coding: true` is itself a plane declaration (ADR-0232 decision 6), so
      // an entry need not repeat the plane's name in `products` as well.
      ...(entry.coding ? SPECIALIST_CODING_TOOLS : []),
    ]);
    const declared = [...entry.tools, ...(entry.coding ? SPECIALIST_CODING_TOOLS : [])];
    const uncovered = declared.filter((id) => !covered.has(id));
    if (uncovered.length > 0) {
      fail(`the tools reach outside the declared products: ${uncovered.join(', ')}`);
    }

    // A platform-bound entry acts through the app the member connects: the
    // registry names its tools, so it need not list first-party tool ids.
    if (entry.scope === 'acts' && entry.tools.length === 0 && !entry.coding && !entry.requires) {
      fail('an acts entry declares no tool, coding plane or required app');
    }
    if (entry.scope === 'advises' && entry.tools.length > 0) {
      fail('an advises entry declares tools');
    }
    if (entry.scope === 'advises' && entry.requires) {
      fail('an advises entry cannot require an app to act');
    }

    if (!entry.body.trim()) fail('the body is empty');
    if (entry.body.length > SPECIALIST_BODY_CHARS_MAX) {
      fail(`the body is ${entry.body.length} characters, over ${SPECIALIST_BODY_CHARS_MAX}`);
    }

    if (entry.suggestedAsks.length > SPECIALIST_SUGGESTED_ASKS_MAX) {
      fail(`there are more than ${SPECIALIST_SUGGESTED_ASKS_MAX} suggested asks`);
    }
    if (entry.suggestedAsks.some((ask) => !ask.trim())) fail('a suggested ask is empty');

    if (entry.evalSlice.length === 0) fail('the entry names no eval slice');
    if (entry.evalSlice.some((name) => !name.trim())) fail('an eval slice name is empty');

    if (entry.aliasLatin !== undefined && !/^[a-z0-9]+(?: [a-z0-9]+)*$/.test(entry.aliasLatin)) {
      fail('the Latin alias is not lowercase words');
    }
    if (entry.source) {
      if (entry.source.id !== entry.key) fail('the source id is not the entry key');
      if (!entry.source.ref.trim() || !entry.source.file.trim() || !entry.source.license.trim()) {
        fail('the source attribution is incomplete');
      }
    }

    if (entry.retired && pickerKeys.has(entry.key)) {
      fail('a retired entry is still drawn by the picker');
    }
  }

  return problems;
}
