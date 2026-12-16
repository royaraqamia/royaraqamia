import { z } from 'zod';

import {
  CHAT_AUDIO_PEAKS_MAX,
  CHAT_VOICE_NOTE_BYTES_PER_SECOND,
} from '@/shared/contracts/chat-audio';
import type { PlanId } from '@/shared/contracts/plans.constants';
import { ChatAgentActionSchema, type ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import { ChatMessageSourceSchema, type WebSource } from '@/shared/contracts/web-search';
import { VisualSpecSchema, type VisualSpec } from '@/shared/contracts/visual';
import { ChatMediaSchema, type ChatMedia } from '@/shared/contracts/chat-media';
import { ScreenContextInputSchema } from '@/shared/contracts/screen-context-schema';
import { IMAGE_SIDE_MAX } from '@/shared/image-limits';
import type { CodingTaskMeter } from '@/shared/contracts/coding-agent';
import type { MemberGender } from '@/shared/contracts/users';
import { toLatinDigits } from '@/shared/contracts/text';

// Re-exported so `scripts/generate-contracts.mjs` loads them from this module:
// the message page and the proposal row are one generated file (ADR-0098).
export {
  ChatAgentActionResponseSchema,
  ChatAgentActionSchema,
} from '@/shared/contracts/chat-agent-actions';

/** A message body's ceiling. Long enough for a real answer, still one row. */
export const CHAT_BODY_MAX = 4_000;

/**
 * What the assistant is sent, and what it answers. The context the server
 * assembles — identity, screen, recall, the specialist shortlist, the rolling
 * summary and the last twenty messages — is trimmed to roughly six thousand
 * tokens together (#1455), because the standing system prompt is sent apart from
 * it and the provider's own limit is the hard ceiling (#817). The window is the
 * remainder after the injected layers are paid for; it is not the whole budget.
 */
export const CHAT_AGENT_HISTORY_MAX = 20;
export const CHAT_AGENT_TOKEN_BUDGET = 6_000;
/** A turn ends inside the platform's 60-second function ceiling. */
export const CHAT_AGENT_TURN_TIMEOUT_MS = 55_000;
/**
 * How many times a turn may call tools before it answers with what it has. A
 * model that loops is bounded rather than allowed to spend the allowance on
 * itself (#818).
 */
export const CHAT_AGENT_MAX_ROUNDS = 3;
/**
 * Pictures in one turn. A picture is a prompt the model reads again on every
 * round, and it rides inside the request body as base64, so the page bounds it
 * before upload (ADR-0139): at most three, each 1600 px on its longest side and
 * under 4 MB. A screenshot and the two pages around it is the case this exists
 * for; a fourth is a second question.
 */
export const CHAT_AGENT_IMAGES_PER_TURN_MAX = 3;

/** A group's name, and the ceiling on its members (ADR-0113). */
export const CHAT_GROUP_TITLE_MAX = 80;
export const CHAT_GROUP_MEMBERS_MAX = 32;

/** Per file, and the whole of one member's attachment storage. */
export const CHAT_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
/**
 * The absolute ceiling a deployment may configure a member's storage to. The
 * effective numbers are settings on the server while the project runs on a Free
 * plan, and arrive with the thread (`ChatAttachmentQuota`), never from here.
 */
export const CHAT_ATTACHMENT_QUOTA_BYTES = 1024 * 1024 * 1024;

/**
 * The bucket a thread's files live in. Object paths are
 * `{conversationId}/{uuid}/file.{ext}`, so the conversation is the first folder
 * and the storage policy can read it (ADR-0113). The member's own name is never
 * in the key — a storage key is ASCII (#1241) — it is the attachment row's
 * `fileName`.
 */
export const CHAT_ATTACHMENTS_BUCKET = 'chat-attachments';

/** Attachments in one message: one bubble, five chips. */
export const CHAT_ATTACHMENTS_PER_MESSAGE_MAX = 5;

/**
 * What the page does to a picture before it uploads it (ADR-0139). A phone
 * photo is 8–12 MB and 4000 px wide; a screenshot a model can read needs
 * neither, and both are paid for twice — once in the bucket, once in the
 * request body.
 */
export const CHAT_IMAGE_LONGEST_SIDE_PX = 1_600;
export const CHAT_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

/**
 * A voice note's bounds, in one place because both composers draw the same
 * control and must agree about when a clip is a mis-tap and when it is too long
 * (ADR-0127). A hold shorter than a second is discarded.
 */
export const CHAT_VOICE_NOTE_MIN_MS = 1_000;
/** Remote app calls one assistant turn may make, across both app directions. */
export const CHAT_APP_CALLS_PER_TURN = 5;

/** One Mimo input is at most a minute, on both the client and the server. */
export const CHAT_VOICE_NOTE_MAX_MS = 60 * 1_000;
/**
 * The clip's sample rate and the bytes a recorded second costs live in
 * `chat-audio.ts`, away from the schemas, because the shell's chat player reads
 * the length estimate on every route (ADR-0254). Re-exported here so the
 * composer and the server keep one source.
 */
export {
  CHAT_VOICE_NOTE_BYTES_PER_SECOND,
  CHAT_VOICE_NOTE_SAMPLE_RATE,
} from '@/shared/contracts/chat-audio';
/** The server's duration check: a byte ceiling on the same 16 kHz WAV. */
export const CHAT_VOICE_NOTE_MAX_BYTES =
  44 + (CHAT_VOICE_NOTE_MAX_MS / 1_000) * CHAT_VOICE_NOTE_BYTES_PER_SECOND;
/**
 * What an upload may weigh: the same clip plus one second. The recorder stops on
 * a 100 ms tick and the encoder rounds the frame count up, so a note that was
 * held for sixty seconds can be a few milliseconds longer than the exact bound.
 * The extra second is that tolerance; it is not a second minute of speech.
 */
export const CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES =
  CHAT_VOICE_NOTE_MAX_BYTES + CHAT_VOICE_NOTE_BYTES_PER_SECOND;

/**
 * The longest note the member's allowance can carry, never past the contract's
 * ceiling.
 *
 * A configured per-file limit can be anything above zero
 * (`chat_attachment_file_bytes`), so the ceiling alone can produce a WAV the
 * same composer refuses. The recorder stops and sends at this bound instead, and
 * a second is held back for the header and the encoder's rounding.
 */
export function chatVoiceNoteMaxMs(fileBytes: number): number {
  if (!Number.isFinite(fileBytes) || fileBytes <= 0) return CHAT_VOICE_NOTE_MIN_MS;
  const seconds = Math.floor(Math.max(0, fileBytes - 44) / CHAT_VOICE_NOTE_BYTES_PER_SECOND);
  return Math.max(CHAT_VOICE_NOTE_MIN_MS, Math.min(CHAT_VOICE_NOTE_MAX_MS, (seconds - 1) * 1_000));
}
export const CHAT_VOICE_NOTE_MIME = 'audio/wav';

/** A recording, whichever container the browser reported. */
export function chatAttachmentIsAudio(mimeType: string): boolean {
  return mimeType.trim().toLowerCase().startsWith('audio/');
}

/**
 * The recorder's own container, in the spellings the browsers and the app use.
 * A voice note is this shape; an audio message (a music file, a forwarded
 * recording) is any other `audio/*` and is not held to the transcription window.
 * The preview and the server's length guard must agree on the list, so it lives
 * here rather than in either.
 */
export function chatAttachmentIsVoiceNote(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase().split(';')[0];
  return mime === CHAT_VOICE_NOTE_MIME || mime === 'audio/x-wav' || mime === 'audio/wave';
}

/**
 * A file the assistant can read as words. Binary formats (PDF, documents,
 * archives) are not read here: they are the turn's own work, and the extractor
 * either returns their text or a sentence saying why it could not (ADR-0127,
 * ADR-0140).
 */
export function chatAttachmentIsReadableText(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase();
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/x-yaml' ||
    mime === 'application/javascript'
  );
}

