import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: ['.env.local', '.env'] });

/**
 * Bootstraps the Playwright test account: the `auth.users` row, the
 * `public.users` profile it owns, the plan the suite runs on, and the chats
 * fixture the offline spec reads.
 *
 *   node e2e/setup-test-user.ts                      # create/refresh the account, on Pro
 *   node e2e/setup-test-user.ts --purge-stale=90     # also drop fixtures older than 90 minutes
 *   node e2e/setup-test-user.ts --reset              # also purge everything the account owns
 *   node e2e/setup-test-user.ts --visual             # the visual gate's own account (#920)
 *
 * `--visual` reads `E2E_VISUAL_EMAIL` / `E2E_VISUAL_PASSWORD` instead of the
 * offline suite's pair. It provisions the gate's dedicated fixture account and
 * purges what it owns, so a recording never sees a previous capture's rows. Its
 * absence is a skip, not a failure: the capture then runs with no account and
 * records no evidence, which is how the gate distinguishes "declared" from
 * "captured" instead of recording the shared offline user.
 *
 * The chats fixture is a second, hidden account and one direct thread between
 * it and the test account, with one line from the peer: `e2e/chats-offline.spec.ts`
 * needs a conversation it owns, and the shared account otherwise holds none, so
 * the spec skipped on every run. `--visual` creates none of it: the visual
 * account signs in and owns fixtures the capture itself seeds and removes.
 *
 * Kept standalone on purpose — it imports nothing from the app and uses no path
 * aliases, so `node` runs it directly. (It used to import the app's logger
 * through `@/…`, which plain `node` cannot resolve, so the documented command
 * failed before it did anything. A bootstrap script that cannot run is worse
 * than no script: it is why the missing profile row went unnoticed.)
 *
 * Why the profile row matters: `public.users` is the table the schema points
 * its foreign keys at (`posts.author_id`, for one). A real signup writes that
 * row — but an account minted through the Admin API does not, and the app's
 * only automatic heal is the Google-OAuth branch in
 * `backend/middleware/session.ts`. Without it the account can sign in and read
 * everything, while every BlogPress create fails its foreign key with a 500,
 * which is exactly how `e2e/blogpress-offline.spec.ts` was failing — silently,
 * for as long as the suite was not run anywhere. The payload mirrors
 * `backend/repositories/users/user-profile-repository.ts#createIfAbsent`;
 * `username` is left out because a trigger fills it.
 *
 * Why the plan matters (ADR-0075): every create is gated by a standing
 * owned-item cap — 5 habits, 5 short links, 5 drafts on free, and 50 of each on
 * Pro since the caps were lowered (`plan_limits`, 2026-10-29) — and the suite
 * writes those items as its fixture. It also shares one account across runs, so
 * anything a failed spec cannot clean up accumulates. Once the account held more
 * than a cap, every creating spec was answered 402 `owned_item_cap` before it
 * could even run its cleanup, which is a deadlock: a permanent red check with
 * nothing wrong in the product. A Pro row gives the account more headroom, but
 * not unlimited: fifty links and fifty habits is a handful of runs, so
 * `--purge-stale` is what the offline job runs on every start — it drops rows
 * older than the job's own timeout, which can only be a dead run's leftovers,
 * never a run happening at the same time on another branch. `--reset` purges
 * everything and is the escape hatch for an account that is already poisoned; it
 * is deliberately not what the job runs, because two offline jobs can run at
 * once against this one account.
 *
 * Note: a verified `public.users` row is a member, so this account would be
 * listed in the community directory, the member search and the sitemap.
 * `hideProfile` sets the `is_hidden` flag (ADR-0127) on every run, so it is an
 * ordinary confirmed account the suite signs in as, and a row no public surface
 * names.
 *
 * It also refreshes the dev project's shared fixtures: the default SpendTrack
 * categories, a visible member for the follow-control roster, a two-story news
 * digest, and a few published fixture posts owned by the test account (the
 * public Community specs read feed cards and a long enough page). Production is
 * never a valid target: the guard below refuses it.
 */
const PRODUCTION_SUPABASE_REF = 'ievboaylytxgtijconak';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

if (!SUPABASE_URL) {
  console.error('NEXT_PUBLIC_SUPABASE_URL is not set; cannot prepare the E2E fixtures.');
  process.exit(1);
}

