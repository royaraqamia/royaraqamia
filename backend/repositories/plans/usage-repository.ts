import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import {
  ActivationPayloadSchema,
  AdminPlansQuerySchema,
  AdminUserUsagePayloadSchema,
  OwnedItemStatesPayloadSchema,
  UsageOutcomePayloadSchema,
  UsageStatePayloadSchema,
  type ActivatePlanInput,
  type ActivationResult,
  type AssistantEventKey,
  type AdminPlansQuery,
  type AdminUserUsagePage,
  type OwnedItemKey,
  type OwnedItemState,
  type PlanLimit,
  type PlanQuota,
  type PlanSettings,
  type PlanActivationRecord,
  type TurnTopupInput,
  type UsageCounterKey,
  type UsageLimit,
  type UsageOutcome,
  type UsageState,
} from '@/shared/contracts/plans';

type PlanSettingsRow = Database['public']['Tables']['plan_settings']['Row'];
type PlanLimitRow = Database['public']['Tables']['plan_limits']['Row'];
type PlanQuotaRow = Database['public']['Tables']['plan_quotas']['Row'];
type UsageLimitRow = Database['public']['Tables']['usage_limits']['Row'];
type ActivationRow = Database['public']['Tables']['plan_activations']['Row'];

/** One counted action, as the caller knows it before the database resolves the subject. */
export interface RecordUsageInput {
  actionKey: UsageCounterKey;
  userId: string | null;
  visitorKey?: string | null;
  ipHash?: string | null;
  clientEventId?: string | null;
  dedupeKey?: string | null;
}

/** A product event: a ledger row with no cap and no allowance to spend. */
export interface RecordUsageEventInput {
  actionKey: AssistantEventKey;
  userId: string;
  dedupeKey: string;
}

/**
 * Everything the app knows about plans and allowances. The count, the cap and
 * the insert live in Postgres (ADR-0093), so this port is a set of calls rather
 * than an aggregate: a count computed in Node could not be serialised against a
 * concurrent request.
 */
export interface UsageRepository {
  getSettings(): Promise<PlanSettings>;
  listLimits(): Promise<PlanLimit[]>;
  listCounters(): Promise<UsageLimit[]>;
  listQuotas(): Promise<PlanQuota[]>;
  /** How many news cards this reader's plan may show. */
  newsCardCap(userId: string): Promise<number>;
  getState(userId: string): Promise<UsageState>;
  /** Each owned-item cap against what the account holds right now. */
  getOwnedItemStates(userId: string): Promise<OwnedItemState[]>;
  listActivations(userId: string): Promise<PlanActivationRecord[]>;
  /** Count one action, or answer that the allowance is used up. */
  record(input: RecordUsageInput): Promise<UsageOutcome>;
  /** Append a product event once. A replayed client key writes no second row. */
  recordEvent(input: RecordUsageEventInput): Promise<void>;
  /** Delete an event a failed action wrote. Scoped to its subject. */
  release(userId: string | null, eventId: string): Promise<boolean>;
  /** How many of an owned item the account currently holds (tombstones excluded). */
  countOwned(item: OwnedItemKey, userId: string): Promise<number>;
  activate(input: ActivatePlanInput & { activatedBy: string }): Promise<ActivationResult>;
  /** Grant a stackable pack of extra turns. A repeated provider event is idempotent. */
  grantTopup(input: TurnTopupInput): Promise<string>;
  userExists(userId: string): Promise<boolean>;
  listUsers(query: AdminPlansQuery): Promise<AdminUserUsagePage>;
}

function toSettings(row: PlanSettingsRow): PlanSettings {
  return {
    priceCents: row.price_cents,
    currency: row.currency,
    durationDays: row.duration_days,
  };
}

function toLimit(row: PlanLimitRow): PlanLimit {
  return {
    key: row.key,
    label: row.label_ar,
    visitorCap: row.visitor_cap,
    freeCap: row.free_cap,
    proCap: row.pro_cap,
    sortOrder: row.sort_order,
  };
}

function toQuota(row: PlanQuotaRow): PlanQuota {
  return {
    key: row.key,
    label: row.label_ar,
    visitorCap: row.visitor_cap,
    freeCap: row.free_cap,
    proCap: row.pro_cap,
    sortOrder: row.sort_order,
  };
}

