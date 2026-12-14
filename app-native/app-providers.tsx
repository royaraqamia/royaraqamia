'use client';

import { DirectionProvider } from '@radix-ui/react-direction';

import { DIRECTION } from '@/frontend/shared/constants';
import { ChatAudioProvider } from '@/frontend/state/chats/chat-audio-context';
import { PostEngagementProvider } from '@/frontend/state/community/post-engagement-provider';
import { HomeServicesProvider } from '@/frontend/state/home-services-provider';
import { NotificationProvider } from '@/frontend/state/NotificationContext';
import { QuranPlayerProvider } from '@/frontend/state/quran/player-context';
import { SessionProvider } from '@/frontend/state/session-provider';
import { UIProvider } from '@/frontend/state/UIContext';
import { ErrorBoundary } from '@/frontend/ui/shared/error-boundary';
import { RoyaToaster } from '@/frontend/ui/shared/toaster';

/**
 * The app target's provider stack (#2504, ADR-0146), shared by every document.
 *
 * This is `app/layout.tsx`'s stack, deliberately: the door's strip reads
 * `HomeServicesProvider`, which reads the session, and every surface reads the
 * same contexts it reads on the site. Dropping one would not fail to compile —
 * it would paint a screen whose apps believe they are somewhere else.
 *
 * What is *not* here is the chrome: the navbar, the bottom bar, the player bar,
 * the assistant launcher and the route markers are the shell's, and the shell's
 * chrome is phase 6's. A document draws the screen the issue names.
 */
export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ErrorBoundary>
      <DirectionProvider dir={DIRECTION}>
        <QuranPlayerProvider>
          <ChatAudioProvider>
            <SessionProvider>
              <PostEngagementProvider>
                <HomeServicesProvider>
                  <UIProvider>
                    <NotificationProvider>
                      {children}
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
  );
}
