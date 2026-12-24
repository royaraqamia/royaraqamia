import { describe, expect, it } from 'vitest';

import { ChatLocationMapQuerySchema } from '@/shared/contracts/chat-location';
import {
  CHAT_EDIT_WINDOW_MS,
  CHAT_GROUP_MEMBERS_MAX,
  CHAT_VOICE_NOTE_MAX_MS,
  CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES,
  CHAT_VOICE_NOTE_SAMPLE_RATE,
  ChatAgentTurnSchema,
  parseChatAgentPhase,
  ChatAttachmentInputSchema,
  ChatMessageSendSchema,
  ChatReportSchema,
  CreateGroupChatSchema,
  canEditChatMessage,
  chatAttachmentIsInlineImage,
  chatAttachmentIsSupportedVideo,
  chatAttachmentIsVideo,
  chatAttachmentIsVoiceNote,
  chatTitle,
  chatVoiceNoteMaxMs,
  normalizeChatBody,
} from '@/shared/contracts/chat';

const peer = {
  id: 'u-2',
  username: 'sara',
  name: 'سارة',
  avatarUrl: null,
  verified: true,
};

describe('normalizeChatBody', () => {
  it('trims and converts Arabic-Indic digits to ASCII (ADR-0054)', () => {
    // Built from escapes on purpose: the repo's own digit gate forbids the
    // literal form in source, and this fixture is exactly what it normalises.
    const arabicIndic = '\u0661\u0662:\u0663\u0660';
    expect(normalizeChatBody(`  الساعة ${arabicIndic}  `)).toBe('الساعة 12:30');
  });

  it('caps the body at the contract ceiling', () => {
    expect(normalizeChatBody('أ'.repeat(5000))).toHaveLength(4000);
  });
});

describe('chatTitle', () => {
  it('names a direct thread after the counterpart', () => {
    expect(chatTitle({ kind: 'direct', title: null, counterpart: peer })).toBe('سارة');
  });

  it('falls back to the handle when the member has no name', () => {
    expect(chatTitle({ kind: 'direct', title: null, counterpart: { ...peer, name: null } })).toBe(
      'sara'
    );
  });

  it('never draws a direct thread without a counterpart as a bare chat', () => {
    expect(chatTitle({ kind: 'direct', title: null, counterpart: null })).toBe('محادثة');
  });

  it('draws a group by its name and the general assistant by its own label', () => {
    expect(chatTitle({ kind: 'group', title: 'فريق التصميم', counterpart: null })).toBe(
      'فريق التصميم'
    );
    expect(chatTitle({ kind: 'agent', title: null, counterpart: null })).toBe('نور');
  });

  it('draws a specialist thread by the title the service wrote once', () => {
    expect(chatTitle({ kind: 'agent', title: 'طبيب أسنان — 2', counterpart: null })).toBe(
      'طبيب أسنان — 2'
    );
  });
});

describe('canEditChatMessage', () => {
  it('allows an edit inside the window the RLS policy uses', () => {
    const created = '2026-11-01T10:00:00.000Z';
    expect(canEditChatMessage(created, Date.parse(created) + 1000)).toBe(true);
  });

  it('refuses an edit after the window closes', () => {
    const created = '2026-11-01T10:00:00.000Z';
    expect(canEditChatMessage(created, Date.parse(created) + CHAT_EDIT_WINDOW_MS + 1)).toBe(false);
  });

  it('refuses an unparseable timestamp rather than allowing it', () => {
    expect(canEditChatMessage('not-a-date')).toBe(false);
  });
});