/**
 * The documents the assistant reads itself (#1037, ADR-0140): a model cannot
 * take any of them as it stands, and the page cannot read them either, so the
 * turn extracts their words and hands those over as text. The page still
 * uploads the file, and the thread keeps it.
 */
export const CHAT_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

export function chatAttachmentIsDocument(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase();
  return (CHAT_DOCUMENT_MIME_TYPES as readonly string[]).includes(mime);
}

/**
 * A PDF and nothing else. Its pages are its text or a picture of it, so a PDF
 * that reads as empty is the one document whose answer names the scan
 * (ADR-0140).
 */
export function chatAttachmentIsPdf(mimeType: string): boolean {
  return mimeType.trim().toLowerCase() === CHAT_DOCUMENT_MIME_TYPES[0];
}

/** A document a turn may carry. A second one is a second question (ADR-0140). */
export const CHAT_AGENT_DOCUMENTS_PER_TURN_MAX = 1;

/** The documents among a turn's files, counted the way the contract bounds them. */
export function chatTurnDocuments(attachments: { mimeType: string }[] | undefined): number {
  return (attachments ?? []).filter((attachment) => chatAttachmentIsDocument(attachment.mimeType))
    .length;
}

/**
 * Presence is a private Realtime topic **per conversation**, `presence:<thread id>`
 * (ADR-0167).
 *
 * Both members join the same topic, because Realtime authorises a channel join
 * against the `select` policy alone: a stream written into without being read is
 * not a shape the platform admits, which is what the per-member stream of
 * ADR-0165 assumed and why the indicator never reached a peer. The policy is
 * still the boundary — only an active member of an active direct thread may join
 * — and each event names its sender, so a member never draws their own state.
 */
export const CHAT_PRESENCE_TOPIC_PREFIX = 'presence:';

/** The one event the topic carries. It is meaningless seconds later. */
export const CHAT_PRESENCE_EVENTS = {
  presence: 'presence',
} as const;

/** What a member is doing, as the other side draws it. */
export type ChatPresenceState = 'typing' | 'recording';

/** The wire signal also carries the end of a state. */
export type ChatPresenceSignal = ChatPresenceState | 'stop';

/**
 * One member's presence in one conversation.
 *
 * `conversationId` is carried in the payload as well as the topic, because the
 * sender builds one payload shape for every subscription and because the reader
 * refuses an event for a thread it does not hold. The identity is cosmetic, as
 * it always was (ADR-0116): a client could claim another's, which is why the
 * reader also checks it against the counterpart it already knows.
 */
export interface ChatPresenceEvent {
  conversationId: string;
  userId: string;
  state: ChatPresenceSignal;
}

export function chatPresenceTopic(conversationId: string): string {
  return `${CHAT_PRESENCE_TOPIC_PREFIX}${conversationId}`;
}

/**
 * The reader accepts an event only when it is well formed and not the member's
 * own. Both clients run this, so neither can draw a state the other would not.
 */
export function chatPresenceEventOf(
  payload: Record<string, unknown>,
  selfId: string
): ChatPresenceEvent | null {
  const conversationId = payload.conversationId;
  const userId = payload.userId;
  const state = payload.state;
  if (typeof conversationId !== 'string' || !conversationId) return null;
  if (typeof userId !== 'string' || !userId || userId === selfId) return null;
  if (state !== 'typing' && state !== 'recording' && state !== 'stop') return null;
  return { conversationId, userId, state };
}

/** The first keystroke goes at once, then at most one event per window. */
export const CHAT_TYPING_THROTTLE_MS = 4_000;

/**
 * The reader clears the indicator this long after the last event, so a dropped
 * "stop" — a closed tab, a dead socket — cannot pin it on screen.
 */
export const CHAT_TYPING_TIMEOUT_MS = 5_000;

/**
 * A recording is a longer state than a keystroke, so it is re-announced while it
 * runs and expires after a window wider than the heartbeat. A member who locks
 * the recorder hands-free can hold it for a minute; the contract's own ceiling
 * is the bound (`CHAT_VOICE_NOTE_MAX_MS`).
 */
export const CHAT_RECORDING_HEARTBEAT_MS = 4_000;
export const CHAT_RECORDING_TIMEOUT_MS = 6_000;

/**
 * Mirrors the guard on `chat_messages`: after this, an edit is refused (ADR-0113).
 * The native client and the SQL guard are checked against this value in
 * `scripts/__tests__/chat-edit-window-migration.test.ts`.
 */
export const CHAT_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ChatConversationKind = 'direct' | 'group' | 'agent';
export type ChatConversationStatus = 'requested' | 'active' | 'declined' | 'archived';
export type ChatParticipantStatus = 'requested' | 'invited' | 'active' | 'declined' | 'left';
export type ChatSenderKind = 'user' | 'agent' | 'system';

