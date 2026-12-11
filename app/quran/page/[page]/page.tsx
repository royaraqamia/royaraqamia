import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { loadQuranPage } from '@/backend/loaders/quran-page';
import { loadQuranPages } from '@/backend/loaders/quran-pages';
import { QuranPage } from '@/frontend/ui/quran/quran-page';

/**
 * One printed page of the Mushaf (ADR-0266).
 *
 * Static like every other reading page: the text and the printed page's span are
 * committed assets, so a page is decided at build time and reading it costs no
 * request and no client JS. The 604 pages are generated from the vendored
 * boundaries; a build without them has no page view at all, rather than a page
 * that lies about where the Ayat fall.
 */
export const dynamic = 'force-static';
export const dynamicParams = false;

export async function generateStaticParams(): Promise<{ page: string }[]> {
  const asset = await loadQuranPages();
  if (!asset) return [];
  return asset.pages.map((page) => ({ page: String(page.n) }));
}

export async function generateMetadata(props: {
  params: Promise<{ page: string }>;
}): Promise<Metadata> {
  const { page: param } = await props.params;
  const number = Number(param);
  const content = await loadQuranPage(number);
  if (!content) return { title: 'الصفحة غير موجودة' };

  const names = content.segments.map((segment) => segment.name).join('، ');

  return {
    title: `صفحة ${number} من المصحف`,
    description: `صفحة ${number} من المصحف الشريف برواية حفصٍ عن عاصم: ${names}.`,
    // The page is its own reading unit — it is not a second address for one sura —
    // so the canonical points at itself. The sitemap advertises the suras, which
    // keeps the two from competing for the same query.
    alternates: { canonical: `/quran/page/${number}` },
  };
}

export default async function QuranPrintedPage(props: { params: Promise<{ page: string }> }) {
  const { page: param } = await props.params;
  const content = await loadQuranPage(Number(param));
  if (!content) notFound();

  return <QuranPage page={content} />;
}
