import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import type { BrowserContext } from '@playwright/test';

import { signIn, type SignInCredentials } from './sign-in';

/**
 * The visual gate records against its own account (#920).
 *
 * The gate used to sign in as `E2E_TEST_EMAIL`, the account the offline suite
 * writes to: `product-offline-render` and `linksnap-offline` create and delete
 * links on it, so the rows behind a recording were whatever the last spec left.
 * A gated state that reads the account - the owned LinkSnap rows (#941) and the
 * analytics drawer (#962) - then recorded a different account every run, and a
 * baseline nobody can re-record is not evidence (ADR-0119).
 *
 * `E2E_VISUAL_EMAIL` / `E2E_VISUAL_PASSWORD` name an ordinary confirmed account
 * that only this capture writes to. `node e2e/setup-test-user.ts --visual`
 * provisions it, and `npm run visual:capture` runs that before the browser.
 *
 * The fixtures below are the account's rows, not an absence of rows: one fixed
 * link at a fixed destination, a fixed number of clicks delivered through the
 * real redirect, and both removed after the recording. The fixed codes are also
 * what make the click count exact - a previous run's events are hard-deleted
 * before the link is recreated, because the dashboard's own delete is a
 * tombstone that keeps its click history.
 */

export const VISUAL_EMAIL_VARIABLE = 'E2E_VISUAL_EMAIL';
export const VISUAL_PASSWORD_VARIABLE = 'E2E_VISUAL_PASSWORD';

/** What the capture says when it has no account to record with. */
export const VISUAL_ACCOUNT_MISSING = `${VISUAL_EMAIL_VARIABLE} and ${VISUAL_PASSWORD_VARIABLE} name the visual gate's own fixture account; without them the capture records nothing rather than the shared offline account (#920)`;

export type VisualCredentials = SignInCredentials;
/** The visual account, or null when the pair is absent rather than guessed at. */
export function visualCredentials(): VisualCredentials | null {
  const email = process.env[VISUAL_EMAIL_VARIABLE];
  const password = process.env[VISUAL_PASSWORD_VARIABLE];
  return email && password ? { email, password } : null;
}

export async function signInAsVisualAccount(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const credentials = visualCredentials();
  if (!credentials) throw new Error(VISUAL_ACCOUNT_MISSING);
  await signIn(context, baseURL, credentials);
}

/**
 * The apps the gate's homepage fixture keeps (#1194).
 *
 * The recording has to be the same every run, and the homepage's strip is the
 * member's own order: an account that kept something from a previous capture
 * would change the pills and the strip's pixels. `/quran` first so the selected
 * pill is the same one every time.
 */
export const VISUAL_HOME_SERVICES = ['/quran', '/rates'] as const;

/** Replaces the account's homepage apps through the page's own route. */
export async function seedHomeServices(
  context: BrowserContext,
  baseURL: string,
  services: readonly string[]
): Promise<void> {
  const response = await context.request.put(`${baseURL}/api/me/home-services`, {
    data: { services },
    // The member write is origin-guarded (`isSameOrigin`); the request has to
    // look like the page's own fetch rather than an anonymous client.
    headers: {
      'Content-Type': 'application/json',
      Origin: baseURL,
      'Sec-Fetch-Site': 'same-origin',
    },
  });
  if (!response.ok()) {
    throw new Error(
      `the homepage fixture was refused (${response.status()}): ${await response.text()}`
    );
  }
}

export interface VisualLinkFixture {
  code: string;
  destination: string;
  clicks: number;
}

/**
 * One link, one destination, three clicks. The number is the fixture's, so the
 * analytics it feeds is a recording and not today's traffic.
 */
export const VISUAL_LINK: VisualLinkFixture = {
  code: 'e2e-visual-gate',
  destination: 'https://example.com/visual-gate',
  clicks: 3,
};

/** How long the deferred click writes get to appear in the analytics read. */
const CLICK_SETTLE_MS = 30_000;

/** The feed the community state seeds, and the prefix the cleanup matches. */
export const COMMUNITY_SEED_PREFIX = 'e2e-visual-community-';

/**
 * The one post the community-post state records (#1351).
 *
 * The post is the fixture's, not whatever the account last published: the words
 * the body draws, the cover and the tag are the same every run (ADR-0119). The
 * body is deliberately small and plain - a heading, a paragraph and a list - so
 * the raster compares the two Markdown renderers rather than the page's
 * highlight.js and the app's code block, which the contract does not port yet.
 */