/**
 * The public face of a member inside a thread. These are the same columns the
 * member directory exposes (`public/users`, verified handles only), hydrated
 * through the service role because `users` itself is not readable by the
 * caller's session.
 */
export interface ChatPeer {
  id: string;
  username: string;
  name: string | null;
  avatarUrl: string | null;
  verified: boolean;
  /** Last time this member was foregrounded (ADR 0212); null until first seen. */
  lastSeenAt?: string | null;
  /** The member's own wording choice; null until they set one. */
  gender?: MemberGender | null;
}

export interface ChatParticipant {
  userId: string;
  role: 'owner' | 'member';
  status: ChatParticipantStatus;
  lastReadAt: string | null;
  joinedAt: string | null;
  peer: ChatPeer | null;
}

/**
 * A point a member shared from the composer (ADR-0267): the coordinates their
 * device reported, how sure it was, and the place name the server resolved.
 *
 * The label is written on the server, never by the sender: it is the reverse
 * geocoder's answer, so a client cannot put words in the thread that look like
 * a map's own. A missing key or a failed lookup leaves it null and the card
 * names the coordinates instead — the message is never lost to a map outage.
 */
export const ChatLocationSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** The device's own radius, in metres; absent when the browser did not say. */
  accuracy: z.number().nonnegative().max(100_000).nullable().optional(),
  /** The reverse geocoder's sentence, in the member's language. */
  label: z.string().trim().min(1).max(200).nullable().optional(),
});

export type ChatLocation = z.infer<typeof ChatLocationSchema>;

/**
 * What a sender may claim about a point. The label is deliberately absent: the
 * server resolves it, and a strict object refuses a client that tries.
 */
export const ChatLocationInputSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().max(100_000).nullable().optional(),
});

export type ChatLocationInput = z.infer<typeof ChatLocationInputSchema>;

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  /**
   * A picture's real box, read from its header at upload (#2326), so the row can
   * reserve the true ratio before a byte arrives. Null — or absent, on an older
   * client's optimistic row — is a file with no known shape: the row grows when
   * the bytes land, which is what every row did before.
   */
  width?: number | null;
  height?: number | null;
  /**
   * The clip's shape, stored with the row: normalised bars, 0-100, so
   * a bubble draws its waveform before the file is fetched. Null on a file
   * stored before this, or one too long to decode at send time — the player
   * then decodes on the first play.
   */
  peaks?: number[] | null;
}

/**
 * What the composer shows before a refusal happens. The numbers are settings on
 * the server (Free-plan allowances: 10 MB per file, 50 MB a day, 100 MB per
 * member, 500 MB across the project), so both clients read them rather than
 * carrying them.
 */
export interface ChatAttachmentQuota {
  /** The largest single file right now. */
  fileBytes: number;
  /** Since Damascus midnight — the app's day, and the one the trigger resets on. */
  today: { usedBytes: number; limitBytes: number };
  /** The caller's stored bytes, and the wall the database enforces. */
  total: { usedBytes: number; limitBytes: number };
  /** The project's own storage, so a member is not surprised by someone else's. */
  project: { usedBytes: number; limitBytes: number };
}

/**
 * An image is drawn; everything else is a file. SVG is an image by MIME and a
 * script by behaviour, so it is a file here — the same rule the `/community`
 * bucket applies to post images, one layer out (ADR-0113).
 */
export function chatAttachmentIsInlineImage(mimeType: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  return normalized.startsWith('image/') && normalized !== 'image/svg+xml';
}

/**
 * How many attachments one page may name in a batch URL read (#2302). The
 * controller refuses a longer list and the client never sends one, so the cap
 * is one number both sides read.
 */
export const CHAT_ATTACHMENT_BATCH_LIMIT = 24;

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderKind: ChatSenderKind;
  body: string | null;
  replyToId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  /**
   * The writer's own id for the line, minted before it was sent (#1033). A
   * message queued offline keeps it across retries, so the row that comes back
   * names the bubble the device already painted; null for a line the server
   * wrote itself (the assistant's, a system line) and for everything older than
   * the column.
   */
  clientId?: string | null;
  attachments: ChatAttachment[];
  /**
   * What نور read on the web before answering (ADR-0206). Only the assistant's
   * own rows carry it; the card under the reply is the same array, so a reload
   * shows the sources the answer was written from.
   */
  sources?: WebSource[] | null;
  /**
   * A drawing the assistant wrote in code (ADR-0215). The page rasterizes it;
   * the stored spec is what makes a thread reopen with the same picture. A page
   * read no longer carries it (#2324): it is fetched when the row draws it, and
   * a live turn still receives it inline.
   */
  visual?: VisualSpec | null;
  /**
   * Whether this row carries a drawing that is fetched on demand (#2324). The
   * page reads no `visual_svg` with a thread, so this is the marker the row
   * uses to ask for its own.
   */
  hasVisual?: boolean;
  /**
   * The drawing's intrinsic box, so a row can reserve its space before the SVG
   * arrives and the thread does not move when it lands (#2324).
   */
  visualSize?: { width: number; height: number } | null;
  /**
   * Media the member paid for through a connected app (ADR-0216). The bytes are
   * ours, the URL is a same-origin route, and a reload draws the same file.
   */
  media?: ChatMedia | null;
  /**
   * A point the sender shared (ADR-0267). The card's map is drawn by our own
   * route, so the provider's key stays on the server and a deleted line takes
   * its map with it.
   */
  location?: ChatLocation | null;
  /**
   * The quoted line, one level deep: a reply to a reply quotes the message it
   * names, never a chain, so the thread cannot render an unbounded nest.
   */
  replyTo: ChatMessage | null;
}

/**
 * The pre-chat screen: the member a handle names, and the thread that already
 * exists with them (`null` when this pair has never talked).
 */
export interface ChatPreview {
  peer: ChatPeer;
  conversationId: string | null;
}

/**
 * One row of the Chats tab. `title` is the sentence the list draws — a group's
 * name, the counterpart's name, or the assistant's — resolved on the server so
 * the site and the app never word it differently (ADR-0098).
 */
