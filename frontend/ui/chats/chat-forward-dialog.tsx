'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Forward, Loader2, Search, Users, X } from 'lucide-react';
import { toast } from 'sonner';

import { getTeamSpecialists } from '@/frontend/api/chats';
import {
  forwardChatMessages,
  getForwardChatThreads,
  searchForwardMembers,
} from '@/frontend/api/chats/forward';
import { foldArabic } from '@/frontend/shared/arabic-fold';
import { cn } from '@/frontend/shared/cn';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogScrollArea,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { MemberAvatar } from '@/frontend/ui/shared/member-avatar';
import { MemberHandle } from '@/frontend/ui/shared/member-handle';
import type {
  ChatConversationSummary,
  ChatForwardMember,
  ChatForwardTargetInput,
  ChatMessage,
} from '@/shared/contracts/chat';
import { teamRequiresAppSentence } from '@/shared/contracts/team-constants';
import type { TeamSpecialist } from '@/shared/contracts/team';

import { AssistantMark } from './assistant-mark';
import { CHAT_FORWARD_COPY as COPY } from './chat-forward-copy';
import { CHAT_FORWARD_MESSAGE_COPY as MESSAGE_COPY } from './chat-forward-message-copy';
import { SpecialistMark } from './specialist-mark';

/** One selectable (or disabled) destination row in the forward picker. */
interface ForwardRow {
  key: string;
  label: string;
  subtitle: string | null;
  searchText: string;
  target: ChatForwardTargetInput | null;
  disabledReason?: string;
  avatar:
    | { kind: 'member'; name: string; avatarUrl: string | null }
    | { kind: 'specialist'; variant: number; name: string }
    | { kind: 'general' }
    | { kind: 'group' };
}

interface SelectedTarget {
  key: string;
  label: string;
  target: ChatForwardTargetInput;
}

interface MemberSearchState {
  term: string;
  rows: ChatForwardMember[];
  busy: boolean;
}

interface ForwardJob {
  sourceConversationId: string;
  messageIds: string[];
  targets: ChatForwardTargetInput[];
  labels: Record<string, string>;
}

function targetKey(target: ChatForwardTargetInput): string {
  return target.kind === 'conversation'
    ? `conversation:${target.conversationId}`
    : `agent:${target.specialistKey ?? 'general'}`;
}

function targetIdFor(target: ChatForwardTargetInput): string {
  return targetKey(target);
}

function rowKeyForMember(member: ChatForwardMember): string {
  return member.conversationId ? `conversation:${member.conversationId}` : `member:${member.id}`;
}

function memberLabel(member: Pick<ChatForwardMember, 'name' | 'username'>): string {
  return member.name ?? member.username;
}

function threadLabel(thread: ChatConversationSummary): string {
  if (thread.kind === 'agent') {
    return thread.specialistKey ? thread.title : MESSAGE_COPY.forwardGeneralAgent;
  }
  if (thread.kind === 'direct') {
    return thread.counterpart?.name ?? thread.counterpart?.username ?? thread.title;
  }
  return thread.title;
}

function threadRow(thread: ChatConversationSummary): ForwardRow {
  const label = threadLabel(thread);
  const avatar: ForwardRow['avatar'] =
    thread.kind === 'agent'
      ? thread.specialistKey
        ? {
            kind: 'specialist',
            variant: Math.min(Math.max(Math.trunc(thread.specialistMarkVariant ?? 1), 1), 12),
            name: thread.specialistName ?? thread.title,
          }
        : { kind: 'general' }
      : thread.kind === 'group'
        ? { kind: 'group' }
        : {
            kind: 'member',
            name: thread.counterpart?.name ?? thread.counterpart?.username ?? thread.title,
            avatarUrl: thread.counterpart?.avatarUrl ?? null,
          };
  const subtitle =
    thread.kind === 'direct' && thread.counterpart
      ? `@${thread.counterpart.username}`
      : thread.kind === 'group'
        ? COPY.forwardGroupSubtitle
        : thread.specialistKey
          ? (thread.specialistName ?? thread.title)
          : null;
  return {
    key: `conversation:${thread.id}`,
    label,
    subtitle,
    searchText: [
      label,
      subtitle ?? '',
      thread.title,
      thread.counterpart?.username ?? '',
      thread.counterpart?.name ?? '',
      thread.specialistName ?? '',
      thread.specialistKey ?? '',
    ].join(' '),
    target: { kind: 'conversation', conversationId: thread.id },
    avatar,
  };
}

