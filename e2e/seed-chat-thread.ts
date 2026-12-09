import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: ['.env.local', '.env'] });

/**
 * The thread `e2e/chat-thread-media.spec.ts` measures: one agent conversation
 * the shared E2E account owns, 200 lines of which 10 carry a picture.
 *
 *   node e2e/seed-chat-thread.ts            # create or complete the fixture
 *   node e2e/seed-chat-thread.ts --reset    # drop its lines and pictures first
 *
 * Why a fixture at all: the media work (#2302) and the render work (#2263) are
 * claims about what a *real* long thread costs, and a thread with ten pictures
 * and two hundred rows cannot be reached through the UI in a test. This seeds
 * it with the service role, the same way `setup-test-user.ts` seeds the chats
 * fixture, and prints the id the spec reads from the environment.
 *
 * Kept standalone like its neighbour: no path aliases, so `node` runs it
 * directly. It writes to whatever project `NEXT_PUBLIC_SUPABASE_URL` names —
 * point that at the dev project, never production.
 */
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
);

const EMAIL = process.env.E2E_TEST_EMAIL;

/** The page size the thread reads, so 200 lines is seven pages (#2263). */
const LINES = 200;
/** Every twentieth line carries a picture, which is ten of them. */
const PICTURE_EVERY = 20;
const PICTURES = Math.floor(LINES / PICTURE_EVERY);

const BUCKET = 'chat-attachments';

/** A 1 x 1 PNG: enough for the decoder, small enough to seed two hundred times. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function findUserId(email: string): Promise<string> {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`Could not list the auth users: ${error.message}`);
    const found = data.users.find((user) => user.email === email);
    if (found) return found.id;
    if (data.users.length < 200) break;
  }
  return fail(`${email} has no account. Run \`node e2e/setup-test-user.ts\` first.`);
}

async function main() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    fail('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (a dev project).');
  }
  if (!EMAIL) fail('E2E_TEST_EMAIL must be set: the fixture belongs to that account.');

  const userId = await findUserId(EMAIL);
  const reset = process.argv.includes('--reset');

  // The account's assistant thread is the fixture's home: it needs no peer, and
  // the app already draws it at `/chats/<id>` for its owner.
  const found = await supabase
    .from('chat_conversations')
    .select('id')
    .eq('kind', 'agent')
    .eq('created_by', userId)
    .maybeSingle();
  if (found.error) fail(`Could not read the fixture's thread: ${found.error.message}`);

  let conversationId = (found.data?.id as string | undefined) ?? null;
  if (!conversationId) {
    const created = await supabase
      .from('chat_conversations')
      // No status: the participants trigger derives it from the roster, and a
      // creator who joins as active opens the thread (#2304's neighbours).
      .insert({ kind: 'agent', created_by: userId })
      .select('id')
      .single();
    if (created.error || !created.data) {
      fail(`Failed to create the fixture's thread: ${created.error?.message ?? 'no row'}`);
    }
    conversationId = created.data.id as string;

    const joined = await supabase.from('chat_participants').insert({
      conversation_id: conversationId,
      user_id: userId,
      role: 'owner',
      status: 'active',
      joined_at: new Date().toISOString(),
    });
    if (joined.error) fail(`Failed to join the fixture's thread: ${joined.error.message}`);
  }

  const lines = await supabase
    .from('chat_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId);
  if (lines.error) fail(`Could not read the fixture's lines: ${lines.error.message}`);

  if (reset && (lines.count ?? 0) > 0) {
    const stored = await supabase.storage.from(BUCKET).list(`${conversationId}/${userId}`);
    if (stored.data && stored.data.length > 0) {
      await supabase.storage
        .from(BUCKET)
        .remove(stored.data.map((file) => `${conversationId}/${userId}/${file.name}`));
    }
    const cleared = await supabase
      .from('chat_messages')
      .delete()
      .eq('conversation_id', conversationId);
    if (cleared.error) fail(`Could not reset the fixture: ${cleared.error.message}`);
    console.log(`Reset ${lines.count} line(s) of ${conversationId}.`);
  } else if ((lines.count ?? 0) >= LINES) {
    console.log(`Fixture already holds ${lines.count} lines: ${conversationId}`);
    console.log(`CHAT_THREAD_FIXTURE_ID=${conversationId}`);
    return;
  } else if ((lines.count ?? 0) > 0) {
    fail(
      `The fixture holds ${lines.count} line(s), fewer than ${LINES}. Run with --reset to rebuild it.`
    );
  }

  // One picture per picture-bearing line, uploaded before the row that names it.
  const paths: string[] = [];
  for (let index = 0; index < PICTURES; index += 1) {
    const path = `${conversationId}/${userId}/perf-${index + 1}.png`;
    const uploaded = await supabase.storage
      .from(BUCKET)
      .upload(path, PNG, { contentType: 'image/png', upsert: true });
    if (uploaded.error) fail(`Could not upload ${path}: ${uploaded.error.message}`);
    paths.push(path);
  }

  // Ascending, a minute apart, ending now: the thread reads newest-first and the
  // list orders by `last_message_at`, which the insert trigger stamps.
  const now = Date.now();
  const at = (offset: number) => new Date(now - (LINES - offset) * 60_000).toISOString();
  const messageRows = Array.from({ length: LINES }, (_, index) => ({
    conversation_id: conversationId,
    sender_id: userId,
    sender_kind: 'user',
    body: `سطر تجريبي ${index + 1} من ${LINES}`,
    created_at: at(index),
  }));

  const written = await supabase.from('chat_messages').insert(messageRows).select('id');
  if (written.error || !written.data) {
    fail(`Failed to write the fixture's lines: ${written.error?.message ?? 'no rows'}`);
  }

  const pictureLines = written.data.filter((_, index) => index % PICTURE_EVERY === 0);
  const attachmentRows = pictureLines.slice(0, paths.length).map((row, index) => ({
    message_id: row.id as string,
    uploader_id: userId,
    storage_path: paths[index]!,
    file_name: `perf-${index + 1}.png`,
    mime_type: 'image/png',
    byte_size: PNG.byteLength,
  }));
  const attached = await supabase.from('chat_attachments').insert(attachmentRows);
  if (attached.error) fail(`Failed to attach the pictures: ${attached.error.message}`);

  console.log(
    `Seeded ${written.data.length} line(s) and ${attachmentRows.length} picture(s): ${conversationId}`
  );
  console.log(`CHAT_THREAD_FIXTURE_ID=${conversationId}`);
}

void main();