export const VISUAL_POST = {
  slug: 'e2e-visual-post',
  content:
    '## عنوان تجريبي\n\nهذا نص تجريبي لمنشور البوابة، يقيس الخطّ والمسافة بين السطور على الشاشتين.\n\n- البند الأوّل\n- البند الثاني',
  cover: '/01.webp',
  tag: { name: 'تجريبي', slug: 'e2e-visual-tag' },
} as const;

/** The prefixes the post and its tag cleanup match, so neither can touch a real row. */
export const VISUAL_POST_PREFIX = 'e2e-visual-post';
export const VISUAL_POST_TAG_PREFIX = 'e2e-visual-tag';

/**
 * A post fixture the seed owns end to end. A spec that needs its own published
 * post passes different slugs and prefixes, so two specs in the visual-gate
 * project can seed and clean up in the same run without deleting each other's
 * row; the defaults are the capture's post (#1351).
 */
export interface VisualPostFixture {
  slug: string;
  content: string;
  cover: string;
  tag: { name: string; slug: string };
  prefix: string;
  tagPrefix: string;
}

const DEFAULT_POST_FIXTURE: VisualPostFixture = {
  ...VISUAL_POST,
  prefix: VISUAL_POST_PREFIX,
  tagPrefix: VISUAL_POST_TAG_PREFIX,
};

/**
 * The digest the news recording reads (#1345).
 *
 * The page's day is pinned to this fixed date (`?date=`), so the card the gate
 * measures is the same every run instead of whatever the nightly workflow
 * published this morning (ADR-0119). The story carries no `sourcePublishedAt`,
 * because the page draws that as a relative sentence and a clock in the raster
 * would make the recording differ by the hour it was taken.
 */
export const VISUAL_NEWS = {
  digestId: 'e2e00000-0000-4000-8000-00000000e134',
  storyId: 'e2e00000-0000-4000-8000-00000000e135',
  date: '2026-01-15',
  title: 'ملخّص تجريبي للبوابة',
  lede: 'مقدّمة تجريبية للبوابة.',
  model: 'e2e-visual-gate',
  headline: 'خبر تجريبي لبوابة القياس',
  summary: 'ملخّص الخبر التجريبي الذي تقيسه البوابة على الشاشتين.',
  sourceId: 'e2e-visual-news',
  sourceName: 'مصدر تجريبي',
  sourceUrl: 'https://example.com/e2e-visual-news',
} as const;

/**
 * The one private feed the account-news recording holds (#1347).
 *
 * The page's own list is written by the resolver, not by a route, so the fixture
 * writes the row through the service role and removes it after the capture. The
 * fixed URL is what the cleanup matches, so a failed run never leaves a row the
 * next one cannot write.
 */
export const VISUAL_NEWS_SOURCE = {
  id: 'e2e00000-0000-4000-8000-00000000e136',
  name: 'مصدر البوابة',
  url: 'https://example.com/e2e-visual-private.xml',
} as const;

/** The reader's own feed, so the account-news page draws one row rather than none. */
export async function seedVisualPrivateSource(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  await clearVisualPrivateSource(context, baseURL);

  const { error } = await serviceClient().from('news_user_sources').insert({
    id: VISUAL_NEWS_SOURCE.id,
    user_id: userId,
    request_id: null,
    name: VISUAL_NEWS_SOURCE.name,
    url: VISUAL_NEWS_SOURCE.url,
    kind: 'feed',
    tier: 2,
    status: 'ready',
  });
  if (error) {
    throw new Error(`could not seed the visual gate private source: ${error.message}`);
  }
}

/** Removes the fixture feed; a hard delete, so the fixed URL is reusable every run. */
export async function clearVisualPrivateSource(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient()
    .from('news_user_sources')
    .delete()
    .eq('user_id', userId)
    .eq('url', VISUAL_NEWS_SOURCE.url);
  if (error) {
    throw new Error(`could not remove the visual gate private source: ${error.message}`);
  }
}

/** Removes the news digest and its stories. */
export async function clearVisualNews(): Promise<void> {
  const { error } = await serviceClient()
    .from('news_digests')
    .delete()
    .eq('id', VISUAL_NEWS.digestId);
  if (error) {
    throw new Error(`could not remove the visual gate news fixture: ${error.message}`);
  }
}

/**
 * Writes the fixed digest and its one story through the service role.
 *
 * The digest is the workflow's own row shape, so the page reads it like any
 * published day rather than through a test-only path. The fixed id is deleted
 * first: `digest_date` is unique, and a failed recording must not leave a row a
 * later run cannot write.
 */
