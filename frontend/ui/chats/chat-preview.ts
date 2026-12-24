import {
  chatAttachmentIsInlineImage,
  chatAttachmentIsVoiceNote,
} from '@/shared/contracts/chat-constants';
import type { ChatConversationSummary } from '@/shared/contracts/chat';

import { CHATS_LIST_COPY } from './chats-panel-copy';

/**
 * The line under a Chats row, in the words and the glyph the bubble would use
 * for the same message.
 *
 * A list row used to say only «مرفق» for every file and nothing at all for a
 * location or a drawing, because the row projected a yes/no attachment flag.
 * The read now carries the last message's MIME types, its point and its drawing
 * marker, so the row names what was sent the way the two big messengers do:
 * a type icon and one word, a count when one message holds several files, and
 * the caption when the member wrote one.
 */
export type ChatPreviewKind =
  'image' | 'video' | 'voice' | 'audio' | 'file' | 'mixed' | 'location' | 'drawing';

export interface ChatPreview {
  /** The glyph before the words; null for plain text and for «لا رسائل بعد». */
  kind: ChatPreviewKind | null;
  text: string;
  /** The words are the member's own unsent draft, drawn behind «مسودَّة:». */
  draft?: boolean;
}

/**
 * A message carries at most five files (`CHAT_ATTACHMENTS_PER_MESSAGE_MAX`), so
 * the drawable counts are 1, 2 and 3-5. The shared `arabicCount` also answers
 * 11-99 and the round hundreds, which no row can reach; the three forms keep
 * this module out of the route's shipped-weight budget.
 */
interface CountForms {
  one: string;
  two: string;
  few: string;
}

type CountKind = Exclude<ChatPreviewKind, 'location' | 'drawing'>;

function counted(count: number, forms: CountForms): string {
  if (count === 1) return forms.one;
  if (count === 2) return forms.two;
  return forms.few.replace('{count}', String(count));
}

const FORMS: Record<CountKind, CountForms> = {
  image: {
    one: CHATS_LIST_COPY.imageOne,
    two: CHATS_LIST_COPY.imageTwo,
    few: CHATS_LIST_COPY.imageFew,
  },
  video: {
    one: CHATS_LIST_COPY.videoOne,
    two: CHATS_LIST_COPY.videoTwo,
    few: CHATS_LIST_COPY.videoFew,
  },
  voice: {
    one: CHATS_LIST_COPY.voiceOne,
    two: CHATS_LIST_COPY.voiceTwo,
    few: CHATS_LIST_COPY.voiceFew,
  },
  audio: {
    one: CHATS_LIST_COPY.audioOne,
    two: CHATS_LIST_COPY.audioTwo,
    few: CHATS_LIST_COPY.audioFew,
  },
  file: {
    one: CHATS_LIST_COPY.fileOne,
    two: CHATS_LIST_COPY.fileTwo,
    few: CHATS_LIST_COPY.fileFew,
  },
  /** A message that mixed kinds: one word for the set, never a guessed kind. */
  mixed: {
    one: CHATS_LIST_COPY.mixedOne,
    two: CHATS_LIST_COPY.mixedTwo,
    few: CHATS_LIST_COPY.mixedFew,
  },
};

/** The same rule the bubble uses, so the list cannot name a file differently. */
function attachmentKind(mimeType: string): CountKind {
  const mime = mimeType.trim().toLowerCase();
  if (chatAttachmentIsInlineImage(mime)) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (chatAttachmentIsVoiceNote(mime)) return 'voice';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

function attachmentsPreview(mimeTypes: readonly string[]): ChatPreview {
  const kinds = mimeTypes.map(attachmentKind);
  const first = kinds[0]!;
  const kind = kinds.every((value) => value === first) ? first : 'mixed';
  return { kind, text: counted(mimeTypes.length, FORMS[kind]) };
}

/**
 * The last line's own words. The order is the one the bubble draws in: a
 * caption, then a shared point, then the files, then the assistant's drawing.
 */
export function lastLinePreview(line: ChatConversationSummary['lastMessage']): ChatPreview {
  if (!line) return { kind: null, text: CHATS_LIST_COPY.noMessages };

  const mimeTypes = line.attachmentMimeTypes ?? [];
  /** A recording's stored body is its automatic transcript, not a caption. */
  const hasAudio = mimeTypes.some((mimeType) => mimeType.trim().toLowerCase().startsWith('audio/'));
  const body = hasAudio ? undefined : line.body?.trim();
  if (body) return { kind: null, text: body };
  if (line.hasLocation) return { kind: 'location', text: CHATS_LIST_COPY.location };
  if (mimeTypes.length > 0) {
    return attachmentsPreview(mimeTypes);
  }
  // A row cached before the MIME list existed still has the old flag.
  if (line.hasAttachments) return { kind: 'file', text: CHATS_LIST_COPY.fileOne };
  if (line.hasVisual) return { kind: 'drawing', text: CHATS_LIST_COPY.drawing };
  return { kind: null, text: CHATS_LIST_COPY.noMessages };
}

/**
 * The member's own unsent draft, drawn before the last line. A draft is not a
 * message: the row says «مسودَّة:» and the sentence, and a live typing or
 * recording line still wins (the row checks it first).
 *
 * A draft can hold files without words (#2419): it is then named by its kinds
 * exactly as a sent line is, so a staged picture reads as a picture rather than
 * as an empty draft.
 */
export function draftPreview(draft: {
  body: string;
  attachmentMimeTypes?: string[] | null;
}): ChatPreview {
  const body = draft.body.trim();
  if (body) return { kind: null, text: body, draft: true };

  const mimeTypes = draft.attachmentMimeTypes ?? [];
  if (mimeTypes.length > 0) return { ...attachmentsPreview(mimeTypes), draft: true };

  return { kind: null, text: '', draft: true };
}
