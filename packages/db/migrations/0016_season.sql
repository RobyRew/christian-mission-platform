-- docs/slices/P1-01.md, part 1: the season as the record everything hangs off. Regions and the region scope
-- of an assignment; the season's start hour, auto-advance, version and hero; its costs, contacts and words
-- by region and state; the history of its states; the rules of a change of state, held here for every role;
-- the functions the worker and the public site compute with; and the views the public site reads.

-- ---------------------------------------------------------------------------------------------------------
-- Regions (03 §2): a configurable list, and the region of each country. Class C1.
-- ---------------------------------------------------------------------------------------------------------

create table region (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z][a-z0-9-]{0,29}$'),
  name jsonb not null check (is_translation(name, 60)),
  position smallint not null default 0,
  created_at timestamptz not null default now()
);

create table country_region (
  country text primary key check (country ~ '^[A-Z]{2}$'),
  region_id uuid not null references region (id)
);

-- Read by the services; written by the seed and, once the owner says who keeps the list, by its screen.
grant select on region, country_region to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The region scope of an assignment (P1-02 decision 18, P-52).
-- ---------------------------------------------------------------------------------------------------------

alter table role_assignment add column region_id uuid references region (id);
alter table role_assignment drop constraint role_assignment_scope_type_check;
alter table role_assignment
  add constraint role_assignment_scope_type_check check (scope_type in ('org', 'season', 'region'));
alter table role_assignment drop constraint role_assignment_scope;
alter table role_assignment
  add constraint role_assignment_scope check (
    (scope_type = 'season') = (season_id is not null)
    and (scope_type = 'region') = (region_id is not null)
  );

create index role_assignment_region on role_assignment (region_id) where region_id is not null;

grant insert (region_id) on role_assignment to app_rw;

-- A granter of a region reaches the assignments of that region, as a granter of a season reaches a season's.
alter policy role_assignment_granter_read on role_assignment
  using (
    ctx_has('roles.assign')
    or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    or (ctx_for('roles.assign') and scope_type = 'region' and region_id = any (ctx_regions()))
  );

alter policy role_assignment_grant on role_assignment
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
      or (ctx_for('roles.assign') and scope_type = 'region' and region_id = any (ctx_regions()))
    )
    and person_id <> ctx_person()
    and granted_by = ctx_person()
    and exists (select 1 from role r where r.key = role_assignment.role and not r.automatic)
    and delegated_from is null
    and revoked_at is null
    and revoked_by is null
  );

alter policy role_assignment_change on role_assignment
  using (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
      or (ctx_for('roles.assign') and scope_type = 'region' and region_id = any (ctx_regions()))
    )
    and person_id <> ctx_person()
  )
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
      or (ctx_for('roles.assign') and scope_type = 'region' and region_id = any (ctx_regions()))
    )
    and person_id <> ctx_person()
    and (revoked_at is null or (revoked_by = ctx_person() and revoked_at = now()))
  );

alter policy person_granter_read on person
  using (
    (
      ctx_has('roles.assign')
      and (
        account_sub is not null
        or exists (select 1 from role_assignment a where a.person_id = person.id)
      )
    )
    or (
      ctx_for('roles.assign')
      and exists (
        select 1 from role_assignment a
        where a.person_id = person.id
          and (
            (a.scope_type = 'season' and a.season_id = any (ctx_seasons()))
            or (a.scope_type = 'region' and a.region_id = any (ctx_regions()))
          )
      )
    )
  );

