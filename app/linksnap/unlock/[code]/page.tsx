import type { Metadata } from 'next';
import { UnlockLinkForm } from '@/frontend/ui/linksnap/unlock-link-form';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  return {
    title: 'فتح رابط محمي',
    description: 'أدخل كلمة المرور لفتح الرَّابط المحمي.',
    alternates: { canonical: `/linksnap/unlock/${encodeURIComponent(code)}` },
  };
}

export default async function UnlockLinkPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <UnlockLinkForm code={code} />;
}
