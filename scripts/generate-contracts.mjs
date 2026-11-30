/**
 * Generate the app's Kotlin contract types from the Zod schemas in
 * `shared/contracts` (ADR-0089, #648).
 *
 * The app and the site are two clients of one contract, and a contract that
 * drifts silently is a runtime failure discovered by a user. This generator is
 * the seam: a Zod schema is the source, the Kotlin data class is an output, and
 * the output is committed so a pull request that edits a schema without
 * regenerating fails CI (`npm run check:contracts`).
 *
 * Usage:
 *
 *   node scripts/generate-contracts.mjs            # write the Kotlin files
 *   node scripts/generate-contracts.mjs --check    # fail if they are stale
 *
 * The list below is the app's side of the seam: a schema is exposed to Kotlin
 * only by being named here, so the app's surface is reviewable in one place
 * instead of being whatever happens to be exported.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());

/** Null under a bundler or a DOM test environment, where there is no file URL. */
const SCRIPT_PATH = import.meta.url.startsWith('file:') ? fileURLToPath(import.meta.url) : null;

/** Where the generated Kotlin lands. The app module compiles it as-is. */
const OUTPUT_DIR = path.join(
  ROOT,
  'android/app/src/main/kotlin/com/royaraqamia/app/contracts/generated'
);

const PACKAGE = 'com.royaraqamia.app.contracts.generated';

/**
 * One entry per contract module that the app decodes. `file` is the generated
 * Kotlin file, `schemas` the Zod exports in that module.
 *
 * Start narrow: the first entry is the endpoint #648 reads end to end
 * (`GET /api/me/usage`), which is authorized and returns a shape the app will
 * render as soon as the shell exists. Adding a module is a line here.
 *
 * `GET /api/me/plan` joined it with the plan card (#647): the card draws the
 * allowance, the owned-item caps and the expiry, and the body is the page's own
 * - one route for both clients (ADR-0098).
 */
