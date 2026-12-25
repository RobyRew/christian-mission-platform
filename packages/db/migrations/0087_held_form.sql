-- What was typed in a form whose act asks a fresh sign-in (docs/slices/P1-22.md, 3.1, "The second step").
--
-- The question of the second step is asked by the sign-in service on its own page, so the form that was sent is
-- gone when the browser comes back. `app` seals its fields and keeps them here for 15 minutes at most, to draw the
-- form again as it was typed; the person then presses its button again themselves.
--
-- A row opens nothing by itself. `mark` and `holder_mark` are HMAC-SHA256 and `sealed` is AES-256-GCM, under keys
-- `app` derives from its session secret, which the database never holds. The account, the value of the browser and
-- the address of the form are what the mark is made of and what the seal is bound to: a row found by another
-- account, in another browser or for another address does not exist, and one copied there does not open. No person
-- is named, so there is none to erase: a row outlives its form by a quarter of an hour.
--
-- Class C2: what is sealed was typed by a person and may name another. Row security is forced and no service holds
-- a grant on the table: `app_rw` keeps and takes through the two functions below, `worker_rw` removes what ended
-- through the third, under `retention`.

create table held_form (
  id uuid primary key default gen_random_uuid(),
  -- Of the account, the browser's value and the address of the form.
  mark bytea not null unique check (octet_length(mark) = 32),
  -- Of the account alone, whatever the browser: what the forms of one account are counted by.
  holder_mark bytea not null check (octet_length(holder_mark) = 32),
  -- A byte for the form of the seal, the nonce, the fields, the tag. A form is read up to 64 KiB (`readForm`).
  sealed bytea not null check (octet_length(sealed) between 29 and 65565),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  constraint held_form_period check (
    expires_at > created_at and expires_at <= created_at + interval '15 minutes'
  )
);

create index held_form_holder on held_form (holder_mark, created_at desc);
create index held_form_expires on held_form (expires_at);

alter table held_form enable row level security;
alter table held_form force row level security;

-- The functions are the owner's, and forced row security holds for the owner. They run in no context: what lets a
-- row be reached is its mark, which only `app` can make.
create policy held_form_owner on held_form
  for all to migrator
  using (true)
  with check (true);

-- Keeps the fields of one form in place of what was held for the same mark. An account has the five latest: a sixth
-- form drops the oldest, so that no one fills the table.
create function held_form_keep(mark bytea, holder_mark bytea, sealed bytea) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  -- The forms of one account take turns, so that the count below holds.
  perform pg_advisory_xact_lock(hashtextextended('held-form:' || encode(holder_mark, 'hex'), 0));
  delete from public.held_form h where h.mark = mark;
  insert into public.held_form (mark, holder_mark, sealed) values (mark, holder_mark, sealed);
  delete from public.held_form h
   where h.holder_mark = holder_mark
     and h.id not in (
       select k.id from public.held_form k
        where k.holder_mark = holder_mark
        order by k.created_at desc, (k.mark = mark) desc, k.id desc
        limit 5
     );
end
$$;

-- Gives the fields held for a mark and removes them: they are given once. Nothing for a mark that holds none, or
-- whose quarter of an hour is over, whether or not the job below came by.
create function held_form_take(mark bytea) returns bytea
language sql
security definer
set search_path = pg_catalog, public
as $$
  with taken as (
    delete from public.held_form h
     where h.mark = held_form_take.mark
    returning h.sealed, h.expires_at
  )
  select t.sealed from taken t where t.expires_at > now()
$$;

-- Removes what is past its quarter of an hour and gives how many: the worker's lane of every minute.
create function held_form_remove() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  removed integer;
begin
  if public.ctx_system() is distinct from 'retention' then
    raise exception 'What was held of a form is removed by the retention job' using errcode = '42501';
  end if;
  delete from public.held_form h where h.expires_at <= now();
  get diagnostics removed = row_count;
  return removed;
end
$$;

revoke execute on function held_form_keep(bytea, bytea, bytea), held_form_take(bytea), held_form_remove()
  from public;
grant execute on function held_form_keep(bytea, bytea, bytea), held_form_take(bytea) to app_rw;
grant execute on function held_form_remove() to worker_rw;
