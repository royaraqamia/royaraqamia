import { z } from 'zod';

import {
  completeCodingConnect,
  createCodingRunnerService,
  createCodingServiceForUser,
  resolveCodingRunner,
  startCodingConnect,
} from '@/backend/config/coding';
import { env } from '@/backend/config/env';
import { errorResultAt } from '@/backend/middleware/http';
import type { CodingService } from '@/backend/services/coding/coding-service';
import { logger } from '@/backend/shared/logger';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  mapHandlerError,
  type BearerIdentity,
  type HandlerPolicy,
  type SessionIdentity,
} from '@/backend/transport/authenticated-handler';
import type {
  ClaimCodingLocalPairInput,
  CodingRunnerLlmRequest,
  CodingRunnerUpdate,
  CodingTaskListQuery,
  CreateCodingTaskInput,
  CreateCodingWorkspaceInput,
  DecideCodingStepInput,
} from '@/shared/contracts/coding-agent';

/**
 * The coding agent's HTTP surface (ADR-0219).
 *
 * Member endpoints take the identity the route seam resolved; runner endpoints
 * never do. A runner proves possession of the one-time token by sending it as a
 * bearer, and the verifier resolves its digest to the task it belongs to.
 */

const Id = z.string().uuid();
const mapCodingError = errorResultAt(400, 'تعذّر إكمال الطلب.');

function codingUrl(search: Record<string, string>): string {
  const url = new URL('/coding', env.origin);
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return url.toString();
}

function redirectToCoding(search: Record<string, string>): HttpResult {
  return { status: 303, redirect: codingUrl(search) };
}

/**
 * The connect callback's refusal policy: a missing session still lands back in
 * the coding page rather than on the JSON 401 envelope, exactly as before the
 * credential door moved to the route seam (#2470).
 */
export const codingConnectErrors: HandlerPolicy = {
  whenUnauthenticated: () => redirectToCoding({ error: 'signin' }),
  mapError: () => redirectToCoding({ error: 'failed' }),
};

async function withRunnerErrors(
  run: (service: CodingService) => Promise<HttpResult>
): Promise<HttpResult> {
  try {
    const result = await run(createCodingRunnerService());
    return 'redirect' in result
      ? result
      : { ...result, headers: { ...result.headers, ...NO_STORE } };
  } catch (error) {
    const mapped = mapCodingError(error);
    return { ...mapped, headers: { ...mapped.headers, ...NO_STORE } };
  }
}

export async function listCodingWorkspaces(identity: SessionIdentity): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).listWorkspaces(userId), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function listCodingRepos(identity: SessionIdentity): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).listAvailableRepos(userId), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function addCodingWorkspace(
  identity: SessionIdentity,
  input: CreateCodingWorkspaceInput
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).addWorkspace(userId, input)),
    { mapError: mapCodingError }
  );
}

export async function deleteCodingWorkspace(
  identity: SessionIdentity,
  id: string
): Promise<HttpResult> {
  if (!Id.safeParse(id).success) {
    return jsonResult(400, { success: false, error: 'معرّف مساحة العمل غير صالح.' });
  }
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      await createCodingServiceForUser(supabase).removeWorkspace(userId, id);
      return jsonResult(200, { success: true });
    },
    { mapError: mapCodingError }
  );
}

export async function listCodingTasks(
  identity: SessionIdentity,
  query: CodingTaskListQuery
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).listTasks(userId, query), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function createCodingTask(
  identity: SessionIdentity,
  input: CreateCodingTaskInput
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(201, await createCodingServiceForUser(supabase).createTask(userId, input)),
    { mapError: mapCodingError }
  );
}

export async function getCodingTask(identity: SessionIdentity, id: string): Promise<HttpResult> {
  if (!Id.safeParse(id).success) {
    return jsonResult(400, { success: false, error: 'معرّف المهمة غير صالح.' });
  }
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).getTask(userId, id), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function cancelCodingTask(identity: SessionIdentity, id: string): Promise<HttpResult> {
  if (!Id.safeParse(id).success) {
    return jsonResult(400, { success: false, error: 'معرّف المهمة غير صالح.' });
  }
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => jsonResult(200, await createCodingServiceForUser(supabase).cancelTask(userId, id)),
    { mapError: mapCodingError }
  );
}

export async function decideCodingStep(
  identity: SessionIdentity,
  taskId: string,
  stepId: string,
  input: DecideCodingStepInput
): Promise<HttpResult> {
  if (!Id.safeParse(taskId).success || !Id.safeParse(stepId).success) {
    return jsonResult(400, { success: false, error: 'معرّف الخطوة غير صالح.' });
  }
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(
        200,
        await createCodingServiceForUser(supabase).decideStep(userId, taskId, stepId, input)
      ),
    { mapError: mapCodingError }
  );
}