-- The guard of 0013, with the region among what an assignment is.
create or replace function role_assignment_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'An assignment is never removed: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.id is distinct from old.id
     or new.person_id is distinct from old.person_id
     or new.role is distinct from old.role
     or new.scope_type is distinct from old.scope_type
     or new.season_id is distinct from old.season_id
     or new.region_id is distinct from old.region_id
     or new.starts_at is distinct from old.starts_at
     or new.granted_by is distinct from old.granted_by
     or new.delegated_from is distinct from old.delegated_from
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'What an assignment is does not change: its person, role, scope, start, granter, source and reason'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.revoked_at is not null then
    raise exception 'A revoked assignment does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.ends_at is not null and old.ends_at <= now() then
    raise exception 'An assignment that has ended does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.active and not new.active then
    raise exception 'An active assignment is not made inactive: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.active and not old.active
     and not coalesce(old.person_id = public.ctx_person() or public.ctx_system() = 'idp-webhook', false) then
    raise exception 'A waiting assignment is made active by its own person, or by the event of the identity provider'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if (old.person_id = public.ctx_person() or public.ctx_system() is not null)
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'Nobody changes or revokes their own assignment, and a system context only activates one'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The season's own columns (decision 3) and the rules of its rows.
-- ---------------------------------------------------------------------------------------------------------

alter table season
  -- The hour of the start day; null means 10:00 in the season's zone (A-16).
  add column start_hour time,
  add column auto_advance boolean not null default true,
  -- Raised by one by every write: an editor saves against the number it read (decision 17).
  add column version integer not null default 1 check (version >= 1),
  add column hero_asset_id uuid references media_asset (id),
  add column hero_alt jsonb,
  add constraint season_hero_alt check (hero_alt is null or is_translation(hero_alt, 160)),
  add constraint season_hero_alt_asset check (hero_alt is null or hero_asset_id is not null),
  -- Otherwise "in mission" falls due before "preparation".
  add constraint season_closes_before_start check (registration_closes_on < starts_on),
  -- The dates a state shows are there while the season is in it.
  add constraint season_public_dates check (
    state not in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
    or (registration_opens_on is not null and starts_on is not null and ends_on is not null)
  ),
  add constraint season_registration_dates check (
    state not in ('registration_open', 'preparation', 'in_mission', 'thanks')
    or registration_closes_on is not null
  ),
  -- The home page shows a featured season, so it is in a public state.
  add constraint season_featured_public check (
    not featured or state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
  );

-- At most one season is featured (decision 10).
create unique index season_one_featured on season ((true)) where featured;

-- ---------------------------------------------------------------------------------------------------------
-- Functions the rules, the worker and the public site compute with.
-- ---------------------------------------------------------------------------------------------------------

-- The state after `state` (SEA-02), null after `archived`.
create function season_next_state(state text) returns text
language sql immutable
as $$
  select case state
    when 'draft' then 'announced'
    when 'announced' then 'registration_open'
    when 'registration_open' then 'preparation'
    when 'preparation' then 'in_mission'
    when 'in_mission' then 'thanks'
    when 'thanks' then 'archived'
  end
$$;

-- The place of a state in the order of SEA-02, 0 for draft; null for anything else.
create function season_state_order(state text) returns integer
language sql immutable
as $$
  select array_position(
    array['draft', 'announced', 'registration_open', 'preparation', 'in_mission', 'thanks', 'archived'],
    state
  ) - 1
$$;

-- The instant a season starts (SEA-09, decision 15): its start day at its start hour, 10:00 when none is
-- given (A-16), in its own time zone.
create function season_start_instant(starts_on date, start_hour time, time_zone text)
returns timestamptz
language sql stable
as $$
  select ((starts_on + coalesce(start_hour, time '10:00')) at time zone time_zone)
$$;

-- The furthest state a season's dates give at `at` (decision 8 and the state machine): registration opens
-- at 00:00 of its day, preparation at 00:00 of the day after registration closes, the mission at the start
-- instant, thanks at 00:00 of the day after the end; each in the season's zone. A draft, a season in thanks
-- and an archived one give their own state: the worker never leaves the first nor enters the last.
create function season_due_state(s season, at timestamptz) returns text
language plpgsql stable
as $$
declare
  local timestamp := at at time zone s.time_zone;
  due text := s.state;
