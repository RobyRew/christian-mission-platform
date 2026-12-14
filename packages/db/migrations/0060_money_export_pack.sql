-- docs/slices/P4-09.md: the pack of a season's receipt photographs, asked in a request and made by the worker
-- as the person who asked; kept for the days of the setting `export_file` (0055_data_lifecycle.sql), then
-- removed by the context `retention`.

-- ---------------------------------------------------------------------------------------------------------
-- The packs (the slice's choices 1 to 6). Class C2: who asked, and the receipts' merchants and teams in the
-- list of files.
-- ---------------------------------------------------------------------------------------------------------

create table money_export_pack (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  asked_by uuid not null default ctx_person() references person (id),
  asked_at timestamptz not null default now(),
  expires_at timestamptz not null,
  state text not null default 'asked' check (state in ('asked', 'making', 'ready', 'failed')),
  -- The filter of the expense list the pack was asked with, as the address of the list writes it.
  filter jsonb not null default '{}' check (
    jsonb_typeof(filter) = 'object' and octet_length(filter::text) <= 2000
  ),
  -- The name the download offers: ASCII, as every program reads it alike.
  name text not null check (name ~ '^[a-z0-9][a-z0-9._-]{0,119}[.]zip$'),
  -- What the pack holds, decided in the request under the asker's reach (choice 2): each file's name in the
  -- ZIP and the key of the private store it is read from, and the receipt index in the asker's language.
  manifest jsonb not null check (
    jsonb_typeof(manifest) = 'object' and octet_length(manifest::text) <= 16000000
  ),
  photos integer not null check (photos between 0 and 50000),
  started_at timestamptz,
  made_at timestamptz,
  -- The key of the ZIP in the private store, once made.
  file text check (file ~ '^exports/money/[0-9a-f-]{36}[.]zip$'),
  size bigint check (size >= 22),
  -- How many photographs of the list the store did not hold when the pack was made.
  missing integer check (missing between 0 and photos),
  constraint money_export_pack_ready check (
    (state = 'ready') = (file is not null and size is not null and made_at is not null and missing is not null)
  ),
  constraint money_export_pack_begun check (state = 'asked' or started_at is not null)
);

create index money_export_pack_season on money_export_pack (season_id, asked_at desc, id);
create index money_export_pack_expires on money_export_pack (expires_at);
-- One pack of a season waits for a person at a time (choice 5); the guard names the refusal first.
create unique index money_export_pack_waiting on money_export_pack (season_id, asked_by)
  where state in ('asked', 'making');

alter table money_export_pack enable row level security;
alter table money_export_pack force row level security;

-- Who asked, when and until when are the database's; what was asked does not change; the state moves
-- asked → making → ready or failed, in the context of the person who asked (their job), and only so; the
-- context `retention` alone removes a pack.
create function money_export_pack_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The packs of money are not truncated'
      using errcode = '23514', constraint = 'money_pack_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_system() is distinct from 'retention' then
      raise exception 'A pack of money is removed by the retention job alone'
        using errcode = '23514', constraint = 'money_pack_guard';
    end if;
    return old;
  end if;
  -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
  if not public.ctx_live() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if person is null then
      raise exception 'A pack of money is asked by a person'
        using errcode = '23514', constraint = 'money_pack_guard';
    end if;
    if exists (
      select from public.money_export_pack p
       where p.season_id = new.season_id and p.asked_by = person and p.state in ('asked', 'making')
    ) then
      raise exception 'A pack of this season asked by this person is still waiting'
        using errcode = '23514', constraint = 'money_pack_waiting';
    end if;
    new.asked_by := person;
    new.asked_at := now();
    new.expires_at := now() + make_interval(
      days => (select p.days from public.retention_period p where p.rule = 'export_file')
    );
    new.state := 'asked';
    new.started_at := null;
    new.made_at := null;
    new.file := null;
    new.size := null;
    new.missing := null;
    return new;
  end if;
  -- An update.
  if row(new.id, new.season_id, new.asked_by, new.asked_at, new.expires_at, new.filter, new.name,
         new.manifest, new.photos)
     is distinct from
     row(old.id, old.season_id, old.asked_by, old.asked_at, old.expires_at, old.filter, old.name,
         old.manifest, old.photos) then
    raise exception 'What a pack of money holds is kept as it was asked'
      using errcode = '23514', constraint = 'money_pack_guard';
  end if;
  if person is distinct from old.asked_by
     or not (
       (old.state = 'asked' and new.state in ('making', 'failed'))
       or (old.state = 'making' and new.state in ('making', 'ready', 'failed'))
     ) then
    raise exception 'A pack of money moves from asked to being made to ready or failed, by its own job'
      using errcode = '23514', constraint = 'money_pack_state';
  end if;
  if new.state = 'making' then
    new.started_at := now();
    new.made_at := null;
    new.file := null;
    new.size := null;
    new.missing := null;
  else
    new.started_at := coalesce(old.started_at, now());
    new.made_at := now();
  end if;
  if new.state = 'failed' then
    new.file := null;
    new.size := null;
  end if;
  return new;
end
$$;

revoke execute on function money_export_pack_guard() from public;

create trigger money_export_pack_guard
  before insert or update or delete on money_export_pack
  for each row execute function money_export_pack_guard();
create trigger money_export_pack_guard_truncate
  before truncate on money_export_pack
  for each statement execute function money_export_pack_guard();
alter table money_export_pack enable always trigger money_export_pack_guard;
alter table money_export_pack enable always trigger money_export_pack_guard_truncate;

-- Staff who export the season's money read its packs and ask one (choice 4).
create policy money_export_pack_read on money_export_pack
  for select to app_rw
  using (money_in_reach('exports.money', season_id, null));
create policy money_export_pack_ask on money_export_pack
  for insert to app_rw
  with check (money_in_reach('exports.money', season_id, null) and asked_by = ctx_person());

-- The job, acting as the person who asked (choice 3), reads and moves that person's pack alone.
create policy money_export_pack_job_read on money_export_pack
  for select to worker_rw
  using (asked_by = ctx_person() and money_in_reach('exports.money', season_id, null));
create policy money_export_pack_job_move on money_export_pack
  for update to worker_rw
  using (asked_by = ctx_person() and money_in_reach('exports.money', season_id, null))
  with check (asked_by = ctx_person() and money_in_reach('exports.money', season_id, null));

-- The context `retention` reads and removes the packs past their day (choice 6).
create policy money_export_pack_expired_read on money_export_pack
  for select to worker_rw
  using (ctx_system() = 'retention' and expires_at <= now());
create policy money_export_pack_expired_remove on money_export_pack
  for delete to worker_rw
  using (ctx_system() = 'retention' and expires_at <= now());

create policy money_export_pack_owner on money_export_pack
  for select to migrator
  using (true);

grant select (id, season_id, asked_by, asked_at, expires_at, state, filter, name, photos, started_at,
              made_at, file, size, missing)
  on money_export_pack to app_rw;
grant insert (season_id, filter, name, manifest, photos) on money_export_pack to app_rw;
grant select (id, season_id, asked_by, expires_at, state, name, manifest, photos, file)
  on money_export_pack to worker_rw;
grant update (state, file, size, missing) on money_export_pack to worker_rw;
grant delete on money_export_pack to worker_rw;

-- The names of who asked the packs the context reaches under `exports.money`, for the list: staff who see a
-- season's packs see who asked each, and no other column of the person.
create function money_export_pack_askers(season uuid)
returns table (person_id uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.money_export_pack k
    join public.person p on p.id = k.asked_by
   where k.season_id = money_export_pack_askers.season
     and public.money_in_reach('exports.money', k.season_id, null)
$$;

revoke execute on function money_export_pack_askers(uuid) from public;
grant execute on function money_export_pack_askers(uuid) to app_rw;

-- The policies of the job ask the reach of the money in the worker's role too.
grant execute on function money_in_reach(text, uuid, uuid) to worker_rw;
