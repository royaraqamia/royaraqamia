import {
  chatAttachmentIsInlineImage,
  chatAttachmentIsVoiceNote,
  type ChatConversationSummary,
} from '@/shared/contracts/chat';
import { arabicCount, type ArabicCountForms } from '@/shared/text/arabic-count';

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
}

/** The five counted forms, in the one place both lists read them. */
const IMAGE_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.imageOne,
  two: CHATS_LIST_COPY.imageTwo,
  few: CHATS_LIST_COPY.imageFew,
  many: CHATS_LIST_COPY.imageMany,
  other: CHATS_LIST_COPY.imageOther,
};

const VIDEO_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.videoOne,
  two: CHATS_LIST_COPY.videoTwo,
  few: CHATS_LIST_COPY.videoFew,
  many: CHATS_LIST_COPY.videoMany,
  other: CHATS_LIST_COPY.videoOther,
};

const VOICE_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.voiceOne,
  two: CHATS_LIST_COPY.voiceTwo,
  few: CHATS_LIST_COPY.voiceFew,
  many: CHATS_LIST_COPY.voiceMany,
  other: CHATS_LIST_COPY.voiceOther,
};

const AUDIO_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.audioOne,
  two: CHATS_LIST_COPY.audioTwo,
  few: CHATS_LIST_COPY.audioFew,
  many: CHATS_LIST_COPY.audioMany,
  other: CHATS_LIST_COPY.audioOther,
};

const FILE_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.fileOne,
  two: CHATS_LIST_COPY.fileTwo,
  few: CHATS_LIST_COPY.fileFew,
  many: CHATS_LIST_COPY.fileMany,
  other: CHATS_LIST_COPY.fileOther,
};

/** A message that mixed kinds: one word for the set, never a guessed kind. */
const MIXED_FORMS: ArabicCountForms = {
  one: CHATS_LIST_COPY.mixedOne,
  two: CHATS_LIST_COPY.mixedTwo,
  few: CHATS_LIST_COPY.mixedFew,
  many: CHATS_LIST_COPY.mixedMany,
  other: CHATS_LIST_COPY.mixedOther,
};

/** The same rule the bubble uses, so the list cannot name a file differently. */
function attachmentKind(mimeType: string): ChatPreviewKind {
  const mime = mimeType.trim().toLowerCase();
  if (chatAttachmentIsInlineImage(mime)) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (chatAttachmentIsVoiceNote(mime)) return 'voice';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

function formsFor(kind: ChatPreviewKind): ArabicCountForms {
  switch (kind) {
    case 'image':
      return IMAGE_FORMS;
    case 'video':
      return VIDEO_FORMS;
    case 'voice':
      return VOICE_FORMS;
    case 'audio':
      return AUDIO_FORMS;
    case 'file':
      return FILE_FORMS;
    default:
      return MIXED_FORMS;
  }
}

function attachmentsPreview(mimeTypes: readonly string[]): ChatPreview {
  if (mimeTypes.length === 0) {
    return { kind: 'file', text: arabicCount(1, FILE_FORMS) };
  }
  const kinds = mimeTypes.map(attachmentKind);
  const first = kinds[0]!;
  const same = kinds.every((kind) => kind === first);
  const kind = same ? first : 'mixed';
  return { kind, text: arabicCount(mimeTypes.length, formsFor(kind)) };
}

/**
 * The last line's own words. The order is the one the bubble draws in: a
 * caption, then a shared point, then the files, then the assistant's drawing.
 */
export function lastLinePreview(line: ChatConversationSummary['lastMessage']): ChatPreview {
  if (!line) return { kind: null, text: CHATS_LIST_COPY.noMessages };

  const body = line.body?.trim();
  if (body) return { kind: null, text: body };
  if (line.hasLocation) return { kind: 'location', text: CHATS_LIST_COPY.location };
  if (line.attachmentMimeTypes && line.attachmentMimeTypes.length > 0) {
    return attachmentsPreview(line.attachmentMimeTypes);
  }
  // A row cached before the MIME list existed still has the old flag.
  if (line.hasAttachments) return { kind: 'file', text: CHATS_LIST_COPY.fileOne };
  if (line.hasVisual) return { kind: 'drawing', text: CHATS_LIST_COPY.drawing };
  return { kind: null, text: CHATS_LIST_COPY.noMessages };
}
