#!/usr/bin/env node
/**
 * The measured shape of the vendored roster: `node scripts/roster-classification.mjs`
 * writes `docs/assistant/roster-classification.json`, and
 * `npm run check:roster-classification` fails when the committed file is stale.
 *
 * #2005 measured the roster by counting what each SKILL.md names: 143 of 283
 * bodies name no live platform and no command line. Those are wave 2 — the
 * knowledge-only specialists whose bodies can be translated and de-tooled
 * without promising a tool this product does not have (ADR-0232 decision 9).
 *
 * The counts are a function of the two token lists below, not a number typed
 * into a document. Add a platform or a command to the lists, rebuild, and the
 * buckets move with the tree. The lists are checked against the whole file —
 * frontmatter included — with a case-insensitive whole-word match, which is
 * how the 17 AWS / 15 TikTok / 13 WeChat / 12 Kubernetes / 11 Unity / 11 ArcGIS
 * / 11 Instagram figures in #2005 were taken.
 *
 * The bucket is a priority, not a second classification: a body that names a
 * desktop app and a social network is a `desktop` specialist, and only a body
 * that names neither a platform nor a command is `knowledge`.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format as prettier, resolveConfig } from 'prettier';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROSTER = join(ROOT, '.opencode', 'skills', 'agency');
const OUTPUT = join(ROOT, 'docs', 'assistant', 'roster-classification.json');
const JSON_INDENT = 2;

/** Tokens for a live platform the assistant does not hold. */
const PLATFORM_NAMES = [
  // Cloud, data and infrastructure.
  'AWS',
  'Azure',
  'GCP',
  'Kubernetes',
  'CloudFormation',
  'EC2',
  'S3',
  'DynamoDB',
  'Snowflake',
  'Databricks',
  'BigQuery',
  'Redshift',
  'PostgreSQL',
  'MySQL',
  'MongoDB',
  'Redis',
  'Supabase',
  'Vercel',
  'GaussDB',
  // Social and publishing.
  'TikTok',
  'Instagram',
  'Facebook',
  'LinkedIn',
  'YouTube',
  'Twitter',
  'Pinterest',
  'Reddit',
  'WeChat',
  'Weibo',
  'Bilibili',
  'Xiaohongshu',
  'Douyin',
  'Kuaishou',
  'Discord',
  'Slack',
  'Telegram',
  'WhatsApp',
  // Desktop, game and spatial tools.
  'Unity',
  'Unreal',
  'QGIS',
  'Cesium',
  'Photoshop',
  'Illustrator',
  'Blender',
  'CapCut',
  'Premiere',
  'DaVinci',
  'Final Cut',
  'After Effects',
  'Canva',
  'Electron',
  'Tauri',
  'Android',
  'iOS',
  // Web and connected business apps. A language or a runtime (Next.js,
  // WebAssembly) is not a live platform: advice about one needs no connection.
  'WordPress',
  'Drupal',
  'Shopify',
  'WooCommerce',
  'Google Analytics',
  'Tag Manager',
  'Data Studio',
  'Hotjar',
  'Asana',
  'Trello',
  'Web3',
  'Kotlin',
  // The two high-signal social platforms the #2005 table names explicitly.
  'Google Ads',
];

/** Tokens for a command line the specialist thread does not have. */
const COMMAND_TOKENS = [
  'git',
  'gh',
  'npm',
  'npx',
  'pytest',
  'psql',
  'docker',
  'kubectl',
  'terraform',
];

/** The platform names that imply a publishing surface (wave 3, #2018). */
const SOCIAL_PLATFORMS = new Set([
  'TikTok',
  'Instagram',
  'Facebook',
  'LinkedIn',
  'YouTube',
  'Twitter',
  'Pinterest',
  'Reddit',
  'WeChat',
  'Weibo',
  'Bilibili',
  'Xiaohongshu',
  'Douyin',
  'Kuaishou',
  'Discord',
  'Slack',
  'Telegram',
  'WhatsApp',
  'Google Ads',
]);

/** The platform names that imply a desktop app rather than a connection. */
const DESKTOP_PLATFORMS = new Set([
  'Unity',
  'Unreal',
  'QGIS',
  'Cesium',
  'Photoshop',
  'Illustrator',
  'Blender',
  'CapCut',
  'Premiere',
  'DaVinci',
  'Final Cut',
  'After Effects',
  'Canva',
  'Electron',
  'Tauri',
  'Android',
  'iOS',
  'Kotlin',
]);

/** The platform names that imply an institution's own system. */
const INSTITUTION_PLATFORMS = new Set(['GaussDB', 'ServiceNow', 'SAP', 'Salesforce', 'QuickBooks']);

