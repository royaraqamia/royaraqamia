# 0256. The matcher is one purpose-bound read, not the assistant

## Status

Proposed (2026-12-09). Applies
[ADR-0183](0183-one-tool-registry-serves-the-agent-and-the-mcp-server.md) (one
tool registry), [ADR-0232](0232-a-specialist-is-a-pinned-body-with-a-declared-scope.md)
(a specialist declares its tools) and [ADR-0182](0182-memory-is-identity-facts-and-cited-recall.md)
(the member owns their memory). The work order is
[docs/specs/matchmaking.md](../specs/matchmaking.md).

## Context

Every assistant tool today is scoped to its caller. `userId` arrives from the
session and is never an argument; the schemas are strict, so an argument that
names somebody else is refused rather than stripped
(`backend/services/chat/chat-agent-tools.ts`). The database agrees: chat
messages are readable by a thread's participants, `agent_memories` is
owner-only with no admin policy, and the public member directory is a fixed
projection of five safe columns.

Matchmaking is the first feature that needs to read across members on purpose.
The tempting shortcut is to give the assistant a broader grant: a table read, a
search tool, or an RLS policy that lets `authenticated` read every profile. Each
of those turns "the assistant knows this member" into "any turn can read
anybody", and the exposure is silent, because a prompt is not a permission
boundary.

## Decision

**One service-role matcher is the only code that reads more than one member, and
it returns a fixed card, never a row.**

1. **One module.** `backend/services/match/matcher.ts` is the only cross-member
   reader. It runs with the service role, because a member session may not read
   another member's profile row, and it is called by one tool and one route.
2. **A fixed projection.** The matcher returns the card: name, handle when the
   pair has accepted, age, city, avatar, bio and the fields the intent allows.
   It never returns `birth_date`, `email`, consent columns or another member's
   raw row.
3. **The intent is the argument, not the member.** `find_matches` takes an
   intent and optional structured filters. It has no member id parameter, so the
   model cannot ask "show me everything about @someone".
4. **The policies are code.** `backend/services/match/intent-policy.ts` holds
   the four policies, including the fields each may filter. Employment and
   business filter on no protected field. A policy change is a reviewed pull
   request, not a production edit.
5. **Every call is audited** with the caller, the intent and the number of
   candidates, never the candidates themselves.
6. **No direct member access.** `match_profiles` has owner-only RLS. The profile
   page reads another member through a reviewed server projection, not through
   a new SELECT policy.

## Why not the alternatives

- **A general database or search tool on the assistant.** Rejected: it makes the
  prompt the only thing between one member and every other member's data, and a
  prompt is not a security boundary.
- **An `authenticated` SELECT policy on `match_profiles`.** Rejected: the row is
  not the card. It would publish birth dates, consent stamps and every field the
  intent forbids, and it would put the exclusion logic in every future query.
- **Widening `public.users`.** Rejected in ADR-0257: it mixes the presence
  wording with identity and forces every existing projection to remember to
  exclude the new columns.
- **Letting the specialist call the matcher with any filters it invents.**
  Rejected: the model may phrase a filter, but the policy decides whether the
  filter is allowed. A model that is talked into "filter by religion" for a job
  gets a refusal, not a query.

## Consequences

- The matcher is the privacy boundary, and it is one file to test, review and
  audit.
- A member's profile row stays theirs; the only way another member sees it is
  the projection, which can be tightened without a migration.
- The specialist cannot answer "who is @handle" beyond the public profile; that
  is a deliberate limit, not a missing feature.
- Every new intent adds a policy row in code, a test and an eval slice, not a
  new grant.