export interface ChatConversationSummary {
  id: string;
  kind: ChatConversationKind;
  status: ChatConversationStatus;
  title: string;
  /**
   * The catalogue key of a specialist thread; null is the general assistant.
   * Optional because a row cached before the fleet existed has no field; the
   * list read always sends it (#2008).
   */
  specialistKey?: string | null;
  /**
   * The catalogue name the specialist's mark is drawn from (#2013). The row's
   * label stays `title` — the service numbers a member's second dentist thread —
   * but the mark's glyph is the shared catalogue name, not a value retyped on
   * either client. Null when the key has no catalogue entry (a retired entry
   * rolled back with its deploy), which falls back to the assistant's own mark.
   */
  specialistName?: string | null;
  /**
   * The catalogue's deterministic face, 1-12 (ADR-0232 decision 5). Null draws
   * the assistant's orb, so an unknown key degrades instead of borrowing a
   * specialist's face.
   */
  specialistMarkVariant?: number | null;
  /** Whether this specialist acts or only advises; the row's badge (#2013). */
  specialistScope?: 'acts' | 'advises' | null;
  /**
   * The server's live turn phase for this thread (#2011): `waiting` while the
   * turn is queued, `running` while it is answered, absent or null when idle.
   * The row draws it when this device has no fresher live phase of its own.
   */
  turnPhase?: 'waiting' | 'running' | null;
  /** Null while the thread is live; set when it was put away (#2008). */
  archivedAt?: string | null;
  counterpart: ChatPeer | null;
  /** The caller's own membership: a request waiting for them, or accepted. */
  myStatus: ChatParticipantStatus;
  /**
   * The caller's own unsent draft for this thread, when the server holds one:
   * the list draws «مسودَّة:» in place of the last line, even while the thread
   * is unread. A files-only draft carries no words, so `attachmentMimeTypes`
   * is what the row names it by; it is optional because the single-thread read
   * does not project the draft at all.
   */
  myDraft?: { body: string; attachmentMimeTypes?: string[] | null } | null;
  lastMessage: {
    body: string | null;
    senderKind: ChatSenderKind;
    createdAt: string;
    hasAttachments: boolean;
    /**
     * The last message's attachments' MIME types. The list names the kind from
     * these instead of the generic «مرفق»; optional so a row cached before the
     * field existed still decodes and falls back to `hasAttachments`.
     */
    attachmentMimeTypes?: string[] | null;
    /** True when the last line is a shared point, which draws a pin and «موقع». */
    hasLocation?: boolean;
    /** True when the last line is the assistant's own drawing, not a file. */
    hasVisual?: boolean;
  } | null;
  unreadCount: number;
  /**
   * Proposals waiting for this member in the thread, from the server's own rows
   * (ADR-0173). The list draws "needs you" from this rather than from a turn the
   * browser happens to remember, so a reload does not forget a write that is
   * still waiting. Optional because a row cached before this field existed has
   * no count, and an absent count is zero.
   */
  openActions?: number;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface ChatThread extends ChatConversationSummary {
  participants: ChatParticipant[];
  /** The caller's own row: what the composer and the receipts read. */
  me: ChatParticipant | null;
  /** True when the caller is the one who blocked the counterpart. */
  blockedByMe: boolean;
  /** True when the caller may post: an active member of an active thread. */
  canWrite: boolean;
  /**
   * What the caller has already stored, against the 1 GB the database enforces.
   *
   * Optional on the wire since #2325: the site's header read asks without it
   * (`quota=0`) and reads the composer's meters on their own endpoint, because
   * only the composer needs them. The default answer still carries the field,
   * so the app — and any build already open in a browser — keeps decoding the
   * thread it always read; the default is what ships until the app switches to
   * the same lazy read.
   */
  attachmentQuota?: ChatAttachmentQuota;
}

/**
 * One page of the Chats tab. `nextCursor` is opaque to the surface: the server
 * encodes `(last_message_at, id)` after pinning the assistant row, so a page
 * step is one bounded read rather than the member's whole history (#1803).
 */
export interface ChatThreadPage {
  threads: ChatConversationSummary[];
  nextCursor: string | null;
}

export interface ChatMessagePage {
  messages: ChatMessage[];
  /** Opaque `created_at` cursor for the next page, or null at the start. */
  nextCursor: string | null;
  /** The assistant's proposals drawn under this page's lines (#818). */
  actions: ChatAgentAction[];
  /**
   * The header, when the caller asked for it in the same answer (#2264). A cold
   * thread open then costs one request; an older page or a live delta leaves it
   * out, because the header it would carry is already on screen.
   */
  thread?: ChatThread | null;
}

/**
 * The newest-page size of a thread read. A live delta that fills a whole page
 * means the client cannot know what it missed, so it reads the page instead
 * (#2262) — the same bound the server pages by.
 */
export const CHAT_MESSAGE_PAGE_SIZE = 30;

/**
 * The assistant's own meters, as the composer reads them. Both numbers reset at
 * Damascus midnight (`resetsAt`), and the project's is shared by every member
 * because the provider's free limits are per project (#817).
 */
export interface ChatAgentMeters {
  plan: PlanId;
  member: { used: number; cap: number };
  project: { used: number; limit: number };
  resetsAt: string;
}

/**
 * The day's remote-app calls, beside the turn's own count (#1226).
 *
 * `used` and `cap` are the `mcp.call` row of the catalogue, so the pricing page
 * and the composer quote one number (ADR-0093). `connected` is how many apps the
 * member holds: a member with none is not shown a meter for allowance they have
 * no way to spend.
 */
export interface ChatAgentAppMeter {
  used: number;
  cap: number;
  connected: number;
}

/** The assistant's allowance: the turn's meters, the app calls', and a task's. */
export interface ChatAgentAllowance extends ChatAgentMeters {
  apps: ChatAgentAppMeter;
  /** The month's coding tasks, drawn before one runs (#2016). */
  coding: CodingTaskMeter;
}

/**
 * The sentence an app call answers with once this turn's allowance is spent.
 *
 * It is shared rather than copied so the refusal a turn hands back and the line
 * the composer draws are the same words (#1226). The bound is five calls in one
 * turn, across inbound and outbound apps, so no clock is named.
 */
export const CHAT_APP_CALLS_SPENT =
  'انتهى حدّ استدعاءات التطبيقات في هذه الرسالة (5 استدعاءات). أجب بما لديك.';

/** The Damascus wall clock, the one place a daily reset is read as a time. */
const ALLOWANCE_RESET_FORMAT = new Intl.DateTimeFormat('ar-u-nu-latn', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Damascus',
});

