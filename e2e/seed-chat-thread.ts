import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: ['.env.local', '.env'] });

/**
 * The thread `e2e/chat-thread-media.spec.ts` measures: one direct conversation
 * between the shared E2E account and a peer that exists only for this fixture,
 * holding 200 lines, ten of which carry a picture.
 *
 *   node e2e/seed-chat-thread.ts            # create or complete the fixture
 *   node e2e/seed-chat-thread.ts --reset    # drop its lines and pictures, then seed
 *   node e2e/seed-chat-thread.ts --clear    # drop them and leave nothing behind
 *
 * Why a fixture at all: the media work (#2302) and the render work (#2263) are
 * claims about what a *real* long thread costs, and a thread with ten pictures
 * and two hundred rows cannot be reached through the UI in a test. This seeds it
 * with the service role, the way `setup-test-user.ts` seeds the chats fixture,
 * and prints the id the spec reads from the environment.
 *
 * Its own peer, not the shared ones: the account's assistant thread belongs to
 * the assistant specs, and `e2e-peer@…` owns the one line `chats-offline.spec.ts`
 * reads. Two hundred lines in either would rewrite another test's fixture, so
 * this pair is created once and reused, and `--reset` clears only its lines.
 *
 * Kept standalone like its neighbour: no path aliases, so `node` runs it
 * directly. It writes to whatever project `NEXT_PUBLIC_SUPABASE_URL` names.
 */
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
);

const EMAIL = process.env.E2E_TEST_EMAIL;
const PEER_EMAIL = 'e2e-thread@royaraqamia.test';
const PEER_NAME = 'E2E Thread';

/** The page size the thread reads, so 200 lines is seven pages. */
const LINES = 200;
/**
 * Ten pictures, all in the newest page — the thread reads thirty lines at a
 * time, so the reader opens on a page holding all ten. That is the case #2302
 * is about: ten pictures in one answer instead of ten requests. Spread through
 * the window instead, and no page would ever hold ten.
 */
const PICTURES = 10;

const BUCKET = 'chat-attachments';

/**
 * The three shapes #2326 is about: a tall screenshot, a wide panorama and a
 * square. A 1 x 1 pixel draws nothing and moves nothing, so a thread of them
 * could never show whether a row reserved its space — the fixture has to carry
 * pictures whose boxes differ from one another.
 */
const PICTURE_SHAPES = [
  { name: 'tall', width: 480, height: 1400, rgb: [45, 106, 79] as const },
  { name: 'wide', width: 1400, height: 480, rgb: [29, 53, 87] as const },
  { name: 'square', width: 900, height: 900, rgb: [109, 89, 122] as const },
];

/**
 * A solid-colour PNG of exactly this size, encoded here rather than fetched:
 * `IHDR` is the header the site reads a picture's box from (#2326), so the
 * fixture's declared size and its real size have to be the same bytes, and a
 * seed that carried a base64 blob would need one blob per shape.
 */
function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

let crcTable: Uint32Array | null = null;