function agentRow(entry: TeamSpecialist): ForwardRow {
  const missing = entry.requiredApps.filter((app) => !app.connected);
  const disabledReason =
    missing.length > 0
      ? teamRequiresAppSentence(missing.map((app) => app.name).join('، '))
      : undefined;
  return {
    key: `agent:${entry.key}`,
    label: entry.nameAr,
    subtitle: entry.roleAr,
    searchText: [entry.nameAr, entry.roleAr, entry.aliasLatin ?? '', entry.key].join(' '),
    target: disabledReason ? null : { kind: 'agent', specialistKey: entry.key },
    disabledReason,
    avatar: { kind: 'specialist', variant: entry.markVariant, name: entry.nameAr },
  };
}

function generalAgentRow(): ForwardRow {
  return {
    key: 'agent:general',
    label: MESSAGE_COPY.forwardGeneralAgent,
    subtitle: null,
    searchText: `${MESSAGE_COPY.forwardGeneralAgent} الوكيل العام general assistant`,
    target: { kind: 'agent', specialistKey: null },
    avatar: { kind: 'general' },
  };
}

function memberRow(member: ChatForwardMember): ForwardRow {
  const label = memberLabel(member);
  const conversationId = member.conversationId;
  return {
    key: rowKeyForMember(member),
    label,
    subtitle: `@${member.username}`,
    searchText: [label, member.username].join(' '),
    target: conversationId ? { kind: 'conversation', conversationId } : null,
    disabledReason: conversationId ? undefined : COPY.forwardMemberUnavailable,
    avatar: { kind: 'member', name: label, avatarUrl: member.avatarUrl },
  };
}

function RowAvatar({ avatar }: { avatar: ForwardRow['avatar'] }) {
  if (avatar.kind === 'general') {
    return <AssistantMark className="size-9" />;
  }
  if (avatar.kind === 'specialist') {
    return <SpecialistMark variant={avatar.variant} name={avatar.name} className="size-9" />;
  }
  if (avatar.kind === 'group') {
    return (
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <Users size={16} aria-hidden="true" />
      </span>
    );
  }
  return <MemberAvatar name={avatar.name} avatarUrl={avatar.avatarUrl} size="sm" ring={false} />;
}

function showForwardFailure(job: ForwardJob, targetId: string, reason?: string) {
  const label = job.labels[targetId] ?? '';
  const sentence = COPY.forwardFailed.replace('{name}', label);
  const target = job.targets.find((candidate) => targetIdFor(candidate) === targetId);
  if (!target) {
    toast.error(reason ? `${sentence} — ${reason}` : sentence);
    return;
  }
  toast.error(reason ? `${sentence} — ${reason}` : sentence, {
    action: {
      label: COPY.forwardRetry,
      onClick: () => startForward({ ...job, targets: [target] }),
    },
  });
}

function startForward(job: ForwardJob) {
  const toastId = toast.loading(COPY.forwardSending);
  void forwardChatMessages({
    sourceConversationId: job.sourceConversationId,
    messageIds: job.messageIds,
    targets: job.targets,
  })
    .then((response) => {
      toast.dismiss(toastId);
      if (!response.success) {
        const reason = response.error ?? COPY.forwardFailed.replace('{name}', '');
        for (const target of job.targets) {
          showForwardFailure(job, targetIdFor(target), reason.trim() || undefined);
        }
        return;
      }
      const results = response.results ?? [];
      const succeeded = results.filter((result) => result.success);
      const failed = results.filter((result) => !result.success);
      const missing = job.targets.filter(
        (target) => !results.some((result) => result.targetId === targetIdFor(target))
      );
      if (succeeded.length === 1) {
        const targetId = succeeded[0]!.targetId;
        toast.success(
          COPY.forwardSent.replace(
            '{name}',
            job.labels[targetId] ?? MESSAGE_COPY.forwardedUnknownSender
          )
        );
      } else if (succeeded.length > 1) {
        toast.success(COPY.forwardSentCount.replace('{count}', String(succeeded.length)));
      }
      for (const result of failed) {
        showForwardFailure(job, result.targetId, result.error);
      }
      for (const target of missing) {
        showForwardFailure(job, targetIdFor(target));
      }
    })
    .catch((error: unknown) => {
      toast.dismiss(toastId);
      const reason = error instanceof Error && error.message ? error.message : undefined;
      for (const target of job.targets) {
        showForwardFailure(job, targetIdFor(target), reason);
      }
    });
}

/**
 * The one forward picker shared by the thread and the assistant panel.
 *
 * It stays a modal/sheet because forwarding is a transient action over the
 * open conversation: the member picks one or more existing chats, an agent
 * role whose chat will be opened on demand, or types a member's name (a member
 * with no active direct chat stays disabled rather than creating a request).
 */
