# 0305. Retire the GitHub workflow auditors and autonomous issue pipeline

**Status:** accepted 2026-12-24.

## Context

The daily autonomous pipeline grew into eight GitHub Actions workflows around the
OpenCode agent: five specialised audits (`audit-performance`, `audit-security`,
`audit-ui-ux`, `audit-scalability`, `audit-maintainability`), the Issue Implementer,
PR Landing, and `issue-automation-health.yml`. The five audits were dispatched by
pg_cron (`20261215000000_dispatch_audit_workflows.sql`) and the implementer plus its
watchdog by two more jobs (`20270301000000_dispatch_the_implementer_and_its_watchdog.sql`);
GitHub schedules were backstops. The pipeline also published open audit findings
and carried its own shared runner, prompts, helpers and tests.

The owner decided to stop that automated work and remove it from the repository.

## Decision

1. **Disable the eight workflows immediately, then remove them.** The five audit
   workflows, `issue-implementer.yml`, `pr-land.yml` and `issue-automation-health.yml`
   are disabled on GitHub and deleted from `.github/workflows`. The shared
   `.github/actions/audit-runner` action, its five prompts and `_base.md`, the audit
   publisher helpers and the landing script are removed with them.
2. **Unschedule the pg_cron dispatches in the same change.** A migration reads each
   job's `jobid`, deletes its `scheduled_job_expectation` row and unschedules
   `dispatch-audit-*` (five), `dispatch-issue-implementer` and
   `dispatch-issue-automation-health`. The migration itself is applied to production
   only after the owner approves it.
3. **Close the open audit findings.** The 88 open issues carrying `opencode:audit` and
   an `audit:*` label were closed as not planned. No open issue carried
   `opencode:alert`, and no open pull request was authored by the agent.
4. **Keep the deterministic live weight audit and the interactive door.** The daily
   `perf-weight-audit.yml` check and `opencode.yml` (`/oc` comments) stay active and
   untouched. `AGENT_PUSH_TOKEN` stays because the Telegram workflow uses it.
5. **Update the agent contract and documentation.** The audit triage contract, audit
   prompt/tests, triage guidance in `GLOSSARY.md`, workflow descriptions in
   `docs/commands.md` and agent cost notes in `docs/agents/cost.md` are removed or
   rewritten to describe only the remaining workflows. A session stops at the open
   pull request; there is no Issue Implementer merge exception. Historical ADRs stay
   as the record of the retired pipeline.

## Why not the alternatives

- **Pause the workflows by disabling them only.** The pg_cron jobs would keep calling
  the dispatch API, the health monitor and implementer would remain in the repository,
  and the same dead pipeline would be one accidental enable away.
- **Keep the Issue Implementer without the audits.** The owner asked to stop the
  implementer as well, and the two shared the landing and repair machinery.
- **Keep PR Landing without the implementer.** Its sweep only drove `opencode/*` pull
  requests opened by the retired agent workflows to green; the interactive `/oc` run
  already watches its own pull request.

## Consequences

- Answers about autonomous audits or implementer runs now belong to the archived
  workflow history and the closed issues, not a running system. `issue-automation-health`
  no longer files `opencode:alert` issues.
- The repository no longer carries audit prompts, the audit runner, audit helpers,
  the landing script or their workflow tests; CI's remaining workflow checks cover
  only the workflows still present.
- The existing `opencode:audit`, `audit:*`, `opencode:alert`, `opencode:stuck` and
  related label definitions remain in GitHub until the owner removes them; nothing in
  the repository applies them automatically any more.
