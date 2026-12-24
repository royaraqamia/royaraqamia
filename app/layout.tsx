import type { Metadata } from 'next';
import { Suspense } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import './global.css';
import './toast.css';
import { RoyaToaster } from '@/frontend/ui/shared/toaster';
import { ErrorBoundary } from '@/frontend/ui/shared/error-boundary';
import { UIProvider } from '../frontend/state/UIContext';
import { NotificationProvider } from '../frontend/state/NotificationContext';
import { SessionProvider } from '../frontend/state/session-provider';
import { PostEngagementProvider } from '../frontend/state/community/post-engagement-provider';
import { HomeServicesProvider } from '../frontend/state/home-services-provider';
import { DirectionProvider } from '@radix-ui/react-direction';
import { PWAProvider } from '../frontend/ui/PWAProvider';
import { Navbar } from '../frontend/ui/Navbar';
import { QuranPlayerProvider } from '@/frontend/state/quran/player-context';
import { GlobalPlayer } from '@/frontend/ui/quran/global-player';
import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { ChatAudioFloat } from '@/frontend/ui/chat-audio/chat-audio-bar';
import { BottomTabBar } from '../frontend/ui/navbar/BottomTabBar';
import { SecondaryHeader } from '../frontend/ui/navbar/SecondaryHeader';
import { NavHistoryTracker } from '../frontend/ui/navbar/NavHistoryTracker';
import { ViewReturn } from '../frontend/ui/navbar/ViewReturn';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE_TEMPLATE } from '@/frontend/shared/metadata';
import { DIRECTION, getCanonicalOrigin } from '@/frontend/shared/constants';
import { ASSET_VERSION } from '@/backend/config/generated/asset-version';
import { ibmPlexSansArabic } from '@/frontend/shared/fonts';
import { RouteChangeFocus } from '@/frontend/ui/RouteChangeFocus';
import { AppPerfObserver } from '@/frontend/ui/AppPerfObserver';
import { WebVitalsReporter } from '@/frontend/ui/WebVitalsReporter';
import { ScrollbarReveal } from '@/frontend/ui/ScrollbarReveal';
import { AssistantLauncher } from '@/frontend/ui/assistant/assistant-launcher';
import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';
import { LastSeenHeartbeat } from '@/frontend/ui/presence/last-seen-heartbeat';
import { APPEARANCE_BOOTSTRAP, APPEARANCE_THEME_COLOR } from '@/frontend/state/appearance';

const designTokensCss = (() => {
  try {
    return readFileSync(
      join(process.cwd(), 'public', 'design-system', 'lib', 'design-tokens.css'),
      'utf8'
    );
  } catch {
    return null;
  }
})();

// Content-hashed cache-buster for the PWA/favicon assets. Same token the
// manifest and service worker build from, so every surface points at one URL set.
const ASSET_QUERY = `?v=${ASSET_VERSION}`;

