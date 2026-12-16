# 0183. One tool registry serves the agent and the MCP server

## Status

Accepted (program). Phase 0 lands in two changes: the table, then the modules registering from it.
The handler contract is amended below: a shared handler is for a capability written from now on,
not a retrofit of the existing 36.

## Context

The same product is declared twice.

`chat-agent-tools.ts` holds 22 hand-written tools: a name, a Zod schema, an Arabic description,
and a call into the product's service. `backend/services/mcp/tools/*.ts` holds 37 tools over
seven modules, registered directly onto an `McpServer`, each with a scope guard and a
markdown-or-json response shape.

They overlap partially, and the overlap has already drifted:

| Product      | Assistant | MCP |
| ------------ | --------- | --- |
| HabitFlow    | 3         | 6   |
| SpendTrack   | 3         | 9   |
| LinkSnap     | 0         | 5   |
| Community    | 4         | 7   |
| Certificates | 1         | 7   |

Worse, the assistant reaches for products the MCP server does not have (consultations, training,
client work) and the MCP server reaches for products the assistant does not (LinkSnap). A member
asking the assistant for a short link is refused; an external client can create one. That is not
a capability gap, it is a bookkeeping gap.

Crucially, the authority is already identical. The MCP context carries a **user-scoped Supabase
client** with RLS; the assistant's tool context carries the same thing, for the same reason. Both
run as the member. The difference between the two doors is shape, not permission.

## Decision

**A capability is declared once, in a registry; the two doors are adapters.**

1. **`ToolEntry` is the declaration.**

   ```ts
   interface ToolEntry {
     id: string; // stable, e.g. spendtrack.record_expense
     product: string; // spendtrack
     mcpName: string; // royaraqamia_spendtrack_create_expense (frozen)
     agentName: string; // record_expense (frozen)
     title: string; // Arabic, for a card
     description: string; // Arabic, for the model
     schema: z.ZodTypeAny; // strict
     kind: 'read' | 'write';
     tier: 0 | 1 | 2 | 3; // ADR-0180
     scope: McpScope; // the MCP gate
     handler(ctx: ToolContext, args: unknown): Promise<unknown>;
     maxResultChars?: number;
   }
   ```

2. **Two adapters.** `toMcp(entry)` registers it on the MCP server with its scope guard and its
   response shape. `toAgentTool(entry)` projects the model-facing declaration and the turn
   executor, with the tier applied by the executor.

3. **One context.** `ToolContext` is `{ userId, supabase, ip, signal }`. The MCP context and the
   assistant context become projections of it, so a handler cannot tell which door it came
   through — and neither can drift.

4. **Names are frozen.** The 37 `royaraqamia_*` names are a public contract; an external client's
   configuration depends on them. The 22 agent names are in prompts and eval fixtures. Neither is
   derived from the other; the entry carries both, and a rename is an explicit, reviewed change.

