-- The moment an account was signed out on every device (docs/slices/P2-02.md, decision 7; docs/hardening.md,
-- "Hardening review H7").
--
-- What was at fault: "Sign out of all" removed the rows of `app_session` and nothing else. The sign-in service keeps a
-- session of its own on each device, which answers a sign-in without asking for the password, so one press on "Sign in"
-- opened the account again on the device the person wanted out of it. A session being renewed at that moment was written
-- back after the removal and stayed.
--
-- What changes: the moment is kept for the account, and `app` refuses every sign-in and every session whose
-- authentication, as the sign-in service dates it, is older (apps/app/src/session.ts).
--
-- `account` is an HMAC-SHA256 of the account's id under a key `app` derives from its session secret, as the marks of
-- `held_form` (0087) are, which the database never holds: no row names a person. The person's erasure removes the row
-- from `app`, which can make the mark. Any other ends by itself after 30 days without a refusal: a session lasts 14 days
-- from its last use in `app`, and as long at the sign-in service as that is set up, so none is left by then that the
-- moment would refuse. A refusal begins the 30 days again, since somebody still holds one.
--
-- Class C2: when somebody left their account. Row security is forced and no service holds a grant on the table:
-- `app_rw` keeps, asks and forgets through the first three functions below, `worker_rw` removes what ended through the
-- fourth, under `retention`.

create table signed_out_everywhere (
  account bytea primary key check (octet_length(account) = 32),
  at timestamptz not null default now(),
  kept_until timestamptz not null default now() + interval '30 days',
  constraint signed_out_everywhere_period check (kept_until > at)
);

create index signed_out_everywhere_kept_until on signed_out_everywhere (kept_until);

alter table signed_out_everywhere enable row level security;
alter table signed_out_everywhere force row level security;

-- The functions are the owner's, and forced row security holds for the owner. They run in no context: what lets a row
-- be reached is its mark, which only `app` can make.
create policy signed_out_everywhere_owner on signed_out_everywhere
  for all to migrator
  using (true)
  with check (true);

-- Keeps that the account is signed out on every device from now on, in place of an earlier moment.
create function signed_out_keep(account bytea) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  insert into public.signed_out_everywhere as s (account) values (account)
  on conflict on constraint signed_out_everywhere_pkey do update
     set at = excluded.at, kept_until = excluded.kept_until;
end
$$;

-- Whether the account was signed out on every device after an authentication, or after one whose time is not known.
-- The sign-in service dates an authentication to the second, so the moment is read to the second too: whoever signs in
-- again within the second of the press is not refused.
create function signed_out_since(account bytea, authenticated_at timestamptz) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  update public.signed_out_everywhere s
     set kept_until = now() + interval '30 days'
   where s.account = account
     and (authenticated_at is null or authenticated_at < date_trunc('second', s.at));
  return found;
end
$$;

-- Forgets the moment of an account: the erasure of its person.
create function signed_out_forget(account bytea) returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.signed_out_everywhere s where s.account = signed_out_forget.account
$$;

-- Removes the moments past their time and gives how many: the worker's daily job.
create function signed_out_remove() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  removed integer;
begin
  if not public.retention_runs() then
    raise exception 'A moment of signing out is removed by the retention job' using errcode = '42501';
  end if;
  delete from public.signed_out_everywhere s where s.kept_until <= now();
  get diagnostics removed = row_count;
  return removed;
end
$$;

revoke execute on function signed_out_keep(bytea), signed_out_since(bytea, timestamptz), signed_out_forget(bytea),
  signed_out_remove() from public;
grant execute on function signed_out_keep(bytea), signed_out_since(bytea, timestamptz), signed_out_forget(bytea)
  to app_rw;
grant execute on function signed_out_remove() to worker_rw;