if (SUPABASE_URL.includes(PRODUCTION_SUPABASE_REF)) {
  console.error(
    `Refusing to prepare E2E fixtures against the production Supabase project (${PRODUCTION_SUPABASE_REF}); point NEXT_PUBLIC_SUPABASE_URL at the dev project.`
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!);

/** How long a bootstrap's Pro grant lasts; refreshed on every run. */
const PRO_DAYS = 3650;

/**
 * The other side of the chats fixture. A second confirmed account, hidden from
 * every public listing like the test account itself, that the suite never signs
 * in as: it exists so `chats-offline.spec.ts` has a conversation it owns.
 */
const PEER_EMAIL = 'e2e-peer@royaraqamia.test';
const PEER_NAME = 'E2E Peer';

/**
 * A visible member the roster follow-power specs can follow. The test account
 * and its peer are hidden, so without another visible member the signed-in
 * Community rail has no follow control to read.
 */
const VISIBLE_MEMBER_EMAIL = 'e2e-member@royaraqamia.test';
const VISIBLE_MEMBER_NAME = 'E2E Member';

/** The one line the peer leaves in the fixture thread, so the thread has a bubble. */
const FIXTURE_BODY = 'رسالة اختبار';

/**
 * The shared default SpendTrack categories. Production got them as seed data;
 * the dev project starts empty, so the expense dialog has no category option
 * until these rows exist. The ids match production so every run upserts the
 * same rows.
 */
const DEFAULT_CATEGORIES = [
  { id: '49f4f68c-799c-43b4-9704-b6fbdeba1a52', name: 'طعام', colorHex: '#FF6B6B' },
  { id: '9fe69d2e-298f-4378-91a9-eb9ecf255e41', name: 'نقل', colorHex: '#4ECDC4' },
  { id: 'f2e3e66e-f150-4244-b802-df2bf8d4fcc5', name: 'مرافق', colorHex: '#45B7D1' },
  { id: 'bf0c9c55-6bae-4c2b-b7d2-b6bb6970606a', name: 'ترفيه', colorHex: '#96CEB4' },
  { id: 'd8e318c2-1a22-40e9-81dc-fcc867465562', name: 'تسوق', colorHex: '#FFEAA7' },
  { id: '36fd2a52-1dac-4d3d-8c67-05f84aa00aaa', name: 'صحة', colorHex: '#DDA0DD' },
  { id: 'a1f7e7aa-4cc5-4e50-8ead-c340bfe8319d', name: 'تعليم', colorHex: '#98D8C8' },
  { id: 'a97f6156-dfa0-429b-ab41-9019ecc1b92d', name: 'إيجار', colorHex: '#F7DC6F' },
  { id: 'ff6f4045-6a02-48f3-8f9f-4fdaf3aadd1f', name: 'راتب', colorHex: '#82E0AA' },
  { id: '2335a897-cb50-4b3f-b3a4-6a6e06aeaf84', name: 'أخرى', colorHex: '#AEB6BF' },
] as const;

/**
 * The public news digest the offline snapshot spec reads. The dev project has
 * no nightly digest workflow, so one stable digest with two stories is upserted
 * each run under the current UTC day.
 */
const NEWS_FIXTURE_DIGEST_ID = '00000000-0000-4000-8000-000000000201';
const NEWS_FIXTURE_STORIES = [
  {
    id: '00000000-0000-4000-8000-000000000202',
    position: 1,
    headline_ar: 'منصة تجريبية تطلق تقريرها التقني الأول',
    summary_ar:
      'أعلنت فرق تطوير تجريبية عن إصدار أول تقرير لها يشرح كيف تبني منتجاتها وتختبر تحديثاتها قبل النشر.',
    why_it_matters_ar: 'التجربة الصغيرة قبل الإطلاق تكشف المشكلات مبكرًا.',
    source_id: 'e2e-fixture',
    source_name: 'وكالة التجربة',
    source_url: 'https://example.com/e2e-news-1',
  },
  {
    id: '00000000-0000-4000-8000-000000000203',
    position: 2,
    headline_ar: 'دراسة: الواجهات الواضحة تختصر وقت المهام اليومية',
    summary_ar:
      'خلصت دراسة تجريبية إلى أن تبسيط الخطوات في التطبيقات يقلل الأخطاء ويزيد رضا المستخدمين.',
    why_it_matters_ar: 'الوضوح يقلل التكرار ويسرّع الوصول إلى النتيجة.',
    source_id: 'e2e-fixture',
    source_name: 'وكالة التجربة',
    source_url: 'https://example.com/e2e-news-2',
  },
] as const;

/**
 * Published feed fixtures for the guest public specs (`view-return`,
 * `public-offline`). They are owned by the test account like its other rows and
 * upserted on id so every run leaves the same deterministic feed on the dev
 * project. Five cards give the mobile hub enough scroll room for the restore
 * assertion.
 */
const PUBLIC_FEED_FIXTURES = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    slug: 'e2e-public-fixture-1',
    content:
      'كيف نبني منتجًا رقميًّا يبدأ من مشكلة حقيقية؟\n\nنبدأ بالسؤال قبل الحل: من الشخص الذي يتعب اليوم، وما الخطوة التي يخاف أن يخطئ فيها؟ ثم نرسم أصغر طريق يوصله إلى نتيجة واضحة.',
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    slug: 'e2e-public-fixture-2',
    content:
      'الوضوح قبل الزخرفة.\n\nالواجهة التي تفهمها من أول نظر أفضل من الواجهة التي تحتاج شرحًا. اجعل المحتوى هو البطل، ودع الألوان والحركة يخدمان القراءة لا ينافسانها.',
  },
  {
    id: '00000000-0000-4000-8000-000000000103',
    slug: 'e2e-public-fixture-3',
    content:
      'العمل عن بُعد يحتاج طقسًا لا شعارات.\n\nساعة صباحية بلا إشعارات، ملف واضح لما يُنجز اليوم، ومراجعة قصيرة في نهاية اليوم. النظام الصغير الذي يصمد أفضل من الحماس الذي يذوب بعد أسبوع.',
  },
  {
    id: '00000000-0000-4000-8000-000000000104',
    slug: 'e2e-public-fixture-4',
    content:
      'السرعة ميزة، لكن الصدق أولًا.\n\nعندما يتأخر الاتصال قل ما يحدث، وعندما يفشل الطلب احفظ العمل واسمح بإعادة المحاولة. الثقة تُبنى حين يجد المستخدم طريقه بدل أن يخمّن.',
  },
  {
    id: '00000000-0000-4000-8000-000000000105',
    slug: 'e2e-public-fixture-5',
    content:
      'التعلّم يبدأ بمحاولة صغيرة.\n\nاختر مسألة واحدة، اكتب أصغر نسخة منها، واعرضها على شخص يستخدمها فعلًا. الملاحظات التي تعود من الاستخدام أصدق من عشر ساعات من التخمين.',
  },
] as const;

