-- docs/slices/P0-02c.md: the way from an account of the identity provider to its person.
--
-- `person` is under forced row security, which holds for the owner of the table too. Its one policy lets a
-- person read their own row, and no policy names `migrator`: a function of the owner's would find no row.

-- The owner reads `person`. `migrator` is used by the migration step and by the functions migrations
-- define; no service connects as it.
create policy person_owner on person
  for select to migrator
  using (true);

-- The id of the person an account is linked to, or null: one id for one exact account, and no other
-- column. The guard of `app` cannot read `person` before it knows the person (person_self), and a named
-- system context with a policy would open every column of every person to the code that named it.
create function person_of_account(sub text) returns uuid
language sql stable security definer
set search_path = ''
as $$
  select id from public.person where account_sub = sub
$$;

-- Execute was taken from PUBLIC for every function to come (0001_roles.sql).
grant execute on function person_of_account(text) to app_rw;
