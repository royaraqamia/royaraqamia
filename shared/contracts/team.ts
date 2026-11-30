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
  division: string;
  nameAr: string;
  roleAr: string;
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
