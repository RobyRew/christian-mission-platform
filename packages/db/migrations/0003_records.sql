-- The two record tables (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md §2 and §3): rows are
-- added and never changed or removed. A service's role has no right to; the triggers below refuse everyone
-- else, the owner and a superuser included, for as long as they stand. Taking a trigger away is a change of
-- the schema, which only a migration makes.

create function refuse_change() returns trigger
language plpgsql
as $$
begin
  raise exception '% is a record table: its rows are added, and never changed or removed', tg_table_name;
end
$$;

-- Who did what to which thing. It holds the names of the fields that changed and never their values
-- (docs/plan/04-security-privacy.md §7). The acting person is kept without a foreign key: the record
-- outlives the person's row.
create table audit_event (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_person uuid,
  actor_system text check (actor_system <> '' and length(actor_system) <= 60),
  action text not null check (action <> '' and length(action) <= 100),
  entity text not null check (entity <> '' and length(entity) <= 100),
  entity_id text check (length(entity_id) <= 100),
  fields text[] not null default '{}' check (
    cardinality(fields) <= 100 and length(array_to_string(fields, ',')) <= 4000
  ),
  -- A person or a named system context, and never both.
  constraint audit_event_one_actor check ((actor_person is null) <> (actor_system is null))
);

create trigger audit_event_no_change
  before update or delete on audit_event
  for each row execute function refuse_change();

create trigger audit_event_no_truncate
  before truncate on audit_event
  for each statement execute function refuse_change();

-- "Always": the triggers also fire in a session that says it replays changes from elsewhere, the one
-- setting under which a trigger is otherwise skipped.
alter table audit_event enable always trigger audit_event_no_change;
alter table audit_event enable always trigger audit_event_no_truncate;

-- Who read or exported which personal data, with which filter, and how many rows.
create table data_access_event (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_person uuid,
  actor_system text check (actor_system <> '' and length(actor_system) <= 60),
  kind text not null check (kind in ('read', 'export')),
  subject text not null check (subject <> '' and length(subject) <= 100),
  filter jsonb not null default '{}' check (length(filter::text) <= 4000),
  row_count integer not null check (row_count >= 0),
  constraint data_access_event_one_actor check ((actor_person is null) <> (actor_system is null))
);

create trigger data_access_event_no_change
  before update or delete on data_access_event
  for each row execute function refuse_change();

create trigger data_access_event_no_truncate
  before truncate on data_access_event
  for each statement execute function refuse_change();

alter table data_access_event enable always trigger data_access_event_no_change;
alter table data_access_event enable always trigger data_access_event_no_truncate;

-- A row written under a context is that context's: the actor is taken from it, whatever the statement said.
-- A row written with no context, by the seed or by a superuser, keeps the actor it was given.
create function record_actor() returns trigger
language plpgsql
as $$
begin
  if public.ctx_live() then
    new.actor_person := public.ctx_person();
    new.actor_system := public.ctx_system();
  end if;
  return new;
end
$$;

create trigger audit_event_actor
  before insert on audit_event
  for each row execute function record_actor();

create trigger data_access_event_actor
  before insert on data_access_event
  for each row execute function record_actor();

alter table audit_event enable always trigger audit_event_actor;
alter table data_access_event enable always trigger data_access_event_actor;

-- The application and the worker add rows and do nothing else with them, and they give a row what it says,
-- not who says it nor when nor its number: the actor is the context's, the time and the number are the
-- table's. Reading comes with the screens that show the records.
grant insert (action, entity, entity_id, fields) on audit_event to app_rw, worker_rw;
grant insert (kind, subject, filter, row_count) on data_access_event to app_rw, worker_rw;
