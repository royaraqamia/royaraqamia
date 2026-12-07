# 0247. One finding issue a day, and no report log

## Status

Accepted (2026-12-07). Amends ADR-0208 decision 2, ADR-0210 decisions 1 and 2
and its first "why not" alternative, and the ADR-0240 note about folding the
live weight check into the performance audit. The five domains, their hours, the
evidence bar and the human triage gate are unchanged.

## Context

ADR-0208 made each of six audits publish three issues a day. ADR-0210 kept the
cadence but moved the dated report from an issue to a comment on one rolling log
issue per domain, so a day produced two new finding issues plus a coverage
comment. The Product Audit was later retired, leaving five domains and up to
fifteen entries a day.

The report entry is the removable one. Its body is a ledger — commands,
captures, deferred areas — with a `Task` that asks for no change. It lives in
the tracker only because the old dead-man's switch counted entries, not because
a reader triages it. The run already uploads `/tmp/issues.json` and its evidence
to a 90-day artifact, so the same coverage can be recorded without a tracker
item.

Removing the report breaks that count: a day with no verified finding publishes
nothing. The switch has to be rebuilt on the successful run instead, without
turning a clean day into an error and without letting a run that produced no
deliverable pass as clean.

## Decision

1. **At most one finding issue per domain per UTC day.** The publisher caps its
   candidates at one and de-duplicates by title; an exact duplicate of an open
   issue is still skipped. A clean day publishes none.
2. **No report issues and no rolling report comments.** The audit writes its
   coverage as `checked` entries in `/tmp/issues.json` — each command, the route
   or subsystem it reached and its verbatim result — and that file goes to the
   same 90-day artifact. Existing rolling report issues stay as historical
   records; nothing appends to them and rotation filters them out by title.
3. **The guard counts findings, and stands down after a clean success.** A
   redundant trigger skips when one finding was filed with the domain's label
   today, or when a successful run of that workflow already completed today
   (Actions API, using the `actions: read` permission the runner already has).
   `force` bypasses both.
4. **A clean day is a valid result, but the deliverable is not optional.** The
   publisher succeeds with zero findings only when `/tmp/issues.json` exists and
   parses; `entries` may be empty, but the prompt requires at least five concrete
   checks in `checked`. A missing or unparseable file fails the run, which the
   health monitor re-dispatches. Successful runs remain the heartbeat, so a
   workflow that never runs is still caught by the 26-hour rule in ADR-0210.
5. **Rotation reads recent findings.** `<current-state>` prefetches the domain's
   last five finding issues from the preceding seven days instead of report
   comments, and the prompt chooses a subsystem those findings did not cover.
6. **Nothing else moves.** Five domains, the 10:10-14:10 UTC hours, the
   two-independent-pieces-of-evidence bar, private security advisories,
   append-only updates, and the rule that no agent labels its own finding
   `ready-for-agent` all stay as they are.

## Why not the alternatives

- **Keep reports as comments on the rolling log.** The comment carries the same
  text as the artifact and still needs a tracker issue to hang from. ADR-0210
  removed the report issue from the work queue; this removes it from the tracker.
- **File a "clean-area issue" on a quiet day.** It would have no `Task` a person
  could act on, yet it would sit in the tracker looking like work — the exact
  ledger-in-tracker-clothing problem ADR-0210 named.
- **Fail a clean day so the health monitor retries.** A retry cannot invent a
  defect that is not there; it burns model spend and eventually tempts the agent
  to file filler to satisfy a quota, which the evidence bar forbids.
- **Treat any successful-looking run as a clean day.** The planner's 2026-11-07
  timeout proved a green run can file nothing. The deliverable, not the exit
  code, is what separates a clean day from a broken agent.
- **One issue a day across all five audits.** The request is per workflow. The
  schedules, labels, health targets and triage contract are per domain; changing
  the unit would need a different rotation and a different dispatch design.

## Consequences

- The audits publish at most five finding issues a day, down from up to fifteen
  entries. A quiet day publishes nothing at all.
- Coverage evidence is one more click away: in the retained artifact rather than
  a dated comment. The run link in every published finding points at it.
- Historical rolling report issues remain open but are no longer written to;
  the shared helper keeps only `legacyReportTitle` so rotation can exclude them.
- The daily guard makes one extra Actions API call on a day with no finding, and
  the publisher no longer paginates a rolling issue's comments.
- ADR-0208, ADR-0210 and ADR-0240 carry amendment notes pointing here; their
  historical reasoning is preserved as the record of what was accepted.
