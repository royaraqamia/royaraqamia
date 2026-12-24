/** The chat contract's values, apart from its schemas. */

import { CHAT_VOICE_NOTE_BYTES_PER_SECOND } from '@/shared/contracts/chat-audio';
import { toLatinDigits } from '@/shared/contracts/text';
import type { ChatConversationKind, ChatPeer, ChatPresenceEvent } from './chat';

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

/**
 * The recorder's safety ceiling: ten minutes at 16 kHz mono is about 19.2 MB,
 * inside the 25 MB per-file maximum. The real bound is the member's per-file
 * allowance (`chatVoiceNoteMaxMs`), and a note over this ceiling is refused
 * without a provider call.
 */
export const CHAT_VOICE_NOTE_MAX_MS = 10 * 60 * 1_000;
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
 * held for ten minutes can be a few milliseconds longer than the exact bound.
 * The extra second is that tolerance; it is not an eleventh minute.
 */
export const CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES =
  CHAT_VOICE_NOTE_MAX_BYTES + CHAT_VOICE_NOTE_BYTES_PER_SECOND;

/**
 * A video the assistant reads is bounded the same way a document or audio is
 * (ADR-0307): one 25 MB upload, up to two minutes, three frames on the image
 * ceiling and one whole-read deadline inside the turn's own clock. The frames
 * and audio transcript are prompt parts for the one turn; the file stays the
 * member's attachment.
 */
export const CHAT_VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/ogg'] as const;
export const CHAT_VIDEO_MAX_BYTES = CHAT_ATTACHMENT_MAX_BYTES;
export const CHAT_VIDEO_MAX_MS = 2 * 60 * 1_000;
export const CHAT_VIDEO_FRAMES_MAX = 3;
export const CHAT_VIDEO_FRAME_MAX_PX = CHAT_IMAGE_LONGEST_SIDE_PX;
export const CHAT_VIDEO_FRAME_MAX_BYTES = CHAT_IMAGE_MAX_BYTES;
/** A two-minute 16 kHz mono WAV is about 3.8 MB, the audio extraction bound. */
export const CHAT_VIDEO_AUDIO_MAX_BYTES =
  44 + (CHAT_VIDEO_MAX_MS / 1_000) * CHAT_VOICE_NOTE_BYTES_PER_SECOND;
/** Whole-read wall clock, before the turn's own deadline is applied too. */
export const CHAT_VIDEO_READ_TIMEOUT_MS = 20_000;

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
export function chatAttachmentIsVoiceNote(mimeType: string, fileName?: string): boolean {
  const mime = mimeType.trim().toLowerCase().split(';')[0] ?? '';
  if (mime === CHAT_VOICE_NOTE_MIME || mime === 'audio/x-wav' || mime === 'audio/wave') {
    return true;
  }
  if (!fileName || !chatAttachmentIsAudio(mime)) return false;
  const leaf = fileName.trim().toLowerCase().split(/[\\/]/).pop() ?? '';
  // Telegram stores voice notes as OGG/Opus under a generic `voice.*` name;
  // the container is not a WAV, but the bubble still belongs to the voice
  // player rather than to a named audio file.
  return /^voice(?:-note(?:-\d{4}-\d{2}-\d{2}-\d{6})?)?\.(?:ogg|oga|opus|webm|m4a|mp3|aac|wav)$/.test(
    leaf
  );
}

/**
 * A video attachment, whichever container the client reported. The turn only
 * opens the containers the file viewer already draws (`CHAT_VIDEO_MIME_TYPES`);
 * everything else reaches the same unreadable-file refusal (ADR-0307).
 */
export function chatAttachmentIsVideo(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
  return mime.startsWith('video/');
}

export function chatAttachmentIsSupportedVideo(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
  return (CHAT_VIDEO_MIME_TYPES as readonly string[]).includes(mime);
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
 * the recorder hands-free can hold it for the contract's own ceiling
 * (`CHAT_VOICE_NOTE_MAX_MS`), or the allowance's lower bound.
 */
export const CHAT_RECORDING_HEARTBEAT_MS = 4_000;

export const CHAT_RECORDING_TIMEOUT_MS = 6_000;

/**
 * Mirrors the guard on `chat_messages`: after this, an edit is refused (ADR-0113).
 * The native client and the SQL guard are checked against this value in
 * `scripts/__tests__/chat-edit-window-migration.test.ts`.
 */
export const CHAT_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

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

/**
 * The newest-page size of a thread read. A live delta that fills a whole page
 * means the client cannot know what it missed, so it reads the page instead
 * (#2262) — the same bound the server pages by.
 */
export const CHAT_MESSAGE_PAGE_SIZE = 30;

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
 * The pictures among a turn's files — the ones the model sees as image parts.
 * Both the contract and the composer count them the same way (ADR-0139).
 */
export function chatTurnImages(attachments: { mimeType: string }[] | undefined): number {
  return (attachments ?? []).filter((attachment) =>
    chatAttachmentIsInlineImage(attachment.mimeType)
  ).length;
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
