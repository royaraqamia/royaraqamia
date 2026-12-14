import type { Metadata } from 'next';

import { MigratePageClient } from '@/frontend/ui/migrate/migrate-page-client';

/**
 * The one page the installed app opens at the *old* origin after the origin
 * change (#2514, ADR-0283). Not indexed and not linked: it is a one-time
 * hand-off between the two origins, and its only reader is the member's own
 * WebView.
 */
export const metadata: Metadata = {
  title: 'نقل بيانات الجهاز',
  description: 'نقل بيانات الجهاز المحفوظة في المتصفِّح إلى نسخة التَّطبيق الجديدة.',
  robots: { index: false, follow: false },
  alternates: { canonical: '/migrate' },
};

export default function MigratePage() {
  return <MigratePageClient />;
}
