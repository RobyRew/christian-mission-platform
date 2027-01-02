-- docs/slices/P1-22.md, question 7; docs/slices/P1-23.md, step C: the programme of a day, written once for all the
-- teams, for some of them, or taken from another day; and a day a Team Leader changes for their own team.
--
-- What was missing, and what changes here:
--
-- - An event was for the season or for one team. `event.teams` holds the teams of one that is for several, and
--   `team_id` stays the one of an event for a single team, which goes with that team.
-- - The programme of a day had no name of its own, so every hour of a camp would have been a reminder on the evening
--   before and a row of everybody's own calendar. `programme` is a kind of event: for the season or for teams, with an
--   hour, never public. It is not reminded of and stands in no calendar link: Today shows it on its day.
-- - A Team Leader wrote no event. `programme.manage` is held in the team, under `assignments_published`: the database
--   finds that the team is out for its members (docs/slices/P1-24.md, rule 3) and lets the leader write the programme
--   of that team alone. What was written for more teams than theirs stays as it is: the leader's row stands in its
--   place for their team (`replaces`), and whoever has opened that team reads the leader's.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The permission (row 2 of the matrix).
-- ---------------------------------------------------------------------------------------------------------

insert into permission (key) values ('programme.manage');
insert into role_permission (role, permission, conditions, reach) values
  ('system_admin', 'programme.manage', '{}', 'scope'),
  ('director', 'programme.manage', '{}', 'scope'),
  ('coordinator', 'programme.manage', '{}', 'scope'),
  ('editor', 'programme.manage', '{}', 'scope'),
  ('team_leader', 'programme.manage', '{assignments_published}', 'scope');

-- ---------------------------------------------------------------------------------------------------------
-- 2. The programme, and an event for several teams.
-- ---------------------------------------------------------------------------------------------------------

alter table event
  add column teams uuid[] not null default '{}',
  -- The row this one stands in the place of, for its own team.
  add column replaces uuid references event (id) on delete cascade;

alter table event drop constraint event_kind_check;
alter table event add constraint event_kind_check check (
  kind in ('meeting', 'training', 'deadline', 'other', 'programme')
);

alter table event drop constraint event_audience;
alter table event add constraint event_audience check (
  (visibility <> 'season' or season_id is not null)
  and (visibility <> 'region' or region_id is not null)
  and ((visibility = 'team') = (team_id is not null or cardinality(teams) > 0))
  and (visibility <> 'team' or season_id is not null)
  and ((visibility = 'role') = (role is not null))
);
-- One team is `team_id`; the list is of several.
alter table event add constraint event_teams check (
  cardinality(teams) = 0
  or (team_id is null and cardinality(teams) between 2 and 100 and array_position(teams, null) is null)
);
alter table event add constraint event_programme check (
  kind <> 'programme' or (season_id is not null and visibility in ('season', 'team') and not all_day)
);
alter table event add constraint event_replaces check (
  replaces is null or (kind = 'programme' and team_id is not null)
);
create unique index event_replaces_once on event (replaces, team_id) where replaces is not null;

grant select (teams, replaces) on event to app_rw;
grant insert (teams, replaces) on event to app_rw;
grant update (teams) on event to app_rw;

-- Whether the row `entry` is a programme written for more teams than `team`, and for it too: what a leader's row may
-- stand in the place of.
create function event_shared_with(entry uuid, team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.event w
     where w.id = event_shared_with.entry
       and w.kind = 'programme'
       and w.season_id = public.team_season(event_shared_with.team)
       and (w.visibility = 'season' or event_shared_with.team = any (w.teams))
  )
$$;

revoke execute on function event_shared_with(uuid, uuid) from public;
grant execute on function event_shared_with(uuid, uuid) to app_rw;

