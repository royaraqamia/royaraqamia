# 0258. Match signals are derived, never transcripts

## Status

Proposed (2026-12-09). Applies [ADR-0182](0182-memory-is-identity-facts-and-cited-recall.md)
(the member owns their memory) and
[ADR-0185](0185-an-embedding-model-is-not-the-chat-model.md) (an embedding
model is not the chat model). The work order is
[docs/specs/matchmaking.md](../specs/matchmaking.md).

## Context

The owner wants the assistant's conversations to improve matching, and is clear
that those conversations are not public: no other member ever reads them. The
first phrasing — "shared between AI assistants, not humans" — suggests passing
one member's assistant turns to another member's assistant. That is the design
this record refuses.

A transcript is the most sensitive artefact the product holds. It contains
health, family conflict, money and things said in confidence. Moving it into
another member's turn creates a second copy with no schema, no retention rule
and no erasure path that reaches every copy; it also gives one member's text a
path into another member's instructions, which is a prompt-injection surface
that no delimiter closes. A free-text summary is the same problem with fewer
words: no canonical record, no validation, and prose that drifts.

What matching actually needs is not the transcript. It is a small set of
comparable attributes, plus a reason a human can read and correct.

## Decision

**The assistant derives a fixed, member-visible record; no transcript, quote or
free summary crosses between members.**

1. **A closed schema.** `match_signals` holds `values`, `lifestyle`,
   `communication`, `interests` and `dealbreakers` (short string arrays) and
   `about_me_summary` (400 characters at most). Every field has a shape and a
   bound; nothing else is stored.
2. **One consent covers it.** The profile's single line names assistant-derived
   signals, and `consent_version` is stamped on the row. A member who does not
   accept it gets no derivation and no pool.
3. **Assistant threads only.** The derivation reads conversations between the
   member and an assistant — never a thread with another human. It excludes
   `agent_memories.kind in ('health', 'legal', 'financial')` by default; a
   member who wants those included opts in field by field on the signal page.
4. **The member sees and owns it.** «ما يعرفه مساعدك عنك» lists every derived
   line beside the memory page, with edit and delete. Editing a line marks the
   vector stale; deleting the record deletes the vector. Editing or deleting a
   memory marks the signals stale, and the next batch regenerates them.
5. **The promise is about members.** The copy says «لا يراها عضو آخر». It does
   not say "no human can ever see it": the operator, the model provider and a
   lawful request are outside that sentence, and a promise the product cannot
   keep is worse than a narrower true one.
6. **The vector is its own generation.** `match_signal_embeddings_1024` is a new
   table, not a reuse of `agent_memory_embeddings_1024`: a signal is not a
   memory, and a width change must not couple the two.

## Why not the alternatives

- **Raw transcripts between assistants.** Rejected: second copy with no erasure
  path, injection surface, disclosure of confidences to a stranger's agent, and
  a cost per candidate.
- **A free-text summary written by one assistant and read by the other.**
  Rejected: no schema, no canonical record, prose drift, and the same injection
  and disclosure path in a smaller envelope.
- **Reading `agent_memories` directly as the matching input.** Rejected: the
  memory kinds include health, legal and financial facts, and the memory's
  scope (account, product, thread) is not a match attribute. The derivation is a
  separate, narrower read with its own consent.
- **Deriving silently.** Rejected: the member must be able to see and correct
  what the product believes about them, or the first wrong inference is also the
  first surprise.

## Consequences

- The derivation job is a new batch on `agent_tasks`, incremental and capped.
- Quality is bounded by the schema; the `about_me_summary` field is where nuance
  goes, and it is the member's to edit.
- Erasure is a cascade, not a search: deleting the profile, the signals or the
  account removes the row and the vector.
- The eval slice must include "a wrong derived line, corrected by the member,
  does not come back".
