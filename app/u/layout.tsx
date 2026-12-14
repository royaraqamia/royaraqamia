import './app.css';
import type { Metadata } from 'next';
import { ProfileFrame } from './_components/profile-frame';

export const metadata: Metadata = {
  title: {
    default: 'أعضاء المجتمع',
    template: '%s | رؤيَة رقَميَّة',
  },
  description: 'ملفات أعضاء مجتمع رؤيَة رقَميَّة ومنشوراتهم.',
};

export default function MemberLayout({ children }: { children: React.ReactNode }) {
  return <ProfileFrame>{children}</ProfileFrame>;
}