function toUsageLimit(row: UsageLimitRow): UsageLimit {
  const window = row.window === 'monthly' || row.window === 'daily' ? row.window : 'lifetime';
  const secondary =
    row.secondary_window === 'monthly' || row.secondary_window === 'daily'
      ? row.secondary_window
      : row.secondary_window === 'lifetime'
        ? 'lifetime'
        : null;

  return {
    key: row.key,
    label: row.label_ar,
    window,
    visitorCap: row.visitor_cap,
    freeCap: row.free_cap,
    proCap: row.pro_cap,
    sortOrder: row.sort_order,
    secondaryWindow: secondary,
    secondaryVisitorCap: row.secondary_visitor_cap ?? undefined,
    secondaryFreeCap: row.secondary_free_cap ?? undefined,
    secondaryProCap: row.secondary_pro_cap ?? undefined,
  };
}

function toActivation(row: ActivationRow): PlanActivationRecord {
  return {
    id: row.id,
    plan: row.plan === 'pro' ? 'pro' : 'free',
    amountCents: row.amount_cents,
    currency: row.currency,
    method:
      row.method === 'shamcash' || row.method === 'efendim' || row.method === 'other'
        ? row.method
        : 'other',
    note: row.note,
    activatedAt: row.activated_at,
    expiresAt: row.expires_at,
  };
}

export class SupabaseUsageRepository implements UsageRepository {
  constructor(private readonly supabase: SupabaseClient<Database>) {}

  async getSettings(): Promise<PlanSettings> {
    const { data, error } = await this.supabase
      .from('plan_settings')
      .select('*')
      .eq('id', true)
      .single();

    if (error) throw error;
    return toSettings(data);
  }

  async listLimits(): Promise<PlanLimit[]> {
    const { data, error } = await this.supabase
      .from('plan_limits')
      .select('*')
      .order('sort_order', { ascending: true });

    if (error) throw error;
    return (data ?? []).map(toLimit);
  }

  async listCounters(): Promise<UsageLimit[]> {
    const { data, error } = await this.supabase
      .from('usage_limits')
      .select('*')
      .order('sort_order', { ascending: true });

    if (error) throw error;
    return (data ?? []).map(toUsageLimit);
  }

  async listQuotas(): Promise<PlanQuota[]> {
    const { data, error } = await this.supabase
      .from('plan_quotas')
      .select('*')
      .order('sort_order', { ascending: true });

    if (error) throw error;
    return (data ?? []).map(toQuota);
  }

  /**
   * The card allowance for one reader. Resolved in Postgres because the number
   * depends on the effective plan (an expired Pro is Free) and the Admin
   * exemption; a visitor has no account and never reaches this.
   */
  async newsCardCap(userId: string): Promise<number> {
    const { data, error } = await this.supabase.rpc('news_card_cap', { p_user_id: userId });

    if (error) throw error;
    return typeof data === 'number' ? data : 5;
  }

  async getState(userId: string): Promise<UsageState> {
    const { data, error } = await this.supabase.rpc('get_usage_counters', {
      p_user_id: userId,
    });

    if (error) throw error;
    const payload = UsageStatePayloadSchema.parse(data);

    return {
      plan: payload.plan,
      unlimited: payload.unlimited,
      expiresAt: payload.expiresAt,
      topupRemaining: payload.topupRemaining,
      counters: payload.counters.map((counter) => ({
        ...counter,
        key: counter.key as UsageCounterKey,
      })),
    };
  }

  /**
   * The owned-item caps for one account, each with what it already holds. The
   * count lives in Postgres (`private.owned_item_count`) so the page and the
   * create-time trigger cannot disagree about what an account owns.
   */
  async getOwnedItemStates(userId: string): Promise<OwnedItemState[]> {
    const { data, error } = await this.supabase.rpc('get_owned_item_states', {
      p_user_id: userId,
    });

    if (error) throw error;

    return OwnedItemStatesPayloadSchema.parse(data).map((item) => ({
      ...item,
      key: item.key as OwnedItemKey,
    }));
  }

