import './app.css';
import type { Metadata } from 'next';
import { CommunityFrame } from './_components/community-frame';

export const metadata: Metadata = {
  title: {
    default: 'المجتمع',
    template: '%s | رؤيَة رقَميَّة',
  },
  description: 'اقرأ أحدث المنشورات من رؤيَة رقَميَّة.',
};

export default function CommunityLayout({ children }: { children: React.ReactNode }) {
  return <CommunityFrame>{children}</CommunityFrame>;
}