/**
 * The sentence a spent day answers with, naming when the allowance returns.
 *
 * One wording, and the only one (#1456): the turn's refusal, the site's composer
 * and — through that refusal — the app all read this function, so a free day and
 * a paid day cannot be told apart by the sentence they end on. The reset instant
 * is the plan gate's own (`chat_agent_allowance.resets_at`), never a clock the
 * client reads.
 */
export function allowanceSpentSentence(resetsAt: string): string {
  const reset = new Date(resetsAt);
  const time = Number.isNaN(reset.getTime()) ? 'منتصف الليل' : ALLOWANCE_RESET_FORMAT.format(reset);
  return `وصلت إلى حد اليوم. يعود الحد بعد ${time}.`;
}

/**
 * The assistant's first screen: the member's own line, when there is one.
 *
 * The opening is a lead and nothing else since 2026-12-10: the questions the
 * registry used to project were withdrawn with it (ADR-0183's amendment).
 */
export interface AssistantOpening {
  /** Null when the member has no data to lead with; the mark and title remain. */
  lead: string | null;
}

/**
 * What the thread needs before it draws a composer: whether a provider key is
 * configured at all, and the allowance that bounds the turn. An environment
 * without a key renders the assistant as unavailable, never as a broken send.
 *
 * `opening` is present only on the read a first screen makes; the meter's own
 * refresh after a turn asks for the state alone, so it never re-reads the
 * member's products.
 */
export interface ChatAssistantState {
  available: boolean;
  allowance: ChatAgentAllowance;
  opening?: AssistantOpening;
}

/** One assistant turn: the question, and nothing else (no tools, no files). */
/**
 * The frames the turn's stream carries, one JSON object per SSE `data:` line.
 *
 * A tool call is a lifecycle, not two unrelated notices: `tool_start` names the
 * call before it runs, and `tool` closes it with the same `id` and whether it
 * succeeded (ADR-0173). The id is the model's own `call.id`, so a turn that
 * calls one tool twice — or runs two in parallel — cannot be confused for one.
 * `activity` is present tense (what the header says now); `label` is the gerund
 * the provenance line keeps afterwards.
 */
/**
 * A queued turn's position is a band, never an exact number: a runner may
 * claim it while the digit is being drawn (#2007, ADR-0172's slot).
 */
export type TurnWaitingBand = 'soon' | 'queued' | 'long';

export type ChatAgentEvent =
  | { type: 'delta'; text: string }
  /**
   * The turn's phase as the server asserts it: `waiting` when it is queued,
   * `running` when a worker holds it. The composer, thread and list draw the
   * conversation's projected phase on reload; this frame is what changes it
   * live in an open thread (ADR-0233 decision 6).
   */
  | (
      | { type: 'phase'; phase: 'waiting'; band: TurnWaitingBand }
      | { type: 'phase'; phase: 'running' }
    )
  /**
   * What the search read, before the answer is written (ADR-0206). The card
   * under the reply is drawn from this array, and the stored row carries the
   * same one, so a stream and a reload cannot disagree about the sources.
   */
  | { type: 'sources'; sources: WebSource[] }
  /** A sanitized SVG the page turns into a PNG (ADR-0215). */
  | { type: 'visual'; visual: VisualSpec }
  /**
   * Member-paid media a connected app produced (ADR-0216). The frame carries
   * only the stored descriptor; the bytes stay in our bucket.
   */
  | { type: 'media'; media: ChatMedia }
  | { type: 'tool_start'; id: string; name: string; activity: string }
  | { type: 'tool'; id: string; name: string; label: string; ok: boolean }
  /**
   * The question was written to the thread, before the answer starts. The
   * composer already drew its own copy of the line; this frame carries the
   * stored row, so the two are one bubble rather than a guess and a duplicate.
   */
  | { type: 'question'; message: ChatMessage }
  /** A write tool was proposed; the card is drawn from `action` (#818). */
  | { type: 'proposal'; message: ChatMessage; action: ChatAgentAction }
  | { type: 'done'; message: ChatMessage }
  | { type: 'error'; error: string };

/**
 * What the assistant is doing, as one line a header can draw (ADR-0173).
 *
 * The three live kinds are the turn's own phases; `proposal` outlives the stream
 * because a write waits for the member, so it is "blocked on you", not activity.
 * A phase is never stored: the turn is the only thing that can assert it.
 */
export type ChatAgentPhase =
  /** The turn is in the queue; ADR-0172's slot shows «في الانتظار...». */
  | { kind: 'waiting'; band: TurnWaitingBand }
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'tool'; label: string }
  | { kind: 'proposal' };

/** A direct thread starts as a request; acceptance happens in the list. */
export const StartDirectChatSchema = z.object({
  userId: z.string().uuid('معرِّف العضو غير صالح'),
  /**
   * Where the request came from, for the `chats.dm.started` denominator (#1860).
   * The profile is the web's only door now; `picker` stays in the vocabulary so
   * another client can still label a start made from a member search.
   */
  origin: z.enum(['profile', 'picker']).default('profile'),
});

export const CreateGroupChatSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'اسم المجموعة مطلوب')
    .max(CHAT_GROUP_TITLE_MAX, 'اسم المجموعة طويل جداً'),
  memberIds: z
    .array(z.string().uuid())
    .min(1, 'أضف عضواً واحداً على الأقل')
    .max(CHAT_GROUP_MEMBERS_MAX - 1, 'عدد الأعضاء يتجاوز الحد'),
});

