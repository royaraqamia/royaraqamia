import { z } from 'zod';

/**
 * The team hub's read shapes (ADR-0234, #2012).
 *
 * The hub is a document surface, so these cross the wire as plain JSON rather
 * than a generated Kotlin pair. The catalogue itself stays a code module; what
 * a member reads here is its public fields plus whether the apps an entry needs
 * are connected for *this* member, which is why the read is `no-store`.
 */

export type TeamScope = 'acts' | 'advises';

/**
 * The hub's eighteen divisions (ADR-0232 decision 1, the roster's own grouping).
 *
 * One list serves the catalogue's contract, the hub's Arabic labels and the
 * `TeamSpecialist` wire shape, so a wave cannot introduce a division the hub
 * would draw as a raw id (or an empty heading).
 */
export const TEAM_DIVISIONS = [
  'academic',
  'design',
  'engineering',
  'finance',
  'game-development',
  'gis',
  'healthcare',
  'marketing',
  'paid-media',
  'product',
  'project-management',
  'research',
  'sales',
  'security',
  'spatial-computing',
  'specialized',
  'support',
  'testing',
] as const;

export type TeamDivision = (typeof TEAM_DIVISIONS)[number];

/**
 * The required app that stands for the coding plane's GitHub connection
 * (#2016). It is not an MCP capability: the catalogue entry declares
 * `coding: true` and the directory resolves the member's installation here.
 */
export const TEAM_GITHUB_APP_ID = 'github';
export const TEAM_GITHUB_APP_NAME = 'GitHub';

/**
 * The one sentence a card and a refusal use when an app is missing (#2016).
 * The hub draws it, and the thread start refuses with the same words, so a
 * member never reads two explanations for one requirement.
 */
export function teamRequiresAppSentence(names: string): string {
  return `يتطلب ربط ${names}`;
}

/** One app a catalogue entry's tools need before it can act. */
export interface TeamCatalogueApp {
  /** The registry capability id the entry names; never a display label. */
  id: string;
  /** The app's public name, for the card's sentence. */
  name: string;
}

/** One hireable catalogue entry, as the build emits it. */
export interface TeamCatalogueEntry {
  key: string;
  division: TeamDivision;
  nameAr: string;
  roleAr: string;
  /** Latin alias the hub also searches, for a member typing a roster name. */
  aliasLatin?: string;
  markVariant: number;
  scope: TeamScope;
  requiredApps: TeamCatalogueApp[];
}

/**
 * `/catalogue.<hash>.json` — the roster's immutable half (#2328).
 *
 * The catalogue is code: identical for every member and changed only by a
 * deploy. It is emitted at build time to a content-hashed file, so the bytes
 * are cached forever and a deploy is the only invalidation. Nothing per-member
 * may enter this document — that is what makes it cacheable at all.
 */
export interface TeamCatalogueDocument {
  /** The first twelve hex characters of the document's own SHA-256. */
  version: string;
  specialists: TeamCatalogueEntry[];
}

/** `/catalogue.json` — the tiny pointer the browser must re-read. */
export interface TeamCatalogueManifest {
  version: string;
  /** The immutable path this version's document lives at. */
  path: string;
}

/** One app a catalogue entry needs, with this member's answer attached. */
export interface TeamRequiredApp extends TeamCatalogueApp {
  /** Whether this member has connected it. */
  connected: boolean;
}

/** One hireable catalogue entry, as the hub draws it. */
export interface TeamSpecialist extends Omit<TeamCatalogueEntry, 'requiredApps'> {
  requiredApps: TeamRequiredApp[];
}

/**
 * `GET /api/chats/specialists` — the member's half of the roster (#2328).
 *
 * The catalogue travels as a static document; this answer says which of its
 * apps are connected for this member. It carries no catalogue bytes, which is
 * why the read stays small however far the roster grows.
 */
export interface TeamConnections {
  /**
   * The marketplace registry names this member has connected, plus `github`
   * when their coding plane has an installation. These are the ids the
   * catalogue's `requiredApps` entries carry.
   */
  connectedApps: string[];
}

/** The live-thread cap the start route enforces, read where the button needs it. */
export type TeamLiveLimit = number;

/** `POST /api/chats/specialist-threads`: one thread under a catalogue key. */
export const StartSpecialistThreadSchema = z.object({
  specialistKey: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'مفتاح المختص غير صالح'),
});

export interface TeamThreadStart {
  success: boolean;
  conversationId?: string;
  error?: string;
}
