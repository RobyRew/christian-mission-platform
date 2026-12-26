-- docs/slices/P1-22.md, section 6, items 4 and 12: who fetches a person who arrives, and how many of a season's
-- applications come for the first time.
--
-- What the database holds here, whoever wrote the statements: who fetches a person stands on their travel details
-- (0035), as a person of the office or of a team, or as a name in words, never as both; it is set in a context made
-- for `applications.read` alone, the one the office's travel stands under (docs/slices/P2-04.md, choice 2), for an
-- application the context reaches, against the version that was read; who set it and when are the database's. The
-- travel itself stays the person's: nothing below lets staff change a word of it. The columns are read through the
-- functions below: the person who arrives gets a name and nothing else, no id and no word of a team
-- (docs/slices/P1-24.md, 2.2). The figures are counts, guarded as the ones of 0044 are.
--
-- The columns stand on `travel_details` rather than in a table of their own: the export of a person, the erasure and
-- the removal of a season take the rows of `travel_details` whole.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Who fetches a person. Class C2, as the travel it stands on.
-- ---------------------------------------------------------------------------------------------------------

alter table travel_details
  -- A person of the office or of a team of the season; null for nobody or for a name in words.
  add column fetcher_id uuid references person (id) on delete set null,
  -- Somebody the platform does not know: a driver of the host's, a church's van.
  add column fetcher_name text check (
    char_length(fetcher_name) between 1 and 120 and fetcher_name !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  add column fetch_set_by uuid references person (id) on delete set null,
  add column fetch_set_at timestamptz,
  -- Counted by the guard at each change, of the driver or of the person's own part: what a change is made against.
  add column fetch_version integer not null default 0 check (fetch_version >= 0),
  add constraint travel_details_fetcher_one check (fetcher_id is null or fetcher_name is null);

create index travel_details_fetcher on travel_details (fetcher_id) where fetcher_id is not null;
create index travel_details_fetch_set_by on travel_details (fetch_set_by) where fetch_set_by is not null;

-- The columns of 0035 stay as open as they were; the ones above are read through the functions alone.
revoke select on travel_details from app_rw;
grant select (application_id, season_id, person_id, arrival_on, arrival_time, arrival_place, departure_on,
              departure_time, departure_place, transport, meeting, details, special, version, created_at,
              updated_at)
  on travel_details to app_rw;

-- The guard of 0035, which held every update to the season's state and to the application's: that is so for the
-- person's own part. Who fetches them changes until the season is archived, for somebody lands on the first day of
-- the mission too, and is cleared at any time, for a person who fetched is erased whenever they ask.
create or replace function travel_details_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent record;
  own boolean := true;
  fetched boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.season_id is distinct from old.season_id
       or new.person_id is distinct from old.person_id
       or new.created_at is distinct from old.created_at then
      raise exception 'What travel details belong to does not change'
        using errcode = '23514', constraint = 'travel_details_guard';
    end if;
    own := (new.arrival_on, new.arrival_time, new.arrival_place, new.departure_on, new.departure_time,
            new.departure_place, new.transport, new.meeting, new.details, new.special, new.version)
           is distinct from
           (old.arrival_on, old.arrival_time, old.arrival_place, old.departure_on, old.departure_time,
            old.departure_place, old.transport, old.meeting, old.details, old.special, old.version);
    -- `arrival_fetch_set` counts the version up each time, so naming the same driver again is a change too: it says
    -- that they know of what the person changed since.
    fetched := (new.fetcher_id, new.fetcher_name, new.fetch_version)
               is distinct from (old.fetcher_id, old.fetcher_name, old.fetch_version);
  end if;

  select a.season_id, a.person_id, a.status, s.state into parent
    from public.application a
    join public.season s on s.id = a.season_id
   where a.id = new.application_id;
  if not found then
    raise exception 'No such application' using errcode = '23503', constraint = 'travel_details_application';
  end if;

  if own then
    if parent.status <> 'accepted' then
      raise exception 'Only an accepted application has travel details'
        using errcode = '23514', constraint = 'travel_details_accepted';
    end if;
    if parent.state in ('in_mission', 'thanks', 'archived') then
      raise exception 'Travel details do not change once the season is in mission'
        using errcode = '23514', constraint = 'travel_details_closed';
    end if;
  end if;
  if fetched then
    if new.fetcher_id is null and new.fetcher_name is null then
      new.fetch_set_by := null;
      new.fetch_set_at := null;
    else
      if parent.status <> 'accepted' then
        raise exception 'Only an accepted application is fetched'
          using errcode = '23514', constraint = 'travel_details_accepted';
      end if;
      if parent.state = 'archived' then
        raise exception 'Who fetches a person does not change once the season is archived'
          using errcode = '23514', constraint = 'travel_details_fetch_archived';
      end if;
      new.fetch_set_by := public.ctx_person();
      new.fetch_set_at := now();
    end if;
  end if;
  -- The person's own change counts as well: a driver chosen for the hour that stood before it is not set for the new
  -- one unseen.
  if tg_op = 'UPDATE' and (own or fetched) then
    new.fetch_version := old.fetch_version + 1;
  end if;

  new.season_id := parent.season_id;
  new.person_id := parent.person_id;
  -- The moment is the person's last change: a change after `fetch_set_at` is one whoever fetches has not seen.
  if tg_op = 'UPDATE' and own then
    new.updated_at := now();
  end if;
  return new;
end
$$;

-- The owner's functions below read and write it where the context opens the application for the office, and read it
-- in the person's own; the erasure clears who fetched. Row security holds for the owner too (P-134).
create policy travel_details_fetch_read on travel_details
  for select to migrator
  using (
    application_opens(application_id, 'applications.read')
    or (person_id = ctx_person() and ctx_purpose() is null)
  );
create policy travel_details_fetch_set on travel_details
  for update to migrator
  using (ctx_for('applications.read') and application_opens(application_id, 'applications.read'))
  with check (ctx_for('applications.read') and application_opens(application_id, 'applications.read'));
create policy travel_details_fetch_forget on travel_details
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

-- Who may fetch a person of the season: whoever holds a role of the office now, in the organisation, the season or
-- a region, and the accepted people of the season who are in a team and of age on its first day, by their
-- application; nobody suspended. For the functions below alone: it asks nothing of the context.
create function arrival_drivers(season uuid)
returns table (person uuid, office boolean, application uuid)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with office as (
    select distinct a.person_id
      from public.role_assignment a
      join public.role r on r.key = a.role
     where r.staff
       and a.active
       and a.revoked_at is null
       and a.permission is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
       and (a.scope_type in ('org', 'region')
            or (a.scope_type = 'season' and a.season_id = arrival_drivers.season))
  ), placed as (
    select a.person_id, a.id
      from public.team_member m
      join public.application a on a.season_id = m.season_id and a.person_id = m.person_id
     where m.season_id = arrival_drivers.season
       and a.status = 'accepted'
       and not a.minor
  )
  select p.id, o.person_id is not null, t.id
    from public.person p
    left join office o on o.person_id = p.id
    left join placed t on t.person_id = p.id
   where (o.person_id is not null or t.person_id is not null)
     and p.suspended_at is null
     and p.merged_into is null
$$;

-- The ones of them the context may ask: the office, and of the teams the people of the applications it reaches.
-- Names, and whether they are of the office: which team, and who leads one, is not said.
create function arrival_fetch_candidates(season uuid)
returns table (person uuid, given_name text, family_name text, office boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select d.person,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         d.office
    from public.arrival_drivers(arrival_fetch_candidates.season) d
    join public.person p on p.id = d.person
    left join public.application a
      on a.id = d.application and public.application_in_reach('applications.read', a.season_id, a.region_id)
   where (d.office or a.id is not null)
     and (public.ctx_has('applications.read')
          or (public.ctx_for('applications.read')
              and (arrival_fetch_candidates.season = any (public.ctx_seasons())
                   or cardinality(public.ctx_regions()) > 0)))
$$;

-- Who fetches each person of a season the context reaches, with the version a change is made against; a row whose
-- names and words are null is of somebody nobody fetches. Somebody who withdrew, was suspended, or left the team or
-- the office since is nobody: the person waits for another, and stands among those without a driver.
create function arrival_fetchers(season uuid)
returns table (application uuid, person uuid, given_name text, family_name text, words text,
               set_at timestamptz, version integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.application_id, p.id, p.given_name, p.family_name, t.fetcher_name, t.fetch_set_at,
         t.fetch_version
    from public.travel_details t
    join public.application a on a.id = t.application_id
    left join public.arrival_drivers(arrival_fetchers.season) d on d.person = t.fetcher_id
    left join public.person p on p.id = d.person
   where t.season_id = arrival_fetchers.season
     and public.application_in_reach('applications.read', a.season_id, a.region_id)
$$;

-- The name of whoever fetches the person of the context, by their application: the name alone. While the teams are a
-- secret somebody who is of a team and not of the office has no name here, whichever team it is: a leader mostly fetches
-- their own, and the name would have said it (docs/slices/P1-24.md, 2.3). That somebody comes is said all the same.
create function own_arrival_fetchers()
returns table (application uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.application_id,
         case when t.fetcher_name is not null then t.fetcher_name
              when d.office or exists (
                select from public.team_member m
                 where m.season_id = t.season_id and m.person_id = t.fetcher_id and public.team_is_out(m.team_id)
              ) then p.given_name || ' ' || p.family_name
         end
    from public.travel_details t
    left join public.person p on p.id = t.fetcher_id
    left join lateral (
      select v.office from public.arrival_drivers(t.season_id) v where v.person = t.fetcher_id
    ) d on true
   where t.person_id = public.ctx_person()
     and public.ctx_purpose() is null
     and (t.fetcher_name is not null or d.office is not null)
$$;

-- Sets who fetches the person of an application: one of the candidates, a name in words, or nobody. Against the
-- version that was read, which it gives back as it stands after. Whoever fetches them now may be named again by
-- somebody who does not reach the driver's own application.
create function arrival_fetch_set(application uuid, read_version integer, fetcher uuid, words text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  arrival record;
  written integer;
begin
  select t.season_id, t.person_id, t.fetcher_id, t.fetch_version into arrival
    from public.travel_details t
   where t.application_id = arrival_fetch_set.application
     and public.ctx_for('applications.read')
     and public.application_opens(t.application_id, 'applications.read')
     for update;
  if not found then
    raise exception 'No such arrival' using errcode = '23503', constraint = 'travel_details_application';
  end if;
  if arrival.fetch_version is distinct from arrival_fetch_set.read_version then
    raise exception 'Who fetches the person was changed since it was read'
      using errcode = '23514', constraint = 'travel_details_fetch_stale';
  end if;
  if arrival_fetch_set.fetcher is not null and (
       arrival_fetch_set.fetcher = arrival.person_id
       or not exists (
         select from public.arrival_fetch_candidates(arrival.season_id) c
          where c.person = arrival_fetch_set.fetcher
         union all
         select from public.arrival_drivers(arrival.season_id) d
          where d.person = arrival_fetch_set.fetcher and d.person = arrival.fetcher_id
       )
     ) then
    raise exception 'Only somebody of the office or of a team fetches a person'
      using errcode = '23514', constraint = 'travel_details_fetch_who';
  end if;
  update public.travel_details t
     set fetcher_id = arrival_fetch_set.fetcher, fetcher_name = arrival_fetch_set.words,
         fetch_version = t.fetch_version + 1
   where t.application_id = arrival_fetch_set.application
  returning t.fetch_version into written;
  return written;
end
$$;

revoke execute on function
  arrival_drivers(uuid),
  arrival_fetch_candidates(uuid),
  arrival_fetchers(uuid),
  own_arrival_fetchers(),
  arrival_fetch_set(uuid, integer, uuid, text)
from public;
grant execute on function
  arrival_fetch_candidates(uuid),
  arrival_fetchers(uuid),
  own_arrival_fetchers(),
  arrival_fetch_set(uuid, integer, uuid, text)
to app_rw;

-- An erased person fetches nobody: their record stays under another name, so the reference is cleared by hand, and
-- the one to them as whoever set it. On the erasure's own row, which 0081 marks done in the same transaction.
create function travel_fetch_forget() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  people uuid[] := public.lifecycle_own_people(new.person_id);
begin
  update public.travel_details t set fetcher_id = null where t.fetcher_id = any (people);
  update public.travel_details t set fetch_set_by = null where t.fetch_set_by = any (people);
  return null;
end
$$;

revoke execute on function travel_fetch_forget() from public;

create trigger travel_fetch_forget
  after update of state on erasure
  for each row when (new.state = 'done' and old.state is distinct from new.state)
  execute function travel_fetch_forget();
alter table erasure enable always trigger travel_fetch_forget;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Figures: who comes for the first time, and a season on the same day as another.
-- ---------------------------------------------------------------------------------------------------------

-- The sent applications of a season by whether the person was with us before, as the application holds it (0021):
-- the ones the context counts.
create function application_returning(season uuid)
returns table (returnee boolean, total integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.returnee, count(*)::integer
    from public.application a
   where a.submitted_at is not null
     and a.season_id = application_returning.season
     and public.report_reach(a.season_id, a.region_id)
   group by a.returnee
$$;

-- How many applications of a season were sent by the end of a number of days after its registration opened, as
-- `season_curve` counts the opening (0044); of a season with neither that day nor a first day, none.
create function application_sent_within(season uuid, days integer) returns integer
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select count(*)::integer
    from public.application a
    join public.season s on s.id = a.season_id
   where a.submitted_at is not null
     and a.season_id = application_sent_within.season
     and (a.submitted_at at time zone 'UTC')::date
         <= coalesce(s.registration_opens_on, s.starts_on - 182) + application_sent_within.days
     and public.report_reach(a.season_id, a.region_id)
$$;

revoke execute on function application_returning(uuid), application_sent_within(uuid, integer) from public;
grant execute on function application_returning(uuid), application_sent_within(uuid, integer) to app_rw;