begin
  if s.state in ('draft', 'thanks', 'archived') then
    return s.state;
  end if;
  if s.registration_opens_on is not null and local >= s.registration_opens_on::timestamp
     and season_state_order(due) < season_state_order('registration_open') then
    due := 'registration_open';
  end if;
  if s.registration_closes_on is not null and local >= (s.registration_closes_on + 1)::timestamp
     and season_state_order(due) < season_state_order('preparation') then
    due := 'preparation';
  end if;
  if s.starts_on is not null
     and at >= season_start_instant(s.starts_on, s.start_hour, s.time_zone)
     and season_state_order(due) < season_state_order('in_mission') then
    due := 'in_mission';
  end if;
  if s.ends_on is not null and local >= (s.ends_on + 1)::timestamp
     and season_state_order(due) < season_state_order('thanks') then
    due := 'thanks';
  end if;
  return due;
end
$$;

grant execute on function season_next_state(text), season_state_order(text) to app_rw, worker_rw, web_ro;
grant execute on function season_start_instant(date, time, text) to app_rw, worker_rw, web_ro;
grant execute on function season_due_state(season, timestamptz) to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The history of a season's states (decision 9). Class C1. Written by a trigger alone.
-- ---------------------------------------------------------------------------------------------------------

create table season_transition (
  id bigint generated always as identity primary key,
  season_id uuid not null references season (id),
  from_state text not null check (season_state_order(from_state) is not null),
  to_state text not null check (season_state_order(to_state) is not null),
  actor_person uuid references person (id),
  actor_system text,
  automatic boolean generated always as (actor_system is not null) stored,
  occurred_at timestamptz not null default now(),
  constraint season_transition_actor check ((actor_person is null) <> (actor_system is null))
);

create index season_transition_season on season_transition (season_id, occurred_at);

grant select on season_transition to app_rw, worker_rw;

create function season_transition_guard() returns trigger
language plpgsql
as $$
begin
  raise exception 'The history of a season is written once and never changed or removed'
    using errcode = '23514', constraint = 'season_transition_guard';
end
$$;

create trigger season_transition_guard_row
  before update or delete on season_transition
  for each row execute function season_transition_guard();
create trigger season_transition_guard_truncate
  before truncate on season_transition
  for each statement execute function season_transition_guard();
alter table season_transition enable always trigger season_transition_guard_row;
alter table season_transition enable always trigger season_transition_guard_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- The rules of a season's row, for every role (decisions 3, 7, 8, 10, 17).
-- ---------------------------------------------------------------------------------------------------------