/** Refreshes the public Community cards the guest offline specs read. */
async function ensurePublicFeedFixtures(userId: string) {
  const now = Date.now();
  const rows = PUBLIC_FEED_FIXTURES.map((fixture, index) => {
    const stamp = new Date(now - index * 60_000).toISOString();
    return {
      id: fixture.id,
      author_id: userId,
      slug: fixture.slug,
      content: fixture.content,
      status: 'published',
      published_at: stamp,
      created_at: stamp,
      updated_at: stamp,
      community_visible: true,
      reading_time_minutes: 1,
      deleted_at: null,
    };
  });

  const { error } = await supabase.from('posts').upsert(rows, { onConflict: 'id' });
  if (error) {
    console.error(`Failed to seed the public Community fixtures: ${error.message} (${error.code})`);
    process.exit(1);
  }
  console.log(`Public Community fixtures ready: ${rows.length}`);
}

/** The shared default SpendTrack categories, present in production but not on a fresh dev project. */
async function ensureSpendTrackDefaults() {
  const rows = DEFAULT_CATEGORIES.map((category) => ({
    id: category.id,
    user_id: null,
    name: category.name,
    color_hex: category.colorHex,
    is_default: true,
    deleted_at: null,
  }));
  const { error } = await supabase.from('categories').upsert(rows, { onConflict: 'id' });
  if (error) {
    console.error(
      `Failed to seed the default SpendTrack categories: ${error.message} (${error.code})`
    );
    process.exit(1);
  }
  console.log(`Default SpendTrack categories ready: ${rows.length}`);
}

