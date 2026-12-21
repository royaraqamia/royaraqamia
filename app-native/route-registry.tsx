'use client';

/**
 * The app shell's route table (ADR-0287): one lazy view per bundled pattern.
 *
 * The shell is one document (ADR-0287); this map is what turns a clean site
 * path into the view that draws it. Every loader uses a literal dynamic import
 * so Vite emits a route chunk with its stylesheet and the native graph gate can
 * walk it. Route components render inside the shell's one persistent provider
 * stack — they never mount AppProviders themselves.
 */

import type { ComponentType } from 'react';

export interface RouteViewProps {
  params: Readonly<Record<string, string>>;
}

export type RouteComponent = ComponentType<RouteViewProps>;
export type RouteLoader = () => Promise<{ default: RouteComponent }>;

/** Wraps a prop-less route view in the shape the shell renders. */
function fixed(Component: ComponentType): RouteComponent {
  function FixedRoute() {
    return <Component />;
  }
  return FixedRoute;
}

export const ROUTE_TITLES: Readonly<Record<string, string>> = {
  '/': 'رؤيَة رقَميَّة',
  '/news': 'أخبار اليوم | رؤيَة رقَميَّة',
  '/rates': 'أسعار الصَّرف | رؤيَة رقَميَّة',
  '/scan': 'ماسح QR و Barcode | رؤيَة رقَميَّة',
  '/quran': 'القرآن الكريم | رؤيَة رقَميَّة',
  '/quran/[surah]': 'القرآن الكريم | رؤيَة رقَميَّة',
  '/quran/page/[page]': 'المصحف الشريف | رؤيَة رقَميَّة',
  '/athkar': 'أذكار الصَّباح والمساء | رؤيَة رقَميَّة',
  '/athkar/evening': 'أذكار المساء | رؤيَة رقَميَّة',
  '/linksnap': 'رؤيَة رقَميَّة',
  '/habitflow': 'تتبُّع العادات | رؤيَة رقَميَّة',
  '/spendtrack': 'تتبُّع المصاريف | رؤيَة رقَميَّة',
  '/notes': 'الملاحظات | رؤيَة رقَميَّة',
  '/cards': 'بطاقات الاستذكار | رؤيَة رقَميَّة',
  '/cards/[deckId]': 'مجموعة بطاقات | رؤيَة رقَميَّة',
  '/cards/[deckId]/review': 'مراجعة بطاقات | رؤيَة رقَميَّة',
  '/calculator': 'الحاسبة | رؤيَة رقَميَّة',
  '/chats': 'المحادثات | رؤيَة رقَميَّة',
  '/chats/[id]': 'محادثة | رؤيَة رقَميَّة',
  '/chats/new': 'محادثة | رؤيَة رقَميَّة',
  '/chats/start': 'محادثة جديدة | رؤيَة رقَميَّة',
  '/community': 'المجتمع | رؤيَة رقَميَّة',
  '/community/following': 'المجتمع | رؤيَة رقَميَّة',
  '/community/[slug]': 'منشور | رؤيَة رقَميَّة',
  '/u/[username]': 'الملف الشخصي | رؤيَة رقَميَّة',
  '/u/[username]/followers': 'المتابِعون | رؤيَة رقَميَّة',
  '/u/[username]/following': 'المتابَعون | رؤيَة رقَميَّة',
  '/notifications': 'الإشعارات | رؤيَة رقَميَّة',
  '/account': 'حسابي | رؤيَة رقَميَّة',
  '/account/blocked': 'الأعضاء المحظورون | رؤيَة رقَميَّة',
  '/account/faq': 'الأسئلة الشَّائعة | رؤيَة رقَميَّة',
  '/account/plan': 'الاشتراك والاستهلاك | رؤيَة رقَميَّة',
  '/account/links': 'الرَّوابط المختصَرة | رؤيَة رقَميَّة',
  '/account/news': 'مصادر الأخبار | رؤيَة رقَميَّة',
  '/account/memory': 'الذَّاكرة | رؤيَة رقَميَّة',
  '/assistant': 'رؤيَة رقَميَّة',
  '/mcp/apps': 'متجر التطبيقات | رؤيَة رقَميَّة',
  '/mcp/apps/[id]': 'تطبيق مرتبط | رؤيَة رقَميَّة',
  '/mcp/guide': 'ربط الـ MCP | رؤيَة رقَميَّة',
  '/pricing': 'خطط التَّسعير | رؤيَة رقَميَّة',
  '/pricing/subscribe': 'الاشتراك في الخطَّة المدفوعة | رؤيَة رقَميَّة',
  '/auth/login': 'تسجيل الدُّخول',
  '/auth/error': 'خطأ في المصادقة',
  '/cards/shared/[token]': 'مجموعة مشتركة | رؤيَة رقَميَّة',
  '/linksnap/unlock/[code]': 'فتح رابط محمي',
  '/verify/[code]': 'التَّحقُّق من الشَّهادة | رؤيَة رقَميَّة',
};

