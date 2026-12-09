import { randomUUID } from 'node:crypto';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { signIn } from './sign-in';

/**
 * `/chats/new` is one client entry with two doors (#2279): the member request
 * (`?to=<handle>`, every profile's «راسلني») draws a header and one button and
 * no editor, while the assistant draft (`?specialist=<key>` or `?assistant`)
 * draws the chats surface's full composer. Before the split the draft was a
 * static import, so the document that every «راسلني» link prefetches listed the
 * 122 KB gzip Tiptap chunk — and the profile door paid for an editor it never
 * draws.
 *
 * These two tests are a pair, the way the warm-up gate is: the assistant door
 * proves the marker can see the editor at all, so the request door's "not here"
 * cannot pass by looking for the wrong string. Measured at the phone the audit
 * measured, against the server Playwright starts (dev locally, `next start` on
 * the CI build).
 *
 * The request door needs a member the shared account has no thread with, so the
 * fixture is its own peer created with the service role — the pattern
 * `setup-test-user.ts` and the assistant specs already use.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

/** Strings only the editor's own modules carry: ProseMirror, then Tiptap. */
const EDITOR_MARKERS = ['prosemirror', 'tiptap'];

const HAS_FIXTURE = Boolean(
  process.env.E2E_TEST_EMAIL &&
  process.env.E2E_TEST_PASSWORD &&
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

/** Watches every same-origin script body; returns a question about them. */
function watchScriptBodies(page: Page, origin: string): () => Promise<string[]> {
  const bodies: Array<Promise<string>> = [];
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'script') return;
    if (new URL(response.url()).origin !== new URL(origin).origin) return;
    bodies.push(
      response
        .body()
        .then((body) => body.toString('utf8'))
        .catch(() => '')
    );
  });
  return async (): Promise<string[]> =>
    Promise.all(bodies).then((text) => text.filter((body) => body.length > 0));
}

/** The scripts fetched so far that carry the editor. */
async function editorScripts(read: () => Promise<string[]>): Promise<number> {
  const texts = await read();
  return texts.filter((body) => EDITOR_MARKERS.some((marker) => body.includes(marker))).length;
}

/**
 * The fixture accounts this file made, so each one is removed when its test
 * ends. A run that leaves them behind writes a visible member into the
 * directory — the insert trigger mints the profile, and nothing hid it.
 */
const fixtures: string[] = [];

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

/** The peer the request door opens: a fixture account with no thread anywhere. */
async function createFixturePeer(): Promise<{ name: string; handle: string }> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const email = `e2e-chats-new-${randomUUID()}@royaraqamia.test`;
  const name = `E2E Door Peer ${randomUUID().slice(0, 8)}`;
  const created = await supabase.auth.admin.createUser({
    email,
    password: `${randomUUID()}Aa1!`,
    email_confirm: true,
    user_metadata: { name },
  });
  expect(created.error, created.error?.message).toBeNull();

  // The account is a fixture, not a member: it is removed when its test ends,
  // and queued here first so a failed assertion cannot leave it behind. It is
  // not hidden while it lives — the request door resolves the peer by handle,
  // and a hidden member is one the directory refuses to find.
  const id = created.data.user!.id;
  fixtures.push(id);

  // The insert trigger writes public.users and mints the handle, so the row is
  // read back rather than assumed.
  const row = await supabase.from('users').select('username').eq('id', id).single();
  expect(row.error, row.error?.message).toBeNull();
  expect(typeof row.data?.username).toBe('string');
  return { name, handle: row.data!.username as string };
}

test.describe('the /chats/new document is the door that was opened', () => {
  test.afterEach(async () => {
    for (const id of fixtures.splice(0)) await admin().auth.admin.deleteUser(id);
  });

  test('the request door ships no editor', async ({ context, page, baseURL }) => {
    test.skip(!HAS_FIXTURE, 'needs the shared E2E account and the service role key');
    test.setTimeout(180_000);

    const peer = await createFixturePeer();
    await signIn(context as BrowserContext, baseURL!);

    const read = watchScriptBodies(page, baseURL!);
    await page.goto(`/chats/new?to=${encodeURIComponent(peer.handle)}`);

    // The door is the member request: the peer, and the one button that sends
    // it — no field. The name is drawn twice (header and the empty middle).
    await expect(page.getByText(peer.name).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'طلب محادثة' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);

    // Past the settle window the chunks have all arrived: none of them may be
    // the editor, and none may carry it in a shared vendor chunk.
    await page.waitForTimeout(3_000);
    expect(await editorScripts(read)).toBe(0);
  });

  test('the assistant door still draws the composer and fetches the editor', async ({
    context,
    page,
    baseURL,
  }) => {
    test.skip(!HAS_FIXTURE, 'needs the shared E2E account');
    test.setTimeout(180_000);

    await signIn(context as BrowserContext, baseURL!);

    const read = watchScriptBodies(page, baseURL!);
    await page.goto('/chats/new?specialist=dentist');

    // The draft's composer — the same row the thread uses, marked with the
    // assistant panel's own placeholder — is on the first screen.
    await expect(page.getByRole('textbox', { name: 'اكتب سؤالك...' })).toBeVisible();

    // The chunk is lazy now: it arrives because this door mounted, not because
    // the document was fetched.
    await expect.poll(() => editorScripts(read), { timeout: 30_000 }).toBeGreaterThan(0);
  });
});