export async function seedVisualNews(): Promise<void> {
  await clearVisualNews();
  const client = serviceClient();

  const { error: digestError } = await client.from('news_digests').insert({
    id: VISUAL_NEWS.digestId,
    digest_date: VISUAL_NEWS.date,
    title: VISUAL_NEWS.title,
    lede: VISUAL_NEWS.lede,
    story_count: 1,
    model: VISUAL_NEWS.model,
    run_url: null,
    published_at: `${VISUAL_NEWS.date}T06:00:00.000Z`,
  });
  if (digestError) {
    throw new Error(`could not seed the visual gate news digest: ${digestError.message}`);
  }

  const story = {
    id: VISUAL_NEWS.storyId,
    digest_id: VISUAL_NEWS.digestId,
    position: 1,
    headline_ar: VISUAL_NEWS.headline,
    summary_ar: VISUAL_NEWS.summary,
    why_it_matters_ar: null,
    source_id: VISUAL_NEWS.sourceId,
    source_name: VISUAL_NEWS.sourceName,
    source_url: VISUAL_NEWS.sourceUrl,
    source_published_at: null,
  };
  let { error: storyError } = await client.from('news_stories').insert(story);
  // A dev project that has not applied the drop-column migration yet still
  // requires the retired taxonomy columns; the fallback keeps this fixture
  // usable on both sides of the migration.
  if (storyError?.code === '23502' && /category|region/.test(storyError.message)) {
    ({ error: storyError } = await client
      .from('news_stories')
      .insert({ ...story, category: 'tech', region: 'arab' }));
  }
  if (storyError) {
    throw new Error(`could not seed the visual gate news story: ${storyError.message}`);
  }
}

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required to remove the visual gate fixtures');
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/** The signed-in member's id, read through the session the capture itself set. */
async function sessionUserId(context: BrowserContext, baseURL: string): Promise<string> {
  const response = await context.request.get(`${baseURL}/auth/api/session`);
  const body = (await response.json().catch(() => ({}))) as { userId?: unknown };
  if (!response.ok() || typeof body.userId !== 'string') {
    throw new Error(`the visual account has no session (${response.status()})`);
  }
  return body.userId;
}

/**
 * Removes the fixture link and, with it, its clicks: `analytics_events` cascades
 * on the row's delete. A hard delete is deliberate - the dashboard's own delete
 * is a tombstone, and a tombstoned code cannot be created again.
 */
export async function clearVisualLink(context: BrowserContext, baseURL: string): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient()
    .from('short_links')
    .delete()
    .eq('user_id', userId)
    .eq('code', VISUAL_LINK.code);
  if (error) {
    throw new Error(`could not remove the visual gate fixture link: ${error.message}`);
  }
}

/**
 * Creates the fixed link through the page's own route, clicks it the fixed
 * number of times through the real redirect, then waits for the deferred click
 * writes to land. It returns only when the analytics read is the fixture's
 * count, so a state recorded next sees a settled account.
 */