5. **Parity is tested.** `npm run check:tools` runs the two registry test files, refuses an id the
   two doors declare with a different owner, kind or tier, and requires every id declared on one
   door only to be a row with a reason in
   `backend/services/tools/one-door-exemptions.json`. A row is retired by the change that closes
   its gap, and a row that no longer describes one fails the gate (#1858).

6. **The turn loop declares nothing.** It reads the registry, filters by tier and grants, and
   dispatches. A product's service is called from a handler, never from `chat-agent-service.ts`.

7. **Admin entries are last and narrow.** They require the `admin` scope, are declared only to an
   admin's turn, are tier 2 or 3, and are audited. A non-admin turn never sees their names.

## Considered options

- **Keep two registries.** Rejected: it is already drifting, and every new product is written
  twice.
- **Call our own MCP server over HTTP from the assistant.** Rejected: an extra hop, a token the
  assistant would have to hold for itself, and a second failure surface inside one turn.
- **Generate the MCP server from the assistant's tools.** Equivalent in shape, but the MCP
  surface is the older contract and its names must not move; the registry keeps both explicit.
- **One adapter with a mode flag.** Rejected: the two projections have genuinely different
  response shapes (markdown for a human-facing client, JSON for a model), and a flag would put
  both shapes in one function.

## Amendment (2026-11-13)

Decision 1 assumed the 36 existing handlers could move under the registry without touching their
bodies. They cannot: every MCP handler owns its markdown, and `structuredContent` already carries
the domain value beside it.

So the table owns what is genuinely shared — the name, the kind, the tier — and the modules
register from it. The scope stays with the handler, which is where it is enforced. A handler is
shared when a capability is **written**, not retrofitted to symmetry: a new operation declares one
entry that answers a domain value plus a readable rendering, and the second door reads the value
instead of parsing markdown. An existing handler keeps its contract until the product's own change
touches it.

## Consequences

- A large mechanical refactor: 22 tools move, 37 registrations are rewritten as entries.
- The coverage table in the roadmap becomes generated, so "which product is missing" is a query
  rather than an audit.
- The tier and scope live next to the capability, which is the only place they can stay honest.
- The assistant gains LinkSnap and the missing halves of HabitFlow, SpendTrack, Community and
  Certificates the moment the refactor lands, without a second implementation.
- Tests: the MCP contract test pins all 37 names and their schemas; the agent projection test
  pins all 22 declarations.

## Amendment (2026-11-26)

Decision 1's entry gains two optional fields, both about the assistant's first screen:

```ts
suggestedAsk?: string; // the question a first screen may offer (#1859)
suggestedAskWhen?: 'habits' | 'quran-reading' | 'connected-app';
```

#1859 put the question on the entry so a removed capability stops being advertised in the same
change. #1918 measured what that rule did not say: **the capability existing is not the capability
applying to this member.** The opening led with HabitFlow's question for every account, and
HabitFlow held no habits for any account but the harness; meanwhile the Quran reader — the
widest-used app — and the connected apps (321 tools) had no question at all. The most prominent
question in the product was one the product answered with an empty list.

So the entry carries the condition under which its question is honest. The projection
(`projectAssistantSuggestions` in `backend/services/chat/assistant-opening.ts`) drops a question
whose condition the member does not satisfy, ranks what remains by how much of that capability the
member holds, and cuts to three. A question with no condition is one whose answer is real for every
member — the month's spend, the day's digest — and it fills whatever the member's own products leave
empty. Adding a product with rows to advertise is therefore a declaration plus one probe, in the
same change, and a member who has never opened a product is never asked about it.

The review trigger is a measurement, not a wording: after 30 days, if suggestion tap-through is
below 5% the suggestions are decoration and belong to the member's recent threads instead.

## Amendment (2026-12-01, #1858)

Decision 5 described a gate that did not exist: `npm run check:tools` was named in this ADR, in
ADR-0180 and in the roadmap, and `package.json` defined no such script. #1858 traced the three
references and found the substitute (`check:capabilities`) narrower than the decision it was
standing in for — it compared ids the two doors both declare, and said nothing about an id only
one of them declares.

The gate now exists, and decision 5 above states what it tests rather than what it was meant to.
On the tree that landed it: 91 turn capabilities and 42 MCP capabilities over 99 distinct ids, of
which 34 project to both doors, 57 are declared on the turn door only and 8 on the MCP door only.
Those 65 are not a rounding error to wave through; each is a row in
`backend/services/tools/one-door-exemptions.json` with a reason code that says why the door is
missing and what retires the row. Two examples of the shapes it records: `assistant.server_info`
is external-client-only (the case decision 5 already named), and `community.create_post` is
MCP-only because the turn drafts with `create_post_draft` and `publish_post_draft` instead.

The table is a ratchet in both directions: a one-door capability with no row fails, and a row
whose id reached both doors — or disappeared — also fails, so the record cannot outlive the gap it
describes. `check:capabilities` chains `check:tools`, so the assertion runs wherever the
capability report already ran, and `check:tools` runs the fixture test that proves each refusal
rather than only the merge assertion it started with.

## Amendment (2026-12-10) — the first-screen questions are withdrawn

The owner withdrew the suggested questions on 2026-12-10, and this amendment records what left
with them. The 2026-11-26 fields above are gone from `ChatAgentTool`; so are
`AssistantSuggestionCondition`, `projectAssistantSuggestions`, the state probes that made a
question honest, and the `suggestions` field of the opening contract. The opening is now the
member's own line alone: `assistantOpening.ts` reads only the products the lead already read
(HabitFlow and SpendTrack), and the registry carries no advertisement at all.

The client side goes with it. `AssistantFirstScreen` draws the mark, the title and that line, and
nothing else; the panel, the full thread and the draft no longer render question chips. The tap
event (`assistant.first_screen.tap`) and the `?action=&event=` query that carried it to the turn
are retired with the surface that produced them — the first screen still records
`assistant.first_screen.shown`, so the screen stays measured.

The 2026-11-26 review trigger is therefore closed rather than met: it watched a tap-through rate
on a surface that no longer exists. Reintroducing questions is a new decision, not a restoration
of this one.

## Amendment (2026-12-16, #2574) — the input contract has one owner

Decision 1's `schema` field was still declared twice for the 34 capabilities both doors project:
`chat-agent-tools.ts` and `mcp/tools/*.ts` each hand-wrote a Zod schema, and they had already
drifted (for example `create_expense` amount/description/currency limits, `create_category`'s
optional color, and `create_habit`'s target fields). The assistant could hand an operation one
set of arguments and an MCP client another.

`backend/services/tools/capability-inputs.ts` now declares one strict canonical schema per
dual-door capability id. Each door projects its wire schema from that contract: MCP renames
`category`/`limit` to `category_id`/`page_size`, applies the response-format field and paging
defaults, and the turn adds only its confirmation-card target (`name`, `body`, `slug`). Field
constraints and shared primitives live in that module once, including `CERT_CODE_REGEX` for
certificate codes. `Capability` carries the validating `schema`, and `npm run check:tools`
(`assertCapabilitySchemaParity`) plus the registry/server test compare both doors against the
contract and against each other's canonical projection, so a one-sided constraint change fails.
The five drift-probe cases now return the same verdict on both doors: over-limit expense values
are refused on both, `create_category` without a color is accepted on both (MCP derives the
color from the name), and `create_habit` with a target is accepted on both.
