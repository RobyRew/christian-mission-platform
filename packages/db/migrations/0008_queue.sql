-- The job queue (docs/slices/P0-09.md, docs/plan/02-architecture.md §7): work the platform does later or on
-- a schedule, kept in two tables of the platform's own. A job is queued inside a context and belongs to it:
-- the person who asked for it, or the named system context that did. It holds ids and small values, never
-- personal data, so the tables have no row security.

create table job (
  id bigint generated always as identity primary key,
  kind text not null check (kind ~ '^[a-z][a-z0-9-]{0,59}$'),
  -- What the job needs to know: ids, whole numbers, dates and the like. The code that queues a job holds it
  -- to that; the table holds its size.
  payload jsonb not null default '{}' check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8000
  ),
  -- Who queued it, taken from the context by the trigger below. The person is kept without a foreign key:
  -- a person may be erased while a job of theirs waits, and the job then ends without running.
  actor_person uuid,
  actor_system text check (actor_system <> '' and length(actor_system) <= 60),
  state text not null default 'pending' check (state in ('pending', 'running', 'done', 'dead')),
  run_at timestamptz not null default now(),
  attempts integer not null default 0,
  max_attempts smallint not null default 5 check (max_attempts between 1 and 20),
  -- How long a worker may hold the job before another may take it.
  lease_seconds integer not null default 300 check (lease_seconds between 10 and 3600),
  locked_until timestamptz,
  -- Of two jobs of one kind with one key, only one waits or runs at a time.
  -- An id, a date, the instant of a slot: never free text.
  dedupe_key text check (dedupe_key ~ '^[A-Za-z0-9_.:-]{1,200}$'),
  -- The name and the code of the last error, never its message.
  last_error text check (last_error ~ '^[A-Za-z0-9_.:-]{1,200}$'),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint job_one_actor check ((actor_person is null) <> (actor_system is null)),
  constraint job_attempts check (attempts >= 0 and attempts <= max_attempts),
  constraint job_lock check ((state = 'running') = (locked_until is not null)),
  constraint job_finish check ((state in ('done', 'dead')) = (finished_at is not null))
);

create unique index job_dedupe on job (kind, dedupe_key)
  where dedupe_key is not null and state in ('pending', 'running');
-- For the claim of the next job that is due.
create index job_due on job (run_at, id) where state in ('pending', 'running');
-- For the removal of jobs that ended long ago.
create index job_finished on job (finished_at) where state in ('done', 'dead');

-- A job is its context's: the actor is taken from the context of the transaction that queues it, whatever
-- the statement said, and a statement outside a context queues nothing. A person cannot queue work in
-- someone else's name, and the application cannot queue a system's job outside that system's context.
create function job_actor() returns trigger
language plpgsql
as $$
begin
  if not public.ctx_live() then
    raise exception 'a job is queued inside a context'
      using errcode = 'check_violation', constraint = 'job_actor';
  end if;
  new.actor_person := public.ctx_person();
  new.actor_system := public.ctx_system();
  return new;
end
$$;

create trigger job_actor
  before insert on job
  for each row execute function job_actor();

-- "Always": it also fires in a session that says it replays changes from elsewhere.
alter table job enable always trigger job_actor;

-- The application queues and looks; the worker queues, takes, ends and removes. Neither names the actor,
-- the number or the moment a job was made.
grant insert (kind, payload, run_at, max_attempts, lease_seconds, dedupe_key) on job to app_rw, worker_rw;
grant select on job to app_rw, worker_rw;
grant update (state, run_at, attempts, locked_until, last_error, finished_at) on job to worker_rw;
grant delete on job to worker_rw;

-- The last slot of each schedule that was turned into a job, so that a slot is queued once however many
-- workers look.
create table job_schedule (
  name text primary key check (name ~ '^[a-z][a-z0-9-]{0,59}$'),
  last_slot timestamptz not null,
  updated_at timestamptz not null default now()
);

grant select, insert, update on job_schedule to worker_rw;