-- 0038, with the teams: they are of the season of the event, each once; and a row that stands in the place of another
-- stands in the place of one its team reads.
create or replace function event_guard() returns trigger
language plpgsql
as $$
begin
  if not exists (select from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'The time zone of an event is not one the database knows'
      using errcode = '23514', constraint = 'event_time_zone';
  end if;
  if cardinality(new.teams) > 0
     and (tg_op = 'INSERT' or new.teams is distinct from old.teams
          or new.season_id is distinct from old.season_id) then
    new.teams := array(select distinct named.team from unnest(new.teams) as named (team) order by 1);
    if exists (
      select from unnest(new.teams) as named (team)
       where public.team_season(named.team) is distinct from new.season_id
    ) then
      raise exception 'An event is for teams of its own season'
        using errcode = '23514', constraint = 'event_teams';
    end if;
  end if;
  if new.replaces is not null
     and (tg_op = 'INSERT' or new.replaces is distinct from old.replaces
          or new.team_id is distinct from old.team_id)
     and not public.event_shared_with(new.replaces, new.team_id) then
    raise exception 'A row stands in the place of a programme its team reads'
      using errcode = '23514', constraint = 'event_replaces';
  end if;
  return new;
end
$$;

-- An event of one team goes with the team, by its foreign key. One for several loses the team that goes: it stays for
-- the others, as an event of one team when one alone is left, and goes with the last.
create function event_team_gone() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held record;
  stay uuid[];
begin
  for held in select e.id, e.teams from public.event e where old.id = any (e.teams) loop
    stay := array(select t.id from public.team t where t.id = any (held.teams) and t.id <> old.id order by 1);
    if cardinality(stay) = 0 then
      delete from public.event where id = held.id;
    else
      update public.event
         set teams = case when cardinality(stay) > 1 then stay else '{}' end,
             team_id = case when cardinality(stay) = 1 then stay[1] end
       where id = held.id;
    end if;
  end loop;
  return null;
end
$$;

revoke execute on function event_team_gone() from public;

create policy event_teams_mark on event
  for update to migrator using (cardinality(teams) > 0) with check (true);
create policy event_teams_end on event
  for delete to migrator using (cardinality(teams) > 0);

create trigger event_team_gone
  after delete on team
  for each row execute function event_team_gone();

-- ---------------------------------------------------------------------------------------------------------
-- 3. The day of a leader's own team.
-- ---------------------------------------------------------------------------------------------------------

-- The teams whose day the context changes: those within its reach, for a Team Leader their own, once each is out for its
-- members, in a season that is running.
create function programme_teams() returns uuid[]
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(t.id order by t.id), '{}')
    from public.team t
    join public.season s on s.id = t.season_id
   where public.ctx_for('programme.manage', '{assignments_published}')
     and (public.ctx_has('programme.manage', '{assignments_published}')
          or t.season_id = any (public.ctx_seasons('{assignments_published}'))
          or t.id = any (public.ctx_teams('{assignments_published}')))
     and public.team_is_out(t.id)
     and s.state not in ('draft', 'archived')
$$;

-- Whether a programme row is of the day of one of those teams.
create function programme_reads(season uuid, team uuid, teams uuid[]) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from unnest(public.programme_teams()) as own (team)
     where own.team = programme_reads.team
        or own.team = any (programme_reads.teams)
        or (programme_reads.team is null and cardinality(programme_reads.teams) = 0
            and public.team_season(own.team) = programme_reads.season)
  )
$$;

revoke execute on function programme_teams(), programme_reads(uuid, uuid, uuid[]) from public;
grant execute on function programme_teams(), programme_reads(uuid, uuid, uuid[]) to app_rw;

-- The teams of that kind by name, with the season and the zone their days are in: what the page of a leader's day asks.
create function programme_choices()
returns table (team uuid, name text, season uuid, season_name jsonb, time_zone text, starts_on date, ends_on date)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.name, s.id, s.name, s.time_zone, s.starts_on, s.ends_on
    from public.team t
    join public.season s on s.id = t.season_id
   where t.id = any (public.programme_teams())
   order by s.starts_on nulls last, t.name, t.id
$$;

revoke execute on function programme_choices() from public;
grant execute on function programme_choices() to app_rw;

create policy event_day_read on event
  for select to app_rw
  using (ctx_for('programme.manage', '{assignments_published}') and kind = 'programme'
         and programme_reads(season_id, team_id, teams));
create policy event_day_add on event
  for insert to app_rw
  with check (ctx_for('programme.manage', '{assignments_published}') and kind = 'programme'
              and team_id = any (programme_teams()));
create policy event_day_change on event
  for update to app_rw
  using (ctx_for('programme.manage', '{assignments_published}') and kind = 'programme'
         and team_id = any (programme_teams()))
  with check (ctx_for('programme.manage', '{assignments_published}') and kind = 'programme'
              and team_id = any (programme_teams()));
