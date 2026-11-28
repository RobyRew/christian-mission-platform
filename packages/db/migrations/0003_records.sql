-- The two record tables (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md §2 and §3): rows are
-- added and never changed or removed, by any role.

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
  fields text[] not null default '{}',
  -- A person or a named system context, and never both.
  constraint audit_event_one_actor check ((actor_person is null) <> (actor_system is null))
);

create trigger audit_event_no_change
  before update or delete on audit_event
  for each row execute function refuse_change();

create trigger audit_event_no_truncate
  before truncate on audit_event
  for each statement execute function refuse_change();

-- Who read or exported which personal data, with which filter, and how many rows.
create table data_access_event (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_person uuid,
  actor_system text check (actor_system <> '' and length(actor_system) <= 60),
  kind text not null check (kind in ('read', 'export')),
  subject text not null check (subject <> '' and length(subject) <= 100),
  filter jsonb not null default '{}',
  row_count integer not null check (row_count >= 0),
  constraint data_access_event_one_actor check ((actor_person is null) <> (actor_system is null))
);

create trigger data_access_event_no_change
  before update or delete on data_access_event
  for each row execute function refuse_change();

create trigger data_access_event_no_truncate
  before truncate on data_access_event
  for each statement execute function refuse_change();

-- The application and the worker add rows and do nothing else with them. Reading comes with the screens
-- that show the records.
grant insert on audit_event, data_access_event to app_rw, worker_rw;
