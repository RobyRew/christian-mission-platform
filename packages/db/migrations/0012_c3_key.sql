-- docs/slices/P0-10.md, part C: the data keys of the sensitive kinds
-- (docs/plan/03-data-and-permissions.md §1). Each kind of C3 data is sealed under a data key of its own;
-- a data key is kept here wrapped under the master key, which lives in the environment of the services
-- and never in the database.
--
-- Class C1, without row security: a row holds no personal data, and a wrapped key opens nothing without
-- the master key.
create table c3_key (
  -- Given by the command that creates the key: it is bound into the wrapping.
  id uuid primary key,
  kind text not null check (kind in ('medical', 'guardian', 'pastor', 'note', 'sensitive_answer')),
  -- Which master key wraps this one, by its name: a ring loads the keys of its own master only.
  master_key_id text not null check (master_key_id ~ '^[a-z0-9-]{1,32}$'),
  -- A 12-byte nonce, the 32 bytes of the key under AES-256-GCM, and the 16-byte tag.
  wrapped bytea not null check (octet_length(wrapped) = 60),
  created_at timestamptz not null default now(),
  -- Null while new rows are sealed under this key. A retired key still opens the rows sealed under it.
  retired_at timestamptz check (isfinite(retired_at))
);

-- One key per kind seals new rows.
create unique index c3_key_active on c3_key (kind) where retired_at is null;

-- A key is never removed and never changed: rows sealed under it could not be opened again. It changes
-- in one way, once: it is retired. For every role, the owner and a superuser included.
create function c3_key_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'a key of sensitive data is kept: rows sealed under it open with nothing else';
  end if;
  if new.id is distinct from old.id
    or new.kind is distinct from old.kind
    or new.master_key_id is distinct from old.master_key_id
    or new.wrapped is distinct from old.wrapped
    or new.created_at is distinct from old.created_at
    or old.retired_at is not null
    or new.retired_at is null
  then
    raise exception 'a key of sensitive data changes in one way, once: it is retired';
  end if;
  return new;
end
$$;

create trigger c3_key_guard
  before update or delete on c3_key
  for each row execute function c3_key_guard();

create trigger c3_key_no_truncate
  before truncate on c3_key
  for each statement execute function c3_key_guard();

alter table c3_key enable always trigger c3_key_guard;
alter table c3_key enable always trigger c3_key_no_truncate;

-- The services read the keys and write none: a service cannot change which key later rows are sealed
-- under. The owner adds a key and retires one, by the key command.
grant select on c3_key to app_rw, worker_rw;
