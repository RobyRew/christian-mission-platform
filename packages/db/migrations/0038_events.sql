-- docs/slices/P2-07.md: events, the calendar's views and its feeds (PUB-06, POR-05).
--
-- What the database holds here, whoever wrote the statements: an event is written and read in the panel by a
-- context made for `events.manage`, within its reach (the organisation, the event's season, or its region for
-- public and regional events); who may see an event outside the panel is one function,
-- `event_visible_to`, which the portal's reading and the personal feed both ask; the public site reads public
-- events of public seasons through a view; a person's feed token is theirs alone, kept as a digest, revoked
-- once and never removed.

-- ---------------------------------------------------------------------------------------------------------
-- Events (03 §2 `event`; the slice's choices 1 to 5). Class C2: an event may name a team, a role, a region and
-- the person who made it.
-- ---------------------------------------------------------------------------------------------------------

create table event (
  id uuid primary key default gen_random_uuid(),
  season_id uuid references season (id),
  kind text not null check (kind in ('meeting', 'training', 'deadline', 'other')),
  -- Who the event is for (choice 2): everyone, the season, a region, a team, or the holders of a role.
  visibility text not null check (visibility in ('public', 'season', 'region', 'team', 'role')),
  -- The region the event is of: the audience of a regional event, and a word beside a public one.
  region_id uuid references region (id),
  team_id uuid,
  role text references role (key),
  title jsonb not null check (is_translation(title, 120)),
  description jsonb check (description is null or is_translation(description, 1000)),
  place text check (char_length(place) between 1 and 200 and place !~ '[\u0001-\u001F\u007F-\u009F]'),
  -- Instants; an all-day event runs from midnight to the midnight after its last day in its zone (choice 3).
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  time_zone text not null check (time_zone <> '' and length(time_zone) <= 64),
  cancelled boolean not null default false,
  version integer not null default 1 check (version >= 1),
  created_by uuid default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_period check (
    isfinite(starts_at) and isfinite(ends_at) and ends_at >= starts_at and (not all_day or ends_at > starts_at)
  ),
  -- A team's event is of the team's season, and goes with the team.
  constraint event_team foreign key (team_id, season_id) references team (id, season_id) on delete cascade,
  constraint event_audience check (
    (visibility <> 'season' or season_id is not null)
    and (visibility <> 'region' or region_id is not null)
    and ((visibility = 'team') = (team_id is not null))
    and (team_id is null or season_id is not null)
    and ((visibility = 'role') = (role is not null))
  )
);

create index event_starts on event (starts_at, id);
create index event_season on event (season_id) where season_id is not null;

alter table event enable row level security;
alter table event force row level security;

-- A zone the database cannot convert in is refused, as a season's is (0016).
create function event_guard() returns trigger
language plpgsql
as $$
begin
  if not exists (select from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'The time zone of an event is not one the database knows'
      using errcode = '23514', constraint = 'event_time_zone';
  end if;
  return new;
end
$$;

create trigger event_guard
  before insert or update on event
  for each row execute function event_guard();
alter table event enable always trigger event_guard;

-- The reach of a context made for `events.manage` (choice 4): held for the organisation, the event's season,
-- or the event's region when the event is public or regional.
create function event_in_reach(season uuid, region uuid, visibility text) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_for('events.manage'), false)
     and (
       coalesce(public.ctx_has('events.manage'), false)
       or coalesce(season = any (public.ctx_seasons()), false)
       or (coalesce(region = any (public.ctx_regions()), false) and visibility in ('public', 'region'))
     )
$$;

revoke execute on function event_in_reach(uuid, uuid, text) from public;
grant execute on function event_in_reach(uuid, uuid, text) to app_rw;

create policy event_manage on event
  for all to app_rw
  using (event_in_reach(season_id, region_id, visibility))
  with check (event_in_reach(season_id, region_id, visibility));

create policy event_owner on event
  for select to migrator
  using (true);

grant select (id, season_id, kind, visibility, region_id, team_id, role, title, description, place, starts_at,
              ends_at, all_day, time_zone, cancelled, version, created_by, created_at, updated_at)
  on event to app_rw;
grant delete on event to app_rw;
grant insert (season_id, kind, visibility, region_id, team_id, role, title, description, place, starts_at,
              ends_at, all_day, time_zone)
  on event to app_rw;
grant update (season_id, kind, visibility, region_id, team_id, role, title, description, place, starts_at,
              ends_at, all_day, time_zone, cancelled, version, updated_at)
  on event to app_rw;

-- The teams an editor may aim an event at: id, season and name of the teams of the seasons in reach, under a
-- context made for `events.manage`. The team table itself stays the teams' permissions'.
create function event_choices_teams()
returns table (id uuid, season uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.season_id, t.name
    from public.team t
   where public.ctx_for('events.manage')
     and (public.ctx_has('events.manage') or t.season_id = any (public.ctx_seasons()))
   order by t.season_id, t.name, t.id
$$;

revoke execute on function event_choices_teams() from public;
grant execute on function event_choices_teams() to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Who may see an event outside the panel (choice 2; POR-05). One rule, asked by the portal and the feed.
-- ---------------------------------------------------------------------------------------------------------

-- Whether an assignment counts now: active, not revoked, begun and not ended.
create function event_assignment_live(a public.role_assignment) returns boolean
language sql stable
as $$
  select a.active and a.revoked_at is null and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
$$;

-- Whether a person reads the portal of a season (`portal.read` reaching it, row 31); for no season, of any.
create function event_portal_reader(who uuid, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
      join public.role_permission rp on rp.role = a.role and rp.permission = 'portal.read'
     where a.person_id = event_portal_reader.who
       and public.event_assignment_live(a)
       and (
         event_portal_reader.season is null
         or rp.reach = 'org'
         or a.scope_type = 'org'
         or (a.scope_type = 'season' and a.season_id = event_portal_reader.season)
         or (a.scope_type = 'team' and rp.reach = 'season'
             and public.team_season(a.team_id) = event_portal_reader.season)
       )
  )
$$;

-- Whether a person holds a role in a season: held for the organisation or a region, in the season, or in one
-- of its teams; for no season, anywhere.
create function event_role_holder(who uuid, role text, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
     where a.person_id = event_role_holder.who
       and a.role = event_role_holder.role
       and public.event_assignment_live(a)
       and (
         event_role_holder.season is null
         or a.scope_type in ('org', 'region')
         or (a.scope_type = 'season' and a.season_id = event_role_holder.season)
         or (a.scope_type = 'team' and public.team_season(a.team_id) = event_role_holder.season)
       )
  )
$$;

-- Whether `who` may see the event `e`: a public one, unless its season is a draft; any other only to a reader
-- of its season's portal who is of its audience.
create function event_visible_to(e public.event, who uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when e.season_id is not null
         and exists (select from public.season s where s.id = e.season_id and s.state = 'draft') then false
    when e.visibility = 'public' then true
    when who is null then false
    when not public.event_portal_reader(who, e.season_id) then false
    when e.visibility = 'season' then true
    when e.visibility = 'region' then
      exists (select from public.person p where p.id = who and p.region_id = e.region_id)
      or exists (
           select from public.role_assignment a
            where a.person_id = who and a.scope_type = 'region' and a.region_id = e.region_id
              and public.event_assignment_live(a)
         )
    when e.visibility = 'team' then
      exists (
        select from public.team_member m
         where m.team_id = e.team_id and m.person_id = who and public.team_published(m.season_id)
      )
    when e.visibility = 'role' then public.event_role_holder(who, e.role, e.season_id)
    else false
  end
$$;

revoke execute on function
  event_assignment_live(public.role_assignment),
  event_portal_reader(uuid, uuid),
  event_role_holder(uuid, text, uuid),
  event_visible_to(public.event, uuid)
  from public;

-- The events the context's person may see that touch [from_at, to_at), in their own context only.
create function own_events(from_at timestamptz, to_at timestamptz)
returns table (
  id uuid,
  season uuid,
  season_name jsonb,
  kind text,
  visibility text,
  region_name jsonb,
  title jsonb,
  description jsonb,
  place text,
  starts_at timestamptz,
  ends_at timestamptz,
  all_day boolean,
  time_zone text,
  cancelled boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.season_id, s.name, e.kind, e.visibility, r.name, e.title, e.description, e.place,
         e.starts_at, e.ends_at, e.all_day, e.time_zone, e.cancelled
    from public.event e
    left join public.season s on s.id = e.season_id
    left join public.region r on r.id = e.region_id
   where public.ctx_person() is not null
     and public.ctx_purpose() is null
     and e.ends_at >= own_events.from_at
     and e.starts_at < own_events.to_at
     and public.event_visible_to(e, public.ctx_person())
   order by e.starts_at, e.id
$$;

revoke execute on function own_events(timestamptz, timestamptz) from public;
grant execute on function own_events(timestamptz, timestamptz) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The public events (PUB-06; C0 through a view of published rows): public events of no season or of a season
-- the public site shows.
-- ---------------------------------------------------------------------------------------------------------

create view event_public with (security_barrier) as
  select e.id, e.season_id, s.slug as season_slug, s.name as season_name, e.kind, r.key as region,
         r.name as region_name, e.title, e.description, e.place, e.starts_at, e.ends_at, e.all_day,
         e.time_zone, e.cancelled, e.updated_at
    from event e
    left join season s on s.id = e.season_id
    left join region r on r.id = e.region_id
   where e.visibility = 'public'
     and (e.season_id is null
          or s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks'));

grant select on event_public to web_ro, app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- A person's feed (03 §2 `calendar_feed_token`; choice 7). Class C2. Only the token's SHA-256 is kept.
-- ---------------------------------------------------------------------------------------------------------

create table calendar_feed_token (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null default ctx_person() references person (id),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint calendar_feed_token_revoked check (revoked_at is null or revoked_at >= created_at)
);

-- One live link a person.
create unique index calendar_feed_token_live on calendar_feed_token (person_id) where revoked_at is null;

alter table calendar_feed_token enable row level security;
alter table calendar_feed_token force row level security;

-- A token is revoked once, at the moment of the transaction, and nothing else of it changes; none is removed.
create function calendar_feed_token_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'A feed token is kept'
      using errcode = '23514', constraint = 'calendar_feed_token_guard';
  end if;
  if old.revoked_at is not null
     or new.revoked_at is null
     or new.id <> old.id
     or new.person_id <> old.person_id
     or new.token_hash <> old.token_hash
     or new.created_at <> old.created_at then
    raise exception 'A feed token is revoked once and not changed'
      using errcode = '23514', constraint = 'calendar_feed_token_guard';
  end if;
  new.revoked_at := now();
  return new;
end
$$;

create trigger calendar_feed_token_guard
  before update or delete on calendar_feed_token
  for each row execute function calendar_feed_token_guard();
create trigger calendar_feed_token_guard_truncate
  before truncate on calendar_feed_token
  for each statement execute function calendar_feed_token_guard();
alter table calendar_feed_token enable always trigger calendar_feed_token_guard;
alter table calendar_feed_token enable always trigger calendar_feed_token_guard_truncate;

-- The person, in a context made for no permission: reads their tokens, makes one, revokes one.
create policy calendar_feed_token_own_read on calendar_feed_token
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

create policy calendar_feed_token_own_insert on calendar_feed_token
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null and revoked_at is null);

create policy calendar_feed_token_own_revoke on calendar_feed_token
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null and revoked_at is null)
  with check (person_id = ctx_person() and ctx_purpose() is null and revoked_at is not null);

create policy calendar_feed_token_owner on calendar_feed_token
  for select to migrator
  using (true);

grant select (id, person_id, created_at, revoked_at) on calendar_feed_token to app_rw;
grant insert (token_hash) on calendar_feed_token to app_rw;
grant update (revoked_at) on calendar_feed_token to app_rw;

-- The language of the person a live token is of, or null for a token that is unknown or revoked: the feed's
-- route answers 404 then, whatever the reason.
create function calendar_feed_locale(token_hash bytea) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.locale
    from public.calendar_feed_token t
    join public.person p on p.id = t.person_id
   where t.token_hash = calendar_feed_locale.token_hash and t.revoked_at is null
$$;

-- The events the person of a live token may see, from 90 days back (choice 7). The token is the only key.
create function calendar_feed_events(token_hash bytea)
returns table (
  id uuid,
  kind text,
  title jsonb,
  description jsonb,
  place text,
  starts_at timestamptz,
  ends_at timestamptz,
  all_day boolean,
  time_zone text,
  cancelled boolean,
  version integer,
  created_at timestamptz,
  updated_at timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.kind, e.title, e.description, e.place, e.starts_at, e.ends_at, e.all_day, e.time_zone,
         e.cancelled, e.version, e.created_at, e.updated_at
    from public.calendar_feed_token t
    join public.event e on public.event_visible_to(e, t.person_id)
   where t.token_hash = calendar_feed_events.token_hash
     and t.revoked_at is null
     and e.ends_at >= now() - interval '90 days'
   order by e.starts_at, e.id
$$;

revoke execute on function calendar_feed_locale(bytea), calendar_feed_events(bytea) from public;
grant execute on function calendar_feed_locale(bytea), calendar_feed_events(bytea) to app_rw;
