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
import { AssistantLauncher } from '@/frontend/ui/assistant/assistant-launcher';
import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';
import { ChatAudioFloat } from '@/frontend/ui/chat-audio/chat-audio-bar';
import { Navbar } from '@/frontend/ui/Navbar';
import { BottomTabBar } from '@/frontend/ui/navbar/BottomTabBar';
import { NavHistoryTracker } from '@/frontend/ui/navbar/NavHistoryTracker';
import { SecondaryHeader } from '@/frontend/ui/navbar/SecondaryHeader';
import { ViewReturn } from '@/frontend/ui/navbar/ViewReturn';
import { LastSeenHeartbeat } from '@/frontend/ui/presence/last-seen-heartbeat';
import { GlobalPlayer } from '@/frontend/ui/quran/global-player';
import { RouteChangeFocus } from '@/frontend/ui/RouteChangeFocus';
import { PWAProvider } from '@/frontend/ui/PWAProvider';
import { ScrollbarReveal } from '@/frontend/ui/ScrollbarReveal';
import { ErrorBoundary } from '@/frontend/ui/shared/error-boundary';
import { RoyaToaster } from '@/frontend/ui/shared/toaster';

/**
 * The app target's provider stack and chrome (#2504, #2514), shared by every
 * document.
 *
 * This is `app/layout.tsx`'s stack and shell chrome, deliberately: the door's
 * strip reads `HomeServicesProvider`, which reads the session, and every
 * surface reads the same contexts it reads on the site. The top nav, bottom tab
 * bar and secondary back header are the shell's, not a page's, so one mount here
 * puts them on every bundled document exactly as the root layout does on the
 * site. Without them a bundled screen had no way to reach `الحساب` or sign in.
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
                      <PWAProvider>
                        <LastSeenHeartbeat />
                        <RouteChangeFocus />
                        <ScrollbarReveal />
                        <NavHistoryTracker />
                        <ViewReturn />
                        <Navbar reserveSpace />
                        <SecondaryHeader />
                        {children}
                        <BottomTabBar />
                        <GlobalPlayer />
                        <ChatAudioFloat />
                        <AssistantLauncher />
                        <ScreenContextPublisher />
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
  );
}
