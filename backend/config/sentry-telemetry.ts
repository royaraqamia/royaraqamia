import { scrubTelemetryEvent } from '@/backend/shared/sentry-scrubber';

/**
 * What the Sentry SDK may collect, and what it may send (#2452).
 *
 * Two halves of one decision: the SDK stops collecting the fields it used to
 * gather on its own, and whatever a call site passes anyway is filtered on the
 * way out.
 *
 * - `userInfo: false` — SDK 11 populates `user.*` from instrumentation by
 *   default, which is the address and account of whoever hit the route.
 * - `cookies`, `httpHeaders`, `urlQueryParams`, `httpBodies: []` — the request
 *   that reaches an error here is often the one carrying the secret (the
 *   certificate verifier's code is a POST body). Nothing of it is worth an
 *   event, and a body is the largest thing an anonymous caller could have had
 *   us store.
 * - `databaseQueryData: false` — bound parameters are row data, which on these
 *   tables is member data.
 * - `stackFrameVariables: false` — the frame that throws in the verifier holds
 *   the code in a local, and a bundle renames that local out of reach of any
 *   key-name filter.
 * - `genAI` and `mcp` inputs/outputs off — the assistant's prompts and the MCP
 *   tool arguments are a member's own words. They reach the error tracker as
 *   `gen_ai.*` attributes when an assistant call fails, and a prompt is the same
 *   class of data as a certificate code with a larger payload, so the same rule
 *   applies: the event says which operation failed, never what the member asked.
 *
 * Both runtimes spread this, so the edge and Node gates cannot drift.
 */
export const telemetryCollection = {
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    stackFrameVariables: false,
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
  },
  // Returning null is Sentry's "do not send" — an event too large to inspect.
  beforeSend: scrubTelemetryEvent,
};