export async function seedVisualLink(
  context: BrowserContext,
  baseURL: string
): Promise<VisualLinkFixture> {
  await clearVisualLink(context, baseURL);

  const created = await context.request.post(`${baseURL}/linksnap/api/shorten`, {
    data: { originalUrl: VISUAL_LINK.destination, customCode: VISUAL_LINK.code },
    headers: { 'Content-Type': 'application/json' },
  });
  if (!created.ok()) {
    throw new Error(
      `could not create the visual gate fixture link (${created.status()}): ${await created.text()}`
    );
  }

  for (let click = 0; click < VISUAL_LINK.clicks; click += 1) {
    const response = await context.request.get(`${baseURL}/${VISUAL_LINK.code}`, {
      maxRedirects: 0,
    });
    // 3xx is the hit: following it would fetch the destination instead.
    if (response.status() < 300 || response.status() >= 400) {
      throw new Error(
        `the visual gate fixture click ${click + 1} did not redirect (${response.status()})`
      );
    }
  }

  const deadline = Date.now() + CLICK_SETTLE_MS;
  for (;;) {
    const response = await context.request.get(
      `${baseURL}/linksnap/api/analytics/${VISUAL_LINK.code}`
    );
    const body = (await response.json().catch(() => ({}))) as {
      analytics?: { totalClicks?: unknown };
    };
    if (!response.ok()) {
      throw new Error(
        `could not read the visual gate fixture analytics (${response.status()}): ${JSON.stringify(body)}`
      );
    }

    const total = body.analytics?.totalClicks;
    if (total === VISUAL_LINK.clicks) return VISUAL_LINK;
    if (Date.now() > deadline) {
      throw new Error(
        `the visual gate fixture recorded ${String(total)} clicks, expected ${VISUAL_LINK.clicks}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Marks the fixture link protected (#941).
 *
 * The account-links row draws a protected pill only for a link that carries a
 * password, and the fixture link is clicked through the real redirect to settle
 * its analytics — which a protected link would answer with the unlock page. So
 * the password is written after the clicks: the row then has the pill, and the
 * click history the analytics state reads is unchanged. The hash is a marker,
 * not a password anyone unlocks with; the capture never opens the link again.
 */
export async function protectVisualLink(context: BrowserContext, baseURL: string): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient()
    .from('short_links')
    .update({ password_hash: 'scrypt:e2e-visual-gate:marker' })
    .eq('user_id', userId)
    .eq('code', VISUAL_LINK.code);
  if (error) {
    throw new Error(`could not protect the visual gate fixture link: ${error.message}`);
  }
}

/**
 * Removes the community rows this capture seeds, tombstones included.
 *
 * The page's own delete is a tombstone, and `posts.slug` is unique across the
 * table, so a fixed seed slug could never be written a second time. A hard
 * delete keyed to the account and the seed prefix is what makes the same slugs
 * reusable and leaves nothing behind when the recording fails.
 */
export async function clearVisualCommunityPosts(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient()
    .from('posts')
    .delete()
    .eq('author_id', userId)
    .like('slug', `${COMMUNITY_SEED_PREFIX}%`);
  if (error) {
    throw new Error(`could not remove the visual gate community seeds: ${error.message}`);
  }
}

/**
 * Writes the one published post the community-post state draws (#1351).
 *
 * The post goes through the page's own create route, so its author, lifecycle and
 * publication columns are the product's rather than a row poked from the outside.
 * The tag is attached through the service role, because the page has no route of
 * its own for a tag (the editor sends `tagIds` only on restore); the tag is the
 * fixture's fixed row, deleted with the post afterwards.
 */
export async function seedVisualPost(
  context: BrowserContext,
  baseURL: string,
  fixture: VisualPostFixture = DEFAULT_POST_FIXTURE
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  await clearVisualPost(context, baseURL, fixture);

  const response = await context.request.post(`${baseURL}/api/community/posts`, {
    data: {
      slug: fixture.slug,
      content: fixture.content,
      cover_image: fixture.cover,
      status: 'published',
    },
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok()) {
    throw new Error(
      `the visual gate post was refused (${response.status()}): ${await response.text()}`
    );
  }
  const { id } = (await response.json()) as { id?: string };
  if (!id) {
    throw new Error('the visual gate post was created without an id');
  }

  const client = serviceClient();
  const { data: tag, error: tagError } = await client
    .from('community_tags')
    .insert({ user_id: userId, name: fixture.tag.name, slug: fixture.tag.slug })
    .select('id')
    .single();
  if (tagError || !tag) {
    throw new Error(`could not seed the visual gate post tag: ${tagError?.message ?? 'no row'}`);
  }

  const { error: linkError } = await client
    .from('post_tags')
    .insert({ post_id: id, tag_id: tag.id });
  if (linkError) {
    throw new Error(`could not attach the visual gate post tag: ${linkError.message}`);
  }
}

/**
 * Removes the post and its tag, tombstones included.
 *
 * The page's own delete is a tombstone and `posts.slug` is unique, so the fixed
 * slug could never be written a second time; a hard delete keyed to the account
 * and the fixture prefix is what makes the recording repeatable.
 */
export async function clearVisualPost(
  context: BrowserContext,
  baseURL: string,
  fixture: VisualPostFixture = DEFAULT_POST_FIXTURE
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const client = serviceClient();
  const { error: postError } = await client
    .from('posts')
    .delete()
    .eq('author_id', userId)
    .like('slug', `${fixture.prefix}%`);
  if (postError) {
    throw new Error(`could not remove the visual gate post: ${postError.message}`);
  }

  const { error: tagError } = await client
    .from('community_tags')
    .delete()
    .eq('user_id', userId)
    .like('slug', `${fixture.tagPrefix}%`);
  if (tagError) {
    throw new Error(`could not remove the visual gate post tag: ${tagError.message}`);
  }
}

/**
 * The profile the gate records (#1343).
 *
 * A hidden member answers 404 through `loadCommunityMember` (ADR-0127), so the
 * fixture account is made visible for the recording and hidden again after it.
 * The bio and the one published post are the fixture's, not the account's: a
 * recording that depended on whatever a previous run left is not evidence
 * (ADR-0119).
 */
export const VISUAL_PROFILE = {
  username: 'e2e-visual-user',
  name: 'E2E Visual User',
  bio: 'نبذة تعريفية للبوابة.',
  slug: 'e2e-visual-profile-post',
  content: 'منشور تجريبي لصفحة العضو',
} as const;

/** The prefix the profile cleanup matches, so it cannot touch a real post. */
export const PROFILE_SEED_PREFIX = 'e2e-visual-profile-';

/**
 * Makes the fixture member visible with its one fixed post.
 *
 * The row is unhidden through the service role because the public loader refuses
 * a hidden member; the post is written through the page's own route so its author
 * and lifecycle are the product's, not a row poked from the outside. The fixed
 * slug is hard-deleted first, because a previous run's tombstone keeps the unique
 * slug taken.
 */
export async function seedVisualProfile(context: BrowserContext, baseURL: string): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  await clearVisualProfile(context, baseURL);

  const { error } = await serviceClient()
    .from('users')
    .update({ is_hidden: false, bio: VISUAL_PROFILE.bio })
    .eq('id', userId);
  if (error) {
    throw new Error(`could not make the visual profile visible: ${error.message}`);
  }

  const response = await context.request.post(`${baseURL}/api/community/posts`, {
    data: { slug: VISUAL_PROFILE.slug, content: VISUAL_PROFILE.content, status: 'published' },
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok()) {
    throw new Error(
      `the profile fixture post was refused (${response.status()}): ${await response.text()}`
    );
  }
}

/**
 * Removes the profile fixture and hides the account again.
 *
 * Hiding matters even when the recording failed: the row is a real verified
 * member, and every public listing would name it until the next bootstrap
 * (ADR-0127). The post is a hard delete for the same reason as the community
 * seeds: the page's own delete is a tombstone that keeps the slug.
 */
export async function clearVisualProfile(context: BrowserContext, baseURL: string): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient()
    .from('posts')
    .delete()
    .eq('author_id', userId)
    .like('slug', `${PROFILE_SEED_PREFIX}%`);
  if (error) {
    throw new Error(`could not remove the visual profile fixture: ${error.message}`);
  }

  const { error: hideError } = await serviceClient()
    .from('users')
    .update({ is_hidden: true, bio: null })
    .eq('id', userId);
  if (hideError) {
    throw new Error(`could not hide the visual profile again: ${hideError.message}`);
  }
}

/**
 * The two members the blocked list records (#1346).
 *
 * The rows are the fixture's, not whatever the account blocked during a previous
 * test: the page and the app must draw the same names and handles, so the
 * accounts are fixed. Each is a real, confirmed `public.users` row so the read
 * resolves it exactly as it resolves a member the account actually blocked, and
 * both are hidden so the recording does not add them to the public directory
 * (ADR-0119, ADR-0127).
 */
export const VISUAL_BLOCKED_MEMBERS = [
  { email: 'e2e-blocked-sara@royaraqamia.test', username: 'sara-e2e', name: 'سارة' },
  { email: 'e2e-blocked-omar@royaraqamia.test', username: 'omar-e2e', name: 'عمر' },
] as const;

/** An auth user by email, paging past the admin API's default page size. */
async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const client = serviceClient();
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      throw new Error(`could not list the visual gate blocked members: ${error.message}`);
    }
    const found = data.users.find((user) => user.email === email);
    if (found) return found.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * One blocked-list fixture member: a confirmed auth account and its public row.
 *
 * `public.users.verified` is written from the auth row by a trigger, so the
 * account is minted through the admin API rather than inserted here — a bare
 * profile row has no confirmed auth row to mirror and the trigger refuses it.
 */
async function ensureBlockedMember(
  member: (typeof VISUAL_BLOCKED_MEMBERS)[number]
): Promise<string> {
  const client = serviceClient();
  let id = await findAuthUserIdByEmail(member.email);

  if (!id) {
    const { data, error } = await client.auth.admin.createUser({
      email: member.email,
      password: `${randomUUID()}Aa1!`,
      email_confirm: true,
      user_metadata: { name: member.name },
    });
    if (error || !data.user) {
      throw new Error(
        `could not create the visual gate blocked member ${member.email}: ${error?.message ?? 'no user returned'}`
      );
    }
    id = data.user.id;
  }

  const { error } = await client.from('users').upsert(
    {
      id,
      email: member.email,
      name: member.name,
      username: member.username,
      avatar_url: null,
      bio: null,
    },
    { onConflict: 'id' }
  );
  if (error) {
    throw new Error(`could not seed the visual gate blocked member: ${error.message}`);
  }

  const { error: updateError } = await client
    .from('users')
    .update({
      name: member.name,
      username: member.username,
      avatar_url: null,
      bio: null,
      verified: true,
      is_hidden: true,
    })
    .eq('id', id);
  if (updateError) {
    throw new Error(`could not settle the visual gate blocked member: ${updateError.message}`);
  }

  return id;
}

/**
 * Blocks the fixture's two members on the gate's own account.
 *
 * The accounts are minted through the admin API (the profile's `verified` flag
 * mirrors the auth row), but the blocks themselves go through the page's own
 * `POST /api/chats/blocks`, so the recording reads a block the product wrote.
 * Both are ordered: the first row is what the contract measures, and a recorded
 * baseline cannot depend on which row a table scan returns first.
 */
export async function seedVisualBlockedMembers(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const ids: string[] = [];
  for (const member of VISUAL_BLOCKED_MEMBERS) {
    ids.push(await ensureBlockedMember(member));
  }

  await clearVisualBlocks(context, baseURL);

  for (const id of ids) {
    const response = await context.request.post(`${baseURL}/api/chats/blocks`, {
      data: { userId: id },
      headers: {
        'Content-Type': 'application/json',
        Origin: baseURL,
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    if (!response.ok()) {
      throw new Error(
        `the blocked-member fixture was refused (${response.status()}): ${await response.text()}`
      );
    }
  }
}

/**
 * Removes every block the gate's account holds, so the empty state is empty and
 * the populated state's order is this run's and not a previous capture's.
 */
export async function clearVisualBlocks(context: BrowserContext, baseURL: string): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient().from('blocks').delete().eq('blocker_id', userId);
  if (error) {
    throw new Error(`could not remove the visual gate blocks: ${error.message}`);
  }
}

/**
 * The two rows the notification centre records (#1391).
 *
 * The gate's account, and rows the fixture owns: one unread with a body and the
 * certificate destination, one read without a body, so the row's unread and read
 * treatments are both in the recording. The instants are offsets from the
 * capture's own clock, so the relative sentence is the same every run
 * (`two hours`, `three days`) instead of a date that changes at midnight
 * (ADR-0119). The ids are the cleanup's, so a failed run leaves nothing the next
 * one cannot replace.
 */
export const VISUAL_NOTIFICATIONS = [
  {
    id: 'e2e00000-0000-4000-8000-00000000e141',
    type: 'certificate_issued',
    title: 'شهادة تجريبية للبوابة',
    body: 'هذه شهادة تجريبية تقيس صفَّ الإشعارات على الشاشتين، وتقارن المسافات والحجم واللون بين التطبيق والموقع في الحالة نفسها.',
    metadata: { certificateCode: 'e2e-visual' },
    isRead: false,
    minutesAgo: 120,
  },
  {
    id: 'e2e00000-0000-4000-8000-00000000e142',
    type: 'link_clicked',
    title: 'رابط تجريبي للبوابة',
    body: null,
    metadata: {},
    isRead: true,
    minutesAgo: 3 * 24 * 60,
  },
] as const;

/** Writes the two fixture rows, replacing whatever the account held. */
export async function seedVisualNotifications(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  await clearVisualNotifications(context, baseURL);

  const now = Date.now();
  const rows = VISUAL_NOTIFICATIONS.map((row) => ({
    id: row.id,
    user_id: userId,
    type: row.type,
    title: row.title,
    body: row.body,
    metadata: row.metadata,
    is_read: row.isRead,
    created_at: new Date(now - row.minutesAgo * 60_000).toISOString(),
    read_at: row.isRead ? new Date(now - row.minutesAgo * 60_000).toISOString() : null,
  }));

  const { error } = await serviceClient().from('notifications').insert(rows);
  if (error) {
    throw new Error(`could not seed the visual gate notifications: ${error.message}`);
  }
}

/** Removes every notification the gate's account holds, so the empty state is empty. */
export async function clearVisualNotifications(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  const userId = await sessionUserId(context, baseURL);
  const { error } = await serviceClient().from('notifications').delete().eq('user_id', userId);
  if (error) {
    throw new Error(`could not remove the visual gate notifications: ${error.message}`);
  }
}