export const ChatAttachmentInputSchema = z
  .object({
    storagePath: z.string().min(1).max(400),
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().min(1).max(120),
    byteSize: z
      .number()
      .int()
      .positive()
      .max(CHAT_ATTACHMENT_MAX_BYTES, 'حجم الملف يتجاوز 25 ميغابايت'),
    /**
     * The picture's box, read from its header where the bytes are (#2326). Two
     * sides or none: a row that reserved half a ratio would be a frame that lies.
     */
    width: z.number().int().positive().max(IMAGE_SIDE_MAX).optional(),
    height: z.number().int().positive().max(IMAGE_SIDE_MAX).optional(),
    /**
     * The sender's shape, when it could be decoded cheaply. Optional:
     * an older client sends none, and a long upload skips the decode.
     */
    peaks: z.array(z.number().int().min(0).max(100)).min(1).max(CHAT_AUDIO_PEAKS_MAX).optional(),
  })
  .superRefine((value, ctx) => {
    // A client can be bypassed; the recorder's one-minute clip is enforced here
    // as well as by the recorder, on the container the recorder writes. A
    // longer WAV is a voice note that outgrew the transcriber's input, not an
    // audio message; an MP3/M4A/OGG of any length stays an audio message.
    if (
      chatAttachmentIsVoiceNote(value.mimeType) &&
      value.byteSize > CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'الرسالة الصوتية تتجاوز 60 ثانية',
        path: ['byteSize'],
      });
    }
    if ((value.width === undefined) !== (value.height === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'أبعاد الصورة غير مكتملة',
        path: ['width'],
      });
    }
  });

/**
 * The pictures among a turn's files — the ones the model sees as image parts.
 * Both the contract and the composer count them the same way (ADR-0139).
 */
export function chatTurnImages(attachments: { mimeType: string }[] | undefined): number {
  return (attachments ?? []).filter((attachment) =>
    chatAttachmentIsInlineImage(attachment.mimeType)
  ).length;
}

/**
 * A turn is text, files, or both. A voice note is transcribed before the model
 * sees it, an image reaches it as an image part, a text file as text, and a
 * document as the words its turn extracts — the recording and the file still
 * stay in the thread either way (ADR-0126, ADR-0127, ADR-0140). A file no model
 * can read is refused with a sentence, not guessed at.
 *
 * The picture bound is the one number a turn adds to a message's: three images,
 * because each is a part the model re-reads on every round (ADR-0139). The
 * document bound is one, because a document is read once into the prompt and
 * costs pages of tokens (ADR-0140).
 */
export const ChatAgentTurnSchema = z
  .object({
    body: z.string().trim().max(CHAT_BODY_MAX, 'السؤال طويل جداً').optional(),
    /**
     * The client-minted id of the question. A retried POST carries the same one,
     * so the thread holds one question bubble and one turn (ADR-0233 decision 1).
     */
    clientId: z.string().uuid('معرِّف الرسالة غير صالح').optional(),
    attachments: z
      .array(ChatAttachmentInputSchema)
      .max(CHAT_ATTACHMENTS_PER_MESSAGE_MAX, 'خمسة مرفقات في الرسالة الواحدة')
      .optional(),
    /** A shared point is an attachment too; the server turns it into context for the turn. */
    location: ChatLocationInputSchema.optional(),
    /**
     * The page the member is asking from (ADR-0181). It rides with the question
     * rather than a tool call, so the model does not spend a round discovering
     * where it is. The POST puts it on the turn row as a mailbox for its runner;
     * only the first claim reads it and the row clears it when the turn ends
     * (ADR-0181, decision 5). It is never logged or sent back to the thread.
     *
     * A tab that has no eyes sends no field; one on a screen it may not show
     * sends `{ blind: true }`, which is how the turn tells "opted out" from
     * "this client is older than the eyes".
     */
    screen: ScreenContextInputSchema.optional(),
  })
  .refine(
    (value) =>
      Boolean(value.body) || (value.attachments?.length ?? 0) > 0 || Boolean(value.location),
    {
      message: 'اكتب سؤالك أو أرسل ملفاً',
    }
  )
  .refine((value) => chatTurnImages(value.attachments) <= CHAT_AGENT_IMAGES_PER_TURN_MAX, {
    message: 'ثلاث صور في السؤال الواحد',
  })
  .refine((value) => chatTurnDocuments(value.attachments) <= CHAT_AGENT_DOCUMENTS_PER_TURN_MAX, {
    message: 'مستند واحد في السؤال الواحد',
  });

export type ChatAgentTurnInput = z.infer<typeof ChatAgentTurnSchema>;

/**
 * A message is its text or its attachments — never neither. The body is
 * normalised here, so a Persian or Arabic-Indic digit typed on a phone is
 * stored as the ASCII one every surface renders (ADR-0054).
 */
export const ChatMessageSendSchema = z
  .object({
    body: z.string().max(CHAT_BODY_MAX, 'الرسالة طويلة جداً').optional(),
    replyToId: z.string().uuid().optional().nullable(),
    /**
     * The line's identity, minted by the writer before the first attempt
     * (#1033). A replay after a reconnect carries the same value, and the
     * server answers the row that attempt already wrote instead of adding a
     * second one; absent is a client that sends only while online.
     */
    clientId: z.string().uuid('معرّف الرسالة غير صالح').optional(),
    attachments: z
      .array(ChatAttachmentInputSchema)
      .max(CHAT_ATTACHMENTS_PER_MESSAGE_MAX, 'خمسة مرفقات في الرسالة الواحدة')
      .optional(),
    /** A shared point; the label is the server's to write (ADR-0267). */
    location: ChatLocationInputSchema.optional(),
  })
  .refine(
    (value) =>
      Boolean(value.body?.trim()) ||
      (value.attachments?.length ?? 0) > 0 ||
      Boolean(value.location),
    {
      message: 'اكتب رسالة أو أرفق ملفاً',
    }
  );

export const ChatMessageEditSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'لا يمكن إرسال رسالة فارغة')
    .max(CHAT_BODY_MAX, 'الرسالة طويلة جداً'),
});

export const ChatAddParticipantsSchema = z.object({
  memberIds: z
    .array(z.string().uuid())
    .min(1, 'أضف عضواً واحداً على الأقل')
    .max(CHAT_GROUP_MEMBERS_MAX, 'عدد الأعضاء يتجاوز الحد'),
});

export const ChatReportSchema = z.object({
  reason: z.string().trim().min(1, 'اذكر سبب الإبلاغ').max(500, 'السبب طويل جداً'),
  reportedUserId: z.string().uuid().optional().nullable(),
});

export const ChatReadSchema = z.object({
  /** The newest message the reader has seen; defaults to now on the server. */
  at: z.string().datetime().optional(),
});

