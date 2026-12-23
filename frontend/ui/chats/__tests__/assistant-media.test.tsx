import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import type { ChatMedia } from '@/shared/contracts/chat-media';
import { AssistantMedia } from '../assistant-media';

const media = (kind: ChatMedia['kind'], mimeType: string): ChatMedia => ({
  kind,
  mimeType,
  url: `/api/chats/media?conversationId=c-1&path=one.${mimeType.split('/')[1]}`,
});

describe('AssistantMedia', () => {
  it("is a door into the surface's viewer for a generated picture", async () => {
    const onOpen = vi.fn();
    render(<AssistantMedia media={media('image', 'image/png')} onOpen={onOpen} />);

    fireEvent.click(await screen.findByRole('button', { name: 'فتح صورة منشأة.png' }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('is the same door for a generated clip', () => {
    const onOpen = vi.fn();
    render(<AssistantMedia media={media('video', 'video/mp4')} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole('button', { name: 'فتح فيديو منشأ.mp4' }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('still draws the inline preview when no surface offers a viewer', () => {
    render(<AssistantMedia media={media('image', 'image/png')} />);

    expect(screen.getByRole('img', { name: 'صورة أنشأها التطبيق المرتبط' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('draws a generated audio reply as a playable card', () => {
    render(
      <AssistantMedia media={[media('audio', 'audio/mpeg')]} conversationId="c-1" messageId="m-1" />
    );

    expect(screen.getByRole('button', { name: 'تشغيل الملف الصوتي' })).toBeInTheDocument();
    expect(screen.getByText('تسجيل صوتي منشأ.mp3')).toBeInTheDocument();
  });

  it('draws a generated file card in the album and opens the same viewer', () => {
    const onOpen = vi.fn();
    render(
      <AssistantMedia
        media={[
          {
            kind: 'file',
            url: '/api/chats/media?conversationId=c-1&path=report.pdf',
            mimeType: 'application/pdf',
            fileName: 'تقرير.pdf',
            byteSize: 2048,
          },
        ]}
        onOpen={onOpen}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'فتح تقرير.pdf' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'file' }));
  });

  it('keeps an album of up to four generated pictures as separate doors', async () => {
    const onOpen = vi.fn();
    const items = ['one.png', 'two.png', 'three.png'].map((name) => ({
      kind: 'image' as const,
      url: `/api/chats/media?conversationId=c-1&path=${name}`,
      mimeType: 'image/png',
      fileName: name,
    }));
    render(<AssistantMedia media={items} onOpen={onOpen} />);

    const doors = await screen.findAllByRole('button', { name: /^فتح / });
    expect(doors).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'فتح two.png' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'two.png' }));
  });

  it('gives generated cards the shared menu and retry overlay', async () => {
    const onDownloadMedia = vi.fn();
    const onForward = vi.fn();
    const onJump = vi.fn();
    const item = {
      kind: 'file' as const,
      url: '/api/chats/media?conversationId=c-1&path=report.pdf',
      mimeType: 'application/pdf',
      fileName: 'تقرير.pdf',
      byteSize: 2048,
    };
    const onRetryTransfer = vi.fn();
    render(
      <AssistantMedia
        media={[item]}
        onOpen={vi.fn()}
        onDownloadMedia={onDownloadMedia}
        onForward={onForward}
        onJump={onJump}
        transferState="failed"
        onRetryTransfer={onRetryTransfer}
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('تعذّر الإرسال');
    fireEvent.click(within(alert).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetryTransfer).toHaveBeenCalled();

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف تقرير.pdf' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'حفظ' }));
    expect(onDownloadMedia).toHaveBeenCalledWith(item);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'إرسال إلى محادثة' }));
    expect(onForward).toHaveBeenCalledWith(item);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'الانتقال إلى الرسالة' }));
    expect(onJump).toHaveBeenCalled();
  });

  it('uses the same failed-image fallback when a bare generated picture cannot load', () => {
    render(<AssistantMedia media={[media('image', 'image/png')]} />);
    const image = screen.getByRole('img', { name: 'صورة أنشأها التطبيق المرتبط' });
    fireEvent.error(image);
    expect(screen.getByText('تعذّر تحميل الصورة')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument();
  });
});