/** The platform names that imply hardware the assistant cannot reach. */
const HARDWARE_PLATFORMS = new Set(['EC2', 'ESP32', 'STM32', 'Arduino', 'Raspberry Pi']);

const BUCKETS = [
  'knowledge',
  'connectable',
  'social-publishing',
  'desktop',
  'hardware',
  'institution',
];

function wholeWord(token) {
  return new RegExp(
    `(?<![A-Za-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`,
    'i'
  );
}

const platformMatchers = PLATFORM_NAMES.map((name) => [name, wholeWord(name)]);
const commandMatchers = COMMAND_TOKENS.map((token) => [token, wholeWord(token)]);

function field(raw, name) {
  const line = raw.match(new RegExp(`^\\s*${name}:\\s*(.*)$`, 'm'));
  return line ? line[1].trim().replace(/^"|"$/g, '') : '';
}

function bucketFor(platforms, commands) {
  if (platforms.length === 0 && commands.length === 0) return 'knowledge';
  if (platforms.some((name) => HARDWARE_PLATFORMS.has(name))) return 'hardware';
  if (platforms.some((name) => INSTITUTION_PLATFORMS.has(name))) return 'institution';
  if (platforms.some((name) => DESKTOP_PLATFORMS.has(name))) return 'desktop';
  if (platforms.some((name) => SOCIAL_PLATFORMS.has(name))) return 'social-publishing';
  return 'connectable';
}

function classify() {
  const ids = readdirSync(ROSTER, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'agency-roster')
    .map((entry) => entry.name)
    .filter((id) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
    .sort();

  const skills = ids.map((id) => {
    const raw = readFileSync(join(ROSTER, id, 'SKILL.md'), 'utf8');
    const platforms = platformMatchers
      .filter(([, matcher]) => matcher.test(raw))
      .map(([name]) => name);
    const commands = commandMatchers
      .filter(([, matcher]) => matcher.test(raw))
      .map(([token]) => token);
    return {
      id,
      division: field(raw, 'division') || 'specialized',
      source: field(raw, 'source') || null,
      platforms,
      commands,
      bucket: bucketFor(platforms, commands),
    };
  });

  const totals = { skills: skills.length, buckets: {} };
  for (const bucket of BUCKETS) {
    totals.buckets[bucket] = skills.filter((skill) => skill.bucket === bucket).length;
  }

  return {
    version: 1,
    description:
      'Generated from .opencode/skills/agency by scripts/roster-classification.mjs. ' +
      'The knowledge bucket is wave 2 of the specialist catalogue (#2015).',
    source: {
      tree: '.opencode/skills/agency',
      upstream: 'https://github.com/msitarzewski/agency-agents',
      commit: 'b859c515d813efcfc4755d3471dd9e7686c7706d',
      license: 'MIT',
      notice: '.opencode/skills/agency/LICENSE',
    },
    tokens: {
      platforms: PLATFORM_NAMES,
      commands: COMMAND_TOKENS,
    },
    totals,
    skills,
  };
}

/** Prettier owns the JSON layout, so `npm run format` and this check agree. */
async function render(artifact) {
  const json = JSON.stringify(artifact, null, JSON_INDENT);
  const config = (await resolveConfig(OUTPUT)) ?? {};
  return prettier(json, { filepath: OUTPUT, ...config });
}

async function main() {
  const expected = await render(classify());
  if (process.argv.includes('--check')) {
    const unknown = process.argv.slice(2).filter((arg) => arg !== '--check');
    if (unknown.length > 0) {
      process.stderr.write(
        `Unknown argument: ${unknown.join(', ')}. Usage: check:roster-classification\n`
      );
      return 2;
    }
    let committed;
    try {
      committed = readFileSync(OUTPUT, 'utf8');
    } catch {
      process.stderr.write(
        'docs/assistant/roster-classification.json is missing; run `node scripts/roster-classification.mjs`.\n'
      );
      return 1;
    }
    if (committed !== expected) {
      process.stderr.write(
        'docs/assistant/roster-classification.json is stale; run `node scripts/roster-classification.mjs`.\n'
      );
      return 1;
    }
    process.stdout.write(
      `Roster classification matches the tree: ${JSON.parse(expected).totals.buckets.knowledge} knowledge specialists.\n`
    );
    return 0;
  }
  writeFileSync(OUTPUT, expected);
  const { skills, buckets } = JSON.parse(expected).totals;
  process.stdout.write(`Classified ${skills} roster skills: ${JSON.stringify(buckets)}.\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
);