export type StartDirectChatInput = z.infer<typeof StartDirectChatSchema>;
export type CreateGroupChatInput = z.infer<typeof CreateGroupChatSchema>;
export type ChatAttachmentInput = z.infer<typeof ChatAttachmentInputSchema>;
export type ChatMessageSendInput = z.infer<typeof ChatMessageSendSchema>;
export type ChatMessageEditInput = z.infer<typeof ChatMessageEditSchema>;
export type ChatAddParticipantsInput = z.infer<typeof ChatAddParticipantsSchema>;
export type ChatReportInput = z.infer<typeof ChatReportSchema>;
export type ChatReadInput = z.infer<typeof ChatReadSchema>;

/**
 * The response bodies, as Zod schemas (#819).
 *
 * The shapes above are what the site's own components read, and a TypeScript
 * interface is not something the app can decode. A port therefore needs the same
 * body written as a schema: it is the source `npm run contracts:generate` turns
 * into the Kotlin the app reads, so the two clients cannot word a thread
 * differently (ADR-0098, ADR-0103).
 *
 * Two fields of the interfaces are deliberately absent here, and neither is a
 * narrower read of the route:
 *
 * - `replyTo` is a quote of another message, so the schema would be recursive
 *   for a feature neither client can compose yet (no reply control exists).
 *
 * `actions` joined with the assistant's sheet (#1182): the app draws the same
 * proposals the page draws, so the rows are part of the page's own body rather
 * than a narrower read of it.
 */
export const ChatPeerSchema = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  verified: z.boolean(),
  lastSeenAt: z.string().nullable().optional(),
});

export const ChatParticipantSchema = z.object({
  userId: z.string(),
  role: z.enum(['owner', 'member']),
  status: z.enum(['requested', 'invited', 'active', 'declined', 'left']),
  lastReadAt: z.string().nullable(),
  joinedAt: z.string().nullable(),
  peer: ChatPeerSchema.nullable(),
});

export const ChatAttachmentSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  byteSize: z.number(),
});

export const ChatAttachmentQuotaSchema = z.object({
  fileBytes: z.number(),
  today: z.object({ usedBytes: z.number(), limitBytes: z.number() }),
  total: z.object({ usedBytes: z.number(), limitBytes: z.number() }),
  project: z.object({ usedBytes: z.number(), limitBytes: z.number() }),
});

export const ChatMessageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  senderId: z.string().nullable(),
  senderKind: z.enum(['user', 'agent', 'system']),
  body: z.string().nullable(),
  replyToId: z.string().nullable(),
  editedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  clientId: z.string().nullable().optional(),
  attachments: z.array(ChatAttachmentSchema),
  sources: z.array(ChatMessageSourceSchema).nullable().optional(),
  visual: VisualSpecSchema.nullable().optional(),
  hasVisual: z.boolean().optional(),
  visualSize: z
    .object({ width: z.number().positive(), height: z.number().positive() })
    .nullable()
    .optional(),
  media: ChatMediaSchema.nullable().optional(),
  location: ChatLocationSchema.nullable().optional(),
});

export const ChatConversationSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(['direct', 'group', 'agent']),
  status: z.enum(['requested', 'active', 'declined', 'archived']),
  title: z.string(),
  specialistKey: z.string().nullable().optional(),
  specialistName: z.string().nullable().optional(),
  specialistMarkVariant: z.number().int().min(1).max(12).nullable().optional(),
  specialistScope: z.enum(['acts', 'advises']).nullable().optional(),
  turnPhase: z.enum(['waiting', 'running']).nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  counterpart: ChatPeerSchema.nullable(),
  myStatus: z.enum(['requested', 'invited', 'active', 'declined', 'left']),
  myDraft: z
    .object({
      body: z.string(),
      attachmentMimeTypes: z.array(z.string()).nullable().optional(),
    })
    .nullable()
    .optional(),
  lastMessage: z
    .object({
      body: z.string().nullable(),
      senderKind: z.enum(['user', 'agent', 'system']),
      createdAt: z.string(),
      hasAttachments: z.boolean(),
      attachmentMimeTypes: z.array(z.string()).nullable().optional(),
      hasLocation: z.boolean().optional(),
      hasVisual: z.boolean().optional(),
    })
    .nullable(),
  unreadCount: z.number(),
  openActions: z.number().int().nonnegative().optional(),
  lastMessageAt: z.string().nullable(),
  createdAt: z.string(),
});

/**
 * One composer's unsent words and files, held on the server so the member can
 * continue on another device. A draft has no message row and no Outbox intent:
 * it is the member's own material, not a write waiting for the network. A file
 * is uploaded when it is picked, so `attachments` is what the other device
 * draws while the words are still being typed.
 *
 * An assistant first-message draft (`assistant:<key>`) has no conversation
 * until its first file is staged: the upload path names one, so the file mints
 * the hidden thread and the draft carries its id (#2420). The thread stays out
 * of both list reads and the cap until a visible message exists.
 */
export interface ChatDraft {
  body: string;
  attachments: ChatAttachmentInput[];
  /**
   * The thread the server holds for this draft: the scope's own thread for a
   * `chat:` draft, the hidden thread an assistant draft's first file minted
   * (#2420), or null for a words-only assistant draft. Optional on the wire for
   * a client that predates the field.
   */
  conversationId?: string | null;
  updatedAt: string;
}

/**
 * The two scopes a chat draft can hold: one thread, or the first message to an
 * assistant. The key is the client's own (`chat:<uuid>` / `assistant:<key>`) so
 * the same string is the device row and the server row.
 */
export const CHAT_DRAFT_SCOPE_PATTERN =
  /^(?:chat:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|assistant:[a-z0-9_-]{1,80})$/;

/** The conversation a `chat:` scope names; null for a new assistant chat. */
export function chatDraftConversationId(scope: string): string | null {
  return scope.startsWith('chat:') ? scope.slice(5) : null;
}

export const ChatDraftSchema = z.object({
  body: z.string().max(CHAT_BODY_MAX),
  /**
   * Optional on the wire: a draft row written before books of files existed has
   * none, and a client that predates this change decodes it as an empty list.
   */
  attachments: z.array(ChatAttachmentInputSchema).max(CHAT_ATTACHMENTS_PER_MESSAGE_MAX).optional(),
  /** The hidden thread an assistant draft's first file minted (#2420). */
  conversationId: z.string().uuid().nullable().optional(),
  updatedAt: z.string(),
});

/**
 * One half or the other, never neither. A body-only save keeps the files the
 * server holds; a files-only save keeps the words. `body: ''` is the caller
 * clearing the words, which is different from omitting the field.
 */