export const ROUTE_LOADERS: Readonly<Record<string, RouteLoader>> = {
  '/': async () => {
    const { DoorApp } = await import('./entries/door/app');
    return { default: fixed(DoorApp) };
  },
  '/news': async () => {
    const { NewsDocument } = await import('./entries/news/app');
    return { default: fixed(NewsDocument) };
  },
  '/rates': async () => {
    const { RatesDocument } = await import('./entries/rates/app');
    return { default: fixed(RatesDocument) };
  },
  '/scan': async () => {
    const { ScanDocument } = await import('./entries/scan/app');
    return { default: fixed(ScanDocument) };
  },
  '/quran': async () => {
    const { QuranDocument } = await import('./entries/quran/app');
    return { default: fixed(QuranDocument) };
  },
  '/quran/[surah]': async () => {
    const { QuranSurahDocument } = await import('./entries/quran-surah/app');
    return {
      default: ({ params }) => {
        const raw = params.surah ?? '';
        const number = /^[0-9]+$/.test(raw) ? Number(raw) : null;
        return <QuranSurahDocument number={number} />;
      },
    };
  },
  '/quran/page/[page]': async () => {
    const { QuranPageDocument } = await import('./entries/quran-page/app');
    return {
      default: ({ params }) => {
        const raw = params.page ?? '';
        const number = /^[0-9]+$/.test(raw) ? Number(raw) : null;
        return <QuranPageDocument number={number} />;
      },
    };
  },
  '/athkar': async () => {
    const { AthkarDocument } = await import('./entries/athkar/app');
    return { default: fixed(AthkarDocument) };
  },
  '/athkar/evening': async () => {
    const { AthkarEveningDocument } = await import('./entries/athkar-evening/app');
    return { default: fixed(AthkarEveningDocument) };
  },
  '/linksnap': async () => {
    const { DoorApp } = await import('./entries/door/app');
    return { default: fixed(DoorApp) };
  },
  '/habitflow': async () => {
    const { HabitflowDocument } = await import('./entries/habitflow/app');
    return { default: fixed(HabitflowDocument) };
  },
  '/spendtrack': async () => {
    const { SpendtrackDocument } = await import('./entries/spendtrack/app');
    return { default: fixed(SpendtrackDocument) };
  },
  '/notes': async () => {
    const { NotesDocument } = await import('./entries/notes/app');
    return { default: fixed(NotesDocument) };
  },
  '/cards': async () => {
    const { CardsDocument } = await import('./entries/cards/app');
    return { default: fixed(CardsDocument) };
  },
  '/cards/[deckId]': async () => {
    const { CardsDeckDocument } = await import('./entries/cards-deck/app');
    return { default: ({ params }) => <CardsDeckDocument deckId={params.deckId ?? ''} /> };
  },
  '/cards/[deckId]/review': async () => {
    const { CardsReviewDocument } = await import('./entries/cards-review/app');
    return { default: ({ params }) => <CardsReviewDocument deckId={params.deckId ?? ''} /> };
  },
  '/calculator': async () => {
    const { CalculatorDocument } = await import('./entries/calculator/app');
    return { default: fixed(CalculatorDocument) };
  },
  '/chats': async () => {
    const { ChatsDocument } = await import('./entries/chats/app');
    return { default: fixed(ChatsDocument) };
  },
  '/chats/[id]': async () => {
    const { ChatThreadDocument } = await import('./entries/chats-thread/app');
    return { default: ({ params }) => <ChatThreadDocument conversationId={params.id ?? ''} /> };
  },
  '/chats/new': async () => {
    const { NewChatDocument } = await import('./entries/chats-new/app');
    return { default: fixed(NewChatDocument) };
  },
  '/chats/start': async () => {
    const { ChatsStartDocument } = await import('./entries/chats-start/app');
    return { default: fixed(ChatsStartDocument) };
  },
  '/community': async () => {
    const { CommunityDocument } = await import('./entries/community/app');
    return { default: fixed(CommunityDocument) };
  },
  '/community/following': async () => {
    const { CommunityFollowingDocument } = await import('./entries/community-following/app');
    return { default: fixed(CommunityFollowingDocument) };
  },
  '/community/[slug]': async () => {
    const { CommunityPostDocument } = await import('./entries/community-post/app');
    return { default: ({ params }) => <CommunityPostDocument slug={params.slug ?? ''} /> };
  },
  '/u/[username]': async () => {
    const { ProfileDocument } = await import('./entries/profile/app');
    return { default: ({ params }) => <ProfileDocument handle={params.username ?? ''} /> };
  },
  '/u/[username]/followers': async () => {
    const { ProfileFollowersDocument } = await import('./entries/profile-followers/app');
    return { default: ({ params }) => <ProfileFollowersDocument handle={params.username ?? ''} /> };
  },
  '/u/[username]/following': async () => {
    const { ProfileFollowingDocument } = await import('./entries/profile-following/app');
    return { default: ({ params }) => <ProfileFollowingDocument handle={params.username ?? ''} /> };
  },
  '/notifications': async () => {
    const { NotificationsDocument } = await import('./entries/notifications/app');
    return { default: fixed(NotificationsDocument) };
  },
  '/account': async () => {
    const { AccountDocument } = await import('./entries/account/app');
    return { default: fixed(AccountDocument) };
  },
  '/account/blocked': async () => {
    const { AccountBlockedDocument } = await import('./entries/account-blocked/app');
    return { default: fixed(AccountBlockedDocument) };
  },
  '/account/faq': async () => {
    const { AccountFaqDocument } = await import('./entries/account-faq/app');
    return { default: fixed(AccountFaqDocument) };
  },
  '/account/plan': async () => {
    const { AccountPlanDocument } = await import('./entries/account-plan/app');
    return { default: fixed(AccountPlanDocument) };
  },
  '/account/links': async () => {
    const { AccountLinksDocument } = await import('./entries/account-links/app');
    return { default: fixed(AccountLinksDocument) };
  },
  '/account/news': async () => {
    const { AccountNewsDocument } = await import('./entries/account-news/app');
    return { default: fixed(AccountNewsDocument) };
  },
  '/account/memory': async () => {
    const { AccountMemoryDocument } = await import('./entries/account-memory/app');
    return { default: fixed(AccountMemoryDocument) };
  },
  '/assistant': async () => {
    const { AssistantDocument } = await import('./entries/assistant/app');
    return { default: fixed(AssistantDocument) };
  },
  '/mcp/apps': async () => {
    const { McpAppsDocument } = await import('./entries/mcp-apps/app');
    return { default: fixed(McpAppsDocument) };
  },
  '/mcp/apps/[id]': async () => {
    const { McpConnectionDocument } = await import('./entries/mcp-app-detail/app');
    return { default: ({ params }) => <McpConnectionDocument connectionId={params.id ?? ''} /> };
  },
  '/mcp/guide': async () => {
    const { McpGuideDocument } = await import('./entries/mcp-guide/app');
    return { default: fixed(McpGuideDocument) };
  },
  '/pricing': async () => {
    const { PricingDocument } = await import('./entries/pricing/app');
    return { default: fixed(PricingDocument) };
  },
  '/pricing/subscribe': async () => {
    const { PricingSubscribeDocument } = await import('./entries/pricing-subscribe/app');
    return { default: fixed(PricingSubscribeDocument) };
  },
  '/auth/login': async () => {
    const { LoginDocument } = await import('./entries/auth-login/app');
    return { default: fixed(LoginDocument) };
  },
  '/auth/error': async () => {
    const { AuthErrorDocument } = await import('./entries/auth-error/app');
    return { default: fixed(AuthErrorDocument) };
  },
  '/cards/shared/[token]': async () => {
    const { CardsSharedDocument } = await import('./entries/cards-shared/app');
    return {
      default: ({ params }) => {
        let token = params.token ?? '';
        try {
          token = decodeURIComponent(token);
        } catch {
          // A malformed escape is the token the address carried; the server refuses it.
        }
        return <CardsSharedDocument token={token} />;
      },
    };
  },
  '/linksnap/unlock/[code]': async () => {
    const { LinksnapUnlockDocument } = await import('./entries/linksnap-unlock/app');
    return {
      default: ({ params }) => {
        let code = params.code ?? '';
        try {
          code = decodeURIComponent(code);
        } catch {
          // A malformed escape is the code the address carried; the server refuses it.
        }
        return <LinksnapUnlockDocument code={code} />;
      },
    };
  },
  '/verify/[code]': async () => {
    const { VerifyCodeDocument } = await import('./entries/verify-code/app');
    return {
      default: ({ params }) => (
        <VerifyCodeDocument code={(params.code ?? '').trim().toUpperCase()} />
      ),
    };
  },
};

export function routeLoader(pattern: string): RouteLoader | null {
  return ROUTE_LOADERS[pattern] ?? null;
}

export function routeTitle(pattern: string): string {
  return ROUTE_TITLES[pattern] ?? 'رؤيَة رقَميَّة';
}