export const metadata: Metadata = {
  title: {
    default: SITE_NAME,
    template: SITE_TITLE_TEMPLATE,
  },
  description: SITE_DESCRIPTION,
  keywords: [
    'رؤيَة رقَميَّة',
    'منصة عربية',
    'تطبيقات عربية',
    'مجتمع عربي',
    'أدوات رقمية',
    'القرآن الكريم',
    'أذكار',
    'ماسح QR',
    'أسعار الصرف',
    'أخبار اليوم',
    'التحقق من الشهادات',
    'مساعد نور الذكي',
    'تدريب إلكتروني',
    'استشارات تقنية',
    'تطوير مواقع',
    'منصة تدريب عربية',
    'e-learning Arabic',
    'Arabic apps',
    'digital tools',
    'Roya Raqamia',
  ],
  authors: [{ name: 'رؤيَة رقَميَّة' }],
  creator: 'رؤيَة رقَميَّة',
  publisher: 'رؤيَة رقَميَّة',
  metadataBase: new URL(getCanonicalOrigin()),
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: '/',
    siteName: SITE_NAME,
    locale: 'ar_SY',
    type: 'website',
    images: [
      {
        url: '/OG Image.webp',
        width: 1200,
        height: 630,
        alt: 'رؤيَة رقَميَّة',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    images: ['/OG Image.webp'],
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'رؤيَة رقَميَّة',
  },
  icons: [
    { rel: 'icon', url: `/favicon.ico${ASSET_QUERY}` },
    { rel: 'icon', type: 'image/png', sizes: '192x192', url: `/favicon-192x192.png${ASSET_QUERY}` },
    { rel: 'icon', type: 'image/png', sizes: '512x512', url: `/favicon-512x512.png${ASSET_QUERY}` },
    {
      rel: 'apple-touch-icon',
      sizes: '152x152',
      url: `/icons/apple-touch-icon-152x152.png${ASSET_QUERY}`,
    },
    {
      rel: 'apple-touch-icon',
      sizes: '180x180',
      url: `/icons/apple-touch-icon-180x180.png${ASSET_QUERY}`,
    },
  ],
  manifest: `/manifest.json${ASSET_QUERY}`,
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  // The layout viewport shrinks with the on-screen keyboard instead of being
  // covered by it. Without this a full-screen dialog keeps its `100dvh` height,
  // its footer stays below the keyboard, and Chrome pans the focused field up —
  // which is what slid the note/post composer's bottom bar over its text.
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir={DIRECTION} className={ibmPlexSansArabic.variable} suppressHydrationWarning>
      <head>
        {/* Paint the stored appearance before the body exists (ADR-0239). The
            class and attribute are both written here: `dark:` variants key off
            the class, the generated light palette keys off the attribute. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOTSTRAP }} />
        <meta name="theme-color" content={APPEARANCE_THEME_COLOR.dark} />
        {/* The digits face is in the body stack on every route, so it is the
            only Aref file worth preloading. Its own 2.4 KB subset means the
            58.6 KB Arabic heading face arrives only where a heading draws it. */}
        <link
          rel="preload"
          href="/fonts/Aref%20Ruqaa/ArefRuqaa-Digits.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {designTokensCss ? (
          <style dangerouslySetInnerHTML={{ __html: designTokensCss }} />
        ) : (
          <link rel="stylesheet" href="/design-system/lib/design-tokens.css" />
        )}
        {/* PWA/manifest metas come from `metadata` above — don't duplicate them here. */}
        <meta name="application-name" content="رؤيَة رقَميَّة" />
      </head>
      <body>
        <ErrorBoundary>
          <DirectionProvider dir={DIRECTION}>
            <QuranPlayerProvider>
              <ChatAudioProvider>
                <SessionProvider>
                  <PostEngagementProvider>
                    <HomeServicesProvider>
                      <UIProvider>
                        <NotificationProvider>
                          {/* No Vercel beacons: the origin is Render (ADR-0174), where
                          their endpoints 404 and the CSP never allowed the ingest
                          host, so each visit paid two failed requests (#1498). */}
                          <PWAProvider>
                            <LastSeenHeartbeat />
                            <RouteChangeFocus />
                            <AppPerfObserver />
                            <WebVitalsReporter />
                            <ScrollbarReveal />
                            {/* App chrome is route-aware: primary routes keep the top
                        nav + bottom tab bar, secondary pages swap both for a
                        floating back control. */}
                            <NavHistoryTracker />
                            {/* A tab's page returns to where it was left: a
                                device record of the offset, not a mounted tree
                                (ADR-0270, #2401). */}
                            <ViewReturn />
                            {/* The top nav is shell chrome, not a page's: one mount
                            here puts it on every page that wears the app chrome
                            (ADR-0149), and `/` reserves the same band it always
                            did. */}
                            <Navbar reserveSpace />
                            <SecondaryHeader />
                            {children}
                            <BottomTabBar />
                            <GlobalPlayer />
                            <ChatAudioFloat />
                            {/* The assistant's door is chrome, not a page: one
                            mount here puts it on every screen the member can
                            reach, including the ones added later (ADR-0143). */}
                            <AssistantLauncher />
                            {/* The assistant's eyes record where the member is
                            from the shell, before the panel's lazy chunk loads
                            (ADR-0181, decision 2). */}
                            <Suspense fallback={null}>
                              <ScreenContextPublisher />
                            </Suspense>
                          </PWAProvider>
                          <RoyaToaster />
                        </NotificationProvider>
                      </UIProvider>
                    </HomeServicesProvider>
                  </PostEngagementProvider>
                </SessionProvider>
              </ChatAudioProvider>
            </QuranPlayerProvider>
          </DirectionProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