export const CONTRACTS = [
  {
    module: 'shared/contracts/plans',
    file: 'PlansContracts.kt',
    schemas: ['MyUsageResponseSchema', 'MyPlanResponseSchema'],
  },
  {
    module: 'shared/contracts/mcp-connected-apps',
    file: 'McpConnectedAppsContracts.kt',
    schemas: ['McpConnectedAppListResultSchema', 'McpConnectedAppActionResultSchema'],
  },
  // The apps sheet's two MCP panels (#1256, ADR-0159). The store tab reads the
  // member's connections and one page of the curated catalogue — one bounded
  // query (ADR-0162), so no cursor is drawn — and the start route answers either
  // the provider's consent URL or the connection it made. All three are the
  // routes the page's own API modules call, so the app decodes the same bodies
  // instead of retyping their fields (ADR-0098).
  {
    module: 'shared/contracts/mcp-catalog',
    file: 'McpCatalogContracts.kt',
    schemas: ['McpCatalogPageResultSchema'],
  },
  {
    module: 'shared/contracts/mcp-marketplace',
    file: 'McpMarketplaceContracts.kt',
    schemas: [
      'McpConnectionListResultSchema',
      'McpConnectionDetailResultSchema',
      'McpConnectionUpdateSchema',
      'McpConnectionToolUpdateSchema',
      'McpConnectionActionResultSchema',
      'McpStartRequestSchema',
      'McpStartResultEnvelopeSchema',
    ],
  },
  // `GET /habitflow/api/sync` joined with the store (#768): the app paints
  // HabitFlow from rows it holds, so the body it holds them from is a contract
  // the generator has to emit. It is the web pull's route, tombstones included
  // (ADR-0029), not the narrower display endpoints.
  //
  // The write bodies joined with the Outbox (#650): an intent's payload is a
  // generated type, so a field the server stops accepting is a compile error in
  // the app rather than a queued write that can never drain.
  // The bell's number (#659): the top bar draws an unread count, so the shape it
  // draws it from is a generated type rather than a field name retyped in Kotlin.
  {
    module: 'shared/contracts/notifications',
    file: 'NotificationsContracts.kt',
    schemas: ['UnreadNotificationCountSchema', 'NotificationsResponseSchema'],
  },
  // The homepage's app set (#1194): the picker writes the whole ordered list and
  // reads it back, so the body and the answer are generated types rather than a
  // JSON shape retyped in Kotlin (ADR-0098). The enum is the catalogue's routes,
  // which is the same list `ServicesEntry` draws.
  {
    module: 'shared/contracts/home-services',
    file: 'HomeServicesContracts.kt',
    schemas: ['HomeServicesResultSchema', 'UpdateHomeServicesSchema'],
  },
  {
    module: 'shared/contracts/habitflow',
    file: 'HabitflowContracts.kt',
    schemas: [
      'HabitSyncResponseSchema',
      'HabitWriteSchema',
      'HabitUpdateSchema',
      'HabitLogWriteSchema',
    ],
  },
  // Notes (#1390): the snapshot the app's store merges, and the bodies its Outbox
  // replays. The read is `/notes/api/sync` — the same route the web's pull reads,
  // tombstones included (ADR-0029) — and the writes are the endpoints
  // `frontend/api/notes/sync-transport.ts` already drains to, so the app cannot
  // queue a body the site has stopped accepting.
  {
    module: 'shared/contracts/notes',
    file: 'NotesContracts.kt',
    schemas: ['NotesSyncResponseSchema', 'NoteWriteSchema', 'NoteUpdateSchema', 'NoteDeleteSchema'],
  },
  // SpendTrack (#653): the snapshot the app's store merges, and the bodies its
  // Outbox replays. The read is `/spendtrack/api/sync` — the same route the web's
  // pull reads, tombstones included (ADR-0029) — and the writes are the endpoints
  // `frontend/api/spendtrack/sync-transport.ts` already drains to, so the app
  // cannot queue a body the site has stopped accepting.
  {
    module: 'shared/contracts/spendtrack',
    file: 'SpendtrackContracts.kt',
    schemas: [
      'SpendtrackSyncSnapshotSchema',
      'SpendtrackExpenseWriteSchema',
      'SpendtrackExpenseUpdateSchema',
      'SpendtrackCategoryWriteSchema',
      'SpendtrackCategoryUpdateSchema',
      'SpendtrackDeleteSchema',
      'SpendtrackCurrencySchema',
      'SpendtrackBudgetWriteSchema',
      'SpendtrackBudgetDeleteSchema',
      'SpendtrackRecurringWriteSchema',
      'SpendtrackRecurringUpdateSchema',
      'SpendtrackExportSchema',
      'SpendtrackImportResultSchema',
    ],
  },
  // LinkSnap (#654): the snapshot the app's store merges, the shortener answer a
  // guest's online create decodes, the bodies its Outbox replays, and the unlock
  // pair. The read is `/linksnap/api/links/sync` — the same route the web's pull
  // reads, tombstones included (ADR-0029) — so a delete made on another device
  // lands in the app's store rather than being invisible to it.
  {
    module: 'shared/contracts/linksnap',
    file: 'LinksnapContracts.kt',
    schemas: [
      'LinksnapRowSchema',
      'LinksnapSyncResponseSchema',
      'LinksnapShortenResponseSchema',
      'LinksnapCreateWriteSchema',
      'LinksnapUpdateWriteSchema',
      'LinksnapDeleteWriteSchema',
      'LinksnapUnlockRequestSchema',
      'LinksnapUnlockResponseSchema',
      'LinksnapAvailabilityResponseSchema',
      // The analytics drawer (#962): the page's own body for
      // `GET /linksnap/api/analytics/[code]`, decoded from one schema so the app
      // cannot read a narrower shape than the drawer draws.
      'LinksnapAnalyticsResponseSchema',
      // The CSV export (#964): the rows the page turns into its download, so the
      // app shares the same columns from the same route rather than rebuilding
      // them from a narrower read.
      'LinksnapAnalyticsExportResponseSchema',
    ],
  },
  // The app's own failure report (#667): the body an installed APK sends when it
  // crashes, is killed for not responding, or ends a drain owing work. Generating
  // the type is what makes a field the schema stops accepting a compile error in
  // the app rather than a report the server answers 400 to, from a phone nobody
  // is watching — the one client that cannot be fixed by a web deploy.
  {
    module: 'shared/contracts/app-failures',
    file: 'AppFailureContracts.kt',
    schemas: ['AppFailureReportSchema'],
  },
  // The certificate check (#658): the app verifies a code the same way the site's
  // form does, on the one route a visitor can call with no session —
  // `POST /api/certificates/verify`. The request is generated too, so a body the
  // site stops accepting is a compile error rather than a check that never runs.
  {
    module: 'shared/contracts/certificates',
    file: 'CertificateContracts.kt',
    schemas: ['VerifyRequestSchema', 'VerifyResultSchema'],
  },
  // The rates board (#658): the page and the app read one server-owned snapshot,
  // so the shape the app decodes is generated from the same schema the route is
  // typed by. Metals and currencies both, because the app draws both.
  {
    module: 'shared/contracts/rates',
    file: 'RatesContracts.kt',
    schemas: ['RatesBoardSchema'],
  },
  // The community feed (#658): the app draws the same rows the site's feed
  // island paints, from the same `GET /api/community/index` page and the same
  // keyset cursor. The publisher joined onto each row is part of the shape,
  // because a card without its author is not the card the site draws.
  {
    module: 'shared/contracts/community',
    file: 'CommunityContracts.kt',
    schemas: [
      'CommunityIndexResponseSchema',
      'CommunityPostResponseSchema',
      // The composer's create-and-publish answer (#924): the id and slug the
      // route mints, so the app decodes the write's result rather than reading
      // a field name it typed by hand.
      'CommunityPostCreateResponseSchema',
      'CommunityMemberResponseSchema',
      // The post's engagement (#1573): the two numbers and the viewer's like,
      // the batched read a feed page asks once, and the thread's page and
      // writes. The app draws the same controls and appends the same comment
      // row, so it decodes the same bodies rather than retyping a field name.
      'PostEngagementSchema',
      'PostEngagementBatchSchema',
      'PostEngagementRequestSchema',
      'PostCommentsResponseSchema',
      'PostLikeResponseSchema',
      'CreateCommentInputSchema',
      'UpdateCommentInputSchema',
      'CreateCommentResponseSchema',
      'UpdateCommentResponseSchema',
      'DeleteCommentResponseSchema',
    ],
  },
  // The follow graph: the app's profile header draws the viewer's standing and
  // the two numbers beside it, and its control writes the same route. The page
  // renders all of that on the server, so this is the body the app decodes
  // instead of retyping a field name (ADR-0098); `GET`, `POST` and `DELETE` on
  // `/api/users/{username}/follow` all answer it.
  {
    module: 'shared/contracts/follows',
    file: 'FollowsContracts.kt',
    schemas: ['FollowToggleResponseSchema'],
  },
  // BlogPress (#952): the snapshot the app's store merges and the two bodies its
  // Outbox replays — the delete and the restore of a tombstoned post. The read is
  // `/api/community/sync`, the same route the web's pull reads, tombstones
  // included (ADR-0029), so a delete made on another device lands here rather
  // than being invisible to the app.
  {
    module: 'shared/contracts/blogpress',
    file: 'BlogpressContracts.kt',
    schemas: [
      'BlogpressSyncSnapshotSchema',
      'BlogpressDeleteSchema',
      'BlogpressPostSaveSchema',
      'RestorePostSnapshotSchema',
    ],
  },
  // The account news page (#950): the reader's source checklist, their one list
  // of feeds and pending links, and their proposals. The app draws the same two
  // islands the page does, so it decodes the same envelopes the page's own API
  // module reads. The refusal fields travel with each one because a server
  // sentence is a state the screen paints (ADR-0031).
  {
    module: 'shared/contracts/news',
    file: 'NewsContracts.kt',
    schemas: [
      'newsSourcesResponseSchema',
      'newsSourceSelectionResponseSchema',
      'newsPrivateSourcesResponseSchema',
      'newsSourceRequestResponseSchema',
      'newsOkResponseSchema',
      // The public digest and the reader's own (#926): the app draws the
      // board the page draws, from the same `GET /api/news/board` answer, so
      // the JSON is a generated type rather than fields retyped in Kotlin.
      'newsBoardResponseSchema',
    ],
  },
  // Chats (#819): the list's rows, the open thread, the page of messages and the
  // writes the two screens make. The four reads are the routes the tab and the
  // thread read (`/api/chats`, `/api/chats/[id]`, `/api/chats/[id]/messages`,
  // `/api/chats/assistant`), so the app cannot decode a body the site never
  // sees. The envelopes are here with the payloads because a refusal is a
  // sentence the screen draws (ADR-0031), not a thrown error.
  {
    module: 'shared/contracts/agent-memory',
    file: 'AgentMemoryContracts.kt',
    schemas: ['AgentMemoryListResultSchema', 'AgentMemoryActionResultSchema'],
  },
  // The audit trail (#1439, ADR-0180 consequences): one projection for the
  // home page and the app. The app opens the page today, but decoding the same
  // body is what lets it draw the list later without a second contract.
  {
    module: 'shared/contracts/agent-action-audit',
    file: 'AgentActionAuditContracts.kt',
    schemas: ['AgentActionAuditListResultSchema', 'AgentActionAuditRowSchema'],
  },
  {
    // The Scanner's history (#1430, ADR-0205): the list the screen draws, the
    // summary a scan writes, and the clear. The write carries no payload, so the
    // generated type is the whole of what a scan can say about a code.
    module: 'shared/contracts/scan-history',
    file: 'ScanHistoryContracts.kt',
    schemas: [
      'ScanHistoryRecordSchema',
      'ScanHistoryResultSchema',
      'ScanHistoryRecordResultSchema',
      'ScanHistoryClearResultSchema',
    ],
  },
  {
    // The assistant's proposal card (#1182): the row is read with the page's
    // messages and with the confirm/reject answer, and the app decodes both from
    // the same schema the site's services use.
    module: 'shared/contracts/chat',
    file: 'ChatContracts.kt',
    schemas: [
      'ChatAgentActionSchema',
      'ChatAgentActionResponseSchema',
      'ChatThreadsResponseSchema',
      'ChatThreadResponseSchema',
      'ChatMessagePageResponseSchema',
      'ChatMessageResponseSchema',
      'ChatOkResponseSchema',
      'ChatStartResponseSchema',
      'ChatMembersResponseSchema',
      'ChatBlockedMembersResponseSchema',
      'ChatAssistantStateResponseSchema',
      'ChatAttachmentUrlResponseSchema',
    ],
  },
  // The screen a question is asked from (#1422, ADR-0181 decision 6). The app is a
  // publisher here, not a reader: the body it adds to a turn has to name the fields
  // the server's own schema names, and a snapshot with `screen_id` where the site
  // wrote `screenId` is a screen the model never sees. One schema, one generated
  // type, one set of field names. The `{ blind: true }` arm is the client saying it
  // cannot show this screen - a second shape a client sends, not a shape it reads,
  // so it lives with the publisher rather than in the generated file.
  {
    module: 'shared/contracts/screen-context-schema',
    file: 'ScreenContextContracts.kt',
    schemas: ['ScreenContextSnapshotSchema'],
  },
  // The lead forms and consultation booking left with their ports (#929, #930,
  // ADR-0178): the site links neither form anywhere (ADR-0148), so the app has no
  // screen to decode these bodies for and the contracts left with the screens.
  // The account profile's two writes (#945): the name it keeps and the avatar
  // URL it points the row at. Both are the routes the page's own `ProfileEditor`
  // posts to (`PATCH /api/me/name`, `POST /api/me/avatar`), so the app decodes
  // the page's answer rather than inventing a second contract (#721's rule,
  // ADR-0098). The request body is generated too, so a field the schema stops
  // accepting is a compile error rather than a write the server refuses.
  {
    module: 'shared/contracts/users',
    file: 'UsersContracts.kt',
    schemas: [
      'MeResponseSchema',
      'UpdateNameSchema',
      'UpdateNameResponseSchema',
      'UpdateBioSchema',
      'UpdateBioResponseSchema',
      'AvatarUploadResponseSchema',
    ],
  },
  {
    module: 'shared/contracts/date-calendar',
    file: 'DateCalendarContracts.kt',
    schemas: ['DateCalendarPatchSchema', 'DateCalendarPatchResponseSchema'],
  },
];