/** Runner: read the task spec and the member's latest decision. */
export async function getRunnerTask(rawToken: string): Promise<HttpResult> {
  return withRunnerErrors(async (service) =>
    jsonResult(200, await service.runnerTask(rawToken), { headers: NO_STORE })
  );
}

/** Runner: checkpoint a step and add its token usage. */
export async function updateRunnerTask(
  rawToken: string,
  update: CodingRunnerUpdate
): Promise<HttpResult> {
  return withRunnerErrors(async (service) => {
    await service.runnerUpdate(rawToken, update);
    return jsonResult(200, { success: true });
  });
}

/** Runner: one model answer through the control plane's key. */
export async function llmForRunner(
  rawToken: string,
  request: CodingRunnerLlmRequest
): Promise<HttpResult> {
  return withRunnerErrors(async (service) =>
    jsonResult(200, await service.runnerLlm(rawToken, request))
  );
}

/** The local companion's member surface: a code now, a grant row afterwards. */
export async function createCodingLocalPair(
  identity: SessionIdentity,
  input: { deviceLabel: string }
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).createLocalPair(userId, input), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function listCodingLocalGrants(identity: SessionIdentity): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () =>
      jsonResult(200, await createCodingServiceForUser(supabase).listLocalGrants(userId), {
        headers: NO_STORE,
      }),
    { mapError: mapCodingError }
  );
}

export async function revokeCodingLocalGrant(
  identity: SessionIdentity,
  id: string
): Promise<HttpResult> {
  if (!Id.safeParse(id).success) {
    return jsonResult(400, { success: false, error: 'معرّف الجهاز غير صالح.' });
  }
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      await createCodingServiceForUser(supabase).revokeLocalGrant(userId, id);
      return jsonResult(200, { success: true });
    },
    { mapError: mapCodingError }
  );
}

/**
 * The companion's bearer extraction. The verifier and the handler both need the
 * raw token; the check itself lives in the verifier below, not in the handler.
 */
export function codingBearerToken(headers: Headers): string | null {
  const match = /^Bearer\s+(.+)$/i.exec((headers.get('authorization') ?? '').trim());
  const raw = match?.[1]?.trim() ?? '';
  return raw.length >= 20 ? raw : null;
}

/** Token door verifier for the companion polling for a local task (#2470). */
export function authenticateCodingDeviceGrant(headers: Headers): BearerIdentity | null {
  return codingBearerToken(headers) ? { userId: 'coding-local-companion', userEmail: '' } : null;
}

/** Token door verifier for the runner callbacks: the task's own bearer (#2470). */
export async function authenticateCodingRunner(headers: Headers): Promise<BearerIdentity | null> {
  try {
    const auth = await resolveCodingRunner(headers);
    return auth ? { userId: auth.userId, userEmail: '' } : null;
  } catch {
    return null;
  }
}

/**
 * The companion's two unauthenticated doors. Neither takes a session: the
 * one-time pairing code and the revocable grant token are the credentials, and
 * both are hashed at rest.
 */
export async function claimCodingLocalPair(input: ClaimCodingLocalPairInput): Promise<HttpResult> {
  try {
    const result = await createCodingRunnerService().claimLocalPair(input);
    return { ...jsonResult(200, result), headers: { ...NO_STORE } };
  } catch (error) {
    const mapped = mapCodingError(error);
    return { ...mapped, headers: { ...mapped.headers, ...NO_STORE } };
  }
}

export async function claimCodingLocalTask(rawToken: string): Promise<HttpResult> {
  try {
    const task = await createCodingRunnerService().claimLocalTask(rawToken);
    return task
      ? { ...jsonResult(200, task), headers: { ...NO_STORE } }
      : { ...jsonResult(200, null), headers: { ...NO_STORE } };
  } catch (error) {
    const mapped = mapCodingError(error);
    return { ...mapped, headers: { ...mapped.headers, ...NO_STORE } };
  }
}

/** GitHub App connect: start and callback. No token ever enters a URL. */
export async function startCodingConnectHandler(identity: SessionIdentity): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => jsonResult(200, await startCodingConnect(userId), { headers: NO_STORE }),
    { mapError: mapCodingError }
  );
}

export async function finishCodingConnect(
  identity: SessionIdentity,
  params: URLSearchParams
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const state = params.get('state') ?? '';
      const code = params.get('code') ?? '';
      if (params.get('error')) return redirectToCoding({ error: 'denied' });
      if (!state || !code) return redirectToCoding({ error: 'invalid' });

      try {
        await completeCodingConnect(userId, state, code);
        return redirectToCoding({ connected: '1' });
      } catch (error) {
        logger.warn('Coding connect callback failed', { error: String(error) });
        return redirectToCoding({ error: 'failed' });
      }
    },
    { mapError: () => redirectToCoding({ error: 'failed' }) }
  );
}