create policy event_day_remove on event
  for delete to app_rw
  using (ctx_for('programme.manage', '{assignments_published}') and kind = 'programme'
         and team_id = any (programme_teams()));

-- ---------------------------------------------------------------------------------------------------------
-- 4. Who sees it.
-- ---------------------------------------------------------------------------------------------------------

-- Whether one of the teams of an event is out for its members.
create function event_team_out(team uuid, teams uuid[]) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from unnest(event_team_out.teams || event_team_out.team) as named (team)
     where named.team is not null and public.team_is_out(named.team)
  )
$$;

-- Whether a team of the person that is out and open to them has a row of its own in the place of `entry`.
create function event_replaced_for(entry uuid, who uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.event r
     where r.replaces = event_replaced_for.entry
       and public.team_open_to(event_replaced_for.who, r.team_id)
       and public.team_is_out(r.team_id)
  )
$$;

revoke execute on function event_team_out(uuid, uuid[]), event_replaced_for(uuid, uuid) from public;

-- 0089, with the several teams, and without the programme a team of the person has a row of its own for.
create or replace function event_visible_to(e event, who uuid) returns boolean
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
    when e.kind = 'programme' and e.replaces is null and public.event_replaced_for(e.id, who) then false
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
        select from unnest(e.teams || e.team_id) as named (team)
         where named.team is not null
           and public.team_open_to(who, named.team)
           and public.team_is_out(named.team)
      )
    when e.visibility = 'role' then public.event_role_holder(who, e.role, e.season_id)
    else false
  end
$$;

-- 0038; a programme that is cancelled for everybody is cancelled for the team that has a row of its own, too.
create or replace function own_events(from_at timestamptz, to_at timestamptz)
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
         e.starts_at, e.ends_at, e.all_day, e.time_zone,
         e.cancelled or coalesce((select w.cancelled from public.event w where w.id = e.replaces), false)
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

