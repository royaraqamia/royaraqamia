import type { NextRequest } from 'next/server';

import { readAgentConsole, setAgentConsolePause } from '@/backend/controllers/agent-console-admin';
import { toNextResponse } from '@/backend/transport/http-result';

/** The Admin Console's proof read and its deployment-wide run switch (#1450). */
export async function GET(request: NextRequest) {
  return toNextResponse(
    await readAgentConsole({ limit: request.nextUrl.searchParams.get('limit') })
  );
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return toNextResponse(await setAgentConsolePause(body));
}