const KOTLIN_KEYWORDS = new Set([
  'as',
  'break',
  'class',
  'continue',
  'do',
  'else',
  'false',
  'for',
  'fun',
  'if',
  'in',
  'interface',
  'is',
  'null',
  'object',
  'package',
  'return',
  'super',
  'this',
  'throw',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'when',
  'while',
]);

/** `my_usage` and `my usage` both become `MyUsage`. */
export function pascalCase(value) {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
}

export function camelCase(value) {
  const pascal = pascalCase(value);
  return pascal ? pascal[0].toLowerCase() + pascal.slice(1) : pascal;
}

/** `UsageStatePayloadSchema` -> `UsageStatePayload`. */
export function typeNameFor(schemaExportName) {
  const name = schemaExportName.endsWith('Schema')
    ? schemaExportName.slice(0, -'Schema'.length)
    : schemaExportName;
  return pascalCase(name);
}

/** A JSON key as a Kotlin property, plus whether it needs `@SerialName`. */
export function propertyNameFor(key) {
  const plain = /^[A-Za-z][A-Za-z0-9_]*$/.test(key);
  if (plain) {
    // A Kotlin keyword is still a legal property name between backticks, and
    // then the wire name and the property name are the same.
    return { name: KOTLIN_KEYWORDS.has(key) ? `\`${key}\`` : key, renamed: false };
  }
  const name = camelCase(key) || 'value';
  return { name, renamed: name !== key };
}

