-- Send the window with each Admin Console counter (audit #2165).
--
-- `list_user_usage` already reads `usage_limits.window` to decide which window
-- its `used` belongs to, but dropped the value from the payload. The console
-- therefore had no way to tell a daily allowance from a monthly one and the
-- label helper could only guess. Adding the field to the JSON it already builds
-- changes no cap and no count; the contract reads it as optional so an unapplied
-- database simply leaves the old label on screen.
--
-- Rollback: re-create this function from `20261029120000_plans_cap_items_and_count_actions.sql`
-- (the version without the `window` key in each counter).

create or replace function public.list_user_usage(
  p_search text default null,
  p_page integer default 1,
  p_page_size integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total integer;
  v_users jsonb;
begin
  with matched as (
    select u.id, u.name, u.email, u.is_admin
      from public.users u
     where v_term is null
        or u.name ilike '%' || v_term || '%'
        or u.email ilike '%' || v_term || '%'
  ),
  page_rows as (
    select
      m.id,
      m.name,
      m.email,
      m.is_admin,
      case
        when up.plan = 'pro' and up.expires_at is not null and up.expires_at > now()
          then 'pro'
        else 'free'
      end as plan,
      case
        when up.plan = 'pro' and up.expires_at is not null and up.expires_at > now()
          then up.expires_at
      end as expires_at
    from matched m
    left join public.user_plans up on up.user_id = m.id
    order by m.name nulls last, m.email
    limit v_size offset (v_page - 1) * v_size
  ),
  enriched as (
    select
      r.id,
      r.name,
      r.email,
      r.is_admin,
      r.plan,
      r.expires_at,
      (select count(*) from matched) as total,
      coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'key', s.key,
                   'label', s.label_ar,
                   'window', s.window,
                   'used', s.used,
                   'cap', s.cap
                 )
                 order by s.sort_order
               )
          from (
            select
              l.key,
              l.label_ar,
              l.window,
              l.sort_order,
              case
                when r.plan = 'pro' then l.pro_cap
                else l.free_cap
              end as cap,
              private.usage_count(
                l.key,
                r.id,
                null,
                null,
                case when l.window = 'daily' then private.damascus_day_start()
                     else '-infinity'::timestamptz end
              ) as used
            from public.usage_limits l
          ) s
      ), '[]'::jsonb) as counters
    from page_rows r
  )
  select
    coalesce(max(e.total), 0),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'userId', e.id,
          'name', e.name,
          'email', e.email,
          'plan', e.plan,
          'expiresAt', e.expires_at,
          'unlimited', e.is_admin,
          'counters', e.counters
        )
        order by e.name nulls last, e.email
      ),
      '[]'::jsonb
    )
  into v_total, v_users
  from enriched e;

  return jsonb_build_object(
    'total', v_total,
    'page', v_page,
    'pageSize', v_size,
    'users', v_users
  );
end;
$$;

revoke all on function public.list_user_usage(text, integer, integer) from public;
revoke all on function public.list_user_usage(text, integer, integer) from anon;
revoke all on function public.list_user_usage(text, integer, integer) from authenticated;
grant execute on function public.list_user_usage(text, integer, integer) to service_role;
