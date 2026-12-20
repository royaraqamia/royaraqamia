import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { SITE_DESCRIPTION, SITE_NAME } from '@/frontend/shared/metadata';
import { PUBLIC_SEO_SURFACES, SEO_DYNAMIC_FAMILIES } from '@/shared/contracts/seo-surfaces';
import { defineStreamRoute } from '@/backend/transport/route';

export const dynamic = 'force-static';

/**
 * The agent-readable table of contents. It lists canonical documents, not app
 * tabs: an agent that follows a link here lands on a real 200 with its own
 * title, canonical and JSON-LD rather than on `/?tab=/...` (ADR-0242).
 */
export const GET = defineStreamRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => {
      const origin = getCanonicalOrigin();

      const lines: string[] = [
        `# ${SITE_NAME}`,
        '',
        `> ${SITE_DESCRIPTION}`,
        '',
        `Canonical origin: ${origin}`,
        '',
        'Every path below is a public document. The in-app tabs under `/?tab=/...` are',
        'client state, not separate documents. Home is the only door shown in the UI.',
        '',
        '## Public surfaces',
        '',
        ...PUBLIC_SEO_SURFACES.flatMap((surface) => [
          `- [${surface.title}](${origin}${surface.path}): ${surface.description}`,
        ]),
        '',
        '## Dynamic families',
        '',
        ...SEO_DYNAMIC_FAMILIES.flatMap((family) => [
          `- ${origin}${family.pattern}: ${family.description}`,
        ]),
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        `Robots: ${origin}/robots.txt`,
        '',
      ];

      return new Response(`${lines.join('\n')}\n`, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
      });
    },
  }
);