create function season_guard() returns trigger
language plpgsql
as $$
declare
  person uuid := public.ctx_person();
  system text := public.ctx_system();
  -- A change the database makes itself, from another trigger of this table (the feature's move).
  nested boolean := pg_trigger_depth() > 1;
begin
  if not exists (select from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'A season''s time zone is one the database knows'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if tg_op = 'INSERT' then
    return new;
  end if;

  if nested then
    -- The feature's move changes `featured`, and raises the version of each row it changes.
    if new.featured is distinct from old.featured
       and new.version = old.version + 1
       and (to_jsonb(new) - array['featured', 'version']) = (to_jsonb(old) - array['featured', 'version']) then
      return new;
    end if;
    raise exception 'A change made from another trigger moves the feature and nothing else'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if person is null and system is null then
    raise exception 'A season is changed inside a context'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.version <> old.version + 1 then
    raise exception 'Every write of a season raises its version by one'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.slug is distinct from old.slug and old.state <> 'draft' then
    raise exception 'The slug of a season does not change once it has left draft'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if system is not null then
    -- Only the auto-advance changes a season under a system context: one state forward, the next one
    -- its dates have reached, never out of draft nor into archived, and nothing else of the row.
    if system <> 'season-advance'
       or not old.auto_advance
       or old.state not in ('announced', 'registration_open', 'preparation', 'in_mission')
       or new.state is distinct from public.season_next_state(old.state)
       or public.season_state_order(public.season_due_state(old, now()))
          < public.season_state_order(new.state)
       or (to_jsonb(new) - array['state', 'version', 'updated_at'])
          <> (to_jsonb(old) - array['state', 'version', 'updated_at']) then
      raise exception 'Under a system context only the auto-advance moves a season, to the next state its dates have reached'
        using errcode = '23514', constraint = 'season_guard';
    end if;
    return new;
  end if;

  -- A person: a context made for seasons.manage that reaches this season (decision 18).
  if not (
    public.ctx_has('seasons.manage')
    or (public.ctx_for('seasons.manage') and old.id = any (public.ctx_seasons()))
  ) then
    raise exception 'A season is changed under seasons.manage for it or for the organisation'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.state is distinct from old.state
     and new.state is distinct from public.season_next_state(old.state)
     and not (old.state = 'draft' and new.state = 'archived') then
    raise exception 'A season moves one state forward, or from draft to archived'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  -- Featuring and unfeaturing change the home page of every season (decision 10).
  if new.featured is distinct from old.featured and not public.ctx_has('seasons.manage') then
    raise exception 'A season is featured or unfeatured under seasons.manage for the organisation'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  -- Archiving clears the feature in the same statement.
  if new.state = 'archived' then
    new.featured := false;
  end if;
  return new;
end
$$;

create trigger season_guard
  before insert or update on season
  for each row execute function season_guard();
alter table season enable always trigger season_guard;

-- After a change of state: the row of the history, and the feature's move on an announcement.
create function season_after_state() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.season_transition (season_id, from_state, to_state, actor_person, actor_system)
  values (new.id, old.state, new.state, public.ctx_person(), public.ctx_system());

  -- SEA-08: thanks shows "until … the next season is announced"; the feature moves to a season announced
  -- while none is featured or the featured one is in thanks.
  if old.state = 'draft' and new.state = 'announced'
     and not exists (
       select from public.season s where s.featured and s.state <> 'thanks' and s.id <> new.id
     ) then
    update public.season set featured = false, version = version + 1
     where featured and id <> new.id;
    update public.season set featured = true, version = version + 1
     where id = new.id and not featured;
  end if;
  return null;
end
$$;

create trigger season_after_state
  after update of state on season
  for each row
  when (old.state is distinct from new.state)
  execute function season_after_state();
alter table season enable always trigger season_after_state;

-- ---------------------------------------------------------------------------------------------------------
-- Costs, contacts and words, by region and state.
-- ---------------------------------------------------------------------------------------------------------

-- The cost per region (decision 5). C1: an amount, its currency and a note; a voluntary contribution is a
-- note without an amount (A-08).
create table season_cost (
  season_id uuid not null references season (id),
  region_id uuid not null references region (id),
  amount_minor bigint check (amount_minor >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  note jsonb check (note is null or is_translation(note, 120)),
  updated_at timestamptz not null default now(),
  primary key (season_id, region_id),
  constraint season_cost_amount check ((amount_minor is null) = (currency is null)),
  constraint season_cost_something check (amount_minor is not null or note is not null)
);

-- The contact person of each region (decision 6). C2: a person tied to a role.
create table season_region_contact (
  season_id uuid not null references season (id),
  region_id uuid not null references region (id),
  person_id uuid not null references person (id),
  updated_at timestamptz not null default now(),
  primary key (season_id, region_id)
);

alter table season_region_contact enable row level security;
alter table season_region_contact force row level security;

create policy season_region_contact_manage on season_region_contact
  for all to app_rw
  using (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  )
  with check (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  );

-- The names of the contacts of the seasons a context opens for seasons.manage.
create policy person_season_contact on person
  for select to app_rw
  using (
    exists (
      select from season_region_contact c
       where c.person_id = person.id
         and (
           ctx_has('seasons.manage')
           or (ctx_for('seasons.manage') and c.season_id = any (ctx_seasons()))
         )
    )
  );

-- The owner reads the assignments: `role_assignment` is under forced row security, which holds for the owner
-- too, and the function below is the owner's (as `person_owner` lets the owner read `person`, 0009).
create policy role_assignment_owner on role_assignment
  for select to migrator
  using (true);

-- The people who may be picked as a region's contact: a standing staff assignment in the organisation,
-- the season or that region. Nothing unless the context opens the season for seasons.manage.
create function season_contact_candidates(season uuid, region uuid)
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role r on r.key = a.role
   where (
           public.ctx_has('seasons.manage')
           or (public.ctx_for('seasons.manage') and season = any (public.ctx_seasons()))
         )
     and r.staff
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
     and (
           a.scope_type = 'org'
           or (a.scope_type = 'season' and a.season_id = season)
           or (a.scope_type = 'region' and a.region_id = region)
         )
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function season_contact_candidates(uuid, uuid) from public;
grant execute on function season_contact_candidates(uuid, uuid) to app_rw;

-- The words of each public state (decision 11). C1.
create table season_state_text (
  season_id uuid not null references season (id),
  state text not null check (
    state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
  ),
  headline jsonb not null check (is_translation(headline, 40)),
  sentence jsonb check (sentence is null or is_translation(sentence, 120)),
  updated_at timestamptz not null default now(),
  primary key (season_id, state)
);

-- ---------------------------------------------------------------------------------------------------------
-- The question every withdrawal of a published picture asks (decision 16; replaces P1-04's own).
-- ---------------------------------------------------------------------------------------------------------

create function asset_in_public_use(asset uuid) returns boolean
language sql stable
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
$$;

grant execute on function asset_in_public_use(uuid) to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- What the public site reads (decision 14): the seasons that are announced and not archived, their costs,
-- and the regions. No draft, no archived season, no contact, no history.
-- ---------------------------------------------------------------------------------------------------------

create view season_public with (security_barrier) as
  select s.id, s.slug, s.name, s.kind, s.state, s.featured, s.time_zone,
         s.registration_opens_on, s.registration_closes_on, s.training_day, s.starts_on, s.ends_on,
         s.evaluation_day, s.training_venue, s.training_address, s.training_hour, s.start_hour,
         case when s.starts_on is not null
           then season_start_instant(s.starts_on, s.start_hour, s.time_zone)
         end as starts_at,
         s.hero_asset_id, s.hero_alt,
         w.headline, w.sentence
    from season s
    left join season_state_text w on w.season_id = s.id and w.state = s.state
   where s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks');

create view season_cost_public with (security_barrier) as
  select c.season_id, r.key as region, r.name as region_name, c.amount_minor, c.currency, c.note
    from season_cost c
    join season s on s.id = c.season_id
    join region r on r.id = c.region_id
   where s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks');

create view region_public with (security_barrier) as
  select r.key, r.name, r.position,
         coalesce(array_agg(cr.country order by cr.country) filter (where cr.country is not null), '{}')
           as countries
    from region r
    left join country_region cr on cr.region_id = r.id
   group by r.id, r.key, r.name, r.position;

grant select on season_public, season_cost_public, region_public to web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- Rights, by column: a new season is a draft and not featured by the defaults.
-- ---------------------------------------------------------------------------------------------------------

grant insert (slug, name, kind, time_zone, registration_opens_on, registration_closes_on, training_day,
              starts_on, ends_on, evaluation_day, start_hour, training_venue, training_address,
              training_hour, auto_advance)
  on season to app_rw;
grant update (slug, name, kind, time_zone, registration_opens_on, registration_closes_on, training_day,
              starts_on, ends_on, evaluation_day, start_hour, training_venue, training_address,
              training_hour, auto_advance, state, featured, version, updated_at, hero_asset_id, hero_alt)
  on season to app_rw;
grant update (state, version, updated_at) on season to worker_rw;

grant select, insert, update, delete on season_cost, season_state_text, season_region_contact to app_rw;
grant select on season_cost, season_state_text to worker_rw;
