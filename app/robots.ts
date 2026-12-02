import { MetadataRoute } from 'next';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import {
  SEO_ALLOWED_EXCEPTIONS,
  SEO_PRIVATE_PREFIXES,
  PUBLIC_SEO_SURFACES,
} from '@/shared/contracts/seo-surfaces';

/**
 * One list decides what a crawler may read. `SEO_PRIVATE_PREFIXES` holds the
 * authenticated and non-document space; `SEO_ALLOWED_EXCEPTIONS` holds the
 * public pages that live under a private prefix and `SEO_DYNAMIC_FAMILIES`'s
 * siblings that are public documents. `sitemap.ts` draws the same registry, so
 * a surface cannot be submitted but blocked (or crawled but never submitted).
 */
export default function robots(): MetadataRoute.Robots {
  const baseUrl = getCanonicalOrigin();

  return {
    rules: {
      userAgent: '*',
      allow: [
        '/',
        ...SEO_ALLOWED_EXCEPTIONS,
        ...PUBLIC_SEO_SURFACES.map((surface) => surface.path).filter(
          (path): path is string => path !== '/'
        ),
      ],
      disallow: [...SEO_PRIVATE_PREFIXES],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