export const ChatDraftSaveSchema = z
  .object({
    scope: z.string().regex(CHAT_DRAFT_SCOPE_PATTERN, 'مسودة غير صالحة'),
    body: z.string().max(CHAT_BODY_MAX, 'المسودة طويلة جداً').optional(),
    attachments: z
      .array(ChatAttachmentInputSchema)
      .max(CHAT_ATTACHMENTS_PER_MESSAGE_MAX, 'خمسة مرفقات في الرسالة الواحدة')
      .optional(),
    /**
     * The hidden thread the first staged file minted (#2420). Only an assistant
     * scope may name one; a `chat:` scope's thread is its key, so a second id
     * there is a client error rather than a draft that points elsewhere.
     */
    conversationId: z.string().uuid('مسودة غير صالحة').optional(),
  })
  .refine((value) => value.body !== undefined || value.attachments !== undefined, {
    message: 'مسودة غير صالحة',
  })
  .refine((value) => value.conversationId === undefined || value.scope.startsWith('assistant:'), {
    message: 'مسودة غير صالحة',
  });

export const ChatDraftResponseSchema = z.object({
  success: z.boolean(),
  draft: ChatDraftSchema.nullable().optional(),
  error: z.string().optional(),
});

export type ChatDraftInput = z.infer<typeof ChatDraftSaveSchema>;

export const ChatThreadSchema = ChatConversationSummarySchema.extend({
  participants: z.array(ChatParticipantSchema),
  me: ChatParticipantSchema.nullable(),
  blockedByMe: z.boolean(),
  canWrite: z.boolean(),
  // The default header answer, which is what the app decodes (#2325). A site
  // read appends `quota=0` and drops the field, so the reader must not assume
  // it is there; the composer asks the quota route instead.
  attachmentQuota: ChatAttachmentQuotaSchema,
});

export const ChatMessagePageSchema = z.object({
  messages: z.array(ChatMessageSchema),
  nextCursor: z.string().nullable(),
  actions: z.array(ChatAgentActionSchema),
});

export const ChatAssistantAllowanceSchema = z.object({
  plan: z.string(),
  member: z.object({ used: z.number(), cap: z.number() }),
  project: z.object({ used: z.number(), limit: z.number() }),
  resetsAt: z.string(),
  // Optional on the wire so a stored snapshot written before the app meter
  // (#1226) still decodes on the app that ships after it; this build always
  // sends it.
  apps: z.object({ used: z.number(), cap: z.number(), connected: z.number() }).optional(),
  // The month's coding tasks (#2016). Optional for the same reason: a client
  // that predates the meter still decodes the allowance it always read.
  coding: z
    .object({
      used: z.number(),
      cap: z.number(),
      runnerMinutes: z.number(),
      connected: z.boolean(),
    })
    .optional(),
});

export const ChatAssistantStateSchema = z.object({
  available: z.boolean(),
  allowance: ChatAssistantAllowanceSchema,
});

/**
 * The envelopes. A route answers `{ success, …payload }` or `{ success: false,
 * error }`, and the app decodes that shape rather than a bare payload, because a
 * refusal's sentence is rendered rather than thrown (ADR-0031).
 */
export const ChatThreadsResponseSchema = z.object({
  success: z.boolean(),
  threads: z.array(ChatConversationSummarySchema).optional(),
  error: z.string().optional(),
});

export const ChatThreadResponseSchema = z.object({
  success: z.boolean(),
  thread: ChatThreadSchema.optional(),
  error: z.string().optional(),
});

export const ChatMessagePageResponseSchema = z.object({
  success: z.boolean(),
  messages: z.array(ChatMessageSchema).optional(),
  nextCursor: z.string().nullable().optional(),
  actions: z.array(ChatAgentActionSchema).optional(),
  error: z.string().optional(),
});

export const ChatMessageResponseSchema = z.object({
  success: z.boolean(),
  message: ChatMessageSchema.optional(),
  error: z.string().optional(),
});

export const ChatOkResponseSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
});

export const ChatStartResponseSchema = z.object({
  success: z.boolean(),
  conversationId: z.string().optional(),
  error: z.string().optional(),
});

/** One conversation's members, for the picker a new thread starts from. */
export const ChatMembersResponseSchema = z.object({
  success: z.boolean(),
  members: z.array(ChatPeerSchema).optional(),
  error: z.string().optional(),
});

/**
 * The members the caller has blocked (`GET /api/chats/blocks`).
 *
 * The site's view reads `blocked` from this body and the app decodes the same
 * one, so `/account/blocked` cannot list a different set on the two clients
 * (ADR-0098). The field is optional because a refusal is `{ success: false }`.
 */
export const ChatBlockedMembersResponseSchema = z.object({
  success: z.boolean(),
  blocked: z.array(ChatPeerSchema).optional(),
  error: z.string().optional(),
});

export const ChatAssistantStateResponseSchema = z.object({
  success: z.boolean(),
  available: z.boolean().optional(),
  allowance: ChatAssistantAllowanceSchema.optional(),
  error: z.string().optional(),
});

/** One attachment's short-lived signed URL, and whether it is drawn inline. */
export const ChatAttachmentUrlResponseSchema = z.object({
  success: z.boolean(),
  url: z.string().optional(),
  fileName: z.string().optional(),
  inline: z.boolean().optional(),
  error: z.string().optional(),
});

/** A body as stored: digits normalised, ends trimmed, hard-capped. */
export function normalizeChatBody(value: string): string {
  return toLatinDigits(value).trim().slice(0, CHAT_BODY_MAX);
}

/**
 * The line the list draws for a thread. One function so the tab, the thread
 * header and the app's copy cannot disagree about how a conversation is named.
 */
export function chatTitle(input: {
  kind: ChatConversationKind;
  title: string | null;
  counterpart: ChatPeer | null;
}): string {
  // A specialist thread's title is written by the service (ADR-0113's
  // amendment); only the general thread, which carries no title, is «نور».
  if (input.kind === 'agent') return input.title ?? 'نور';
  if (input.kind === 'group') return input.title ?? 'مجموعة';
  return input.counterpart?.name ?? input.counterpart?.username ?? 'محادثة';
}

/** Whether an edit is still inside the window the RLS policy allows. */
export function canEditChatMessage(createdAt: string, now: number = Date.now()): boolean {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && now - created <= CHAT_EDIT_WINDOW_MS;
}
