# An intentional replacement is declared, not guessed

ADR-0041 lets a merged migration apply itself unless `scripts/check-migration-safety.mjs` finds a
destructive statement. The vet treats a drop as safe when the same file recreates an object of the
same kind, which covers the repo's idempotent `drop policy; create policy` idiom but not a genuine
change of mechanism. Issue #2055 is that case: `20270127000000_assistant_threads.sql` retires
`private.enforce_one_agent_thread()` and its trigger under ADR-0113 and leaves a partial unique index
arbitrating the same one-thread rule. The vet refused both drops, the job stopped before its verify
step, and the drift alert could not even say whether the Supabase integration had applied the files.

## Decision

1. **Declare the replacement in the migration.** A drop that is not recreated in kind carries a
   directive on the line above it:
   `-- @safety-replace: <dropped object> -> <replacement object> (ADR-####)`.
   The vet honours it only when the dropped name matches the statement, the reason is present, and
   the replacement object is created by the same file. A malformed, misplaced or mismatched directive
   leaves the refusal in place. The declaration travels with the reviewed SQL rather than living in
   a list in the script.
2. **Vet the pull request, not just the pending list.** `scripts/check-migration-safety-pr.mjs`
   applies the same `findUnsafeStatements` rules to the migrations in the diff, with no credentials,
   as `scripts/check-migration-grants.mjs` already does for grants. A refusal is a review comment on
   the change that caused it, not an alert on main after the merge.
3. **A refusal does not silence the drift check.** The pending vet runs with `continue-on-error` and
   publishes its findings as a step output. The manual apply stays gated on a clean vet, but the wait
   and strict verify always run, so the alert says both what was refused and whether the project
   actually recorded the versions.

## Why not the alternatives

- **Infer equivalence from the SQL.** A trigger and a unique index can enforce the same rule, but a
  script that guesses that from syntax is either too narrow to be useful or too broad to trust as a
  gate. The author already reviews the migration; the declaration records that review in one line.
- **A central allowlist in the vet.** The drift detector's `KNOWN_LOCAL_ONLY` /
  `KNOWN_REMOTE_ONLY` lists describe version identity; a DDL exemption kept there would drift away
  from the file it excuses and go stale once the version is applied.
- **Keep refusing and apply by hand.** That was the bridge for #2055, but it makes a reviewed and
  merged migration depend on somebody remembering a command, and it hides the drift verdict behind
  the refusal.

## Consequences

- A different-kind replacement is visible in the migration next to the drop, with an ADR reference
  a reviewer can follow, and is checked mechanically before it can clear the gate.
- A new pull-request gate runs on every migration change. An old migration that is edited and still
  contains an undeclared drop now fails there too — the same finding the pending vet would have
  made after the merge.
- The drift alert carries the vet findings when the vet refused, so it distinguishes "refused" from
  "not applied" without a trip through the run log.
- Nothing here changes what a person may apply: `supabase db push` after reading the file is still
  the recovery path, and the CLI integration remains the only applier on a push to main.
