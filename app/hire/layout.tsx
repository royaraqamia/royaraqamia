import '../leads.css';
import type { Metadata } from 'next';
import { RETAINER_DEFAULT_MONTHLY_FEE_USD } from '@/shared/contracts/retainers-constants';

export const metadata: Metadata = {
  title: 'التَّعاقُد الشَّهري',
  description: `اطلب التَّعاقُد الشَّهري من رؤيَة رَقَميَّة: فريق بخبرة تتجاوز 7 سنوات يتولَّى صيانة مشاريعك وتطويرها وإدارتها مقابل ${RETAINER_DEFAULT_MONTHLY_FEE_USD}$ شهريًّا ثابت، ودون الحاجة إلى بناء فريق داخلي. املأ النَّموذج واحصل على رقم طلب فورًا.`,
};

export default function HireLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col">
      <main id="main-content" className="flex-1 pt-6">
        <div className="mx-auto w-full max-w-3xl px-4 pb-16">{children}</div>
      </main>
    </div>
  );
}
