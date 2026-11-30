import { listArchivedChatThreads } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The hub's archive (#2012). The Chats tab hides archived threads; this read is
 * the same rows, so the hub can restore one without a second row shape.
 */
export async function GET() {
  return toNextResponse(await listArchivedChatThreads());
}