describe('ChatMessageSendSchema', () => {
  it('accepts a body', () => {
    expect(ChatMessageSendSchema.safeParse({ body: 'مرحباً' }).success).toBe(true);
  });

  it('accepts attachments without a body', () => {
    const parsed = ChatMessageSendSchema.safeParse({
      attachments: [
        {
          storagePath: 'chat/user/file.pdf',
          fileName: 'ملف.pdf',
          mimeType: 'application/pdf',
          byteSize: 1024,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a message that carries neither', () => {
    expect(ChatMessageSendSchema.safeParse({ body: '   ' }).success).toBe(false);
  });

  it('accepts a shared point on its own (ADR-0267)', () => {
    const parsed = ChatMessageSendSchema.safeParse({
      location: { latitude: 33.513807, longitude: 36.276528, accuracy: 12 },
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a label from the sender: the server writes it', () => {
    const parsed = ChatMessageSendSchema.safeParse({
      location: {
        latitude: 33.513807,
        longitude: 36.276528,
        label: 'my house',
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('refuses a point outside the globe', () => {
    expect(
      ChatMessageSendSchema.safeParse({ location: { latitude: 91, longitude: 0 } }).success
    ).toBe(false);
  });

  it('refuses a file above the 25 MB cap', () => {
    const parsed = ChatMessageSendSchema.safeParse({
      attachments: [
        {
          storagePath: 'chat/user/huge.bin',
          fileName: 'huge.bin',
          mimeType: 'application/octet-stream',
          byteSize: 26 * 1024 * 1024,
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('ChatAgentTurnSchema', () => {
  function image(index: number) {
    return {
      storagePath: `chat/user/shot-${index}.webp`,
      fileName: `shot-${index}.webp`,
      mimeType: 'image/webp',
      byteSize: 2048,
    };
  }

  function textFile(index: number) {
    return {
      storagePath: `chat/user/notes-${index}.txt`,
      fileName: `notes-${index}.txt`,
      mimeType: 'text/plain',
      byteSize: 32,
    };
  }

  /**
   * The issue's own case: a screenshot carries the question, and the typed
   * question is optional exactly as it is for a voice note (ADR-0139).
   */
  it('accepts three pictures with no typed question', () => {
    expect(
      ChatAgentTurnSchema.safeParse({ attachments: [image(1), image(2), image(3)] }).success
    ).toBe(true);
  });

  it('refuses a fourth picture with a sentence, before any allowance is spent', () => {
    const parsed = ChatAgentTurnSchema.safeParse({
      body: 'ما في هذه الصُّور؟',
      attachments: [image(1), image(2), image(3), image(4)],
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe('ثلاث صور في السؤال الواحد');
  });

  it('counts pictures, not files: three images and two text files still fit', () => {
    expect(
      ChatAgentTurnSchema.safeParse({
        attachments: [image(1), image(2), image(3), textFile(1), textFile(2)],
      }).success
    ).toBe(true);
  });

  function documentFile(index: number, mimeType = 'application/pdf') {
    return {
      storagePath: `chat/user/doc-${index}.pdf`,
      fileName: `doc-${index}.pdf`,
      mimeType,
      byteSize: 4096,
    };
  }

  it('refuses a turn that carries neither words nor a file', () => {
    expect(ChatAgentTurnSchema.safeParse({ body: '  ' }).success).toBe(false);
  });

  it('accepts one document, with or without a typed question', () => {
    expect(ChatAgentTurnSchema.safeParse({ attachments: [documentFile(1)] }).success).toBe(true);
    expect(
      ChatAgentTurnSchema.safeParse({
        body: 'كم الإجمالي؟',
        attachments: [documentFile(1)],
      }).success
    ).toBe(true);
  });

  it('refuses a second document with a sentence, before any allowance is spent', () => {
    const parsed = ChatAgentTurnSchema.safeParse({
      body: 'قارن المستندين',
      attachments: [
        documentFile(1),
        documentFile(2, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      ],
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe('مستند واحد في السؤال الواحد');
  });

  it('counts documents, not files: a document with a text file still fits', () => {
    expect(
      ChatAgentTurnSchema.safeParse({
        attachments: [documentFile(1), textFile(1)],
      }).success
    ).toBe(true);
  });

  /**
   * The page a question came from rides with it (ADR-0181): a snapshot, or the
   * client saying it has no eyes here, or nothing at all from an older tab.
   */
  describe('the screen the question was asked from', () => {
    function screen(overrides: Record<string, unknown> = {}) {
      return {
        route: '/notes',
        product: 'notes',
        screenId: 'notes',
        title: 'الملاحظات',
        overlays: [],
        focus: null,
        tab: null,
        fields: {},
        text: '',
        updatedAt: '2026-11-15T09:00:00.000Z',
        ...overrides,
      };
    }

    it('accepts a snapshot with the question', () => {
      const parsed = ChatAgentTurnSchema.safeParse({ body: 'ما هذا الخطأ؟', screen: screen() });

      expect(parsed.success).toBe(true);
      expect(parsed.data?.screen).toMatchObject({ screenId: 'notes' });
    });

    it('accepts a client that says it cannot see the screen', () => {
      expect(
        ChatAgentTurnSchema.safeParse({ body: 'ساعدني', screen: { blind: true } }).success
      ).toBe(true);
    });

    it('accepts a turn with no snapshot at all, for a tab older than the eyes', () => {
      expect(ChatAgentTurnSchema.safeParse({ body: 'ساعدني' }).success).toBe(true);
    });

    it('refuses a snapshot that is neither one nor an opt-out', () => {
      expect(ChatAgentTurnSchema.safeParse({ body: 'ساعدني', screen: {} }).success).toBe(false);
    });

    it('refuses a screen id longer than the contract allows', () => {
      const parsed = ChatAgentTurnSchema.safeParse({
        body: 'ساعدني',
        screen: screen({ screenId: 'x'.repeat(81) }),
      });

      expect(parsed.success).toBe(false);
    });
  });
});

describe('CreateGroupChatSchema', () => {
  it('needs a name and at least one member', () => {
    expect(CreateGroupChatSchema.safeParse({ title: '', memberIds: [] }).success).toBe(false);
    expect(CreateGroupChatSchema.safeParse({ title: 'فريق', memberIds: [] }).success).toBe(false);
  });

  it('accepts a named group with a member', () => {
    const parsed = CreateGroupChatSchema.safeParse({
      title: 'فريق',
      memberIds: ['5f0f3c62-6a37-4a0b-9f0e-2b4c8f7a1d33'],
    });
    expect(parsed.success).toBe(true);
  });

  /**
   * A group of 32 counts its creator, so the payload carries at most 31: the
   * database trigger is the enforcement, and this is the same number stated
   * before the request is sent.
   */
  it('carries at most 31 invites beside the creator', () => {
    const ids = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `5f0f3c62-6a37-4a0b-9f0e-${index.toString(16).padStart(12, '0')}`
      );

    expect(
      CreateGroupChatSchema.safeParse({ title: 'فريق', memberIds: ids(CHAT_GROUP_MEMBERS_MAX - 1) })
        .success
    ).toBe(true);
    expect(
      CreateGroupChatSchema.safeParse({ title: 'فريق', memberIds: ids(CHAT_GROUP_MEMBERS_MAX) })
        .success
    ).toBe(false);
  });
});

describe('ChatReportSchema', () => {
  it('needs a reason', () => {
    expect(ChatReportSchema.safeParse({ reason: '  ' }).success).toBe(false);
  });

  it('accepts a reason with the reported side', () => {
    const parsed = ChatReportSchema.safeParse({
      reason: 'إساءة',
      reportedUserId: '0d6a1b51-52a1-4c1f-8a4e-9b0b3d8f6a11',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('chatAttachmentIsInlineImage', () => {
  it('draws a real image and nothing else', () => {
    expect(chatAttachmentIsInlineImage('image/png')).toBe(true);
    expect(chatAttachmentIsInlineImage('IMAGE/JPEG')).toBe(true);
  });

  it('treats SVG, HTML and XML as files (ADR-0113)', () => {
    expect(chatAttachmentIsInlineImage('image/svg+xml')).toBe(false);
    expect(chatAttachmentIsInlineImage('text/html')).toBe(false);
    expect(chatAttachmentIsInlineImage('application/xml')).toBe(false);
    expect(chatAttachmentIsInlineImage('application/pdf')).toBe(false);
  });
});

describe('ChatLocationMapQuerySchema', () => {
  const conversationId = '5f0f3c62-6a37-4a0b-9f0e-2b4c8f7a1d33';

  it('accepts a stored message by id', () => {
    expect(
      ChatLocationMapQuerySchema.safeParse({
        conversationId,
        messageId: '0d6a1b51-52a1-4c1f-8a4e-9b0b3d8f6a11',
      }).success
    ).toBe(true);
  });

  it('accepts a preview point from query strings', () => {
    const parsed = ChatLocationMapQuerySchema.safeParse({
      conversationId,
      latitude: '33.51381',
      longitude: '36.27653',
      zoom: '16',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.latitude).toBe(33.51381);
  });

  it('refuses a query with neither a message nor a point', () => {
    expect(ChatLocationMapQuerySchema.safeParse({ conversationId }).success).toBe(false);
  });
});

describe('ChatMessageSendSchema attachments', () => {
  it('accepts any file type up to five per message', () => {
    const attachment = {
      storagePath: 'c-1/u-1/report.pdf',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      byteSize: 1024,
    };

    expect(
      ChatMessageSendSchema.safeParse({ attachments: Array.from({ length: 5 }, () => attachment) })
        .success
    ).toBe(true);
    expect(
      ChatMessageSendSchema.safeParse({ attachments: Array.from({ length: 6 }, () => attachment) })
        .success
    ).toBe(false);
  });

  it('refuses a file the bucket would refuse, with the size sentence', () => {
    const parsed = ChatMessageSendSchema.safeParse({
      attachments: [
        {
          storagePath: 'c-1/u-1/big.zip',
          fileName: 'big.zip',
          mimeType: 'application/zip',
          byteSize: 30 * 1024 * 1024,
        },
      ],
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain('25');
    }
  });
  it('carries a picture box only when both sides are given', () => {
    const picture = {
      storagePath: 'c-1/u-1/shot.png',
      fileName: 'shot.png',
      mimeType: 'image/png',
      byteSize: 2048,
    };

    expect(
      ChatMessageSendSchema.safeParse({ attachments: [{ ...picture, width: 480, height: 1400 }] })
        .success
    ).toBe(true);
    // A row that reserved half a ratio would be a frame that lies (#2326).
    expect(
      ChatMessageSendSchema.safeParse({ attachments: [{ ...picture, width: 480 }] }).success
    ).toBe(false);
    expect(
      ChatMessageSendSchema.safeParse({ attachments: [{ ...picture, height: 1400 }] }).success
    ).toBe(false);
  });
});

describe('ChatAttachmentInputSchema', () => {
  const audio = {
    storagePath: 'c-1/u-1/file.mp3',
    fileName: 'song.mp3',
    mimeType: 'audio/mpeg',
    byteSize: 4_000_000,
  };

  it('accepts an audio file past the one-minute recorder ceiling', () => {
    // A normal upload is a file, not a voice note: the recorder's bound belongs
    // to the WAV container, not to the attachment.
    expect(ChatAttachmentInputSchema.safeParse(audio).success).toBe(true);
  });

  it('treats a generic Telegram voice.ogg as a voice note, not a named audio file', () => {
    expect(chatAttachmentIsVoiceNote('audio/ogg', 'voice.ogg')).toBe(true);
    expect(chatAttachmentIsVoiceNote('audio/ogg', 'recording.ogg')).toBe(false);
    expect(chatAttachmentIsVoiceNote('audio/mpeg', 'song.mp3')).toBe(false);
  });

  it('refuses a WAV past the recorder’s ten-minute ceiling', () => {
    const wav = {
      ...audio,
      storagePath: 'c-1/u-1/file.wav',
      fileName: 'voice-note.wav',
      mimeType: 'audio/wav',
      byteSize: CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES + 1,
    };

    expect(ChatAttachmentInputSchema.safeParse(wav).success).toBe(false);
    expect(
      ChatAttachmentInputSchema.safeParse({
        ...wav,
        byteSize: CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES,
      }).success
    ).toBe(true);
  });

  it('keeps a stored shape as normalised bars', () => {
    expect(ChatAttachmentInputSchema.safeParse({ ...audio, peaks: [0, 50, 100] }).success).toBe(
      true
    );
    expect(ChatAttachmentInputSchema.safeParse({ ...audio, peaks: [101] }).success).toBe(false);
    expect(ChatAttachmentInputSchema.safeParse({ ...audio, peaks: [1.5] }).success).toBe(false);
    expect(
      ChatAttachmentInputSchema.safeParse({ ...audio, peaks: new Array(65).fill(0) }).success
    ).toBe(false);
  });

  it('recognises the video containers the assistant can read (ADR-0307)', () => {
    expect(chatAttachmentIsVideo('video/mp4')).toBe(true);
    expect(chatAttachmentIsVideo('video/quicktime')).toBe(true);
    expect(chatAttachmentIsSupportedVideo('video/mp4')).toBe(true);
    expect(chatAttachmentIsSupportedVideo('video/webm')).toBe(true);
    expect(chatAttachmentIsSupportedVideo('video/ogg')).toBe(true);
    expect(chatAttachmentIsSupportedVideo('video/quicktime')).toBe(false);
    expect(chatAttachmentIsVideo('audio/mpeg')).toBe(false);
  });
});

describe('chatVoiceNoteMaxMs', () => {
  it('allows a ten-minute recording as the safety ceiling', () => {
    expect(CHAT_VOICE_NOTE_MAX_MS).toBe(600_000);
  });

  it('keeps the contract ceiling when the allowance is generous', () => {
    // A 25 MiB file allowance carries the whole ten-minute ceiling at 16 kHz.
    expect(chatVoiceNoteMaxMs(25 * 1024 * 1024)).toBe(CHAT_VOICE_NOTE_MAX_MS);
  });

  it('clamps the default 10 MiB per-file allowance to what it can store', () => {
    // 10 MiB at 32 KB/s is about 326 seconds, with a second held back.
    expect(chatVoiceNoteMaxMs(10 * 1024 * 1024)).toBe(326_000);
  });

  it('holds a second back for the header and the encoder', () => {
    // 10 seconds of 16-bit mono at the contract's rate, plus room for the header.
    const bytes = CHAT_VOICE_NOTE_SAMPLE_RATE * 2 * 10 + 44;
    expect(chatVoiceNoteMaxMs(bytes)).toBe(9_000);
  });

  it('never asks for a hold shorter than the minimum', () => {
    expect(chatVoiceNoteMaxMs(1)).toBe(1_000);
    expect(chatVoiceNoteMaxMs(0)).toBe(1_000);
    expect(chatVoiceNoteMaxMs(Number.NaN)).toBe(1_000);
  });
});

describe('parseChatAgentPhase', () => {
  it('decodes the persisted JSON phase', () => {
    const activity = { feminine: 'تبحث في الويب', masculine: 'يبحث في الويب' };
    expect(
      parseChatAgentPhase(JSON.stringify({ kind: 'tool', name: 'search_web', activity }))
    ).toEqual({ kind: 'tool', name: 'search_web', activity });
    expect(parseChatAgentPhase('{"kind":"typing"}')).toEqual({ kind: 'typing' });
  });

  it('hides the retired queue phase and degrades a legacy running row to thinking', () => {
    expect(parseChatAgentPhase('waiting')).toBeNull();
    expect(parseChatAgentPhase('running')).toEqual({ kind: 'thinking' });
  });

  it('refuses malformed or incomplete stored data instead of painting a broken line', () => {
    expect(parseChatAgentPhase('{')).toBeNull();
    expect(parseChatAgentPhase('{"kind":"tool","name":"search_web"}')).toBeNull();
    expect(parseChatAgentPhase('null')).toBeNull();
  });
});
