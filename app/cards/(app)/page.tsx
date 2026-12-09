import type { Metadata } from 'next';

import { FlashcardsSurface } from '@/frontend/ui/flashcards/flashcards-surface';

export const metadata: Metadata = {
  title: 'بطاقات الاستذكار',
  description:
    'مجموعات بطاقات تكتبها بنفسك، ومراجعة بالتكرار المتباعد تعمل بلا اتِّصال وتُزامَن مع حسابك.',
  alternates: { canonical: '/cards' },
};

/**
 * The page is a cached, data-free shell (ADR-0073): `FlashcardsPageClient`
 * opens the Local Store and paints it, so the document is identical for a guest
 * and an account.
 */
export default function FlashcardsPage() {
  return <FlashcardsSurface />;
}
