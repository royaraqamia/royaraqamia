-- A member's presence line is a fact about that member, so its gendered wording
-- is theirs to choose (ADR 0249). Null is the neutral wording: nobody gets a
-- gender guessed from a name, and existing rows keep the sentence they had.
alter table public.users add column if not exists gender text;

alter table public.users
  add constraint users_gender_check check (gender in ('masculine', 'feminine'));

comment on column public.users.gender is
  'The member''s own choice of gendered wording for their presence line; null means the neutral wording (ADR 0249).';

-- The profile page projects this column through its service-role read, so a
-- guest sees the wording without gaining SELECT on the private columns of users.
-- A signed-in member may write only their own row: RLS already scopes updates to
-- auth.uid() = id, and this column grant is the other half of the boundary.
grant update (gender) on public.users to authenticated;