/** One published digest and two stories so the news-board snapshot spec has rows to paint. */
async function ensureNewsFixture() {
  const stamp = new Date().toISOString();
  const digest = {
    id: NEWS_FIXTURE_DIGEST_ID,
    digest_date: stamp.slice(0, 10),
    title: 'ملخَّص تجريبي لأخبار اليوم',
    lede: 'ملخَّص قصير لاختبار عرض الأخبار وحفظها دون اتصال.',
    story_count: NEWS_FIXTURE_STORIES.length,
    model: 'e2e-fixture',
    published_at: stamp,
  };
  const { error: digestError } = await supabase
    .from('news_digests')
    .upsert(digest, { onConflict: 'id' });
  if (digestError) {
    console.error(
      `Failed to seed the news digest fixture: ${digestError.message} (${digestError.code})`
    );
    process.exit(1);
  }

  const stories = NEWS_FIXTURE_STORIES.map((story) => ({
    ...story,
    digest_id: NEWS_FIXTURE_DIGEST_ID,
    source_published_at: stamp,
  }));
  let { error: storiesError } = await supabase
    .from('news_stories')
    .upsert(stories, { onConflict: 'id' });
  // A dev project that has not applied the drop-column migration yet still
  // requires the retired taxonomy columns; the fallback keeps this fixture
  // usable on both sides of the migration.
  if (storiesError?.code === '23502' && /category|region/.test(storiesError.message)) {
    const legacy = NEWS_FIXTURE_STORIES.map((story, index) => ({
      ...story,
      digest_id: NEWS_FIXTURE_DIGEST_ID,
      source_published_at: stamp,
      category: index === 0 ? 'tech' : 'economy',
      region: index === 0 ? 'world' : 'arab',
    }));
    ({ error: storiesError } = await supabase
      .from('news_stories')
      .upsert(legacy, { onConflict: 'id' }));
  }
  if (storiesError) {
    console.error(
      `Failed to seed the news stories fixture: ${storiesError.message} (${storiesError.code})`
    );
    process.exit(1);
  }
  console.log(`News digest fixture ready: 1 digest, ${stories.length} stories`);
}

/** The pair key the participants trigger writes, sorted the same way it sorts. */
function directKey(a: string, b: string): string {
  return [a, b].sort().join('|');
}

/** A short wait, used only to let a concurrent run finish writing the same pair. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The account's own product rows, children first, so a purge does not trip a
 * foreign key. These are the tables the offline suite writes — and the ones the
 * owned-item caps count.
 */
const OWNED_ITEMS: ReadonlyArray<{ table: string; owner: string; at?: string }> = [
  // A habit log is dated by the day it records, not by when the row was written.
  { table: 'habit_logs', owner: 'user_id', at: 'date' },
  { table: 'habits', owner: 'user_id' },
  { table: 'recurring_expenses', owner: 'user_id' },
  { table: 'expenses', owner: 'user_id' },
  { table: 'budgets', owner: 'user_id' },
  { table: 'categories', owner: 'user_id' },
  { table: 'notes', owner: 'user_id' },
  { table: 'short_links', owner: 'user_id' },
  { table: 'quran_reading_positions', owner: 'user_id' },
  { table: 'quran_bookmarks', owner: 'user_id' },
  { table: 'posts', owner: 'author_id' },
  { table: 'community_tags', owner: 'user_id' },
  { table: 'community_categories', owner: 'user_id' },
];

async function ensureProfile(id: string, email: string, name = 'E2E Test User') {
  const { error } = await supabase.from('users').insert({
    id,
    email,
    name,
    avatar_url: null,
    created_at: new Date().toISOString(),
  });

  // 23505 = unique_violation: the row is already there, and it is the
  // user-editable profile, so there is nothing to do and nothing to overwrite.
  if (error && error.code !== '23505') {
    console.error(`Failed to create the public.users row for ${email}: ${error.message}`);
    process.exit(1);
  }

  await hideProfile(id);
}

/**
 * Keep the account out of every public listing (ADR-0127).
 *
 * The row is a real, confirmed member, so without this flag the roster, the
 * member search, the sitemap and the chat picker name it. It is set on every
 * run, so the flag survives a re-provisioned account. On a branch whose
 * migration is not applied yet the column does not exist; that is a warning
 * rather than a failure, because the merge applies the migration and a
 * bootstrap that cannot run is worse than no bootstrap (the same rule
 * `isMissingFunction` follows).
 */
async function hideProfile(id: string) {
  const { error } = await supabase.from('users').update({ is_hidden: true }).eq('id', id);
  if (!error) return;

  if (isMissingColumn(error)) {
    console.warn(
      `users.is_hidden is not in this project yet (${error.message}); the merge applies the migration.`
    );
    return;
  }

  console.error(`Failed to hide the test account's profile row: ${error.message} (${error.code})`);
  process.exit(1);
}

/**
 * A function the migration in this branch adds is not in the linked project
 * until that migration is applied, and `migration-drift` only applies after a
 * merge. A pull request therefore runs against a project that does not have it
 * yet, so a bootstrap that refused there would be red for the whole branch over
 * something the merge resolves — the same "a script that cannot run is worse
 * than no script" this file already learned once.
 */