export function ChatForwardDialog({
  open,
  onOpenChange,
  sourceConversationId,
  messages,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceConversationId: string;
  messages: ChatMessage[];
  /** Called as soon as a send starts, so the surface can clear its selection. */
  onSent: () => void;
}) {
  const [query, setQuery] = useState('');
  const [threads, setThreads] = useState<ChatConversationSummary[]>([]);
  const [specialists, setSpecialists] = useState<TeamSpecialist[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<Map<string, SelectedTarget>>(new Map());
  const [memberState, setMemberState] = useState<MemberSearchState>({
    term: '',
    rows: [],
    busy: false,
  });
  const sendingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    sendingRef.current = false;
    setQuery('');
    setSelected(new Map());
    setMemberState({ term: '', rows: [], busy: false });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setLoadError(null);
    void Promise.all([
      getForwardChatThreads(),
      getTeamSpecialists().catch(() => [] as TeamSpecialist[]),
    ])
      .then(([page, catalogue]) => {
        if (!alive) return;
        setThreads(page.threads);
        setSpecialists(catalogue);
      })
      .catch(() => {
        if (alive) setLoadError(COPY.forwardLoadFailed);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, reloadKey]);

  const trimmedQuery = query.trim();
  const foldedQuery = foldArabic(trimmedQuery);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setMemberState({ term, rows: [], busy: false });
      return;
    }
    const controller = new AbortController();
    let alive = true;
    setMemberState((current) => ({
      term,
      rows: current.term === term ? current.rows : [],
      busy: true,
    }));
    const timer = setTimeout(() => {
      void searchForwardMembers(term, { signal: controller.signal })
        .then((rows) => {
          if (alive) setMemberState({ term, rows, busy: false });
        })
        .catch(() => {
          if (alive && !controller.signal.aborted) {
            setMemberState({ term, rows: [], busy: false });
          }
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const { chatRows, agentRows, memberRows } = useMemo(() => {
    const activeThreads = threads.filter(
      (thread) => thread.status === 'active' && thread.myStatus === 'active' && !thread.archivedAt
    );
    const chats = activeThreads.map(threadRow);
    const existingAgentKeys = new Set(
      activeThreads
        .filter((thread) => thread.kind === 'agent')
        .map((thread) => thread.specialistKey ?? null)
    );
    const agents: ForwardRow[] = [];
    if (!existingAgentKeys.has(null)) agents.push(generalAgentRow());
    for (const entry of specialists) {
      if (!existingAgentKeys.has(entry.key)) agents.push(agentRow(entry));
    }

    const matchesQuery = (row: ForwardRow) =>
      foldedQuery.length === 0 || foldArabic(row.searchText).includes(foldedQuery);
    const visibleChats = chats.filter(matchesQuery);
    const visibleAgents = agents.filter(matchesQuery);

    const currentMemberRows = memberState.term === trimmedQuery ? memberState.rows : [];
    const knownKeys = new Set([...visibleChats, ...visibleAgents].map((row) => row.key));
    const members: ForwardRow[] = [];
    for (const member of currentMemberRows) {
      const row = memberRow(member);
      if (knownKeys.has(row.key)) continue;
      knownKeys.add(row.key);
      members.push(row);
    }
    return { chatRows: visibleChats, agentRows: visibleAgents, memberRows: members };
  }, [threads, specialists, foldedQuery, memberState, trimmedQuery]);

  const memberBusy =
    trimmedQuery.length >= 2 && (memberState.term !== trimmedQuery || memberState.busy);
  const hasAnyRows = chatRows.length > 0 || agentRows.length > 0 || memberRows.length > 0;

  function toggle(row: ForwardRow) {
    if (!row.target) return;
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(row.key)) {
        next.delete(row.key);
      } else {
        next.set(row.key, { key: row.key, label: row.label, target: row.target! });
      }
      return next;
    });
  }

  function removeSelected(key: string) {
    setSelected((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }

  function send() {
    if (sendingRef.current || selected.size === 0 || messages.length === 0) return;
    sendingRef.current = true;
    const targets = [...selected.values()];
    const job: ForwardJob = {
      sourceConversationId,
      messageIds: messages.map((message) => message.id),
      targets: targets.map((entry) => entry.target),
      labels: Object.fromEntries(targets.map((entry) => [targetKey(entry.target), entry.label])),
    };
    startForward(job);
    onSent();
  }

  const selectedList = [...selected.values()];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        phone="sheet"
        className="grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-xl sm:max-h-[min(44rem,calc(100dvh_-_2rem))]"
      >
        <header className="shrink-0 border-b border-border/40 px-4 py-4 pe-12">
          <DialogTitle>{MESSAGE_COPY.forwardTitle}</DialogTitle>
          <DialogDescription className="mt-1 text-xs">
            {COPY.forwardMessageCount.replace('{count}', String(messages.length))} ·{' '}
            {COPY.forwardDescription}
          </DialogDescription>
        </header>

        <div className="shrink-0 space-y-3 border-b border-border/40 px-4 py-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/60"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={COPY.forwardSearchPlaceholder}
              aria-label={COPY.forwardSearchLabel}
              autoComplete="off"
              spellCheck={false}
              dir="auto"
              className="h-10 w-full rounded-xl border border-border/60 bg-muted/30 ps-9 pe-9 text-sm text-foreground outline-none placeholder:text-metadata transition-colors focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/20"
            />
            {query !== '' && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={COPY.forwardSearchClear}
                className="absolute inset-e-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          {selectedList.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-muted-foreground">
                {COPY.forwardSelected.replace('{count}', String(selectedList.length))}
              </p>
              <ul className="flex flex-wrap gap-1.5">
                {selectedList.map((entry) => (
                  <li key={entry.key}>
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 py-1 ps-2.5 pe-1 text-xs font-medium text-foreground">
                      <span className="truncate">{entry.label}</span>
                      <button
                        type="button"
                        onClick={() => removeSelected(entry.key)}
                        aria-label={COPY.forwardRemoveTarget.replace('{name}', entry.label)}
                        className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogScrollArea className="min-h-0 flex-1 px-2 py-2">
          {loading ? (
            <p
              role="status"
              className="flex items-center justify-center gap-2 px-4 py-10 text-xs text-muted-foreground"
            >
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {COPY.forwardLoading}
            </p>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <p role="alert" className="text-xs font-medium text-destructive">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                className="rounded-lg border border-border/60 px-3 py-1.5 text-xs font-bold text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary"
              >
                {COPY.forwardRetry}
              </button>
            </div>
          ) : !hasAnyRows && !memberBusy ? (
            <p className="px-4 py-10 text-center text-xs text-muted-foreground">
              {COPY.forwardNoResults}
            </p>
          ) : (
            <div className="space-y-3">
              {chatRows.length > 0 && (
                <ForwardSection
                  title={COPY.forwardChats}
                  rows={chatRows}
                  selected={selected}
                  onToggle={toggle}
                />
              )}
              {agentRows.length > 0 && (
                <ForwardSection
                  title={COPY.forwardAgents}
                  rows={agentRows}
                  selected={selected}
                  onToggle={toggle}
                />
              )}
              {memberRows.length > 0 && (
                <ForwardSection
                  title={COPY.forwardMembers}
                  rows={memberRows}
                  selected={selected}
                  onToggle={toggle}
                />
              )}
              {memberBusy && (
                <p
                  role="status"
                  className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
                >
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  {COPY.forwardSearching}
                </p>
              )}
            </div>
          )}
        </DialogScrollArea>

        <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-border/40 px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-xl px-4 py-2 text-sm font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              {COPY.forwardCancel}
            </button>
            <button
              type="button"
              onClick={send}
              disabled={selected.size === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Forward size={15} aria-hidden="true" />
              {COPY.forwardSend}
            </button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function ForwardSection({
  title,
  rows,
  selected,
  onToggle,
}: {
  title: string;
  rows: ForwardRow[];
  selected: Map<string, SelectedTarget>;
  onToggle: (row: ForwardRow) => void;
}) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 px-3 text-[11px] font-bold text-muted-foreground">{title}</h3>
      <ul className="space-y-0.5">
        {rows.map((row) => {
          const checked = selected.has(row.key);
          const disabled = !row.target;
          return (
            <li key={row.key}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={disabled ? undefined : checked}
                aria-disabled={disabled || undefined}
                onClick={() => onToggle(row)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-colors',
                  disabled
                    ? 'cursor-not-allowed opacity-55'
                    : 'hover:bg-muted/50 focus-visible:bg-accent focus-visible:outline-none',
                  checked && 'bg-primary/10 hover:bg-primary/15'
                )}
              >
                <RowAvatar avatar={row.avatar} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-foreground">
                    {row.label}
                  </span>
                  {row.subtitle && row.avatar.kind === 'member' && row.subtitle.startsWith('@') ? (
                    <MemberHandle username={row.subtitle.slice(1)} />
                  ) : row.subtitle ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {row.subtitle}
                    </span>
                  ) : null}
                  {row.disabledReason && (
                    <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <CircleAlert size={11} aria-hidden="true" />
                      {row.disabledReason}
                    </span>
                  )}
                </span>
                {!disabled && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-full border transition-colors',
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border/70 bg-background'
                    )}
                  >
                    {checked && <Check size={13} />}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
