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
export interface TeamRequiredApp {
  /** The registry capability id the entry names; never a display label. */
  id: string;
  /** The app's public name, for the card's sentence. */
  name: string;
  /** Whether this member has connected it. */
  connected: boolean;
}

/** One hireable catalogue entry, as the hub draws it. */
export interface TeamSpecialist {
  key: string;
  division: TeamDivision;
  nameAr: string;
  roleAr: string;
  /** Latin alias the hub also searches, for a member typing a roster name. */
  aliasLatin?: string;
  markVariant: number;
  scope: TeamScope;
  requiredApps: TeamRequiredApp[];
  suggestedAsks: string[];
}

/** `GET /api/chats/specialists`: the roster and the live-thread cap. */
export interface TeamDirectory {
  specialists: TeamSpecialist[];
  /** The plan's live assistant-thread cap (20 Free / 200 Pro). */
  liveLimit: number;
}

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
