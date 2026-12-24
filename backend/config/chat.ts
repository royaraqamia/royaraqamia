import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createSupabaseChatRepository } from '@/backend/repositories/chat/supabase-chat-repository';
import { createBlockListRepository } from '@/backend/repositories/blocks/block-list-repository';
import { createSupabaseChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';
import { createSupabaseAgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import { createTurnCeilingAlerter } from '@/backend/config/turn-queue-alert';
import {
  createSupabaseTurnEventWake,
  createSupabaseTurnWake,
  type TurnWake,
} from '@/backend/services/chat/turn-wake';
import { turnQueueConfig } from '@/backend/config/turn-queue';
import { createSupabaseVisualRenderRepository } from '@/backend/repositories/chat/visual-render-repository';
import { createSupabaseSkillTelemetryRepository } from '@/backend/repositories/chat/skill-telemetry-repository';
import { createSupabaseChatAgentActionRepository } from '@/backend/repositories/chat/chat-agent-action-repository';
import { createSupabaseAgentToolGrantRepository } from '@/backend/repositories/agent/agent-tool-grant-repository';
import { createSupabaseAgentTaskRepository } from '@/backend/repositories/agent/agent-task-repository';
import { createSupabaseAssistantIdentityRepository } from '@/backend/repositories/agent/assistant-identity-repository';
import { createAvatarStorageRepository } from '@/backend/repositories/users/avatar-storage-repository';
import { AssistantIdentityService } from '@/backend/services/agent/assistant-identity-service';
import {
  AgentToolGrantService,
  type AgentToolGrantServiceDeps,
} from '@/backend/services/agent/agent-tool-grant-service';
import { chatAgentTools } from '@/backend/services/chat/chat-agent-tools';
import {
  ChatAgentActionService,
  type ChatAgentActionServiceDeps,
} from '@/backend/services/chat/chat-agent-action-service';
import {
  ChatAgentResumeService,
  type ChatAgentResumeDeps,
} from '@/backend/services/chat/chat-agent-resume-service';
import {
  ChatTurnStartService,
  type ChatTurnStartDeps,
} from '@/backend/services/chat/chat-turn-start-service';
import {
  ChatTurnRunnerService,
  type ChatTurnRunnerDeps,
  type TurnSettlement,
} from '@/backend/services/chat/chat-turn-runner-service';
import {
  VisualRenderService,
  type VisualRenderServiceDeps,
} from '@/backend/services/chat/visual-render-service';
import { createVisualRender } from '@/backend/services/chat/visual-render';
import { openAgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import { createChatAttachmentStorage } from '@/backend/repositories/chat/chat-attachment-storage';
import { createChatPdfBackfillRepository } from '@/backend/repositories/chat/chat-pdf-backfill-repository';
import {
  createChatPdfViewStorage,
  type ChatPdfViewStorage,
} from '@/backend/repositories/chat/chat-pdf-view-storage';
import { createChatLocationProvider } from '@/backend/services/chat/chat-location';
import { createChatAttachmentSweepRepository } from '@/backend/repositories/chat/chat-attachment-sweep-repository';
import { createChatThreadSweepRepository } from '@/backend/repositories/chat/chat-thread-sweep-repository';
import {
  ChatService,
  assertChatMember,
  type ChatServiceDeps,
} from '@/backend/services/chat/chat-service';
import { ChatDraftService } from '@/backend/services/chat/chat-draft-service';
import { createSupabaseChatDraftRepository } from '@/backend/repositories/chat/chat-draft-repository';
import { specialistAppName } from '@/backend/services/chat/specialist-app-registry';
import { specialistByKey } from '@/backend/services/chat/specialist-catalogue';
import {
  createSpecialistConnections,
  type SpecialistConnectionsService,
} from '@/backend/services/chat/specialist-connections';
import {
  ChatAgentService,
  type ChatAgentServiceDeps,
} from '@/backend/services/chat/chat-agent-service';
import { ChatAttachmentSweepService } from '@/backend/services/chat/chat-attachment-sweep';
import { ChatThreadSweepService } from '@/backend/services/chat/chat-thread-sweep';
import { PdfPreviewBackfillService } from '@/backend/services/chat/pdf-preview-backfill';
import { attachAppNames } from '@/backend/services/chat/chat-app-tools';
import { appToolParts } from '@/shared/contracts/chat-agent-actions';
import {
  createAdminUsersService,
  createDateCalendarService,
  createProfileService,
  createPublicUsersRepositoryServer,
  createServerUserProfileRepository,
} from '@/backend/config/users';
import { createAdminNotificationProducer } from '@/backend/config/notifications';
import { createQuranSyncService } from '@/backend/config/quran';
import {
  createDefaultMcpAppToolsService,
  createDefaultMcpCatalogService,
  createDefaultMcpConnectService,
  createDefaultMcpConnectionService,
  createDefaultMcpConnectedAppService,
  mcpCallbackUrl,
} from '@/backend/config/mcp';
import { createPlanGate, createUsageService } from '@/backend/config/plans';
import {
  createAgentMemoryFor,
  createAgentRecallFor,
  createConversationSummaryFor,
  createMemoryExtractionFor,
} from '@/backend/config/agent-memory';
import { deferredAfter } from '@/backend/config/after';
import { env } from '@/backend/config/env';
import { createAiEmbeddingsClient } from '@/backend/clients/ai-embeddings';
import { createTurnEmbedding } from '@/backend/services/agent/turn-embedding';
import { skillIndexDimensions } from '@/backend/services/chat/skill-index';
import { projectIdentity } from '@/backend/services/chat/turn-identity';
import { getAdminSupabase } from '@/backend/config/supabase';
import { createAiChatClient, createJudgeAiChatClient } from '@/backend/clients/ai-chat';
import {
  CLOUDFLARE_SPEECH_DAILY_CLIPS,
  GEMINI_AUDIO_DAILY_CALLS,
  GEMINI_AUDIO_MINUTE_CALLS,
  GEMINI_SPEECH_DAILY_CLIPS,
  GEMINI_SPEECH_MINUTE_CLIPS,
  createAiSpeechClient,
} from '@/backend/clients/ai-speech';
import { createChatAgentJudge } from '@/backend/services/chat/chat-agent-judge-service';
import { createVideoReader } from '@/backend/services/chat/video-reader';
import { createWebSearchClient, searchLanguageFor } from '@/backend/clients/web-search';
import { createUrlExtractClient } from '@/backend/clients/url-extract';
import { checkRateLimit } from '@/backend/config/rate-limiter';
import { USAGE_COUNTERS } from '@/shared/contracts/plans';
import type { ChatAgentToolsDeps } from '@/backend/services/chat/chat-agent-tools-deps';
import {
  createCertificatesRepository,
  verifyCertificateByCode,
} from '@/backend/config/certificates';
import { createBlogpressPostsService, createPostsRepository } from '@/backend/config/blogpress';
import { createHabitService } from '@/backend/config/habitflow';
import { createSpendtrackService } from '@/backend/config/spendtrack';
import { createPublicConsultationService } from '@/backend/config/consultation';
import {
  createDefaultTrainingApplicationService,
  createDefaultTrainingCohortsRepository,
} from '@/backend/config/training';
import { createDefaultProjectRequestService } from '@/backend/config/project-requests';
import { createDefaultChatReportsAdminService } from '@/backend/config/chat-reports';
import { createNotesService } from '@/backend/config/notes';
import { createNewsPreferencesServiceFor, createNewsServiceFor } from '@/backend/config/news';
import { createRatesService } from '@/backend/config/rates';
import { createScanHistoryService } from '@/backend/config/scan-history';
import { resolveOrigin } from '@/backend/config/origin';
import { createCodingServiceForUser } from '@/backend/config/coding';
import { createCodingAdminRepository } from '@/backend/repositories/coding';
import { TEAM_GITHUB_APP_NAME, teamRequiresAppSentence } from '@/shared/contracts/team';
import { createTelegramMemberBotClient } from '@/backend/clients/telegram/telegram-bot-client';
import { createSupabaseTelegramRepository } from '@/backend/repositories/telegram/telegram-repository';
import { createTelegramLinkService } from '@/backend/config/telegram';
import {
  TelegramDoorService,
  type TelegramDoorDeps,
} from '@/backend/services/telegram/telegram-door-service';

/**
 * Chat's wiring. The service runs on the caller's own client, so every read and
 * write goes through RLS; the only service-role read is the member-directory
 * hydration of a roster (`public/users` is not readable by a session), and it
 * projects the same public columns the directory does.
 */

/**
 * The registry names of the member's live marketplace connections (#2018).
 * A revoked or disabled row is not a connection: the card and the thread start
 * use the same answer, so neither offers an app the member has let go.
 */
async function connectedRegistryNames(userId: string): Promise<string[]> {
  const connections = await createDefaultMcpConnectionService().list(userId);
  return connections
    .filter((connection) => connection.enabled && connection.status === 'active')
    .map((connection) => connection.registryName);
}

export function createSupabaseChatService(
  supabase: SupabaseClient<Database>,
  deps: Partial<ChatServiceDeps> = {}
): ChatService {
  const users = createPublicUsersRepositoryServer();

  const attachments = createChatAttachmentStorage(supabase);
  let pdfViewStore: ChatPdfViewStorage | null = null;
  const pdfViews = () => (pdfViewStore ??= createChatPdfViewStorage(getAdminSupabase()));

  const blocks = createBlockListRepository(supabase);

  return new ChatService(createSupabaseChatRepository(supabase, blocks), {
    users: {
      getById: (id) => users.getById(id),
      getByUsername: (username) => users.getByUsername(username),
      getMany: (ids) => users.getMany(ids),
      search: (query, limit) => users.search(query, limit),
    },
    checkRateLimit: (key, limit, windowMs) =>
      checkRateLimit(key, limit, windowMs, { failClosed: true }),
    // The bucket is private and its policies ask the same membership question
    // the table does, so signing runs on the caller's own session. Removal is
    // the exception: the tombstone RPC has already decided that this member may
    // remove the line, and the bucket's delete policy is uploader-only, so a
    // peer's file needs the service role (ADR-0113 amendment).
    attachments: {
      ...attachments,
      remove: async (paths) => {
        await createChatAttachmentStorage(getAdminSupabase()).remove(paths);
        await pdfViews()
          .removeViews(paths)
          .catch(() => undefined);
      },
    },
    pdfViews: {
      readPage: (storagePath, page, rotation) => pdfViews().readPage(storagePath, page, rotation),
      readPageCount: (storagePath) => pdfViews().readPageCount(storagePath),
      writePage: (storagePath, page, rotation, bytes) =>
        pdfViews().writePage(storagePath, page, rotation, bytes),
      writePageCount: (storagePath, pages) => pdfViews().writePageCount(storagePath, pages),
      removeViews: (storagePaths) => pdfViews().removeViews(storagePaths),
    },
    // A shared point's map and place name (ADR-0267). Null without a key, and
    // the card then names the coordinates rather than offering a broken image.
    location: createChatLocationProvider(),
    // A specialist's chosen name and face are read with the list so the Chats
    // tab and every thread header name the same person as the hub (ADR-0234).
    identities: createSupabaseAssistantIdentityRepository(supabase),
    // A proposal is read on the same session, so a member sees only the cards
    // of a thread they are in (#818). A card that names one of their connected
    // apps resolves that app's current name here, from their own connections:
    // the row keeps `app:<connectionId>:<tool>` so a rename never orphans it.
    actions: {
      listForMessages: async (userId, messageIds) => {
        const rows =
          await createSupabaseChatAgentActionRepository(supabase).listForMessages(messageIds);
        const connectionIds = [
          ...new Set(
            rows.flatMap((row) => {
              const parts = appToolParts(row.tool);
              return parts ? [parts.connectionId] : [];
            })
          ),
        ];
        if (connectionIds.length === 0) return rows;

        // A name we cannot resolve (a disconnected app) leaves the card
        // readable, which is the whole point of storing the id.
        const names = await createDefaultMcpAppToolsService()
          .names(userId, connectionIds)
          .catch(() => new Map<string, string>());
        return attachAppNames(rows, names);
      },
    },
    // A request is delivered on the service role: `notifications` grants INSERT
    // to `service_role` only, and the producer is fail-safe by contract.
    notify: createAdminNotificationProducer(),
    // A thread's title is written once from the catalogue. Resolution is this
    // module, not a row, so a retired key still names its thread (#2008).
    specialists: {
      nameFor: (key) => specialistByKey(key),
      // A coding specialist needs the member's own GitHub installation before
      // its thread can open (#2016, ADR-0219). The same sentence the hub's card
      // draws, so the button and the refusal cannot disagree.
      canStart: async (userId, key) => {
        const entry = specialistByKey(key);
        if (!entry) return null;
        if (entry.coding) {
          const connected = await createCodingAdminRepository(getAdminSupabase())
            .hasInstallationForUser(userId)
            .catch(() => false);
          return connected ? null : teamRequiresAppSentence(TEAM_GITHUB_APP_NAME);
        }
        if (entry.requires) {
          const names = await connectedRegistryNames(userId).catch((): string[] => []);
          return names.includes(entry.requires.app)
            ? null
            : teamRequiresAppSentence(specialistAppName(entry.requires.app));
        }
        return null;
      },
    },
    ...deps,
  });
}

/**
 * The composer draft's wiring. It runs on the member's own session, and its
 * one cross-table rule is the same active-membership check a message write
 * runs; the repository is shared with that check rather than rebuilding the
 * whole chat service for it.
 */
export function createSupabaseChatDraftService(
  supabase: SupabaseClient<Database>
): ChatDraftService {
  const chats = createSupabaseChatRepository(supabase);
  return new ChatDraftService(createSupabaseChatDraftRepository(supabase), {
    assertMember: (userId, conversationId) => assertChatMember(chats, userId, conversationId),
    findConversation: (conversationId) => chats.findConversation(conversationId),
  });
}

/**
 * The hub's member half (#2328): which of the catalogue's registry ids this
 * member has connected, from the two doors a card can open. The catalogue
 * itself is a build artifact, so no catalogue bytes are read or serialised
 * here — the read is the member's state alone.
 */
export function createSpecialistConnectionsService(): SpecialistConnectionsService {
  return createSpecialistConnections({
    connectedRegistries: connectedRegistryNames,
    // The coding plane's connection is the member's own GitHub App installation
    // (ADR-0219), not an MCP grant: a coding entry is drawn with it as a
    // required app, so the card's door is the one that repairs it (#2016).
    githubConnected: (userId) =>
      createCodingAdminRepository(getAdminSupabase()).hasInstallationForUser(userId),
  });
}

/**
 * The sweep's wiring. It is the one chats path that runs on the service role,
 * and it reads paths rather than messages: an orphan object has no row and no
 * member to read it through.
 */
export function createChatAttachmentSweepService(): ChatAttachmentSweepService {
  return new ChatAttachmentSweepService(createChatAttachmentSweepRepository(getAdminSupabase()));
}

/**
 * The PDF view backfill's wiring: service role because the page pictures are
 * written into the private view bucket the member cannot write directly.
 */
export function createPdfPreviewBackfillService(): PdfPreviewBackfillService {
  const admin = getAdminSupabase();
  return new PdfPreviewBackfillService({
    repository: createChatPdfBackfillRepository(admin),
    originals: createChatAttachmentStorage(admin),
    views: createChatPdfViewStorage(admin),
  });
}

/**
 * The empty-thread sweep's wiring. It shares the attachment sweep's service
 * role for the same reason: the rows it removes have no member who can see
 * them, and it deletes only conversations no other row depends on.
 */
export function createChatThreadSweepService(): ChatThreadSweepService {
  return new ChatThreadSweepService(createChatThreadSweepRepository(getAdminSupabase()));
}

/**
 * Whether this deployment can drive the coding agent (ADR-0219). The four keys
 * are the App's identity and its OAuth credentials; without them the five chat
 * tools stay declared but their `run` answers with a refusal. The check is made
 * here, at composition, not in a tool, so a partial configuration can never
 * half-wire the control plane.
 */
function codingAppConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_APP_ID &&
    process.env.GITHUB_APP_PRIVATE_KEY &&
    process.env.GITHUB_APP_CLIENT_ID &&
    process.env.GITHUB_APP_CLIENT_SECRET
  );
}

/**
 * The assistant's product services, in one place (#1804).
 *
 * The tools used to construct these at each call site — a second composition
 * root inside the service layer that a test could only reach by mocking the
 * wiring module. Every choice of client and options is made here, beside the
 * service's other dependencies; a tool only sees the interface it calls.
 */
export function createChatAgentToolsDeps(supabase?: SupabaseClient<Database>): ChatAgentToolsDeps {
  // The member's client is the RLS boundary for a task; the service-role client
  // behind it is the one the runner's callback and encrypted installation rows
  // need. Both are bound in `backend/config/coding.ts`; with no App configured
  // no service is built and the chat tools refuse in Arabic instead.
  const coding =
    supabase && codingAppConfigured() ? createCodingServiceForUser(supabase) : undefined;
  return {
    certificates: {
      createRepository: createCertificatesRepository,
      verifyByCode: verifyCertificateByCode,
    },
    posts: {
      createRepository: createPostsRepository,
      createService: createBlogpressPostsService,
    },
    habits: { createService: createHabitService },
    spendtrack: { createService: createSpendtrackService },
    consultation: { createService: createPublicConsultationService },
    training: {
      createApplicationService: createDefaultTrainingApplicationService,
      createCohortsRepository: createDefaultTrainingCohortsRepository,
    },
    projectRequests: { createService: createDefaultProjectRequestService },
    users: {
      createAdminService: createAdminUsersService,
      createProfileService,
    },
    mcp: {
      createAppToolsService: createDefaultMcpAppToolsService,
      createCatalogService: createDefaultMcpCatalogService,
      createConnectService: createDefaultMcpConnectService,
      createConnectionService: createDefaultMcpConnectionService,
      createConnectedAppService: createDefaultMcpConnectedAppService,
      callbackUrl: mcpCallbackUrl,
    },
    chatReports: { createAdminService: createDefaultChatReportsAdminService },
    plans: {
      createUsageService,
      createPlanGate,
    },
    notes: { createService: createNotesService },
    memory: { createFor: createAgentMemoryFor },
    tasks: { createRepository: createSupabaseAgentTaskRepository },
    news: {
      createServiceFor: createNewsServiceFor,
      createPreferencesServiceFor: createNewsPreferencesServiceFor,
    },
    rates: { createService: createRatesService },
    scanHistory: { createService: createScanHistoryService },
    quran: { createService: createQuranSyncService },
    origin: resolveOrigin,
    ...(coding ? { coding } : {}),
  };
}

/**
 * The assistant's wiring (ADR-0113, #817).
 *
 * Two seams meet here. Reads — the thread, its history — run on the caller's own
 * client, exactly like every other chats read. The one service-role write is the
 * assistant's reply, which the RLS insert policy cannot allow for a session
 * (`sender_kind = 'agent'`), plus one aggregate allowance read. The provider is
 * resolved per request from `AI_CHAT_*`, so an environment without a key renders
 * the assistant as unavailable rather than failing a request.
 */
export function createSupabaseChatAgentService(
  supabase: SupabaseClient<Database>,
  deps: Partial<ChatAgentServiceDeps> = {}
): ChatAgentService {
  const gate = createPlanGate();
  const usage = createUsageService();
  const apps = createDefaultMcpAppToolsService();
  // The member's own client: `/api/me` and the profile editor read the same
  // repository, so the block and the header menu cannot disagree about a name.
  const profiles = createServerUserProfileRepository(supabase);
  // One provider instance for the service: the turn streams through it and the
  // extraction behind the turn answers with it, so the deployment has one key,
  // one model and one place to change either.
  const client = createAiChatClient();
  // Voice notes and long audio try Gemini Transcribe 1's free tier first when
  // a key is set (ADR-0303), then Cloudflare Workers AI's Whisper on the
  // account the embeddings already use (ADR-0302), then the gateway's
  // transcriber. Each cap is in one-minute clips, so the free allowances cannot
  // overrun; a missing credential, spent cap or refusal steps down to the next
  // rung. Non-speech audio uses Gemini Helium on the same free key with its own
  // conservative 5/minute and 20/day cap.
  const speech = createAiSpeechClient({
    fallback: client,
    reserveGemini: async () => {
      const minute = await checkRateLimit(
        'speech:gemini:minute',
        GEMINI_SPEECH_MINUTE_CLIPS,
        60 * 1_000,
        { failClosed: true }
      );
      if (!minute) return false;
      return checkRateLimit(
        'speech:gemini:daily',
        GEMINI_SPEECH_DAILY_CLIPS,
        24 * 60 * 60 * 1_000,
        { failClosed: true }
      );
    },
    reserveGeminiAudio: async () => {
      const minute = await checkRateLimit(
        'speech:gemini:audio:minute',
        GEMINI_AUDIO_MINUTE_CALLS,
        60 * 1_000,
        { failClosed: true }
      );
      if (!minute) return false;
      return checkRateLimit(
        'speech:gemini:audio:daily',
        GEMINI_AUDIO_DAILY_CALLS,
        24 * 60 * 60 * 1_000,
        { failClosed: true }
      );
    },
    reserve: () =>
      checkRateLimit(
        'speech:cloudflare:clips',
        CLOUDFLARE_SPEECH_DAILY_CLIPS,
        24 * 60 * 60 * 1_000,
        { failClosed: true }
      ),
  });
  // The reviewer is a second model on the same key (ADR-0213). It only scores a
  // finished draft and asks the writer for one rewrite; it never writes member
  // text or calls a tool. `AI_CHAT_JUDGE_MODEL=off` keeps the pre-gate turn.
  const judge = createChatAgentJudge(createJudgeAiChatClient());
  // The web, when the deployment has a search key (ADR-0206). No key is no
  // client, and the turn then declares no search tool at all.
  const search = createWebSearchClient();
  // The page reader shares the search key and the search allowance (ADR-0214).
  const urlExtract = createUrlExtractClient();

  // The specialist shortlist reads the roster's own artifact, so its width is
  // the artifact's, not the memory table's (#1448). A deployment with no
  // embedding provider passes no vector and ranks by words — the turn is the
  // turn it always was, with a shorter catalogue to guess from.
  const skillDimensions = skillIndexDimensions();
  const embedding = createTurnEmbedding(
    skillDimensions ? createAiEmbeddingsClient({ dimensions: skillDimensions }) : null
  );

  return new ChatAgentService({
    agent: createSupabaseChatAgentRepository(getAdminSupabase()),
    // Which specialists a turn was offered and read (#1449). Service role like
    // the turn row it points at: the member reads their answer, never this.
    telemetry: createSupabaseSkillTelemetryRepository(getAdminSupabase()),
    chats: createSupabaseChatService(supabase),
    reserve: (userId) => gate.reserve({ userId }, USAGE_COUNTERS.chatAgentTurns),
    // Every remote call a turn makes is its own counted action (#1226): one
    // counter for both directions, because a read causes the same egress.
    reserveAppCall: (userId) => gate.reserve({ userId }, USAGE_COUNTERS.mcpCalls),
    // The web is one counted search inside the member's turn (ADR-0206): the
    // gate releases the count when the vendor call failed, and the project
    // ceiling is what keeps the shared free month from being spent in a week.
    ...(search
      ? {
          search: {
            run: (userId: string, query: string, signal: AbortSignal) =>
              gate.count({ userId }, USAGE_COUNTERS.webSearches, () =>
                search.search(query, { language: searchLanguageFor(query), signal })
              ),
          },
        }
      : {}),
    ...(urlExtract
      ? {
          urlExtract: {
            run: (userId: string, url: string, question: string, signal: AbortSignal) =>
              gate.count({ userId }, USAGE_COUNTERS.webSearches, () =>
                urlExtract.extract(url, question, { signal })
              ),
          },
        }
      : {}),
    // The composer's app meter reads the same catalogue the pricing page does
    // (ADR-0093), so the number on screen and the number enforced are one.
    usageState: (userId) => usage.state(userId),
    client,
    speech,
    // Video attachments are opened by ffmpeg on the origin image (ADR-0307):
    // bounded frames plus an audio transcript, no video bytes to the provider.
    video: createVideoReader(),
    judge,
    // Facts nobody typed, written after the answer (ADR-0182 decision 2,
    // #1511). Off unless `MEMORY_EXTRACTION` says otherwise: it is one provider
    // call per turn and a row on the member's behalf, so switching it on is a
    // decision that can point at a measurement.
    extraction: env.memoryExtractionEnabled ? createMemoryExtractionFor(client) : undefined,
    // The extraction must outlive the response that triggered it: `after()`
    // keeps the instance alive until it settles, which a bare promise cannot.
    defer: deferredAfter,
    // The voice note's bytes are read back through the member's own session, so
    // the bucket's policy is what decides whether a turn may hear it.
    attachments: createChatAttachmentStorage(supabase),
    // The assistant writes the proposal with the service role (a member must
    // not be able to forge one); the member's own confirmation is a separate
    // service, on their own session.
    actions: createSupabaseChatAgentActionService(supabase),
    // The tier-1 tools the member trusts (ADR-0180 decisions 2 and 3, #1438).
    // The read is the member's own, so a revoked row is absent on the next call.
    grants: createSupabaseAgentToolGrantService(supabase),
    // Who the turn is talking to, before it asks anything (ADR-0182, decision
    // 1): the account row plus the plan the gate just read, so "من أنا؟" costs
    // no tool call. A read that fails leaves the block out; it never refuses the
    // answer, and the address never enters the block (see `turn-identity`).
    identity: async (userId, plan) => {
      const [profile, connected, dateCalendar] = await Promise.all([
        profiles.getById(userId).catch(() => null),
        apps.connectedCount(userId).catch(() => 0),
        createDateCalendarService(supabase).read(userId),
      ]);
      return projectIdentity({ profile, plan, connectedApps: connected, dateCalendar });
    },
    // The name and gender the member gave their assistant (ADR-0229): the turn
    // answers as the page drew it, and the voice decides the Arabic it uses
    // about itself. Read on the member's own session, like the row is written.
    assistantIdentity: (userId, assistantKey) =>
      createSupabaseAssistantIdentityService(supabase).read(userId, assistantKey),
    // What the member asked to be remembered, recalled for this message
    // (ADR-0182, decision 3). The search runs on the member's own client, so a
    // fact they deleted is unreachable even with a stale vector; the query
    // vector is the one embedding call a turn's read path spends.
    recall: createAgentRecallFor(supabase),
    // The turn's one query vector (#1448): the recall above and the specialist
    // shortlist both read it, so a message costs one embedding and not two.
    queryVector: embedding.vector,
    // The thread's key resolves to the code catalogue, never a table (ADR-0232):
    // the turn pins the body and declares the scope the entry names.
    specialists: {
      byKey: (key) => specialistByKey(key),
    },
    // The beginning of a thread the window has already dropped (ADR-0182,
    // decision 4): read on the member's session and injected as its own block,
    // regenerated behind the answer once ten more messages have arrived. The
    // service applies both gates, so a turn that does not clear them spends
    // nothing.
    summary: createConversationSummaryFor(supabase, client),
    // The apps the member connected, when the marketplace is configured: the
    // turn declares at most sixteen of their tools, and a write among them is a
    // card like any other (ADR-0155, decision 7).
    apps,
    // The tools' product services, wired here beside the other dependencies
    // (#1804). The catalogue is bound to this bundle once, in the service.
    toolsDeps: createChatAgentToolsDeps(supabase),
    ...deps,
  });
}

/**
 * The POST's wiring (ADR-0233 decision 1).
 *
 * The member's own client writes the question under RLS; the turn row and the
 * allowance are the service role's. Nothing in this factory holds a provider
 * client, so a request can only start a turn, never answer one.
 */
export function createChatTurnStartService(
  supabase: SupabaseClient<Database>,
  deps: Partial<ChatTurnStartDeps> = {}
): ChatTurnStartService {
  const gate = createPlanGate();
  return new ChatTurnStartService({
    chats: createSupabaseChatService(supabase),
    agent: createSupabaseChatAgentRepository(getAdminSupabase()),
    reserve: (userId) => gate.reserve({ userId }, USAGE_COUNTERS.chatAgentTurns),
    queue: turnQueueConfig(),
    alert: createTurnCeilingAlerter(),
    ...deps,
  });
}

/**
 * The runner's wiring (ADR-0233 decision 2).
 *
 * Same code and environment as the web, but its own process and lifetime. The
 * session is minted per turn and never stored; the buffered events and the turn
 * row are service-role writes, and the member reads them under their own RLS.
 */
export function createChatTurnRunnerService(
  deps: Partial<ChatTurnRunnerDeps> = {}
): ChatTurnRunnerService {
  const admin = getAdminSupabase();
  const telegram = env.telegramMemberBotToken ? createTelegramDoorService() : null;
  return new ChatTurnRunnerService({
    turns: createSupabaseChatAgentRepository(admin),
    events: createSupabaseAgentTurnEventsRepository(admin),
    openSession: (userId) => openAgentTurnSession(userId),
    service: (supabase) => createSupabaseChatAgentService(supabase),
    queue: turnQueueConfig(),
    ...(telegram
      ? { onSettled: (turn, result: TurnSettlement) => telegram.replyForTurn(turn.id, result) }
      : {}),
    ...deps,
  });
}

/**
 * The member Telegram door's wiring (ADR 0301): the stored inbox, the link
 * service, the Bot API client, and the member's own minted session for each
 * update. Every dependency can be replaced by a test.
 */
export function createTelegramDoorService(
  deps: Partial<TelegramDoorDeps> = {}
): TelegramDoorService {
  const admin = getAdminSupabase();
  return new TelegramDoorService({
    repo: createSupabaseTelegramRepository(admin),
    link: createTelegramLinkService(),
    bot: createTelegramMemberBotClient({ token: env.telegramMemberBotToken }),
    openSession: (userId) => openAgentTurnSession(userId),
    downloadAttachment: (storagePath) => createChatAttachmentStorage(admin).download(storagePath),
    ensureAssistantThread: async (supabase, userId) =>
      (await createSupabaseChatService(supabase).startAssistantThread(userId, null)).conversationId,
    startTurn: async (supabase, userId, conversationId, body, clientId, attachments) =>
      (
        await createChatTurnStartService(supabase).start(userId, conversationId, {
          body,
          clientId,
          ...(attachments && attachments.length > 0 ? { attachments } : {}),
        })
      ).turnId,
    stopTurn: async (userId) => {
      const session = await openAgentTurnSession(userId);
      if (!session) return false;
      try {
        const { conversationId } = await createSupabaseChatService(
          session.supabase
        ).startAssistantThread(userId, null);
        const turns = createSupabaseChatAgentRepository(admin);
        const open = await turns.openTurnForThread(conversationId);
        if (!open) return false;
        return await turns.cancelTurn(open.id, userId);
      } finally {
        await session.release().catch(() => undefined);
      }
    },
    confirmAction: (supabase, userId, conversationId, actionId) =>
      createSupabaseChatAgentActionService(supabase).confirm(userId, conversationId, actionId, {
        supabase,
        ip: 'telegram',
      }),
    rejectAction: (supabase, userId, conversationId, actionId) =>
      createSupabaseChatAgentActionService(supabase).reject(userId, conversationId, actionId),
    ...deps,
  });
}

/** One door wake: button taps, stored updates, then due outbox rows. */
export async function runTelegramDoorOnce(): Promise<{
  processed: number;
  callbacks: number;
  sent: number;
}> {
  if (!env.telegramMemberBotToken) return { processed: 0, callbacks: 0, sent: 0 };
  return createTelegramDoorService().drain();
}

/** The long-lived worker's Realtime wake; the cron path never builds one. */
export function createChatTurnWorkerWake(): TurnWake {
  return createSupabaseTurnWake(getAdminSupabase());
}

/** The event stream's readers: the buffer, the turn's own row and its Realtime wake. */
export function createChatTurnEventReader() {
  const admin = getAdminSupabase();
  return {
    events: createSupabaseAgentTurnEventsRepository(admin),
    turns: createSupabaseChatAgentRepository(admin),
    wake: (turnId: string): TurnWake => createSupabaseTurnEventWake(admin, turnId),
  };
}

/**
 * The worker's wiring.
 *
 * The session is minted per turn and never stored, the row is the claim, and the
 * assistant runs over the minted session so every read is still RLS-shaped.
 */
export function createChatAgentResumeService(
  deps: Partial<ChatAgentResumeDeps> = {}
): ChatAgentResumeService {
  return new ChatAgentResumeService({
    turns: createSupabaseChatAgentRepository(getAdminSupabase()),
    openSession: (userId) => openAgentTurnSession(userId),
    service: (supabase) => createSupabaseChatAgentService(supabase),
    ...deps,
  });
}

/**
 * The motion worker's wiring (ADR-0215 amendment).
 *
 * The queue, the bucket and the assistant's own message are all service-role:
 * the member reads the finished clip through the same signed media route every
 * other attachment uses, never the queue row. ffmpeg is the binary the origin
 * image carries; a test injects its own.
 */
export function createVisualRenderService(
  deps: Partial<VisualRenderServiceDeps> = {}
): VisualRenderService {
  const admin = getAdminSupabase();
  return new VisualRenderService({
    renders: createSupabaseVisualRenderRepository(admin),
    attachments: createChatAttachmentStorage(admin),
    agent: createSupabaseChatAgentRepository(admin),
    render: createVisualRender(),
    ...deps,
  });
}

/**
 * The proposals (ADR-0113, #818).
 *
 * Reads and resolutions run on the caller's own client, so a member resolves
 * their own rows and nobody else's. The one service-role write is the proposal
 * itself, and the one service-role read behind it is the assistant's line.
 */
export function createSupabaseChatAgentActionService(
  supabase: SupabaseClient<Database>,
  deps: Partial<ChatAgentActionServiceDeps> = {}
): ChatAgentActionService {
  const admin = getAdminSupabase();
  const gate = createPlanGate();
  // A confirmed card runs the same catalogue as the turn, bound to the same
  // product services (#1804).
  const tools = chatAgentTools(createChatAgentToolsDeps(supabase));

  return new ChatAgentActionService({
    actions: createSupabaseChatAgentActionRepository(supabase, admin),
    agent: createSupabaseChatAgentRepository(admin),
    chats: createSupabaseChatService(supabase),
    // A confirmed card for one of the member's apps is a call on that app's
    // server, made with the member's own grant (#1225) — and counted like any
    // other remote call (#1226). A card the member declines never gets here.
    apps: createDefaultMcpAppToolsService(),
    // A confirmed generation stores its bytes through the same private bucket
    // a turn uses, so the thread's signed URL reads them from our own storage.
    attachments: createChatAttachmentStorage(admin),
    reserveAppCall: (userId) => gate.reserve({ userId }, USAGE_COUNTERS.mcpCalls),
    resolveTool: (name) => tools.find((tool) => tool.name === name) ?? null,
    ...deps,
  });
}

/**
 * The member's tool grants (ADR-0180 decisions 2 and 3, #1438).
 *
 * The reads and the revocation run on the caller's session, so RLS is the
 * boundary. Creating a grant is the server's: the tier and the "seen it run
 * once" checks happen before the row exists, so a signed-in client cannot write
 * a grant for a tool the executor must always card.
 */
export function createSupabaseAgentToolGrantService(
  supabase: SupabaseClient<Database>,
  deps: Partial<AgentToolGrantServiceDeps> = {}
): AgentToolGrantService {
  const toolsDeps = createChatAgentToolsDeps();
  return new AgentToolGrantService({
    grants: createSupabaseAgentToolGrantRepository(supabase, getAdminSupabase()),
    tools: () => chatAgentTools(toolsDeps),
    ...deps,
  });
}

/**
 * The member's own assistant identity (ADR-0224).
 *
 * The row is read and written on the member's own session: RLS is the
 * boundary. The avatar bytes are the one exception — the bucket refuses a
 * member INSERT since #2357, so the face is stored by the service role after
 * `prepareAvatarFile` has bounded it, exactly like the member's own avatar.
 */
export function createSupabaseAssistantIdentityService(
  supabase: SupabaseClient<Database>,
  deps: Partial<{ now: () => Date }> = {}
): AssistantIdentityService {
  return new AssistantIdentityService({
    identities: createSupabaseAssistantIdentityRepository(supabase, getAdminSupabase()),
    // The same bucket and the same folder rule as the member's own avatar; the
    // object is a second file under `<uid>/`, not a second bucket (ADR-0228).
    avatars: createAvatarStorageRepository(getAdminSupabase()),
    ...deps,
  });
}
