import type { NextRequest } from 'next/server';

import { revokeAgentConsoleGrant } from '@/backend/controllers/agent-console-admin';
import { toNextResponse } from '@/backend/transport/http-result';

/** The only member-owned row the console may write: revoking one live grant. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return toNextResponse(await revokeAgentConsoleGrant(id));
}