-- 0094, without the programme.
create or replace function calendar_feed_events(token_hash bytea)
returns table (
  id uuid,
  kind text,
  visibility text,
  title jsonb,
  description jsonb,
  place text,
  starts_at timestamptz,
  ends_at timestamptz,
  all_day boolean,
  time_zone text,
  cancelled boolean,
  version integer,
  updated_at timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.kind, e.visibility,
         case when e.visibility <> 'team' then e.title end,
         case when e.visibility <> 'team' then e.description end,
         case when e.visibility <> 'team' then e.place end,
         e.starts_at, e.ends_at, e.all_day, e.time_zone, e.cancelled, e.version, e.updated_at
    from public.calendar_feed_token t
    join public.person p on p.id = t.person_id and p.suspended_at is null
    join public.event e on public.event_visible_to(e, t.person_id)
   where t.token_hash = calendar_feed_events.token_hash
     and t.revoked_at is null
     and e.kind <> 'programme'
     and e.ends_at >= now() - interval '90 days'
     and public.ctx_system() = 'calendar-feed'
   order by e.starts_at, e.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Who is told.
-- ---------------------------------------------------------------------------------------------------------

-- 0090: an event for several teams is reminded of once one of them is out, and the people of another are told when
-- theirs opens (`team_waiting_tell`); the programme is reminded of by nobody.
create or replace function event_reminder_notices() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  told integer := 0;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Events are reminded by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select e.id, e.starts_at
      from public.event e
      left join public.season s on s.id = e.season_id
     where not e.cancelled
       and e.kind <> 'programme'
       and e.starts_at > now()
       and e.reminded_for is distinct from e.starts_at
       and now() >= ((((e.starts_at at time zone e.time_zone)::date - 1) + time '08:00')
                     at time zone e.time_zone)
       and (s.id is null or s.state not in ('draft', 'archived'))
       and (e.visibility <> 'team'
            or (public.event_team_out(e.team_id, e.teams) and not public.team_evening_lasts(e.season_id)))
     order by e.starts_at, e.id
     limit 100
       for update of e skip locked
  loop
    perform public.notification_add(p.person_id, 'event_reminder', e.season_id, e.id, null)
       from public.event e
       cross join lateral (
         select distinct a.person_id
           from public.role_assignment a
          where public.event_assignment_live(a)
       ) p
      where e.id = due.id
        and exists (
          select from public.person w where w.id = p.person_id and w.suspended_at is null
        )
        and public.event_portal_reader(p.person_id, e.season_id)
        and public.event_visible_to(e, p.person_id);
    update public.event e set reminded_for = due.starts_at where e.id = due.id;
    told := told + 1;
  end loop;
  return told;
end
$$;

-- 0090, with the events for several teams.
create or replace function team_waiting_tell(member uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  mine public.team_member;
  tasks uuid[];
  surveys uuid[];
begin
  select m.* into mine from public.team_member m where m.id = team_waiting_tell.member;
  if not found or not public.team_tells(mine.person_id, mine.team_id)
     or not exists (select from public.person w where w.id = mine.person_id and w.suspended_at is null)
     or exists (select from public.season s where s.id = mine.season_id and s.state = 'archived') then
    return false;
  end if;

  with told as (
    update public.task_assignee a
       set waits = false,
           -- One that is due already is told once, not again by the reminders of the same day.
           due_told_on = case when t.due_on <= current_date + 1 then t.due_on else a.due_told_on end
      from public.task t
     where t.id = a.task_id and a.person_id = mine.person_id and a.team_id = mine.team_id and a.waits
    returning t.id, t.state
  )
  select array_agg(told.id) filter (where told.state <> 'done') into tasks from told;
  if cardinality(tasks) > 0 then
    perform public.notification_add(mine.person_id, 'task_assigned', mine.season_id,
                                     case when cardinality(tasks) = 1 then tasks[1] end, null);
  end if;

  with told as (
    update public.survey_assignment a
       set waits = false
      from public.survey v
     where v.id = a.survey_id and a.person_id = mine.person_id and a.season_id = mine.season_id and a.waits
       and not public.team_audience_waits(v.audience, a.person_id, true)
    returning v.id, v.state
  )
  select array_agg(told.id) filter (where told.state = 'open') into surveys from told;
  if cardinality(surveys) > 0 then
    perform public.notification_add(mine.person_id, 'survey_open', mine.season_id,
                                     case when cardinality(surveys) = 1 then surveys[1] end, null);
  end if;

  perform public.notification_add(mine.person_id, 'event_reminder', e.season_id, e.id, null)
     from public.event e
    where (e.team_id = mine.team_id or mine.team_id = any (e.teams))
      and e.visibility = 'team'
      and e.starts_at > now()
      and e.reminded_for = e.starts_at
      and not e.cancelled
      and public.event_visible_to(e, mine.person_id)
      and not exists (
        select from public.notification n
         where n.person_id = mine.person_id and n.kind = 'event_reminder' and n.subject_id = e.id
      );
  return cardinality(tasks) > 0 or cardinality(surveys) > 0;
end
$$;

alter policy event_change_mark on event
  using (ctx_for('events.manage') or ctx_for('programme.manage', '{assignments_published}'))
  with check (ctx_for('events.manage') or ctx_for('programme.manage', '{assignments_published}'));

-- 0094, with the several teams, and for a leader who changed the day of their own team.
create or replace function event_change_tell(event uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due public.event;
begin
  select e.* into due from public.event e where e.id = event_change_tell.event for update;
  if due.id is null
     or not (public.event_in_reach(due.season_id, due.region_id, due.visibility)
             or (due.kind = 'programme' and coalesce(due.team_id = any (public.programme_teams()), false))) then
    raise exception 'There is no such event within reach' using errcode = '42501';
  end if;
  if due.ends_at < now()
     or due.told_version is not distinct from due.version
     or exists (select from public.season s where s.id = due.season_id and s.state in ('draft', 'archived'))
     or (due.visibility = 'team'
         and (not public.event_team_out(due.team_id, due.teams)
              or public.team_evening_lasts(due.season_id))) then
    return false;
  end if;
  update public.event e set told_version = due.version where e.id = due.id;
  perform public.notification_add(p.person_id, 'event_changed', due.season_id, due.id, null)
     from (
       select distinct a.person_id
         from public.role_assignment a
        where public.event_assignment_live(a)
     ) p
    where p.person_id is distinct from public.ctx_person()
      and exists (
        select from public.person w where w.id = p.person_id and w.suspended_at is null
      )
      and public.event_portal_reader(p.person_id, due.season_id)
      and public.event_visible_to(due, p.person_id);
  return true;
end
$$;
