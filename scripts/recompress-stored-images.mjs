#!/usr/bin/env node
/**
 * Re-encode the images already stored in the public buckets.
 *
 * `prepareBoundedImage` has stored every new upload as a bounded WebP since
 * #1787, but the objects uploaded before it are still whatever the member sent:
 * avatars of 788 kB shown at 96 px, and a post image of the same size. On the
 * Free plan those bytes are the egress bill — one such avatar fetched through
 * `next/image` on every cold optimizer entry is ~2.5 GB a day.
 *
 * The object keeps its path, so every stored URL keeps working: the bytes
 * behind it become a bounded WebP served with a one-day cache, which is long
 * enough for a browser to pick the new copy up and short enough not to pin the
 * old one. Avatars are bounded to the edge the avatar is drawn at; post images
 * keep the web-sized ceiling.
 *
 * Runs against the project in SUPABASE_PROJECT_REF with the service role key
 * (the buckets are public to read, not to write). Dispatched by hand through
 * `.github/workflows/recompress-stored-images.yml`, never on a clock: it
 * rewrites production bytes, and the owner decides when.
 *
 * Usage:
 *   node scripts/recompress-stored-images.mjs --dry-run
 *   node scripts/recompress-stored-images.mjs
 */

import sharp from 'sharp';

const IMAGE_ENCODE_QUALITY = 80;
const AVATAR_MAX_EDGE_PX = 512;
const POST_IMAGE_MAX_EDGE_PX = 2400;
/**
 * The cleanup is the one decode allowed above the delivery ceiling of 12 MP
 * (`IMAGE_MAX_PIXELS`): it exists for the objects stored before the upload
 * bounded them, so decoding them at 12 MP would make the job keep exactly the
 * images it was written for (#2357). It runs on the Actions runner, never in
 * the origin's 512 MiB container, and this ceiling still bounds a pathological
 * file (800 MiB of RGBA).
 */
const DECODE_MAX_PIXELS = 200_000_000;
/** A WebP under this size at the right edge is already what we would write. */
const ALREADY_SMALL_BYTES = 60 * 1024;
/** Same-day refresh, so a browser that cached the old bytes lets go of them. */
const REWRITE_CACHE_CONTROL = 'max-age=86400';

const BUCKETS = [
  { name: 'avatars', maxEdgePx: AVATAR_MAX_EDGE_PX },
  { name: 'post-images', maxEdgePx: POST_IMAGE_MAX_EDGE_PX },
];

const dryRun = process.argv.includes('--dry-run');

const projectRef = required('SUPABASE_PROJECT_REF');
const serviceKey = required('SUPABASE_SERVICE_ROLE_KEY');
const base = `https://${projectRef}.supabase.co`;
const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is required.`);
    process.exit(2);
  }
  return value;
}

async function listFolder(bucket, prefix) {
  const response = await fetch(`${base}/storage/v1/object/list/${bucket}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
  });
  if (!response.ok) {
    throw new Error(`list ${bucket}/${prefix} failed: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

/** Every file under a bucket, walking the folder entries the list API returns. */
async function walk(bucket, prefix = '') {
  const entries = await listFolder(bucket, prefix);
  const files = [];
  for (const entry of entries) {
    const path = `${prefix}${entry.name}`;
    if (entry.id === null || entry.id === undefined) {
      files.push(...(await walk(bucket, `${path}/`)));
    } else {
      files.push({
        path,
        size: Number(entry.metadata?.size ?? 0),
        mime: entry.metadata?.mimetype ?? '',
      });
    }
  }
  return files;
}

async function recompress(bucket, file) {
  const url = `${base}/storage/v1/object/${bucket.name}/${file.path}`;
  const download = await fetch(url, { headers });
  if (!download.ok) throw new Error(`download ${file.path} failed: ${download.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());

  const metadata = await sharp(bytes, { limitInputPixels: false }).metadata();
  if (!metadata.width || !metadata.height) return null;
  if (metadata.format === 'gif') return null;

  const edge = Math.max(metadata.width, metadata.height);
  if (
    metadata.format === 'webp' &&
    edge <= bucket.maxEdgePx &&
    bytes.byteLength < ALREADY_SMALL_BYTES
  ) {
    return null;
  }

  const encoded = await sharp(bytes, {
    limitInputPixels: DECODE_MAX_PIXELS,
    animated: false,
  })
    .rotate()
    .resize({
      width: bucket.maxEdgePx,
      height: bucket.maxEdgePx,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: IMAGE_ENCODE_QUALITY })
    .toBuffer();

  if (encoded.byteLength >= bytes.byteLength && metadata.format === 'webp') return null;

  if (!dryRun) {
    const upload = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'image/webp',
        'cache-control': REWRITE_CACHE_CONTROL,
        'x-upsert': 'true',
      },
      body: encoded,
    });
    if (!upload.ok) {
      throw new Error(`upload ${file.path} failed: ${upload.status} ${await upload.text()}`);
    }
  }

  return {
    before: bytes.byteLength,
    after: encoded.byteLength,
    edge,
    nextEdge: Math.min(edge, bucket.maxEdgePx),
  };
}

let totalBefore = 0;
let totalAfter = 0;
let touched = 0;

for (const bucket of BUCKETS) {
  const files = await walk(bucket.name);
  console.log(`${bucket.name}: ${files.length} object(s)`);
  for (const file of files) {
    if (!file.mime.startsWith('image/') && !/\.(png|jpe?g|webp)$/i.test(file.path)) continue;
    const result = await recompress(bucket, file);
    if (!result) {
      console.log(`  keep  ${file.path} (${file.size} B)`);
      continue;
    }
    touched += 1;
    totalBefore += result.before;
    totalAfter += result.after;
    console.log(
      `  ${dryRun ? 'would rewrite' : 'rewrote'} ${file.path}: ` +
        `${result.before} B -> ${result.after} B (edge ${result.edge} -> ${result.nextEdge})`
    );
  }
}

const saved = totalBefore - totalAfter;
console.log(
  `\n${touched} image(s) ${dryRun ? 'would be rewritten' : 'rewritten'}; ` +
    `${totalBefore} B -> ${totalAfter} B (saved ${saved} B, ` +
    `${totalBefore > 0 ? Math.round((saved / totalBefore) * 100) : 0}%)`
);
