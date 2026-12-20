import { deleteNote, updateNote } from '@/backend/controllers/notes';
import { parseBody } from '@/backend/transport/request-body';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import { NoteDeleteSchema, NoteUpdateSchema } from '@/shared/contracts/notes';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) => {
      const parsed = parseBody(NoteUpdateSchema, body);
      if (!parsed.ok) return parsed.result;
      return updateNote(params.id, parsed.data);
    },
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) => {
      // A delete may legitimately carry no body at all, so an empty one is
      // `{}` — but a JSON `null` is still validated and refused.
      const parsed = parseBody(NoteDeleteSchema, body === undefined ? {} : body);
      if (!parsed.ok) return parsed.result;
      return deleteNote(params.id, parsed.data);
    },
  }
);
