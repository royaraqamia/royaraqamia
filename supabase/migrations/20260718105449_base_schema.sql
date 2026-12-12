-- The base schema, as it stood when the first version was stamped.
--
-- 20260718105449 is the first version in the project's recorded history, and
-- all it ever carried was a comment: the schema before it was created on the
-- hosted project by hand. Nothing could rebuild a database from this
-- directory, so `supabase start`, a preview branch, a staging project and a
-- disaster that needs a replay rather than a restore all began with a missing
-- table (#2443, ADR-0273).
--
-- This file is that schema. It is reconstructed, not dumped: a dump taken
-- today also carries every object the 345 migrations after this one create,
-- and replaying them onto it collides. What is here is therefore exactly the
-- part no later migration creates —
--
--   * the eight tables production already had: `posts`, `users`,
--     `categories`, `expenses`, `habits`, `habit_logs`, `short_links`,
--     `analytics_events`, with the columns, keys, indexes, policies and
--     grants they had before 2026-07-19;
--   * the `post_status` enum those tables are typed by;
--   * `handle_new_user`, `update_updated_at`, `increment_otp_attempts` and
--     `rls_auto_enable`, the four `public` functions no migration defines;
--   * the `on_auth_user_created` trigger on `auth.users`.
--
-- Objects that look old but are not — `chat_blocks` (created by 20261103090000
-- and renamed by 20261128120000), `blog_categories` and `blog_tags` (created
-- and renamed by 20261002224417) — belong to the migrations that create them,
-- not here.
--
-- The proof that this is complete is the replay: every migration applies in
-- order onto an empty stack, and the resulting public schema matches production
-- column for column, constraint for constraint, index, policy and trigger
-- (`.github/workflows/db-replay.yml`, ADR-0273). The pgTAP suite joins that job
-- when #2445 makes it runnable. History is append-only from here; recovery from
-- data loss is still a restore, never a replay over a database that holds rows
-- (docs/supabase.md).

-- Baseline: what production already had before 20260718105449, the first
-- recorded migration (whose file was a placeholder for it). Only the tables
-- no migration creates are reconstructed here; every object the later
-- history creates is deliberately absent, so the whole history replays onto
-- this schema. Reproducing production's pre-history shape is not required:
-- the final state after the replay is what has to match, and pgTAP is the
-- assertion that it does.

create type public.post_status as enum ('draft', 'published', 'scheduled');

-- public.handle_new_user: no migration defines it, so it predates the history
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.users (id, email, name, avatar_url, bio)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', ''),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', ''),
    COALESCE(NEW.raw_user_meta_data->>'bio', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$function$;

-- public.update_updated_at: no migration defines it, so it predates the history
CREATE OR REPLACE FUNCTION public.update_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

-- public.increment_otp_attempts: no migration defines it, so it predates the history
CREATE OR REPLACE FUNCTION public.increment_otp_attempts(row_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE new_count INT;
BEGIN
  UPDATE otp_codes SET attempts = attempts + 1 WHERE id = row_id RETURNING attempts INTO new_count;
  RETURN new_count;
END;
$function$;

-- public.rls_auto_enable: no migration defines it, so it predates the history
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

create table public.analytics_events (
  "id" uuid default gen_random_uuid() not null,
  "link_code" character varying(16),
  "clicked_at" timestamp with time zone default now() not null,
  "referrer" text,
  "user_agent" text,
  "ip_country" text
);

create table public.categories (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid,
  "name" text not null,
  "color_hex" text not null,
  "is_default" boolean default false not null,
  "created_at" timestamp with time zone default now() not null,
  "client_id" uuid,
  "updated_at" timestamp with time zone default now() not null,
  "deleted_at" timestamp with time zone
);

create table public.expenses (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "category_id" uuid not null,
  "amount" numeric(10,2) not null,
  "description" text,
  "date" date not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "client_id" uuid,
  "deleted_at" timestamp with time zone
);

create table public.habit_logs (
  "id" uuid default gen_random_uuid() not null,
  "habit_id" uuid not null,
  "date" date not null,
  "completed" boolean default false not null,
  "completed_at" timestamp with time zone,
  "user_id" uuid not null,
  "client_id" uuid,
  "updated_at" timestamp with time zone default now() not null,
  "deleted_at" timestamp with time zone
);

create table public.habits (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "frequency" text default 'daily'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "archived" boolean default false not null,
  "user_id" uuid not null,
  "client_id" uuid,
  "updated_at" timestamp with time zone default now() not null,
  "deleted_at" timestamp with time zone
);

create table public.posts (
  "id" uuid default gen_random_uuid() not null,
  "author_id" uuid not null,
  "slug" text not null,
  "content" text,
  "status" post_status default 'draft'::post_status not null,
  "cover_image" text,
  "meta_title" text,
  "meta_desc" text,
  "published_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "title" text
);

create table public.short_links (
  "code" character varying(16) not null,
  "original_url" text not null,
  "user_id" uuid,
  "created_at" timestamp with time zone default now() not null,
  "is_blocked" boolean default false not null,
  "updated_at" timestamp with time zone default now() not null,
  "client_id" uuid,
  "deleted_at" timestamp with time zone
);

create table public.users (
  "id" uuid not null,
  "email" text not null,
  "name" text,
  "avatar_url" text,
  "bio" text,
  "created_at" timestamp with time zone default now() not null
);

alter table public.analytics_events add constraint "analytics_events_pkey" PRIMARY KEY (id);

alter table public.categories add constraint "categories_pkey" PRIMARY KEY (id);

alter table public.expenses add constraint "expenses_pkey" PRIMARY KEY (id);

alter table public.habit_logs add constraint "habit_logs_pkey" PRIMARY KEY (id);

alter table public.habits add constraint "habits_pkey" PRIMARY KEY (id);

alter table public.posts add constraint "posts_pkey" PRIMARY KEY (id);
alter table public.posts add constraint "posts_slug_key" UNIQUE (slug);

alter table public.short_links add constraint "short_links_pkey" PRIMARY KEY (code);

alter table public.users add constraint "users_pkey" PRIMARY KEY (id);

alter table public.analytics_events add constraint "analytics_events_link_code_fkey" FOREIGN KEY (link_code) REFERENCES short_links(code) ON UPDATE CASCADE ON DELETE CASCADE;

alter table public.categories add constraint "categories_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.expenses add constraint "expenses_category_id_fkey" FOREIGN KEY (category_id) REFERENCES categories(id);
alter table public.expenses add constraint "expenses_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.habit_logs add constraint "habit_logs_habit_id_fkey" FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE;
alter table public.habit_logs add constraint "habit_logs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.habits add constraint "habits_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.posts add constraint "posts_author_id_fkey" FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE;

alter table public.short_links add constraint "short_links_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table public.users add constraint "users_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


CREATE UNIQUE INDEX categories_user_id_client_id_key ON public.categories USING btree (user_id, client_id);

CREATE UNIQUE INDEX expenses_user_id_client_id_key ON public.expenses USING btree (user_id, client_id);

CREATE UNIQUE INDEX habit_logs_user_id_client_id_key ON public.habit_logs USING btree (user_id, client_id);

CREATE UNIQUE INDEX habits_user_id_client_id_key ON public.habits USING btree (user_id, client_id);


CREATE UNIQUE INDEX short_links_user_id_client_id_key ON public.short_links USING btree (user_id, client_id);


alter table public.analytics_events enable row level security;
create policy "analytics_select" on public.analytics_events as permissive for select to public using ((EXISTS ( SELECT 1
   FROM short_links sl
  WHERE (((sl.code)::text = (analytics_events.link_code)::text) AND (sl.user_id = ( SELECT auth.uid() AS uid))))));

alter table public.categories enable row level security;
create policy "categories_delete" on public.categories as permissive for delete to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "categories_insert" on public.categories as permissive for insert to public with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "categories_select" on public.categories as permissive for select to public using (((user_id IS NULL) OR (( SELECT auth.uid() AS uid) = user_id)));
create policy "categories_update" on public.categories as permissive for update to public using ((( SELECT auth.uid() AS uid) = user_id));

alter table public.expenses enable row level security;
create policy "expenses_delete" on public.expenses as permissive for delete to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "expenses_insert" on public.expenses as permissive for insert to public with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "expenses_select" on public.expenses as permissive for select to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "expenses_update" on public.expenses as permissive for update to public using ((( SELECT auth.uid() AS uid) = user_id));

alter table public.habit_logs enable row level security;
create policy "habit_logs_delete" on public.habit_logs as permissive for delete to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "habit_logs_insert" on public.habit_logs as permissive for insert to public with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "habit_logs_select" on public.habit_logs as permissive for select to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "habit_logs_update" on public.habit_logs as permissive for update to public using ((( SELECT auth.uid() AS uid) = user_id));

alter table public.habits enable row level security;
create policy "habits_delete" on public.habits as permissive for delete to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "habits_insert" on public.habits as permissive for insert to public with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "habits_select" on public.habits as permissive for select to public using ((( SELECT auth.uid() AS uid) = user_id));
create policy "habits_update" on public.habits as permissive for update to public using ((( SELECT auth.uid() AS uid) = user_id));

alter table public.posts enable row level security;
create policy "posts_delete" on public.posts as permissive for delete to public using ((( SELECT auth.uid() AS uid) = author_id));
create policy "posts_insert" on public.posts as permissive for insert to public with check ((( SELECT auth.uid() AS uid) = author_id));
create policy "posts_update" on public.posts as permissive for update to public using ((( SELECT auth.uid() AS uid) = author_id));

alter table public.short_links enable row level security;

alter table public.users enable row level security;
create policy "Users can update own profile" on public.users as permissive for update to public using ((( SELECT auth.uid() AS uid) = id));
create policy "Users can view own profile" on public.users as permissive for select to public using ((( SELECT auth.uid() AS uid) = id));

grant select on public.analytics_events to anon;
grant delete on public.analytics_events to authenticated;
grant insert on public.analytics_events to authenticated;
grant select on public.analytics_events to authenticated;
grant update on public.analytics_events to authenticated;
grant delete on public.analytics_events to service_role;
grant insert on public.analytics_events to service_role;
grant maintain on public.analytics_events to service_role;
grant references on public.analytics_events to service_role;
grant select on public.analytics_events to service_role;
grant trigger on public.analytics_events to service_role;
grant truncate on public.analytics_events to service_role;
grant update on public.analytics_events to service_role;

grant select on public.categories to anon;
grant delete on public.categories to authenticated;
grant insert on public.categories to authenticated;
grant select on public.categories to authenticated;
grant update on public.categories to authenticated;
grant delete on public.categories to service_role;
grant insert on public.categories to service_role;
grant maintain on public.categories to service_role;
grant references on public.categories to service_role;
grant select on public.categories to service_role;
grant trigger on public.categories to service_role;
grant truncate on public.categories to service_role;
grant update on public.categories to service_role;

grant select on public.expenses to anon;
grant delete on public.expenses to authenticated;
grant insert on public.expenses to authenticated;
grant select on public.expenses to authenticated;
grant update on public.expenses to authenticated;
grant delete on public.expenses to service_role;
grant insert on public.expenses to service_role;
grant maintain on public.expenses to service_role;
grant references on public.expenses to service_role;
grant select on public.expenses to service_role;
grant trigger on public.expenses to service_role;
grant truncate on public.expenses to service_role;
grant update on public.expenses to service_role;

grant select on public.habit_logs to anon;
grant delete on public.habit_logs to authenticated;
grant insert on public.habit_logs to authenticated;
grant select on public.habit_logs to authenticated;
grant update on public.habit_logs to authenticated;
grant delete on public.habit_logs to service_role;
grant insert on public.habit_logs to service_role;
grant maintain on public.habit_logs to service_role;
grant references on public.habit_logs to service_role;
grant select on public.habit_logs to service_role;
grant trigger on public.habit_logs to service_role;
grant truncate on public.habit_logs to service_role;
grant update on public.habit_logs to service_role;

grant select on public.habits to anon;
grant delete on public.habits to authenticated;
grant insert on public.habits to authenticated;
grant select on public.habits to authenticated;
grant update on public.habits to authenticated;
grant delete on public.habits to service_role;
grant insert on public.habits to service_role;
grant maintain on public.habits to service_role;
grant references on public.habits to service_role;
grant select on public.habits to service_role;
grant trigger on public.habits to service_role;
grant truncate on public.habits to service_role;
grant update on public.habits to service_role;

grant select on public.posts to anon;
grant delete on public.posts to authenticated;
grant insert on public.posts to authenticated;
grant select on public.posts to authenticated;
grant update on public.posts to authenticated;
grant delete on public.posts to service_role;
grant insert on public.posts to service_role;
grant maintain on public.posts to service_role;
grant references on public.posts to service_role;
grant select on public.posts to service_role;
grant trigger on public.posts to service_role;
grant truncate on public.posts to service_role;
grant update on public.posts to service_role;

grant select on public.short_links to authenticated;
grant delete on public.short_links to service_role;
grant insert on public.short_links to service_role;
grant maintain on public.short_links to service_role;
grant references on public.short_links to service_role;
grant select on public.short_links to service_role;
grant trigger on public.short_links to service_role;
grant truncate on public.short_links to service_role;
grant update on public.short_links to service_role;

grant select on public.users to authenticated;
grant delete on public.users to service_role;
grant insert on public.users to service_role;
grant maintain on public.users to service_role;
grant references on public.users to service_role;
grant select on public.users to service_role;
grant trigger on public.users to service_role;
grant truncate on public.users to service_role;
grant update on public.users to service_role;

-- The platform default in public before 2026-10-30: each object a migration
-- creates inherits these, which is why those files do not repeat them.
-- 20261224000000 revokes the anon/authenticated half for everything created
-- after it and strips the privileges no caller uses, and that split — early
-- tables granted, later ones explicit — is what production has.
alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;

-- the auth.users trigger that mirrors a new signup into public.users
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
