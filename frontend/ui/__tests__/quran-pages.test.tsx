import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { AyahBoundary } from '@/frontend/ui/quran/ayah-boundary';
import { PageJump } from '@/frontend/ui/quran/page-jump';
import { SurahReader } from '@/frontend/ui/quran/surah-reader';
import type { Surah, SurahSummary } from '@/shared/contracts/quran';
import type { QuranAyahMarks } from '@/shared/contracts/quran-pages';

/**
 * The Mushaf's marks on the reader (P5).
 *
 * Three things are asserted: a boundary is drawn on the Ayah that opens it and
 * nowhere else, a printed page number opens that page (ADR-0266, after the jump
 * landed on the page's first Ayah while the page view was unbuilt), and the sura
 * reader offers the printed page as its second view.
 */

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const summary: SurahSummary = {
  n: 2,
  name: 'سورة الاختبار',
  ayahCount: 3,
  revelation: 'Medinan',
  revelationOrder: 87,
};

const surah: Surah = {
  n: 2,
  name: 'سورة الاختبار',
  bismillah: 'بسملة الاختبار',
  ayahs: ['آية أولى', 'آية ثانية', 'آية ثالثة'],
};

describe('a boundary above its Ayah', () => {
  it('is drawn once, for the Ayah that opens the range', () => {
    const marks: Record<number, QuranAyahMarks> = {
      1: { page: 2 },
      2: { juz: 2, hizb: 3 },
    };
    render(
      <SurahReader surah={surah} summary={summary} audio={null} tafsir={null} marks={marks} />
    );

    const boundaries = document.querySelectorAll('.ayah-boundary');
    expect(boundaries).toHaveLength(2);
    expect(boundaries[0]).toHaveAttribute('data-ayah-page', '2');
    expect(boundaries[1]).toHaveAttribute('data-ayah-juz', '2');
    expect(boundaries[1]).toHaveAttribute('data-ayah-hizb', '3');
    expect(boundaries[1]).not.toHaveAttribute('data-ayah-page');
  });

  it('draws nothing at all when the build has no boundaries', () => {
    render(<SurahReader surah={surah} summary={summary} audio={null} tafsir={null} />);
    expect(document.querySelectorAll('.ayah-boundary')).toHaveLength(0);
  });

  it('says whether a sajdah is owed or offered', () => {
    const { unmount } = render(<AyahBoundary marks={{ sajda: 'obligatory' }} />);
    expect(screen.getByText('سجدة واجبة')).toBeInTheDocument();
    unmount();

    render(<AyahBoundary marks={{ sajda: 'recommended' }} />);
    expect(screen.getByText('سجدة مستحبة')).toBeInTheDocument();
  });

  it('names the page, the juz and the hizb with Latin digits', () => {
    render(<AyahBoundary marks={{ page: 604, juz: 30, hizb: 60 }} />);

    expect(screen.getByText('صفحة')).toBeInTheDocument();
    expect(screen.getByText('604')).toBeInTheDocument();
    expect(screen.getByText('30')).toBeInTheDocument();
    expect(screen.getByText('60')).toBeInTheDocument();
  });
});

describe('the page jump', () => {
  beforeEach(() => {
    push.mockClear();
  });

  const type = (value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name: 'انتقل إلى صفحة' }), {
      target: { value },
    });
  const press = () => fireEvent.click(screen.getByRole('button', { name: 'انتقال' }));

  it('opens the page it names', () => {
    render(<PageJump />);
    type('3');
    press();
    expect(push).toHaveBeenCalledWith('/quran/page/3');
  });

  it('reads the Arabic-Indic digits an Arabic keyboard types', () => {
    render(<PageJump />);
    type('٣');
    press();
    expect(push).toHaveBeenCalledWith('/quran/page/3');
  });

  it('reads the Persian digits an Arabic keyboard types', () => {
    render(<PageJump />);
    type('۳');
    press();
    expect(push).toHaveBeenCalledWith('/quran/page/3');
  });

  it('asks a phone for the number pad without discarding what is typed', () => {
    render(<PageJump />);
    const field = screen.getByRole('textbox', { name: 'انتقل إلى صفحة' });
    expect(field).toHaveAttribute('inputmode', 'numeric');
  });

  it('refuses a number the Mushaf does not have', () => {
    render(<PageJump />);

    type('0');
    press();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('الصفحة من 1 إلى 604');

    type('605');
    press();
    expect(push).not.toHaveBeenCalled();
  });

  it('refuses an empty or fractional answer', () => {
    render(<PageJump />);

    type('');
    press();
    expect(push).not.toHaveBeenCalled();

    type('2.5');
    press();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('the sura reader’s two views', () => {
  it('offers the printed page as a second view, and says which is open', () => {
    render(
      <SurahReader
        surah={surah}
        summary={summary}
        audio={null}
        tafsir={null}
        pageHref="/quran/page/2"
      />
    );

    const ayahs = screen.getByRole('link', { name: 'آيات' });
    const mushaf = screen.getByRole('link', { name: 'المصحف' });
    expect(ayahs).toHaveAttribute('aria-current', 'page');
    expect(ayahs).toHaveAttribute('href', '/quran/2');
    expect(mushaf).toHaveAttribute('href', '/quran/page/2');
    expect(mushaf).not.toHaveAttribute('aria-current');
  });

  it('draws no view control when the build has no boundaries', () => {
    render(<SurahReader surah={surah} summary={summary} audio={null} tafsir={null} />);
    expect(screen.queryByRole('navigation', { name: 'طريقة العرض' })).not.toBeInTheDocument();
  });
});