function isMissingFunction(error: { code?: string; message: string }): boolean {
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    error.message.includes('Could not find the function')
  );
}

/** The same branch-project rule for a column the merge adds. */
function isMissingColumn(error: { code?: string; message: string }): boolean {
  return (
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    error.message.includes("'is_hidden' column")
  );
}

/**
 * Put the account on Pro, extended from today on every run.
 *
 * A row is written directly rather than through `activate_plan`: that RPC
 * records an operator purchase (`plan_activations`, an `activated_by`), and this
 * is test scaffolding, not a sale.
 */
async function ensurePlan(userId: string) {
  const expiresAt = new Date(Date.now() + PRO_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from('user_plans')
    .upsert(
      { user_id: userId, plan: 'pro', expires_at: expiresAt, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    );

  if (error) {
    console.error(`Failed to put the test account on Pro: ${error.message} (${error.code})`);
    process.exit(1);
  }

  // Read the plan back through the same RPC the cap check uses, so a stale or
  // expired row cannot pass unnoticed. Where the function is not in the project
  // yet, read the row itself rather than fail: the merge applies the migration.
  const state = await supabase.rpc('get_usage_counters', { p_user_id: userId });
  let plan: string;

  if (state.error && !isMissingFunction(state.error)) {
    console.error(`Failed to read the test account's plan: ${state.error.message}`);
    process.exit(1);
  }

  if (state.error) {
    const row = await supabase
      .from('user_plans')
      .select('plan')
      .eq('user_id', userId)
      .maybeSingle();
    if (row.error) {
      console.error(`Failed to read the test account's plan row: ${row.error.message}`);
      process.exit(1);
    }
    plan = (row.data as { plan?: string } | null)?.plan ?? 'unknown';
    console.warn(
      `get_usage_counters is not in this project yet (${state.error.message}); ` +
        `read user_plans instead: ${plan}`
    );
  } else {
    plan = (state.data as { plan?: string } | null)?.plan ?? 'unknown';
  }

  console.log(`Test account is on plan: ${plan} (expires ${expiresAt})`);
  if (plan !== 'pro') {
    console.error('Expected the test account to resolve as Pro; the owned-item caps still apply.');
    process.exit(1);
  }
}

/**
 * Delete the account's product rows, so a run starts from an empty account.
 *
 * `olderThanMinutes` bounds it to what no live run can still be asserting on: a
 * job's whole lifetime is its 40-minute timeout, so anything older is a dead
 * run's leftovers. Without it, everything the account owns goes.
 */
async function resetOwnedItems(userId: string, olderThanMinutes?: number) {
  const cutoff =
    olderThanMinutes === undefined
      ? null
      : new Date(Date.now() - olderThanMinutes * 60 * 1000).toISOString();
  let failed = 0;

  for (const { table, owner, at = 'created_at' } of OWNED_ITEMS) {
    let query = supabase.from(table).delete({ count: 'exact' }).eq(owner, userId);
    if (cutoff) query = query.lt(at, cutoff);
    const { error, count } = await query;

    if (error) {
      failed += 1;
      console.error(`Could not purge ${table}: ${error.message} (${error.code})`);
      continue;
    }
    if (count) console.log(`Purged ${count} row(s) from ${table}`);
  }

  if (failed > 0) {
    console.error(`${failed} table(s) could not be purged; clean the account by hand.`);
    process.exit(1);
  }
  console.log(
    cutoff
      ? `Account reset: nothing older than ${cutoff} left.`
      : 'Account reset: no owned rows left.'
  );
}

/** `--purge-stale` with no value uses this, comfortably past the job's 40 minutes. */
const STALE_MINUTES_DEFAULT = 90;

/** The `--purge-stale[=<minutes>]` flag, or `null` when it was not passed. */
function staleMinutes(): number | null {
  const flag = process.argv.find((arg) => arg.startsWith('--purge-stale'));
  if (!flag) return null;

  const value = flag.includes('=') ? Number(flag.split('=')[1]) : STALE_MINUTES_DEFAULT;
  if (!Number.isFinite(value) || value < 0) {
    console.error(`--purge-stale takes a number of minutes, got: ${flag}`);
    process.exit(1);
  }
  return value;
}

/** An auth user by email, paging past the admin API's default page size. */
async function findAuthUserByEmail(email: string) {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      console.error(`Could not list the auth users: ${error.message}`);
      process.exit(1);
    }
    const found = data.users.find((user) => user.email === email);
    if (found) return found;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** Makes the fixture member visible so the signed-in roster has a follow control. */
async function showProfile(id: string) {
  const { error } = await supabase.from('users').update({ is_hidden: false }).eq('id', id);
  if (!error) return;

  if (isMissingColumn(error)) {
    console.warn(
      `users.is_hidden is not in this project yet (${error.message}); the fixture member stays visible.`
    );
    return;
  }

  console.error(`Failed to make the fixture member visible: ${error.message} (${error.code})`);
  process.exit(1);
}

/** The chats fixture's other member: confirmed, hidden, never signed in as. */
async function ensurePeer(): Promise<string> {
  const existing = await findAuthUserByEmail(PEER_EMAIL);
  if (existing) {
    await ensureProfile(existing.id, PEER_EMAIL, PEER_NAME);
    return existing.id;
  }

  // The password is never used: the suite does not sign in as the peer. It
  // still satisfies the project's character-class rule, or the Admin API refuses
  // the account.
  const generatedPassword = `${randomUUID()}Aa1!`;

  const { data, error } = await supabase.auth.admin.createUser({
    email: PEER_EMAIL,
    password: generatedPassword,
    email_confirm: true,
    user_metadata: { name: PEER_NAME },
  });

  if (error || !data.user) {
    console.error(`Failed to create the chats peer: ${error?.message ?? 'no user returned'}`);
    process.exit(1);
  }

  await ensureProfile(data.user.id, PEER_EMAIL, PEER_NAME);
  console.log(`Created the chats peer: ${PEER_EMAIL} (id: ${data.user.id})`);
  return data.user.id;
}

/** A visible fixture member so the signed-in Community roster has a follow button. */
async function ensureVisibleMember(): Promise<string> {
  const existing = await findAuthUserByEmail(VISIBLE_MEMBER_EMAIL);
  if (existing) {
    await ensureProfile(existing.id, VISIBLE_MEMBER_EMAIL, VISIBLE_MEMBER_NAME);
    await showProfile(existing.id);
    return existing.id;
  }

  const generatedPassword = `${randomUUID()}Aa1!`;
  const { data, error } = await supabase.auth.admin.createUser({
    email: VISIBLE_MEMBER_EMAIL,
    password: generatedPassword,
    email_confirm: true,
    user_metadata: { name: VISIBLE_MEMBER_NAME },
  });
  if (error || !data.user) {
    console.error(
      `Failed to create the visible member fixture: ${error?.message ?? 'no user returned'}`
    );
    process.exit(1);
  }

  await ensureProfile(data.user.id, VISIBLE_MEMBER_EMAIL, VISIBLE_MEMBER_NAME);
  await showProfile(data.user.id);
  console.log(`Created the visible member fixture: ${VISIBLE_MEMBER_EMAIL} (id: ${data.user.id})`);
  return data.user.id;
}

/**
 * Drops the direct thread between the two accounts, and any conversation a
 * crashed run left before its participants were written.
 *
 * The fixture is recreated right after, so the spec always reads a thread with
 * one line and an active peer rather than whatever an earlier run left.
 */
async function purgeChatFixture(
  userId: string,
  peerId: string,
  options: { reset: boolean; staleMinutes: number | null }
) {
  if (!options.reset && options.staleMinutes === null) return;

  const cutoff = options.reset ? 0 : Date.now() - (options.staleMinutes ?? 0) * 60_000;
  const candidates = new Map<string, string>();

  const byKey = await supabase
    .from('chat_conversations')
    .select('id, created_at')
    .eq('direct_key', directKey(userId, peerId));
  if (byKey.error) {
    console.error(`Could not read the chats fixture: ${byKey.error.message}`);
    process.exit(1);
  }
  for (const row of byKey.data ?? []) candidates.set(row.id, row.created_at);

  const incomplete = await supabase
    .from('chat_conversations')
    .select('id, created_at')
    .eq('created_by', userId)
    .eq('kind', 'direct')
    .is('direct_key', null);
  if (incomplete.error) {
    console.error(`Could not read unfinished chats fixtures: ${incomplete.error.message}`);
    process.exit(1);
  }
  for (const row of incomplete.data ?? []) candidates.set(row.id, row.created_at);

  let purged = 0;
  for (const [id, createdAt] of candidates) {
    if (Date.parse(createdAt) > cutoff) continue;
    const { error } = await supabase.from('chat_conversations').delete().eq('id', id);
    if (error) {
      console.error(`Could not purge the chats fixture ${id}: ${error.message}`);
      process.exit(1);
    }
    purged += 1;
  }
  if (purged > 0) console.log(`Purged ${purged} chats fixture row(s).`);
}

/**
 * The direct thread `chats-offline.spec.ts` reads: both sides active, one line
 * from the peer. Created once and reused while it is fresh; a participant write
 * that loses the unique direct key is answered by the other run's thread.
 */
async function ensureChatFixture(userId: string, peerId: string): Promise<string> {
  const key = directKey(userId, peerId);

  const find = async (): Promise<string | null> => {
    const { data, error } = await supabase
      .from('chat_conversations')
      .select('id')
      .eq('direct_key', key)
      .maybeSingle();
    if (error) {
      console.error(`Could not read the chats fixture: ${error.message}`);
      process.exit(1);
    }
    return data?.id ?? null;
  };

  const participantRows = (conversationId: string) => [
    {
      conversation_id: conversationId,
      user_id: userId,
      role: 'owner',
      status: 'active',
    },
    {
      conversation_id: conversationId,
      user_id: peerId,
      role: 'member',
      status: 'active',
    },
  ];

  /** A new row is stamped once; a state guard forbids moving it afterwards. */
  const withJoinedAt = (rows: ReturnType<typeof participantRows>) =>
    rows.map((row) => ({ ...row, joined_at: new Date().toISOString() }));

  let conversationId = await find();

  if (!conversationId) {
    const created = await supabase
      .from('chat_conversations')
      .insert({ kind: 'direct', created_by: userId })
      .select('id')
      .single();
    if (created.error || !created.data) {
      console.error(`Failed to create the chats fixture: ${created.error?.message ?? 'no row'}`);
      process.exit(1);
    }
    const createdId = created.data.id as string;

    const joined = await supabase
      .from('chat_participants')
      .insert(withJoinedAt(participantRows(createdId)));
    if (joined.error) {
      // The other side of the unique direct key won the race: drop ours and
      // read the thread it wrote instead.
      await supabase.from('chat_conversations').delete().eq('id', createdId);
      for (let attempt = 0; attempt < 10 && !conversationId; attempt += 1) {
        await sleep(500);
        conversationId = await find();
      }
      if (!conversationId) {
        console.error(`Failed to join the chats fixture: ${joined.error.message}`);
        process.exit(1);
      }
    } else {
      conversationId = createdId;
    }
  }

  if (!conversationId) {
    console.error('The chats fixture did not resolve to a conversation.');
    process.exit(1);
  }

  // A dead run can leave the request pending, or one row missing. Fill what is
  // absent (stamped once), then answer the request on what is already there.
  const present = await supabase
    .from('chat_participants')
    .select('user_id')
    .eq('conversation_id', conversationId);
  if (present.error) {
    console.error(`Could not read the chats fixture's roster: ${present.error.message}`);
    process.exit(1);
  }

  const presentIds = new Set((present.data ?? []).map((row) => row.user_id as string));
  const rows = participantRows(conversationId);
  const missing = rows.filter((row) => !presentIds.has(row.user_id));
  if (missing.length > 0) {
    const filled = await supabase.from('chat_participants').insert(withJoinedAt(missing));
    if (filled.error) {
      console.error(
        `Failed to complete the chats fixture ${conversationId}: ${filled.error.message}`
      );
      process.exit(1);
    }
  }

  const existing = rows.filter((row) => presentIds.has(row.user_id));
  if (existing.length > 0) {
    const reopened = await supabase
      .from('chat_participants')
      .upsert(existing, { onConflict: 'conversation_id,user_id' });
    if (reopened.error) {
      console.error(
        `Failed to reopen the chats fixture ${conversationId}: ${reopened.error.message}`
      );
      process.exit(1);
    }
  }

  const line = await supabase
    .from('chat_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .is('deleted_at', null);
  if (line.error) {
    console.error(`Could not read the chats fixture's lines: ${line.error.message}`);
    process.exit(1);
  }

  if ((line.count ?? 0) === 0) {
    const written = await supabase.from('chat_messages').insert({
      conversation_id: conversationId,
      sender_id: peerId,
      sender_kind: 'user',
      body: FIXTURE_BODY,
    });
    if (written.error) {
      console.error(`Failed to write the chats fixture's line: ${written.error.message}`);
      process.exit(1);
    }
  }

  console.log(`Chats fixture: ${conversationId} (peer ${PEER_EMAIL})`);
  return conversationId;
}

/** The project's password policy, as GoTrue words its refusal. */
const PASSWORD_POLICY_ERROR = 'Password should contain at least one character of each';

function isPasswordPolicyError(error: { message: string }): boolean {
  return error.message.includes(PASSWORD_POLICY_ERROR);
}

/**
 * Whether the account can already sign in with the configured password.
 *
 * An existing account may have been provisioned outside this script (the
 * visual fixture account is one), and the Admin API refuses to *set* a password
 * the project's policy rejects even when the stored one is exactly that value.
 * Signing in is the only way to tell "the policy refused the write" from "the
 * credential is wrong", so a refused write does not leave a capture signing in
 * with a password nobody checked.
 */
async function passwordWorks(email: string, password: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    console.warn(
      'NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set, so the stored password could not be verified against the configured one.'
    );
    return true;
  }
  const client = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  return !error;
}

/**
 * Creates or refreshes one ordinary account: a confirmed `auth.users` row, the
 * `public.users` profile the schema's foreign keys point at, and a Pro plan so
 * the owned-item caps do not turn a fixture into a false red (ADR-0075).
 *
 * The password is reset on every run so a re-provisioned account is usable, and
 * `ban_duration: 'none'` keeps a stale ban from turning the sign-in into a
 * product-looking failure. The profile is hidden (ADR-0127) so the account is
 * not a member any public listing names.
 */
async function ensureAccount(
  email: string,
  password: string,
  name = 'E2E Test User'
): Promise<string> {
  const existing = await findAuthUserByEmail(email);

  if (existing) {
    const { error } = await supabase.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      ban_duration: 'none',
    });
    if (error && isPasswordPolicyError(error)) {
      if (!(await passwordWorks(email, password))) {
        console.error(
          `The existing account ${email} cannot sign in with the configured password, and the project's policy refuses to set it: ${error.message}`
        );
        process.exit(1);
      }
      console.warn(
        `The configured password for ${email} is already in force but does not meet the project's policy, so it cannot be re-set; keeping it.`
      );
    } else if (error) {
      console.error(`Failed to refresh the account ${email}: ${error.message}`);
      process.exit(1);
    }
    await ensureProfile(existing.id, email, name);
    await ensurePlan(existing.id);
    console.log(`Account already exists: ${email} (id: ${existing.id})`);
    return existing.id;
  }

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
  });

  if (error) {
    if (isPasswordPolicyError(error)) {
      console.error(
        `The configured password for ${email} does not meet the project's password policy: ${error.message}`
      );
    } else {
      console.error(`Failed to create the account ${email}: ${error.message}`);
    }
    process.exit(1);
  }

  await ensureProfile(data.user.id, email, name);
  await ensurePlan(data.user.id);
  console.log(`Created account: ${email} (id: ${data.user.id})`);
  return data.user.id;
}

