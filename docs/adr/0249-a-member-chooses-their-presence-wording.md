# 0249. A member chooses their presence wording

## Status

Accepted (2026-12-07). Extends the wording pair in
[ADR-0229](0229-the-assistant-is-called-what-the-member-calls-it.md) from the
assistant to members.

## Context

ADR 0212 made last seen one durable timestamp and put «متصل الآن» under every
name. ADR 0229 later gave the assistant a voice the member chooses and kept the
pair «متصلة الآن» / «متصل الآن» for the one line that cannot be written
neutral. The assistant's pair now reads «متصل الآن» for a masculine voice, but
a member's own profile and private thread still read the neutral line whatever
the member is called. Members asked for the same sentence, with the same
gendered wording, on their own surfaces.

## Decision

1. `public.users.gender` is nullable text, constrained to `masculine` or
   `feminine`, and only the owning member may update it (column grant plus the
   existing RLS self-row scope). Null is the neutral «متصل الآن» — the wording
   nobody had to choose, kept for members who never open the control.
2. The public profile projection carries the raw choice out through the same
   service-role read that already publishes the name and avatar. We do not add
   an anon SELECT policy to `users`: it would expose the private columns beside
   this one, and guests already get the wording from the profile page.
3. One copy pair owns both the assistant's and a member's gendered lines
   (`assistantOnline` / `assistantOnlineMasculine` and `onlineNowFeminine` /
   `onlineNowMasculine`). A member's header and avatar dot pick from their own
   column; the assistant's picks from the voice the member chose for it. The
   chats list keeps the neutral line because it is a list of other people, not
   a surface that reports one of them.
4. Both clients generate the strings from the same copy source, so the app's
   chat copy cannot drift from the site's while the Arabic renders identically.

## Why not the alternatives

- **Infer gender from a name.** Rejected for the same reason ADR 0229 rejects
  inferring the assistant's voice: a wrong guess about a person is silent and
  offensive, and no name spells gender reliably.
- **Reuse the assistant's voice for the member.** Rejected: it describes how a
  member wants to be addressed by an assistant, not how they describe
  themselves, and it would change a stranger's label when the reader changes a
  setting.
- **An anon SELECT policy on `users`.** Rejected: the column is safe to publish,
  the row is not. A separate public projection is the existing boundary.

## Consequences

- A new PATCH route writes only this column and reuses the profile provider's
  one read; the account card offers `محايدة` / `مؤنث` / `مذكر` and clears the
  value back to neutral.
- Chat peers carry the choice in their projection, so a private thread's header
  agrees with the profile without a second request.
- Existing rows keep the neutral line until their owner chooses.