/** `setExpiry` -> `SET_EXPIRY`, `free` -> `FREE`. */
export function enumConstantFor(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toUpperCase()
    .replace(/^_+|_+$/g, '');
}

function unsupported(path, node) {
  return new Error(
    `generate-contracts: ${path} is not representable as a Kotlin type ` +
      `(${JSON.stringify(node).slice(0, 120)}). Widen the generator rather than the app.`
  );
}

/** Strip the `null` arm of a union, reporting whether one was there. */
function withoutNull(node) {
  const arms = node.anyOf ?? node.oneOf;
  if (Array.isArray(arms)) {
    const rest = arms.filter((arm) => arm.type !== 'null');
    return {
      node: rest.length === 1 ? rest[0] : { ...node, anyOf: rest },
      nullable: rest.length !== arms.length,
    };
  }
  if (Array.isArray(node.type)) {
    const rest = node.type.filter((type) => type !== 'null');
    if (rest.length !== node.type.length) {
      const next = { ...node, type: rest.length === 1 ? rest[0] : rest };
      delete next.enum;
      return { node: next, nullable: true };
    }
  }
  return { node, nullable: false };
}

/**
 * Walk one JSON Schema and collect Kotlin declarations. Pure: same input, same
 * output, no filesystem access — which is what the unit tests drive.
 */
