import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SurahAudioDownloadError } from '@/frontend/api/quran/audio';
import { RecitationEngine } from '@/frontend/shared/recitation/engine';
import { QuranPlayerProvider } from '@/frontend/state/quran/player-context';
import { SurahReader } from '@/frontend/ui/quran/surah-reader';
import type { Surah, SurahSummary } from '@/shared/contracts/quran';

const recording = vi.hoisted(() => ({
  saved: 'none' as 'none' | 'partial' | 'complete',
  bytes: 80,
  remove: vi.fn(),
  download: vi.fn(),
  playlist: {
    edition: 'ar.alafasy',
    surah: 1,
    name: 'سورة الاختبار',
    ayahCount: 2,
    bytes: 80,
    files: [
      { ayah: 1, key: 'ar.alafasy/001/001.mp3', bytes: 40, sha256: 'a'.repeat(64) },
      { ayah: 2, key: 'ar.alafasy/001/002.mp3', bytes: 40, sha256: 'b'.repeat(64) },
    ],
  },
  edition: {
    id: 'ar.alafasy',
    reciter: 'مشاري راشد العفاسي',
    reciterLatin: 'Mishary Rashid Alafasy',
    style: 'Murattal',
    bitrateKbps: 64,
    container: 'mp3',
    baseUrl: 'https://audio.royaraqamia.com',
    sourceUrl: 'https://cdn.islamic.network/quran/audio/64/ar.alafasy/{ayah}.mp3',
    attribution: 'مشاري راشد العفاسي',
    license: 'test',
    suras: 114,
    ayat: 6236,
    bytes: 1,
    complete: true,
  },
}));

vi.mock('@/frontend/api/quran/audio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/api/quran/audio')>();
  return {
    ...actual,
    loadSurahAudio: vi.fn(async () => recording.playlist),
    loadAudioEdition: vi.fn(async () => recording.edition),
    loadPlayableSurah: vi.fn(async () => ({
      manifest: recording.playlist,
      baseUrl: recording.edition.baseUrl,
    })),
    readDownloadedSurah: vi.fn(async () => recording.saved),
    readDownloadedSurahBytes: vi.fn(async () => (recording.saved === 'none' ? 0 : recording.bytes)),
    removeDownloadedSurah: recording.remove,
    downloadSurahAudio: recording.download,
  };
});

const summary: SurahSummary = {
  n: 1,
  name: 'سورة الاختبار',
  ayahCount: 2,
  revelation: 'Meccan',
  revelationOrder: 5,
};

const surah: Surah = {
  n: 1,
  name: 'سورة الاختبار',
  bismillah: null,
  ayahs: ['آية أولى', 'آية ثانية'],
};

let engine: RecitationEngine;

function renderReader() {
  return render(
    <QuranPlayerProvider engine={engine}>
      <SurahReader surah={surah} summary={summary} audio={{ ayahCount: 2 }} tafsir={null} />
    </QuranPlayerProvider>
  );
}

function renderPlaying() {
  renderReader();
  fireEvent.click(screen.getByRole('button', { name: 'استمع للسُّورة' }));
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  recording.saved = 'none';
  recording.bytes = 80;
  recording.remove.mockReset();
  recording.remove.mockResolvedValue(2);
  recording.download.mockImplementation(async () => {
    recording.saved = 'complete';
    return { stored: 2, reused: 0, bytes: 80, evicted: 0 };
  });
  // Prefetching would reach for the audio host, which a unit test must not do.
  engine = new RecitationEngine({ prefetch: false, storage: null });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  engine.dispose();
  vi.restoreAllMocks();
});

describe('the Ayah being played', () => {
  it('is marked, moves with the queue, and clears when the recitation stops', async () => {
    renderPlaying();

    const first = document.getElementById('ayah-1')!;
    const second = document.getElementById('ayah-2')!;

    await waitFor(() => expect(first).toHaveAttribute('aria-current', 'true'), { timeout: 5_000 });
    expect(first).toHaveClass('quran-ayah-playing');
    expect(second).not.toHaveAttribute('aria-current');
    expect(second).not.toHaveClass('quran-ayah-playing');

    fireEvent(document.querySelector('audio')!, new Event('ended'));

    await waitFor(() => expect(second).toHaveAttribute('aria-current', 'true'));
    expect(second).toHaveClass('quran-ayah-playing');
    expect(first).not.toHaveAttribute('aria-current');
    expect(first).not.toHaveClass('quran-ayah-playing');

    fireEvent.click(screen.getByRole('button', { name: 'إيقاف التِّلاوة' }));

    await waitFor(() => expect(first).not.toHaveAttribute('aria-current'));
    expect(second).not.toHaveAttribute('aria-current');
    expect(second).not.toHaveClass('quran-ayah-playing');
  });
});

describe('the offline copy', () => {
  it('keeps the surah as the first Ayah starts without adding saved-copy UI', async () => {
    renderPlaying();

    // Play is the only control, and it is also the download: no second button
    // to find, and no visible saved-copy line or size.
    expect(screen.queryByRole('button', { name: /حفظ التِّلاوة/ })).not.toBeInTheDocument();
    await waitFor(() => expect(recording.download).toHaveBeenCalledTimes(1));
    expect(recording.download).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ allowMetered: false })
    );
    expect(screen.queryByText(/محفوظة على هذا الجُهاز/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إزالة النسخة المحفوظة' })).not.toBeInTheDocument();
  });

  it('keeps nothing on a metered connection, and asks nothing', async () => {
    recording.download.mockRejectedValueOnce(
      new SurahAudioDownloadError('metered', 'this connection is metered')
    );

    renderPlaying();

    // Playback started anyway — only the copy is skipped, and it is skipped
    // silently: the float offers no consent control to answer.
    expect(await screen.findByRole('button', { name: 'إيقاف مؤقّت' })).toBeInTheDocument();

    await waitFor(() => expect(recording.download).toHaveBeenCalledTimes(1));
    expect(recording.download).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ allowMetered: false })
    );
    expect(screen.queryByText(/اتِّصال مدفوع/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /احفظ على أي حال/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/محفوظة على هذا الجُهاز/)).not.toBeInTheDocument();
  });

  it('keeps the saved state on the data attribute without drawing copy controls', async () => {
    recording.saved = 'complete';
    recording.bytes = 52 * 1024 * 1024;

    renderReader();

    const player = screen.getByRole('region', { name: 'تلاوة السُّورة' });
    await waitFor(() => expect(player).toHaveAttribute('data-audio-state', 'complete'));
    expect(screen.queryByText(/محفوظة على هذا الجُهاز/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إزالة النسخة المحفوظة' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /حفظ التِّلاوة/ })).not.toBeInTheDocument();
  });

  it('returns the single control to retry when an unkept surah cannot reach the host', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('no source'));

    renderReader();
    fireEvent.click(screen.getByRole('button', { name: 'استمع للسُّورة' }));

    // No local copy and no playable host leaves only the retry control: no
    // second error sentence is drawn under it.
    expect(await screen.findByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument();
    expect(screen.queryByText(/غير محفوظة على هذا الجُهاز/)).not.toBeInTheDocument();
  });
});
