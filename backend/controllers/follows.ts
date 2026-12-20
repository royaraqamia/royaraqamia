import { createFollowsService } from '@/backend/config/follows';
import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { forbidden } from '@/backend/transport/refusal';
import { FollowRefusedError } from '@/backend/services/users/follows-service';
import { UsernameSchema } from '@/shared/contracts/users';
import {
  FOLLOW_WRITE_LIMIT,
  FOLLOW_WRITE_WINDOW_MS,
  type FollowToggleResponse,
} from '@/shared/contracts/follows';

/** The follow write ceiling, installed by the route descriptor (#2470). */
export function followWriteRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `follow:${userId}`,
    limit: FOLLOW_WRITE_LIMIT,
    windowMs: FOLLOW_WRITE_WINDOW_MS,
    message: 'محاولات كثيرة في وقت قصير. أعد المحاولة بعد دقيقة.',
    failClosed: true,
  };
}

/**
 * Follow and unfollow, one handle at a time.
 *
 * Both routes answer the same shape (`FollowToggleResponse`) so a client can
 * decode one contract whether it pressed the button or released it, and the
 * counts it returns are the member's numbers after the write - the header
 * updates from this answer instead of asking again.
 *
 * Nothing is revalidated. The numbers and the viewer's standing are rendered by
 * the page for the viewer who asked (a dynamic profile, a dynamic feed), so there
 * is no cached document holding a count that this write could make stale. The
 * roster's names live under their own tag and a follow does not change a name.
 */
export async function followMember(
  identity: SessionIdentity,
  username: string,
  headers: Headers
): Promise<HttpResult> {
  return write(identity, username, headers, 'follow');
}

export async function unfollowMember(
  identity: SessionIdentity,
  username: string,
  headers: Headers
): Promise<HttpResult> {
  return write(identity, username, headers, 'unfollow');
}

/**
 * The viewer's standing with one member, for the client that draws its own
 * header.
 *
 * This route had no `GET` while the site rendered the standing into the
 * document. The app has no server render, so it reads here; the site now reads
 * it too, because the profile's document is public (ADR-0255's 2026-12-13
 * amendment) and this is the half that is about the person looking at it. It
 * answers the same body the two writes do, which is why both clients decode one
 * contract for all three calls, and it is never cached: the answer is one
 * viewer's edge.
 */
export async function getFollowState(
  identity: SessionIdentity,
  username: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId } = identity;
      const parsed = UsernameSchema.safeParse(username);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          state: 'not_following',
          error: parsed.error.issues[0]?.message ?? 'معرِّف غير صالح',
        });
      }

      try {
        const { state, counts, followsYou } = await createFollowsService().standingOf(
          userId,
          parsed.data
        );
        const body: FollowToggleResponse = { success: true, state, counts, followsYou };
        return jsonResult(200, body, { headers: { 'cache-control': 'no-store' } });
      } catch (error) {
        if (error instanceof FollowRefusedError) {
          return jsonResult(error.status, {
            success: false,
            state: 'not_following',
            error: error.message,
          });
        }
        throw error;
      }
    },
    {
      mapError: () =>
        jsonResult(500, {
          success: false,
          state: 'not_following',
          error: 'تعذّرت قراءة حالة المتابعة. حاول مرة أخرى.',
        }),
    }
  );
}

async function write(
  identity: SessionIdentity,
  username: string,
  headers: Headers,
  action: 'follow' | 'unfollow'
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden({ extra: { state: 'not_following' } });
      }

      const parsed = UsernameSchema.safeParse(username);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          state: 'not_following',
          error: parsed.error.issues[0]?.message ?? 'معرِّف غير صالح',
        });
      }

      const service = createFollowsService();

      try {
        const result =
          action === 'follow'
            ? await service.followWithinCeiling(userId, parsed.data)
            : await service.unfollowWithinCeiling(userId, parsed.data);

        const body: FollowToggleResponse = {
          success: result.state !== 'blocked',
          state: result.state,
          counts: result.counts,
          error: result.state === 'blocked' ? 'لا يمكن متابعة هذا العضو.' : undefined,
        };

        return jsonResult(result.state === 'blocked' ? 403 : 200, body);
      } catch (error) {
        if (error instanceof FollowRefusedError) {
          return jsonResult(error.status, {
            success: false,
            state: 'not_following',
            error: error.message,
          });
        }
        throw error;
      }
    },
    {
      mapError: () =>
        jsonResult(500, {
          success: false,
          state: 'not_following',
          error: 'تعذَّر تحديث المتابعة. حاول مرة أخرى.',
        }),
    }
  );
}