/** The purge the command line asked for: everything on `--reset`, the stale window otherwise. */
async function purgeForRun(userId: string): Promise<void> {
  if (process.argv.includes('--reset')) {
    await resetOwnedItems(userId);
    return;
  }
  const stale = staleMinutes();
  if (stale !== null) await resetOwnedItems(userId, stale);
}

async function ensureTestUser(): Promise<string> {
  const email = process.env.E2E_TEST_EMAIL!;
  const password = process.env.E2E_TEST_PASSWORD!;

  const userId = await ensureAccount(email, password);
  await purgeForRun(userId);
  return userId;
}

/**
 * The visual gate's own account (#920). It reads the gate's pair, not the
 * offline suite's, and does nothing when the pair is absent: the capture then
 * skips with a message naming the variables rather than recording the shared
 * account.
 */
async function ensureVisualAccount(): Promise<void> {
  const email = process.env.E2E_VISUAL_EMAIL;
  const password = process.env.E2E_VISUAL_PASSWORD;

  if (!email || !password) {
    console.log(
      'E2E_VISUAL_EMAIL and E2E_VISUAL_PASSWORD are not set; the visual gate will skip rather than record the shared offline account.'
    );
    return;
  }

  const userId = await ensureAccount(email, password, 'E2E Visual User');
  await purgeForRun(userId);
  console.log(`Visual fixture account ready: ${email}`);
}

async function main() {
  if (process.argv.includes('--visual')) {
    await ensureVisualAccount();
    return;
  }

  const userId = await ensureTestUser();
  const peerId = await ensurePeer();
  await ensureVisibleMember();
  const reset = process.argv.includes('--reset');
  const stale = reset ? null : staleMinutes();
  await purgeChatFixture(userId, peerId, { reset, staleMinutes: stale });
  await ensureChatFixture(userId, peerId);
  await ensurePublicFeedFixtures(userId);
  await ensureSpendTrackDefaults();
  await ensureNewsFixture();
}

void main();
