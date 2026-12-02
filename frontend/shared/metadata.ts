import { getCanonicalOrigin } from '@/frontend/shared/constants';

export const SITE_NAME = 'رؤيَة رقَميَّة';

/**
 * The one title template every page shares: `<page> | رؤيَة رقَميَّة`.
 *
 * `app/layout.tsx` hands it to Next as `metadata.title.template`, and a title a
 * page sets in the browser applies the same template instead of spelling the
 * site name again — the door's tab is the one page that cannot get it from the
 * server (ADR-0031, #1932).
 */
export const SITE_TITLE_TEMPLATE = `%s | ${SITE_NAME}`;

/** The template applied to one page name, for a document title set in the browser. */
export function siteTitle(page: string): string {
  return SITE_TITLE_TEMPLATE.replace('%s', page);
}

/**
 * The site's description, in metadata only. It names the products and the
 * guest-usable tools first — the old "services company" wording described what
 * the business sold, not what the app now is — while keeping the training and
 * consultancy offerings as a secondary clause.
 */
export const SITE_DESCRIPTION =
  'منصة رؤيَة رقَميَّة: تطبيقات ومجتمع وأدوات يعمل بها الزائر دون حساب — القرآن الكريم، والأذكار، وماسح QR وBarcode، وأسعار الصرف، وأخبار اليوم، والتحقق من الشهادات، وروابط LinkSnap، ومساعد نور الذكي. مع خدمات التدريب والاستشارات وتطوير المشاريع.';

/** Site-level JSON-LD. It names the organisation behind the site; it is not a claim about page bodies. */
export function siteJsonLd(): Record<string, unknown> {
  const origin = getCanonicalOrigin();
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name: SITE_NAME,
        url: origin,
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: SITE_NAME,
        url: origin,
        inLanguage: 'ar',
        publisher: { '@id': `${origin}/#organization` },
      },
    ],
  };
}
