-- docs/slices/P2-10.md: a scheduled publication of a page (PUB-03 "schedule") and the record of a season made
-- by cloning another (SEA-06). Both tables are class C2: beside a moment, ids and a number of years, each row
-- names the staff member who acted, a person tied to a role (as `season_region_contact` is), so each is read
-- under row security, forced.

-- ---------------------------------------------------------------------------------------------------------
-- The schedule of a page's draft (choices 1 to 4). One per page; it names the draft and the version that was
-- scheduled, so that an edit made afterwards leaves it void and the job drops it. It goes with its draft.
-- ---------------------------------------------------------------------------------------------------------

create table page_schedule (
  page_id uuid primary key references page (id),
  revision_id uuid not null references page_revision (id) on delete cascade,
  version integer not null check (version >= 1),
  publish_at timestamptz not null,
  scheduled_by uuid not null references person (id),
  created_at timestamptz not null default now(),
  constraint page_schedule_ahead check (publish_at > created_at)
);

create index page_schedule_due on page_schedule (publish_at);
create index page_schedule_revision on page_schedule (revision_id);

alter table page_schedule enable row level security;
alter table page_schedule force row level security;

-- The editors of pages: content.manage for the organisation, the one target of every route of the editor
-- (docs/slices/P1-04.md, decision 22). A schedule is written in the name of the person who makes it.
create policy page_schedule_manage on page_schedule
  for all to app_rw
  using (ctx_has('content.manage'))
  with check (ctx_has('content.manage') and scheduled_by = ctx_person());

-- The job that publishes what is due reads the schedules and removes each it has handled.
create policy page_schedule_job_read on page_schedule
  for select to worker_rw
  using (ctx_system() = 'page-schedule');

create policy page_schedule_job_remove on page_schedule
  for delete to worker_rw
  using (ctx_system() = 'page-schedule');

-- The owner reads the schedules for the function below, under forced row security.
create policy page_schedule_owner on page_schedule
  for select to migrator
  using (true);

grant select, delete on page_schedule to app_rw;
grant insert (page_id, revision_id, version, publish_at, scheduled_by) on page_schedule to app_rw;
grant select, delete on page_schedule to worker_rw;

-- What the job reads and writes to mark a scheduled draft published, by column: the page tables have no row
-- security (P-178), and `page_revision_guard` holds what a write of a draft may change.
grant select on page, page_revision, page_revision_media to worker_rw;
grant update (status, published_at, published_by, version, updated_at) on page_revision to worker_rw;

-- Whether the scheduled draft of a page uses a picture, for any reader: the pictures of a schedule went public
-- when it was made (choice 3), and the publication of another page must not withdraw them before the moment.
-- A schedule whose draft has changed since names nothing.
create function page_scheduled_asset(asset uuid) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.page_schedule s
      join public.page_revision r on r.id = s.revision_id
      join public.page_revision_media m on m.revision_id = s.revision_id
     where m.asset_id = asset
       and r.status = 'draft'
       and r.version = s.version
  )
$$;

revoke execute on function page_scheduled_asset(uuid) from public;
grant execute on function page_scheduled_asset(uuid) to app_rw, worker_rw;

-- The question every withdrawal of a published picture asks (0016_season.sql), with the scheduled drafts.
create or replace function asset_in_public_use(asset uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
           select from public.page_revision_media m
             join public.page_revision r on r.id = m.revision_id
            where m.asset_id = asset
              and r.status = 'published'
              and r.number = (
                select max(latest.number) from public.page_revision latest
                 where latest.page_id = r.page_id and latest.status = 'published'
              )
         )
      or exists (
           select from public.season s
            where s.hero_asset_id = asset
              and s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
         )
      -- The clauses of 0036 (a published resource's file at the public level) and of 0040 (a published
      -- testimonial's portrait, a published gallery picture) are kept: this definition replaces theirs.
      or exists (
           select from public.resource_item i
             join public.resource r on r.id = i.resource_id
            where i.asset_id = asset
              and r.published_at is not null
              and r.access_level = 'public'
         )
      or public.showcase_asset_published(asset)
      or public.page_scheduled_asset(asset)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The record of a clone (choices 5 to 7): which season a draft was made from, by how many years its dates
-- moved, who made it and when. One per cloned season; never changed or removed.
-- ---------------------------------------------------------------------------------------------------------

create table season_clone (
  season_id uuid primary key references season (id),
  source_id uuid not null references season (id),
  years smallint not null check (years between 0 and 10),
  cloned_by uuid not null references person (id),
  cloned_at timestamptz not null default now(),
  constraint season_clone_other check (season_id <> source_id)
);

create index season_clone_source on season_clone (source_id);

alter table season_clone enable row level security;
alter table season_clone force row level security;

-- Read by whoever manages the new season; written by a context made for seasons.manage for the organisation,
-- which alone makes a season, in the name of its person and for a season still in draft.
create policy season_clone_read on season_clone
  for select to app_rw
  using (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  );

create policy season_clone_write on season_clone
  for insert to app_rw
  with check (
    ctx_has('seasons.manage')
    and cloned_by = ctx_person()
    and exists (select from season s where s.id = season_clone.season_id and s.state = 'draft')
  );

grant select on season_clone to app_rw;
grant insert (season_id, source_id, years, cloned_by) on season_clone to app_rw;

-- The teams of a clone are empty shells on the same locations (SEA-06): a context made for seasons.manage for
-- the organisation reads the teams of the source season and writes their shells into the new draft season it
-- has just recorded as a clone. No album, and no member: `team_member` keeps its own policies.
create policy team_clone_read on team
  for select to app_rw
  using (ctx_has('seasons.manage'));

create policy team_clone_shell on team
  for insert to app_rw
  with check (
    ctx_has('seasons.manage')
    and album_url is null
    and exists (select from season_clone c where c.season_id = team.season_id)
    and exists (select from season s where s.id = team.season_id and s.state = 'draft')
  );
