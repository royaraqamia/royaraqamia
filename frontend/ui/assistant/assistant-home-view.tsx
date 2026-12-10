'use client';

import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpLeft, Brain, Camera, Pencil, RotateCcw, Search, X } from 'lucide-react';

import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { getTeamSpecialists } from '@/frontend/api/chats';
import { writeAssistantSnapshot } from '@/frontend/api/chats/assistant-cache';
import { siteTitle } from '@/frontend/shared/metadata';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useSession } from '@/frontend/state/session-provider';
import {
  loadAssistantIdentities,
  putAssistantIdentity,
  useAssistantIdentities,
} from '@/frontend/state/assistant-identity-cache';
import { AssistantOrb } from '@/frontend/ui/assistant/assistant-orb';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import { MessageCta } from '@/frontend/ui/shared/message-cta';
import { PROFILE_CHAT_COPY } from '@/frontend/ui/shared/profile-chat-copy';
import { ProfileHeader } from '@/frontend/ui/shared/profile-header';
import { SearchField } from '@/frontend/ui/shared/search-field';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import {
  ASSISTANT_KEY_DEFAULT,
  type AssistantIdentity,
} from '@/shared/contracts/assistant-identity';
import type { TeamDivision, TeamSpecialist } from '@/shared/contracts/team';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';
import { SpecialistCard } from './specialist-card';

const AssistantIdentityDialog = dynamic(
  () =>
    import('@/frontend/ui/chats/specialist-identity-dialog').then(
      (mod) => mod.SpecialistIdentityDialog
    ),
  { ssr: false }
);

const AssistantAvatarDialog = dynamic(
  () =>
    import('@/frontend/ui/chats/assistant-avatar-dialog').then((mod) => mod.AssistantAvatarDialog),
  { ssr: false }
);

/**
 * `/assistant` is «الفريق», the roster's door (ADR-0234, #2012).
 *
 * The hub hires a specialist or opens a draft with the general assistant; it
 * does not list conversations. Every conversation lives in the Chats tab, which
 * is the one inbox for direct, group and agent threads. Name, voice, tone and
 * note are edited from a card; the face has its own dialog, drawn from the same
 * component as the account's face.
 */

/** The card that opened a draft, remembered across the navigation. */
const FOCUS_KEY = 'royaraqamia:team:focus';

function rememberFocus(key: string): void {
  try {
    sessionStorage.setItem(FOCUS_KEY, key);
  } catch {
    // Private mode: the page still works, it just does not restore focus.
  }
}

/** Fold Arabic marks and the alef/ya/ta forms so «طبيب» finds «طبيب أسنان». */
function normalizeArabic(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase();
}

function divisionLabel(division: TeamDivision): string {
  return COPY.divisionLabels[division] ?? division;
}

function AssistantHomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  /** A specialist's thread header opens their own card in the hero slot. */
  const pinnedKey = searchParams.get('specialist');
  const {
    user,
    isLoading: isSessionLoading,
    assistantVoice,
    refreshAssistantIdentity,
  } = useSession();
  const identities = useAssistantIdentities();
  const { identity: localIdentity } = useLocalIdentity();

  const [identity, setIdentity] = useState<AssistantIdentity | null>(null);
  const [directory, setDirectory] = useState<TeamSpecialist[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [query, setQuery] = useState('');
  const [identityKey, setIdentityKey] = useState<string | null>(null);
  const [avatarKey, setAvatarKey] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const lastTrigger = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    setIsLoading(true);
    try {
      const [identityResult, specialists] = await Promise.all([
        getAssistantIdentity(),
        getTeamSpecialists(),
      ]);
      if (!identityResult.success || !identityResult.identity) {
        setLoadFailed(true);
        return;
      }
      setIdentity(identityResult.identity);
      setDirectory(specialists);
    } catch {
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isSessionLoading || !user) return;
    void load();
  }, [isSessionLoading, user, load]);

  useEffect(() => {
    if (user) void loadAssistantIdentities();
  }, [user]);

  useEffect(() => {
    setImageFailed(false);
  }, [identity?.avatarUrl]);

  /**
   * The tab carries the name the member gave the assistant or the specialist
   * they pinned — the page itself has no heading any more (ADR-0229's
   * 2026-12-08 amendment). It is written here because the identity is a client
   * read; the layout deliberately declares no static title to fight it.
   */
  useEffect(() => {
    if (!identity) return;
    const pinnedEntry = pinnedKey ? directory.find((entry) => entry.key === pinnedKey) : null;
    document.title = siteTitle(
      pinnedEntry ? (identities[pinnedEntry.key]?.customName ?? pinnedEntry.nameAr) : identity.name
    );
  }, [identity, pinnedKey, directory, identities]);

  // Returning from a draft puts focus back on the card that opened it.
  useEffect(() => {
    if (isLoading || !identity) return;
    let key: string | null;
    try {
      key = sessionStorage.getItem(FOCUS_KEY);
      if (key) sessionStorage.removeItem(FOCUS_KEY);
    } catch {
      return;
    }
    if (!key) return;
    document.querySelector<HTMLElement>(`[data-specialist-key="${key}"]`)?.focus();
  }, [isLoading, identity]);

  // The roster is already in memory: defer the filter so typing never waits on
  // a card tree re-render (the field stays responsive on a slow phone).
  const deferredQuery = useDeferredValue(query.trim());
  const normalizedQuery = normalizeArabic(deferredQuery);
  const filtered = useMemo(
    () =>
      directory.filter(
        (entry) =>
          normalizedQuery === '' ||
          normalizeArabic(
            `${entry.nameAr} ${entry.roleAr} ${divisionLabel(entry.division)} ${entry.aliasLatin ?? ''} ${entry.key}`
          ).includes(normalizedQuery)
      ),
    [directory, normalizedQuery]
  );

  const groups = useMemo(() => {
    const byDivision = new Map<TeamDivision, TeamSpecialist[]>();
    for (const entry of filtered) {
      const list = byDivision.get(entry.division) ?? [];
      list.push(entry);
      byDivision.set(entry.division, list);
    }
    return [...byDivision.entries()];
  }, [filtered]);

  /** The pinned specialist is shown once, in the hero slot, never twice. */
  const pinned = pinnedKey ? (directory.find((entry) => entry.key === pinnedKey) ?? null) : null;
  const groupsForList = pinned
    ? groups
        .map(
          ([division, entries]) =>
            [division, entries.filter((entry) => entry.key !== pinned.key)] as const
        )
        .filter(([, entries]) => entries.length > 0)
    : groups;

  const openDraft = (key: string, trigger?: HTMLButtonElement) => {
    lastTrigger.current = trigger ?? null;
    rememberFocus(key);
    const queryString =
      key === ASSISTANT_KEY_DEFAULT ? '' : `?specialist=${encodeURIComponent(key)}`;
    router.push(`/chats/new${queryString}`);
  };

  const editIdentity = (key: string) => setIdentityKey(key);
  const editAvatar = (key: string) => setAvatarKey(key);

  const onIdentitySaved = (next: AssistantIdentity, key: string) => {
    putAssistantIdentity(key, next);
    if (key !== ASSISTANT_KEY_DEFAULT) return;
    setIdentity(next);
    writeAssistantSnapshot(localIdentity, { name: next.name });
    void refreshAssistantIdentity();
  };

  const onAvatarSaved = (avatarUrl: string | null, key: string) => {
    const current = identities[key];
    if (current) putAssistantIdentity(key, { ...current, avatarUrl });
    if (key !== ASSISTANT_KEY_DEFAULT) return;
    setIdentity((value) => (value ? { ...value, avatarUrl } : value));
  };

  if (isSessionLoading) {
    return <HomeSkeleton />;
  }

  if (!user) {
    return (
      <LockedCard
        title={COPY.guestTitle}
        body={COPY.guestBody}
        href={`/auth/login?redirect=${encodeURIComponent('/assistant')}`}
        ctaLabel={COPY.signIn}
      />
    );
  }

  if (isLoading && !identity) {
    return <HomeSkeleton />;
  }

  if (loadFailed && !identity) {
    return (
      <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-center">
        <p className="text-sm font-bold text-destructive">{COPY.loadFailed}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <RotateCcw aria-hidden="true" className="h-4 w-4" />
          <span>{COPY.retry}</span>
        </button>
      </div>
    );
  }

  if (!identity) return null;

  const showAvatar = Boolean(identity.avatarUrl) && !imageFailed;
  const onlineLabel = assistantOnlineLabels(assistantVoice).assistantOnline;

  return (
    <div className="space-y-8">
      {pinned ? (
        <SpecialistCard
          entry={pinned}
          identity={identities[pinned.key] ?? null}
          memberId={user.id}
          onlineLabel={onlineLabel}
          onStart={(target, trigger) => openDraft(target.key, trigger)}
          onEditIdentity={() => editIdentity(pinned.key)}
          onEditAvatar={() => editAvatar(pinned.key)}
          editing={identityKey === pinned.key || avatarKey === pinned.key}
          pinned
        />
      ) : (
        <GeneralCard
          identity={identity}
          memberId={user.id}
          showAvatar={showAvatar}
          onlineLabel={onlineLabel}
          onEditIdentity={() => editIdentity(ASSISTANT_KEY_DEFAULT)}
          onEditAvatar={() => editAvatar(ASSISTANT_KEY_DEFAULT)}
          onOpen={() => openDraft(ASSISTANT_KEY_DEFAULT)}
          onImageError={() => setImageFailed(true)}
        />
      )}

      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute inset-s-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/40"
        />
        <SearchField
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={COPY.searchLabel}
          placeholder={COPY.searchPlaceholder}
          dir={query ? 'auto' : 'rtl'}
        />
        {query !== '' && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={COPY.searchClear}
            className="absolute inset-e-3 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-muted-foreground/20 text-muted-foreground transition-colors hover:bg-muted-foreground/30"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label={COPY.sectionsAria} className="flex flex-col gap-2.5">
        <HomeRow href="/account/memory" icon={Brain} title={COPY.memoryTitle} />
      </nav>

      <section aria-label={COPY.rosterAria} className="space-y-3">
        {groupsForList.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/60 px-4 py-3 text-xs text-muted-foreground">
            {normalizedQuery === ''
              ? COPY.rosterEmpty
              : COPY.searchNoResults.replace('{query}', query.trim())}
          </p>
        ) : (
          groupsForList.map(([division, entries]) => (
            <div key={division} className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {divisionLabel(division)}
              </h3>
              <ul
                aria-label={`${COPY.rosterAria} — ${divisionLabel(division)}`}
                className="space-y-1.5"
              >
                {entries.map((entry) => (
                  <li key={entry.key}>
                    <SpecialistCard
                      entry={entry}
                      identity={identities[entry.key] ?? null}
                      memberId={user.id}
                      onlineLabel={onlineLabel}
                      onStart={(target, trigger) => openDraft(target.key, trigger)}
                      onEditIdentity={() => editIdentity(entry.key)}
                      onEditAvatar={() => editAvatar(entry.key)}
                      editing={identityKey === entry.key || avatarKey === entry.key}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      {identityKey && (
        <AssistantIdentityDialog
          open
          onOpenChange={(next) => {
            if (!next) setIdentityKey(null);
          }}
          assistantKey={identityKey}
          onSaved={(next) => onIdentitySaved(next, identityKey)}
        />
      )}

      {avatarKey && (
        <AssistantAvatarDialog
          open
          onOpenChange={(next) => {
            if (!next) setAvatarKey(null);
          }}
          assistantKey={avatarKey}
          displayName={identity.name}
          onSaved={(url) => onAvatarSaved(url, avatarKey)}
        />
      )}
    </div>
  );
}

/**
 * The hub is a prerendered document: the targeted card is read from the URL
 * inside a client Suspense boundary so no server `searchParams` read opts this
 * route out of the cache (ADR-0073).
 */
export function AssistantHomeView() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <AssistantHomeContent />
    </Suspense>
  );
}

function GeneralCard({
  identity,
  memberId,
  showAvatar,
  onlineLabel,
  onEditIdentity,
  onEditAvatar,
  onOpen,
  onImageError,
}: {
  identity: AssistantIdentity;
  memberId: string;
  showAvatar: boolean;
  onlineLabel: string;
  onEditIdentity: () => void;
  onEditAvatar: () => void;
  onOpen: () => void;
  onImageError: () => void;
}) {
  const face = (
    <button
      type="button"
      data-visual="assistant-avatar"
      onClick={onEditAvatar}
      aria-label={COPY.faceLabel.replace('{name}', identity.name)}
      className="group relative size-20 shrink-0 rounded-full transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span className="relative flex size-full items-center justify-center overflow-hidden rounded-full border border-primary/20 bg-primary/10 p-[2px]">
        <AssistantOrb className="size-full" online onlineLabel={onlineLabel} presenceSide="start" />
        {showAvatar && (
          <Image
            src={identity.avatarUrl!}
            alt=""
            width={80}
            height={80}
            unoptimized
            onError={onImageError}
            className="absolute inset-0 size-full object-cover"
          />
        )}
      </span>
      <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
        <Camera className="size-3" aria-hidden="true" />
      </span>
    </button>
  );

  return (
    <ProfileHeader
      memberId={memberId}
      avatar={face}
      dataVisual="assistant-general-hero"
      className="text-center"
    >
      <div className="min-w-0 w-full">
        {/* The pen trails the name without taking part in its width, so «نور»
            stays centred in the header at every breakpoint. */}
        <div className="relative mx-auto inline-flex max-w-full items-center">
          <h2
            id="hub-general-name"
            className="max-w-full truncate text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            {identity.name}
          </h2>
          <span className="absolute inset-s-full top-1/2 ms-1.5 flex -translate-y-1/2 items-center whitespace-nowrap">
            <button
              type="button"
              onClick={onEditIdentity}
              aria-label={`${COPY.generalEdit}: ${identity.name}`}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-card/60 text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <Pencil className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          <span
            data-visual="assistant-general-badge"
            className="shrink-0 rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[11px] font-bold text-muted-foreground"
          >
            {COPY.generalBadge}
          </span>
        </div>

        <MessageCta
          label={PROFILE_CHAT_COPY.message}
          onClick={onOpen}
          specialistKey={ASSISTANT_KEY_DEFAULT}
          className="mt-5"
        />
      </div>
    </ProfileHeader>
  );
}

function HomeRow({
  href,
  icon: Icon,
  title,
  body,
}: {
  href: string;
  icon: typeof Pencil;
  title: string;
  body?: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-2xl border border-border/50 bg-card/60 px-4 py-3.5 transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-bold text-foreground">{title}</span>
        {body ? <span className="block text-xs text-muted-foreground">{body}</span> : null}
      </span>
      <ArrowUpLeft aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="h-52 w-full animate-pulse rounded-3xl bg-muted/60" />
      <div className="h-11 w-full animate-pulse rounded-xl bg-muted/60" />
      <div className="h-20 w-full animate-pulse rounded-2xl bg-muted/60" />
      <span className="sr-only">{COPY.loading}</span>
    </div>
  );
}