export function emitKotlin(rootSchema, rootName) {
  const declarations = [];
  const usedNames = new Set();
  let usesSerialName = false;

  function claimName(base) {
    let name = base;
    let suffix = 2;
    while (usedNames.has(name)) {
      name = `${base}${suffix}`;
      suffix += 1;
    }
    usedNames.add(name);
    return name;
  }

  function kotlinType(node, nameHint, jsonPath) {
    const { node: inner, nullable } = withoutNull(node);

    let reference;
    if (inner.$ref) {
      reference = inner.$ref.split('/').pop();
    } else if (Array.isArray(inner.enum)) {
      reference = emitEnum(inner.enum, nameHint, jsonPath);
    } else if (inner.type === 'string') {
      reference = 'String';
    } else if (inner.type === 'integer') {
      reference = 'Long';
    } else if (inner.type === 'number') {
      reference = 'Double';
    } else if (inner.type === 'boolean') {
      reference = 'Boolean';
    } else if (inner.type === 'array') {
      if (!inner.items) {
        throw unsupported(jsonPath, inner);
      }
      reference = `List<${kotlinType(inner.items, `${nameHint}Item`, `${jsonPath}[]`)}>`;
    } else if (inner.type === 'object' && inner.properties) {
      reference = emitDataClass(inner, nameHint, jsonPath);
    } else if (inner.type === 'object' && inner.additionalProperties) {
      const values = inner.additionalProperties === true ? null : inner.additionalProperties;
      if (!values) {
        throw unsupported(jsonPath, inner);
      }
      reference = `Map<String, ${kotlinType(values, `${nameHint}Value`, `${jsonPath}{}`)}>`;
    } else {
      throw unsupported(jsonPath, inner);
    }

    return nullable ? `${reference}?` : reference;
  }

  function emitEnum(values, nameHint, jsonPath) {
    if (!values.every((value) => typeof value === 'string')) {
      throw unsupported(jsonPath, { enum: values });
    }
    const name = claimName(nameHint);
    const constants = values.map((value) => {
      usesSerialName = true;
      return `    @SerialName("${value}") ${enumConstantFor(value)},`;
    });
    declarations.push(['enum', name, constants]);
    return name;
  }

  function emitDataClass(node, nameHint, jsonPath) {
    const name = claimName(nameHint);
    const required = new Set(node.required ?? []);
    const entries = Object.entries(node.properties);

    // Declare the parent before its children so the file reads top-down.
    const index = declarations.length;
    declarations.push(['class', name, []]);

    const properties = entries.map(([key, property]) => {
      const { name: propertyName, renamed } = propertyNameFor(key);
      if (renamed) {
        usesSerialName = true;
      }
      const optional = !required.has(key);
      const type = kotlinType(property, `${name}${pascalCase(key)}`, `${jsonPath}.${key}`);
      const defaulted =
        optional && !type.endsWith('?') ? `${type}? = null` : optional ? `${type} = null` : type;
      const annotation = renamed ? `@SerialName("${key}") ` : '';
      return `    ${annotation}val ${propertyName}: ${defaulted},`;
    });

    declarations[index] = ['class', name, properties];
    return name;
  }

  const rootReference = kotlinType(rootSchema, rootName, rootName);
  return { rootReference, declarations, usesSerialName };
}

