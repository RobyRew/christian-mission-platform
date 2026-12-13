-- docs/slices/P3-06.md: offline writing and sync (OFF-03, FIN-14).
--
-- What the database holds here, whoever wrote the statements: the server remembers each key a device gave a
-- write it sent, with the write's outcome, so that a key that arrives again changes nothing (choices 1, 2 and
-- 4); a person reads and adds only their own keys, an expense's under `expenses.enter`, a tick's under
-- `checklists.use`, a task's in their own context, which are the contexts the writes themselves run in; a
-- remembered key is never changed.

-- ---------------------------------------------------------------------------------------------------------
-- A key a device gave a write (choice 1). Class C2: a person's own writes, named by a label they read.
-- ---------------------------------------------------------------------------------------------------------

create table sync_write (
  person_id uuid not null default ctx_person() references person (id),
  -- Made on the device by its service worker (`crypto.randomUUID`), the same for every arrival of the write.
  key uuid not null,
  kind text not null check (kind in ('expense', 'task', 'checklist')),
  -- The line the person's page gave the form, in the language it was drawn in; none for a form without one.
  label text check (char_length(label) between 1 and 200),
  -- When the person wrote it on the device, by the device's clock, held within the bounds the rules read.
  made_at timestamptz not null,
  sent_at timestamptz not null default now(),
  -- Sent from the device's queue, not at once: the history of /portal/sync lists these.
  queued boolean not null default false,
  outcome text not null check (outcome in ('done', 'refused')),
  -- The refusal of the rules, as `<subject>.<code>` of the errors of packages/season.
  reason text check (reason ~ '^(finance|tasks|checklists)\.[a-z_]{1,40}$'),
  -- The page of what the write made or changed, an address of the portal.
  link text check (link ~ '^/[A-Za-z0-9/_-]{1,200}$'),
  primary key (person_id, key),
  constraint sync_write_reason check ((outcome = 'refused') = (reason is not null)),
  constraint sync_write_made check (made_at <= sent_at + interval '1 day')
);

-- The history of a person, newest first.
create index sync_write_sent on sync_write (person_id, sent_at desc);

alter table sync_write enable row level security;
alter table sync_write force row level security;

-- A remembered key is kept as it was written (choice 10). Without a context only the owner writes, as the
-- seed does; the retention job will remove rows past their time.
create function sync_write_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A remembered key is not changed'
      using errcode = '23514', constraint = 'sync_write_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_live() and public.ctx_system() is distinct from 'retention' then
      raise exception 'A remembered key is not removed'
        using errcode = '23514', constraint = 'sync_write_guard';
    end if;
    return old;
  end if;
  return new;
end
$$;

create trigger sync_write_guard
  before update or delete on sync_write
  for each row execute function sync_write_guard();
alter table sync_write enable always trigger sync_write_guard;

-- Whether the context is the one a write of `kind` runs in: an expense under `expenses.enter` (P3-01), a tick
-- under `checklists.use` (P2-06), a task in the person's own context (P3-05).
create function sync_write_context(kind text) returns boolean
language sql stable
as $$
  select case sync_write_context.kind
    when 'expense' then coalesce(public.ctx_for('expenses.enter'), false)
    when 'checklist' then coalesce(public.ctx_for('checklists.use'), false)
    when 'task' then public.ctx_purpose() is null
    else false
  end
$$;

revoke execute on function sync_write_context(text) from public;
grant execute on function sync_write_context(text) to app_rw;

-- The person: their own keys in their own context (the history), and in the context of a write they send,
-- where the key is looked up before the write runs.
create policy sync_write_own_read on sync_write
  for select to app_rw
  using (
    person_id = ctx_person()
    and (ctx_purpose() is null or ctx_for('expenses.enter') or ctx_for('checklists.use'))
  );

-- The person adds a key of their own in the context its kind's write runs in.
create policy sync_write_own_add on sync_write
  for insert to app_rw
  with check (person_id = ctx_person() and sync_write_context(kind));

grant select (person_id, key, kind, label, made_at, sent_at, queued, outcome, reason, link)
  on sync_write to app_rw;
grant insert (key, kind, label, made_at, queued, outcome, reason, link) on sync_write to app_rw;
