import { describe, expect, it } from 'vitest';

import {
  chatAttachmentPreviewUrl,
  chatMediaPreviewUrl,
} from '@/frontend/shared/file-viewer/preview-url';

describe('PDF preview URLs', () => {
  it('builds a same-origin attachment page URL with its two ids', () => {
    expect(chatAttachmentPreviewUrl('c-1', 'a-1', 2)).toBe(
      '/api/chats/c-1/attachments/a-1/preview?page=2'
    );
  });

  it('carries the generated media descriptor query without a signed URL', () => {
    const url = chatMediaPreviewUrl('c-1', 'c-1/generated/doc.pdf', 'application/pdf', 3);
    const parsed = new URL(url, 'https://example.test');

    expect(parsed.pathname).toBe('/api/chats/media/preview');
    expect(parsed.searchParams.get('conversationId')).toBe('c-1');
    expect(parsed.searchParams.get('path')).toBe('c-1/generated/doc.pdf');
    expect(parsed.searchParams.get('mimeType')).toBe('application/pdf');
    expect(parsed.searchParams.get('page')).toBe('3');
  });
});
