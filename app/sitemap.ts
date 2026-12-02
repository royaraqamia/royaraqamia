import { MetadataRoute } from 'next';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import {
  loadCommunityMemberHandles,
  loadPublishedPostSitemapEntries,
} from '@/backend/loaders/community';
import { loadSurahNumbers } from '@/backend/loaders/quran';
import { PUBLIC_SEO_SURFACES, type SeoSurface } from '@/shared/contracts/seo-surfaces';

// The sitemap reads published posts from the DB, so it is ISR rather than
// build-static. This keeps newly published posts flowing in even when they
// bypass the blogpress controller's revalidation hint.
//
// 300s (not 60s): a due scheduled post is promoted by the
// `publish-due-scheduled-posts` pg_cron job (`publish_due_scheduled_posts()`,
// every 5 minutes), and that write happens in Postgres, where nothing can
// revalidate this URL — so time is the only signal for the scheduled path.
// Crawlers re-fetch the sitemap constantly and every regeneration is an ISR
// write plus render CPU, so the window is the floor for both: publishing through
// the app revalidates `/sitemap.xml` explicitly, a promotion waits up to this
// long.
export const revalidate = 300;

function generateStaticEntry(surface: SeoSurface, baseUrl: string): MetadataRoute.Sitemap[number] {
  return {
    url: `${baseUrl}${surface.path}`,
    changeFrequency: surface.changeFrequency,
    priority: surface.priority,
  };
}

async function generatePostEntries(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    const posts = await loadPublishedPostSitemapEntries();

    return posts.map((post) => ({
      url: `${baseUrl}/community/${post.slug}`,
      // A stable, per-post date. Search engines ignore `lastModified` when it
      // changes on every request, so never stamp these with `new Date()`.
      lastModified: post.updated_at ?? undefined,
      changeFrequency: 'monthly',
      priority: 0.6,
    }));
  } catch {
    // Enumerating posts must never take the whole sitemap down; the static
    // documents still ship if the posts read fails.
    return [];
  }
}

async function generateSurahEntries(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    const numbers = await loadSurahNumbers();

    return numbers.map((number) => ({
      url: `${baseUrl}/quran/${number}`,
      // The text is vendored and never edited, so a sura page never changes.
      changeFrequency: 'yearly',
      priority: 0.6,
    }));
  } catch {
    return [];
  }
}

async function generateMemberEntries(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    // The loader returns the public roster, not a raw directory dump (#2046):
    // below the author floor these are the published accounts the hub draws,
    // so the crawl surface and the human roster cannot disagree.
    const handles = await loadCommunityMemberHandles();

    return handles.map((handle) => ({
      // Handles may be Arabic, so the URL is percent-encoded — the same form
      // every internal `/u/` link uses.
      url: `${baseUrl}/u/${encodeURIComponent(handle)}`,
      changeFrequency: 'monthly',
      priority: 0.5,
    }));
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getCanonicalOrigin();

  const staticEntries = PUBLIC_SEO_SURFACES.map((surface) => generateStaticEntry(surface, baseUrl));
  const [postEntries, surahEntries, memberEntries] = await Promise.all([
    generatePostEntries(baseUrl),
    generateSurahEntries(baseUrl),
    generateMemberEntries(baseUrl),
  ]);

  return [...staticEntries, ...postEntries, ...surahEntries, ...memberEntries];
}