  async listActivations(userId: string): Promise<PlanActivationRecord[]> {
    const { data, error } = await this.supabase
      .from('plan_activations')
      .select('*')
      .eq('user_id', userId)
      .order('activated_at', { ascending: false })
      .limit(50);

    if (error) throw error;
    return (data ?? []).map(toActivation);
  }

  async record(input: RecordUsageInput): Promise<UsageOutcome> {
    const { data, error } = await this.supabase.rpc('record_usage', {
      p_action_key: input.actionKey,
      p_user_id: input.userId,
      p_visitor_key: input.visitorKey ?? null,
      p_ip_hash: input.ipHash ?? null,
      p_client_event_id: input.clientEventId ?? null,
      p_dedupe_key: input.dedupeKey ?? null,
    });

    if (error) throw error;
    const payload = UsageOutcomePayloadSchema.parse(data);

    return {
      allowed: payload.allowed,
      duplicate: payload.duplicate,
      eventId: payload.eventId,
      state: { ...payload.counter, key: payload.counter.key as UsageCounterKey },
    };
  }

  async recordEvent(input: RecordUsageEventInput): Promise<void> {
    // The unique index on `(user_id, action_key, dedupe_key)` is partial, so
    // PostgREST cannot name it in `onConflict`. A plain insert plus the index's
    // own refusal makes a replayed client key one event, not two.
    const { error } = await this.supabase.from('usage_events').insert({
      action_key: input.actionKey,
      user_id: input.userId,
      dedupe_key: input.dedupeKey,
    });
    if (error && error.code !== '23505') throw error;
  }

  async release(userId: string | null, eventId: string): Promise<boolean> {
    const { data, error } = await this.supabase.rpc('release_usage', {
      p_event_id: eventId,
      p_user_id: userId,
    });

    if (error) throw error;
    return data === true;
  }