/** Assemble one Kotlin file: header, package, imports, declarations. */
export function renderKotlinFile(declarations, { usesSerialName, sourceModule }) {
  const lines = [
    '// Generated by `npm run contracts:generate` from the Zod schemas in',
    `// \`${sourceModule}\`. Do not edit: change the schema and regenerate.`,
    '// `npm run check:contracts` fails when this file is stale, and the build',
    '// fails when a schema field this file carries is removed or renamed.',
    `package ${PACKAGE}`,
    '',
    'import kotlinx.serialization.Serializable',
  ];
  if (usesSerialName) {
    lines.push('import kotlinx.serialization.SerialName');
  }

  for (const [kind, name, body] of declarations) {
    lines.push('', '@Serializable');
    if (kind === 'enum') {
      lines.push(`enum class ${name} {`);
      lines.push(...body);
      lines.push('}');
    } else {
      lines.push(`data class ${name}(`);
      lines.push(...body);
      lines.push(')');
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * The app's notification destination table is generated from the same
 * declaration the push builder and the web list read (#1676). It lives beside
 * the screen that uses it, not in the generated contracts directory, but it is
 * checked by `check:contracts` like any other generated file so a hand-edited
 * `targetOf` cannot let the two clients disagree again.
 */
export const NOTIFICATION_ROUTES_FILE = '../../notifications/NotificationsRoutes.kt';

/**
 * Render the Kotlin `targetOf` from one destination entry per notification
 * type. Pure, so the unit tests can pin the generated answers without running
 * esbuild.
 */
export function renderNotificationRoutes(destinations) {
  const lines = [
    '// Generated by `npm run contracts:generate` from the destination declaration',
    '// in `shared/contracts/notifications`. Do not edit: change the declaration and',
    '// regenerate. `npm run check:contracts` fails when this file is stale.',
    'package com.royaraqamia.app.notifications',
    '',
    'import com.royaraqamia.app.contracts.generated.NotificationsResponseNotificationsItem',
    'import com.royaraqamia.app.contracts.generated.NotificationsResponseNotificationsItemType',
    '',
    '/**',
    ' * Where a notification row leads (#1391, #1676).',
    ' *',
    " * Generated from the same declaration the push builder and the site's",
    ' * `notificationTarget` read, so the three answers cannot drift apart by hand.',
    ' * A type with no destination answers `null`, which the screen renders as a row',
    ' * that only marks itself read.',
    ' */',
    'object NotificationsRoutes {',
    '    fun targetOf(item: NotificationsResponseNotificationsItem): String? =',
    '        when (item.type) {',
  ];

  for (const [type, destination] of Object.entries(destinations)) {
    const constant = `NotificationsResponseNotificationsItemType.${enumConstantFor(type)}`;
    lines.push(`            ${constant} ->`);
    if (destination.path === null) {
      lines.push('                null');
      continue;
    }
    const fallback = destination.fallbackPath ? ` ?: "${destination.fallbackPath}"` : '';
    if (destination.metadataKey) {
      const property = propertyNameFor(destination.metadataKey).name;
      const template = destination.path.replace(
        `{${destination.metadataKey}}`,
        '${encode(it.trim())}'
      );
      lines.push(
        `                item.metadata.${property}?.takeIf { it.isNotBlank() }?.let { "${template}" }${fallback}`
      );
    } else {
      lines.push(`                "${destination.path}"`);
    }
  }

  lines.push(
    '        }',
    '',
    '    private fun encode(value: String): String =',
    '        runCatching { java.net.URLEncoder.encode(value, "UTF-8") }.getOrElse { value }',
    '}',
    ''
  );
  return lines.join('\n');
}

/** The file that carries the stamp; never part of its own hash. */
export const GENERATION_FILE = 'ContractGeneration.kt';

/**
 * The generation of the app's contracts, as a short hash of the generated files
 * (#667).
 *
 * A failure report has to say which generate ran over the schemas the APK was
 * compiled against, because an APK outlives the site: without it, "the app sent
 * a body the server refused" cannot be told apart from "the app is older than
 * the change". The hash is content, not a date — two builds of the same schemas
 * are the same generation, and a regenerated build is a different one, which is
 * exactly what makes a report attributable.
 */
export function contractStamp(files) {
  const hash = createHash('sha256');
  for (const file of [...files.keys()].sort()) {
    hash.update(file);
    hash.update('\0');
    hash.update(files.get(file));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/** The Kotlin object the app reads its stamp from. */
export function renderStampFile(stamp) {
  return [
    '// Generated by `npm run contracts:generate`: a hash of the contract files',
    '// beside it. Do not edit.',
    "// A failure report names it (#667), so an APK's report says which schemas",
    '// it was compiled against rather than only that it was "the app".',
    `package ${PACKAGE}`,
    '',
    '/** The contract generation this build carries. */',
    'object ContractGeneration {',
    `    const val STAMP = "${stamp}"`,
    '}',
    '',
  ].join('\n');
}

/** Load the schemas through esbuild, which resolves `@/` and strips types. */
async function loadSchemas() {
  const imports = CONTRACTS.map((contract, index) => {
    const specifier = contract.module.startsWith('.') ? contract.module : `./${contract.module}`;
    return `import * as module${index} from '${specifier}';`;
  });
  const exports = CONTRACTS.flatMap((contract, index) =>
    contract.schemas.map(
      (schema) => `  ${JSON.stringify(schema)}: module${index}[${JSON.stringify(schema)}],`
    )
  );
  const entry = [
    ...imports,
    '',
    'export const schemas = {',
    ...exports,
    '};',
    "export { NOTIFICATION_DESTINATIONS } from './shared/contracts/notifications';",
    '',
  ].join('\n');

  const directory = await mkdtemp(path.join(tmpdir(), 'roy-contracts-'));
  const outfile = path.join(directory, 'entry.mjs');
  try {
    // Imported lazily so the emitters below can be unit-tested without esbuild,
    // which refuses to load inside a DOM environment.
    const { build } = await import('esbuild');
    await build({
      stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' },
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      alias: { '@': ROOT },
      outfile,
      logLevel: 'silent',
    });
    const loaded = await import(pathToFileURL(outfile).href);
    return { schemas: loaded.schemas, destinations: loaded.NOTIFICATION_DESTINATIONS };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** The generated files, keyed by file name, without touching the disk. */
export async function generate() {
  const { schemas, destinations } = await loadSchemas();
  const { z } = await import('zod');
  const files = new Map();

  for (const contract of CONTRACTS) {
    const declarations = [];
    let usesSerialName = false;

    for (const schemaName of contract.schemas) {
      const schema = schemas[schemaName];
      if (!schema) {
        throw new Error(`generate-contracts: ${contract.module} has no export ${schemaName}`);
      }
      const jsonSchema = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: 'output',
        unrepresentable: 'throw',
      });
      const emitted = emitKotlin(jsonSchema, typeNameFor(schemaName));
      declarations.push(...emitted.declarations);
      usesSerialName = usesSerialName || emitted.usesSerialName;
    }

    files.set(
      contract.file,
      renderKotlinFile(declarations, { usesSerialName, sourceModule: contract.module })
    );
  }

  // The Kotlin twin of `notificationTarget` (#1676), from the one declaration.
  files.set(NOTIFICATION_ROUTES_FILE, renderNotificationRoutes(destinations));

  // The stamp goes last: it names the set, so it cannot be inside it.
  files.set(GENERATION_FILE, renderStampFile(contractStamp(files)));

  return files;
}

async function readGeneratedDirectory() {
  try {
    return await readdir(OUTPUT_DIR);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function main(argv) {
  const check = argv.includes('--check');
  const files = await generate();

  if (!check) {
    await mkdir(OUTPUT_DIR, { recursive: true });
    for (const [file, contents] of files) {
      await writeFile(path.resolve(OUTPUT_DIR, file), contents, 'utf8');
    }
    // A renamed module leaves its old file behind, and a stale file still
    // compiles, so remove anything this run did not produce.
    for (const file of await readGeneratedDirectory()) {
      if (file.endsWith('.kt') && !files.has(file)) {
        await rm(path.join(OUTPUT_DIR, file));
      }
    }
    return 0;
  }

  const stale = [];
  for (const [file, contents] of files) {
    let onDisk = null;
    try {
      onDisk = await readFile(path.resolve(OUTPUT_DIR, file), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    if (onDisk !== contents) {
      stale.push(file);
    }
  }
  for (const file of await readGeneratedDirectory()) {
    if (file.endsWith('.kt') && !files.has(file)) {
      stale.push(file);
    }
  }

  if (stale.length > 0) {
    process.stderr.write(
      `Generated contracts are stale: ${stale.join(', ')}\n` +
        'Run `npm run contracts:generate` and commit the result.\n'
    );
    return 1;
  }

  return 0;
}

if (SCRIPT_PATH && process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  );
}
