-- docs/slices/P2-02.md: the portal's account pages (POR-06). A person's request to export or erase their data,
-- and the language a person chooses for the portal and their emails.
--
-- What the database holds here, whoever wrote the statements: a person makes and withdraws only their own
-- requests, in a context of their own; one request of a kind is open at a time; staff who hold
-- `exports.people` for the organisation read every request and close one that is not their own; a closed
-- request never changes, and none is removed.

-- ---------------------------------------------------------------------------------------------------------
-- The language (decision 6): the one column of `person` its owner changes from the portal, under the policy
-- `person_own_update` of 0021_application.sql, which asks for a context made for no permission.
-- ---------------------------------------------------------------------------------------------------------

grant update (locale) on person to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- A request about one's data (03 §2 `data_request`; decision 8). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table data_request (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null default ctx_person() references person (id),
  kind text not null check (kind in ('export', 'erasure')),
  state text not null default 'open' check (state in ('open', 'done', 'withdrawn')),
  created_at timestamptz not null default now(),
  -- When it was closed, and by whom: the person who withdrew it, or the staff member who did it.
  closed_at timestamptz,
  closed_by uuid references person (id),
  constraint data_request_closed check (
    (state = 'open') = (closed_at is null) and (state = 'open') = (closed_by is null)
  ),
  -- A request is withdrawn by its own person, and done by someone else.
  constraint data_request_closer check (
    state <> 'withdrawn' or closed_by = person_id
  ),
  constraint data_request_not_own check (state <> 'done' or closed_by <> person_id)
);

-- One open request of a kind for a person: a second press makes none.
create unique index data_request_one_open on data_request (person_id, kind) where state = 'open';
-- The staff list: the open ones first, the newest first.
create index data_request_listed on data_request (state, created_at desc, id);

alter table data_request enable row level security;
alter table data_request force row level security;

-- A request is closed once, and nothing else of it changes: the moment of its closing is the database's.
create function data_request_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'A request about personal data is kept'
      using errcode = '23514', constraint = 'data_request_guard';
  end if;
  if old.state <> 'open'
     or new.state = 'open'
     or new.id <> old.id
     or new.person_id <> old.person_id
     or new.kind <> old.kind
     or new.created_at <> old.created_at then
    raise exception 'A request about personal data is closed once and not changed'
      using errcode = '23514', constraint = 'data_request_guard';
  end if;
  new.closed_at := now();
  return new;
end
$$;

create trigger data_request_guard
  before update or delete on data_request
  for each row execute function data_request_guard();
create trigger data_request_guard_truncate
  before truncate on data_request
  for each statement execute function data_request_guard();
alter table data_request enable always trigger data_request_guard;
alter table data_request enable always trigger data_request_guard_truncate;

-- The person, in a context made for no permission: reads their requests, makes one, withdraws one.
create policy data_request_own_read on data_request
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

create policy data_request_own_insert on data_request
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null and state = 'open');

create policy data_request_own_withdraw on data_request
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null and state = 'open')
  with check (
    person_id = ctx_person() and ctx_purpose() is null
    and state = 'withdrawn' and closed_by = ctx_person()
  );

-- Staff, in a context made for `exports.people` held for the organisation: read every request, and mark one
-- done that is not their own.
create policy data_request_staff_read on data_request
  for select to app_rw
  using (ctx_for('exports.people') and ctx_has('exports.people'));

create policy data_request_staff_close on data_request
  for update to app_rw
  using (
    ctx_for('exports.people') and ctx_has('exports.people')
    and state = 'open' and person_id <> ctx_person()
  )
  with check (
    ctx_for('exports.people') and ctx_has('exports.people')
    and state = 'done' and closed_by = ctx_person() and person_id <> ctx_person()
  );

grant select (id, person_id, kind, state, created_at, closed_at, closed_by) on data_request to app_rw;
grant insert (kind) on data_request to app_rw;
grant update (state, closed_by) on data_request to app_rw;

-- The names of the people who asked, and of those who closed a request, for the staff list: under the same
-- context, and of no other person.
create policy person_data_request_reader on person
  for select to app_rw
  using (
    ctx_for('exports.people') and ctx_has('exports.people')
    and exists (
      select 1 from data_request r where r.person_id = person.id or r.closed_by = person.id
    )
  );