function crc32(bytes: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function findUserId(email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`Could not list the auth users: ${error.message}`);
    const found = data.users.find((user) => user.email === email);
    if (found) return found.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** The profile row a chat participant's foreign key needs; hidden like the suite's others. */
async function ensureProfile(id: string, email: string, name: string) {
  const inserted = await supabase.from('users').insert({
    id,
    email,
    name,
    avatar_url: null,
    created_at: new Date().toISOString(),
  });
  // 23505 is the row already existing: it is the member's own profile, so there
  // is nothing to overwrite.
  if (inserted.error && inserted.error.code !== '23505') {
    fail(`Failed to create the public.users row for ${email}: ${inserted.error.message}`);
  }
  const hidden = await supabase.from('users').update({ is_hidden: true }).eq('id', id);
  if (hidden.error && hidden.error.code !== '42703') {
    fail(`Failed to hide ${email}: ${hidden.error.message}`);
  }
}

/** The fixture's other member: confirmed, hidden, and never signed in as. */
async function ensurePeer(): Promise<string> {
  const existing = await findUserId(PEER_EMAIL);
  if (existing) {
    await ensureProfile(existing, PEER_EMAIL, PEER_NAME);
    return existing;
  }

  // Satisfies the project's character-class rule; the suite never signs in as it.
  const { data, error } = await supabase.auth.admin.createUser({
    email: PEER_EMAIL,
    password: `${randomUUID()}Aa1!`,
    email_confirm: true,
    user_metadata: { name: PEER_NAME },
  });
  if (error || !data.user) {
    fail(`Failed to create the fixture's peer: ${error?.message ?? 'no user returned'}`);
  }

  await ensureProfile(data.user.id, PEER_EMAIL, PEER_NAME);
  return data.user.id;
}

/** The fixture's thread: the pair's own direct conversation, created once. */
async function ensureThread(userId: string, peerId: string): Promise<string> {
  const key = [userId, peerId].sort().join('|');
  const found = await supabase
    .from('chat_conversations')
    .select('id')
    .eq('direct_key', key)
    .maybeSingle();
  if (found.error) fail(`Could not read the fixture's thread: ${found.error.message}`);
  if (found.data?.id) return found.data.id as string;

  const created = await supabase
    .from('chat_conversations')
    .insert({ kind: 'direct', created_by: userId })
    .select('id')
    .single();
  if (created.error || !created.data) {
    fail(`Failed to create the fixture's thread: ${created.error?.message ?? 'no row'}`);
  }
  const conversationId = created.data.id as string;

  const joinedAt = new Date().toISOString();
  const joined = await supabase.from('chat_participants').insert([
    {
      conversation_id: conversationId,
      user_id: userId,
      role: 'owner',
      status: 'active',
      joined_at: joinedAt,
    },
    {
      conversation_id: conversationId,
      user_id: peerId,
      role: 'member',
      status: 'active',
      joined_at: joinedAt,
    },
  ]);
  if (joined.error) fail(`Failed to join the fixture's thread: ${joined.error.message}`);

  // The roster trigger derives `active`; read it back so a stuck request is not
  // measured as an empty screen.
  const status = await supabase
    .from('chat_conversations')
    .select('status')
    .eq('id', conversationId)
    .maybeSingle();
  if (status.data?.status !== 'active') {
    fail(`The fixture's thread is ${status.data?.status ?? 'missing'}, not active.`);
  }
  return conversationId;
}

async function main() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    fail('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  }
  if (!EMAIL) fail('E2E_TEST_EMAIL must be set: the fixture belongs to that account.');

  const userId = (await findUserId(EMAIL)) ?? fail(`${EMAIL} has no account.`);
  const peerId = await ensurePeer();
  const conversationId = await ensureThread(userId, peerId);
  const reset = process.argv.includes('--reset');
  const clearOnly = process.argv.includes('--clear');

  const lines = await supabase
    .from('chat_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId);
  if (lines.error) fail(`Could not read the fixture's lines: ${lines.error.message}`);

  if ((reset || clearOnly) && (lines.count ?? 0) > 0) {
    const stored = await supabase.storage.from(BUCKET).list(`${conversationId}/${peerId}`);
    if (stored.data && stored.data.length > 0) {
      await supabase.storage
        .from(BUCKET)
        .remove(stored.data.map((file) => `${conversationId}/${peerId}/${file.name}`));
    }
    const cleared = await supabase
      .from('chat_messages')
      .delete()
      .eq('conversation_id', conversationId);
    if (cleared.error) fail(`Could not reset the fixture: ${cleared.error.message}`);
    console.log(`Reset ${lines.count} line(s) of ${conversationId}.`);
    if (clearOnly) return;
  } else if ((lines.count ?? 0) >= LINES) {
    console.log(`Fixture already holds ${lines.count} lines: ${conversationId}`);
    console.log(`CHAT_THREAD_FIXTURE_ID=${conversationId}`);
    return;
  } else if ((lines.count ?? 0) > 0) {
    fail(`The fixture holds ${lines.count} line(s). Run with --reset to rebuild it.`);
  }

  // One picture per picture-bearing line, uploaded before the row that names it.
  // The three shapes cycle, so a page of ten holds every case #2326 names.
  const paths: string[] = [];
  const sizes: { width: number; height: number; byteSize: number }[] = [];
  for (let index = 0; index < PICTURES; index += 1) {
    const shape = PICTURE_SHAPES[index % PICTURE_SHAPES.length]!;
    const bytes = solidPng(shape.width, shape.height, shape.rgb);
    const path = `${conversationId}/${peerId}/perf-${index + 1}.png`;
    const uploaded = await supabase.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: 'image/png', upsert: true });
    if (uploaded.error) fail(`Could not upload ${path}: ${uploaded.error.message}`);
    paths.push(path);
    sizes.push({ width: shape.width, height: shape.height, byteSize: bytes.byteLength });
  }

  // Ascending, a minute apart, ending now: the thread reads newest-first, and the
  // insert trigger stamps `last_message_at`.
  const now = Date.now();
  const at = (offset: number) => new Date(now - (LINES - offset) * 60_000).toISOString();
  const written = await supabase
    .from('chat_messages')
    .insert(
      Array.from({ length: LINES }, (_, index) => ({
        conversation_id: conversationId,
        sender_id: peerId,
        sender_kind: 'user',
        body: `سطر تجريبي ${index + 1} من ${LINES}`,
        created_at: at(index),
      }))
    )
    .select('id');
  if (written.error || !written.data) {
    fail(`Failed to write the fixture's lines: ${written.error?.message ?? 'no rows'}`);
  }

  const pictureLines = written.data.slice(LINES - PICTURES);
  const attachmentRows = pictureLines.slice(0, paths.length).map((row, index) => ({
    message_id: row.id as string,
    uploader_id: peerId,
    storage_path: paths[index]!,
    file_name: `perf-${index + 1}.png`,
    mime_type: 'image/png',
    byte_size: sizes[index]!.byteSize,
    width: sizes[index]!.width,
    height: sizes[index]!.height,
  }));
  const attached = await supabase.from('chat_attachments').insert(attachmentRows);
  if (attached.error) fail(`Failed to attach the pictures: ${attached.error.message}`);

  console.log(
    `Seeded ${written.data.length} line(s) and ${attachmentRows.length} picture(s): ${conversationId}`
  );
  console.log(`CHAT_THREAD_FIXTURE_ID=${conversationId}`);
}

void main();