  /**
   * Counting is a read per table, not an aggregate in Postgres: the caps are a
   * product rule on top of ordinary tables, and a `count` per create keeps the
   * data model untouched. Tombstones are excluded — a deleted habit still grows
   * the history table, but it no longer holds a slot.
   *
   * This count feeds the fast pre-check only. The enforcement is the row-level
   * trigger in Postgres (`private.assert_owned_item_cap`, #526), which counts and
   * writes in one transaction; the two agree on every case listed here because
   * `private.owned_item_count` is the same map.
   */
  async countOwned(item: OwnedItemKey, userId: string): Promise<number> {
    switch (item) {
      case 'habits':
        return this.headCount(
          this.supabase
            .from('habits')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'expenses':
        return this.headCount(
          this.supabase
            .from('expenses')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'expense_categories':
        return this.headCount(
          this.supabase
            .from('categories')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'budgets':
        return this.headCount(
          this.supabase
            .from('budgets')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'short_links':
        // `short_links` is keyed by the code, not by an `id` column: selecting
        // `id` is a PostgREST 42703, and the cap check turned that into a 500 on
        // every signed-in create (#518 regression).
        return this.headCount(
          this.supabase
            .from('short_links')
            .select('code', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'community_drafts':
        return this.headCount(
          this.supabase
            .from('posts')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', userId)
            .is('deleted_at', null)
            .in('status', ['draft', 'scheduled'])
        );
      case 'community_published':
        return this.headCount(
          this.supabase
            .from('posts')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', userId)
            .is('deleted_at', null)
            .eq('status', 'published')
        );
      case 'community_tags':
        return this.headCount(
          this.supabase
            .from('community_tags')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
        );
      case 'community_categories':
        return this.headCount(
          this.supabase
            .from('community_categories')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
        );
      case 'quran_bookmarks':
        return this.headCount(
          this.supabase
            .from('quran_bookmarks')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'notes':
        return this.headCount(
          this.supabase
            .from('notes')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'chat_groups': {
        // A group is owned until its creator leaves it, and `created_by` never
        // changes — so the slot is the conversation minus the rosters where the
        // creator's own row went `left` (leaving is the exit; nothing is
        // hard-deleted). Two reads, on a pre-check that only runs on a create
        // and is bounded by the 20-group Pro cap.
        const { data: created, error } = await this.supabase
          .from('chat_conversations')
          .select('id')
          .eq('kind', 'group')
          .eq('created_by', userId);

        if (error) throw error;
        const ids = (created ?? []).map((row) => row.id);
        if (ids.length === 0) return 0;

        const { data: left, error: leftError } = await this.supabase
          .from('chat_participants')
          .select('conversation_id')
          .eq('user_id', userId)
          .eq('status', 'left')
          .in('conversation_id', ids);

        if (leftError) throw leftError;
        return ids.length - new Set((left ?? []).map((row) => row.conversation_id)).size;
      }
      case 'mcp_inbound_apps': {
        const { data, error } = await this.supabase
          .from('mcp_oauth_tokens')
          .select('client_id')
          .eq('user_id', userId)
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString());
        if (error) throw error;
        return new Set((data ?? []).map((row) => row.client_id)).size;
      }
      case 'mcp_outbound_apps':
        return this.headCount(
          this.supabase
            .from('mcp_connections')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .neq('status', 'revoked')
        );
      case 'mcp_connected_apps': {
        // One pool for both directions (ADR-0155): the inbound half counts the
        // app rather than the token (one grant may hold an access and a refresh
        // row), the outbound half counts one row per connection, and a revoked
        // connection frees its slot the moment it is revoked.
        const [inbound, outbound] = await Promise.all([
          this.supabase
            .from('mcp_oauth_tokens')
            .select('client_id')
            .eq('user_id', userId)
            .is('revoked_at', null)
            .gt('expires_at', new Date().toISOString()),
          this.supabase
            .from('mcp_connections')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .neq('status', 'revoked'),
        ]);

        if (inbound.error) throw inbound.error;
        if (outbound.error) throw outbound.error;

        return (
          new Set((inbound.data ?? []).map((row) => row.client_id)).size + (outbound.count ?? 0)
        );
      }
      case 'memories':
        // The same live rows the cap trigger counts. Tombstones rolled off at
        // the ceiling free a slot exactly as a forgotten fact does.
        return this.headCount(
          this.supabase
            .from('agent_memories')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'flashcard_decks':
        return this.headCount(
          this.supabase
            .from('flashcard_decks')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
      case 'flashcards':
        return this.headCount(
          this.supabase
            .from('flashcards')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .is('deleted_at', null)
        );
    }
  }

  async activate(input: ActivatePlanInput & { activatedBy: string }): Promise<ActivationResult> {
    const { data, error } = await this.supabase.rpc('activate_plan', {
      p_user_id: input.userId,
      p_activated_by: input.activatedBy,
      p_amount_cents: input.amountCents,
      p_method: input.method,
      p_note: input.note ?? null,
    });

    if (error) throw error;
    return ActivationPayloadSchema.parse(data);
  }

  async grantTopup(input: TurnTopupInput): Promise<string> {
    const { data, error } = await this.supabase.rpc('grant_turn_topup', {
      p_user_id: input.userId,
      p_turns: input.turns,
      p_amount_cents: input.amountCents,
      p_method: input.method,
      p_note: input.note ?? null,
      p_provider_event_id: input.providerEventId ?? null,
    });

    if (error) throw error;
    if (typeof data !== 'string') {
      throw new Error('The top-up grant did not return an id');
    }
    return data;
  }

  async userExists(userId: string): Promise<boolean> {
    const { data, error } = await this.supabase
      .from('users')
      .select('id')
      .eq('id', userId)
      .maybeSingle();

    if (error) throw error;
    return data !== null;
  }

  async listUsers(query: AdminPlansQuery): Promise<AdminUserUsagePage> {
    const parsed = AdminPlansQuerySchema.parse(query);
    const { data, error } = await this.supabase.rpc('list_user_usage', {
      p_search: parsed.search ?? null,
      p_page: parsed.page,
      p_page_size: parsed.pageSize,
    });

    if (error) throw error;
    const payload = AdminUserUsagePayloadSchema.parse(data);

    return {
      users: payload.users,
      total: payload.total,
      page: payload.page,
      pageSize: payload.pageSize,
    };
  }

  private async headCount(
    query: PromiseLike<{ count: number | null; error: unknown }>
  ): Promise<number> {
    const { count, error } = await query;
    if (error) throw error;
    return count ?? 0;
  }
}
