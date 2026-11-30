import { listTeamSpecialists } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The team hub's roster (#2012). Public catalogue fields plus the member's own
 * required-app state, so the read is `no-store` (ADR-0234 decision 9).
 */
export async function GET() {
  return toNextResponse(await listTeamSpecialists());
}
