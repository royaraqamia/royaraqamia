import { NextRequest } from 'next/server';

import {
  readAssistantIdentity,
  resetAssistantIdentity,
  saveAssistantIdentity,
} from '@/backend/controllers/assistant-identity';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `/api/account/assistant/identities/[key]` (ADR-0234 decision 2).
 *
 * `default` is the general assistant's one row; any other key is a catalogue
 * specialist. The controller refuses a key that is neither. All three answers
 * are `no-store`: a name belongs to one member.
 */
type Context = { params: Promise<{ key: string }> };

export async function GET(_req: NextRequest, { params }: Context) {
  const { key } = await params;
  return toNextResponse(await readAssistantIdentity(key));
}

export async function PUT(req: NextRequest, { params }: Context) {
  const { key } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await saveAssistantIdentity(body, req.headers, key));
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const { key } = await params;
  return toNextResponse(await resetAssistantIdentity(req.headers, key));
}
