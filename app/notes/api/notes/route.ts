import { createNote } from '@/backend/controllers/notes';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { NoteWriteSchema } from '@/shared/contracts/notes';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(NoteWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return createNote(parsed.data);
    },
  }
);
