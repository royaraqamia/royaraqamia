import './app.css';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { identity } from '@/backend/config/identity';

export const metadata: Metadata = {
  title: 'لوحة التحكم',
  robots: { index: false, follow: false },
};

// The single guard for the whole Admin Console. Sections below only worry about
// their own width, header and navigation — never about authentication.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const resolution = await identity.resolveAdmin();

  if (resolution.kind === 'forbidden') {
    redirect('/');
  }
  if (resolution.kind === 'anonymous') {
    redirect('/auth/login?redirect=/admin');
  }

  return (
    <div className="bg-background text-foreground flex min-h-dvh flex-col">
      <main id="main-content" className="flex-1 pt-6">
        {children}
      </main>
    </div>
  );
}
