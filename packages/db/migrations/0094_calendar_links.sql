-- The calendar that keeps itself (docs/slices/P1-24.md, section 6; docs/slices/P2-07.md, choice 7).
--
-- What was at fault, and what changes:
--
-- - A person had one live link (0038), so that a link for their phone ended the one of their computer. They have up to
--   five now, each made for a kind of calendar and stopped alone, with the day it was last read. Nothing else is
--   kept about who reads it: no hour, no address, no name of a program.
-- - The link held events alone. The season's own days (the last day to apply, the answers, the training day, the camp)
--   stood in another file that never changed once it was fetched. `season_dates_for` is the one rule of which of them
--   are a person's; their calendar in the app and their link both ask it.
-- - The link gave an event of a team with its title, its place and its words. Whoever has the address reads it, and
--   the maker of the calendar keeps a copy, so it says no more of such an event than its kind and its hour.
-- - The view of public events gave no version, so a calendar could not tell a change from a second copy.
-- - An event that changes on the day itself was told by nobody. `event_change_tell` tells it, once a change, to
--   whoever `event_visible_to` admits.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The links of a person.
-- ---------------------------------------------------------------------------------------------------------

alter table calendar_feed_token
  -- The kind of calendar it was made for: what its row in the settings is called.
  add column made_for text not null default 'other'
    constraint calendar_feed_token_made_for check (made_for in ('apple', 'google', 'outlook', 'other')),
  -- The day it was last read, in the organisation's zone. Of a stopped link, the last day before that.
  add column last_read_on date constraint calendar_feed_token_last_read check (isfinite(last_read_on));

drop index calendar_feed_token_live;
create index calendar_feed_token_live on calendar_feed_token (person_id) where revoked_at is null;

grant select (made_for, last_read_on), insert (made_for) on calendar_feed_token to app_rw;

-- At most five live links a person. The lock makes two posts of one person wait for each other.
create function calendar_feed_token_count() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('calendar-links:' || new.person_id::text, 0));
  if (select count(*) from public.calendar_feed_token t
       where t.person_id = new.person_id and t.revoked_at is null) >= 5 then
    raise exception 'A person has five calendar links at most'
      using errcode = '23514', constraint = 'calendar_feed_token_most';
  end if;
  return new;
end
$$;

revoke execute on function calendar_feed_token_count() from public;

create trigger calendar_feed_token_count
  before insert on calendar_feed_token
  for each row execute function calendar_feed_token_count();

-- 0072, with the day of the last reading: it moves alone, on a live link, under `calendar-feed`; a stop moves nothing
-- but the moment it was stopped.
create or replace function calendar_feed_token_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.retention_runs() then
    return old;
  end if;
  if tg_op <> 'UPDATE' then
    raise exception 'A feed token is kept'
      using errcode = '23514', constraint = 'calendar_feed_token_guard';
  end if;
  if old.revoked_at is not null
     or new.id <> old.id
     or new.person_id <> old.person_id
     or new.token_hash <> old.token_hash
     or new.made_for <> old.made_for
     or new.created_at <> old.created_at then
    raise exception 'A feed token is revoked once and not changed'
      using errcode = '23514', constraint = 'calendar_feed_token_guard';
  end if;
  if new.last_read_on is distinct from old.last_read_on then
    if new.revoked_at is not null or new.last_read_on is null
       or public.ctx_system() is distinct from 'calendar-feed' then
      raise exception 'The day a feed token was read is written by the feed alone'
        using errcode = '23514', constraint = 'calendar_feed_token_guard';
    end if;
    return new;
  end if;
  if new.revoked_at is null then
    raise exception 'A feed token is revoked once and not changed'
      using errcode = '23514', constraint = 'calendar_feed_token_guard';
  end if;
  new.revoked_at := now();
  return new;
end
$$;

create policy calendar_feed_token_read_mark on calendar_feed_token
  for update to migrator
  using (ctx_system() = 'calendar-feed' and revoked_at is null)
  with check (ctx_system() = 'calendar-feed' and revoked_at is null);

-- Writes the day a live link is read on, once a day. The zone is the organisation's, which the caller knows.
create function calendar_feed_mark(token_hash bytea, time_zone text) returns void
language sql volatile
security definer
set search_path = pg_catalog, public
as $$
  update public.calendar_feed_token t
     set last_read_on = (now() at time zone calendar_feed_mark.time_zone)::date
    from public.person p
   where t.token_hash = calendar_feed_mark.token_hash
     and t.revoked_at is null
     and p.id = t.person_id
     and p.suspended_at is null
     and public.ctx_system() = 'calendar-feed'
     and t.last_read_on is distinct from (now() at time zone calendar_feed_mark.time_zone)::date
$$;

revoke execute on function calendar_feed_mark(bytea, text) from public;
grant execute on function calendar_feed_mark(bytea, text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The season's own days.
-- ---------------------------------------------------------------------------------------------------------

-- What both readers of the rule give, so that neither can say more than the other.
create type season_dates as (
  season uuid,
  name jsonb,
  time_zone text,
  registration_closes_on date,
  answers_on date,
  training_day date,
  training_hour time,
  training_venue text,
  training_address text,
  starts_on date,
  ends_on date,
  evaluation_day date,
  contribution_due_on date,
  travel_due_on date,
  teams_open_at timestamptz,
  version integer,
  updated_at timestamptz,
  teams_version integer,
  teams_updated_at timestamptz
);

-- The days of each season a person has to do with, each null where the season has none or it is not theirs:
--
-- - an application begun and not sent: the last day to apply;
-- - one that was sent and still stands: the last day to apply, the answers, the training day, the camp, the look back;
-- - an accepted one: the days for the contribution and the travel details too, and the hour at which the teams open,
--   while the office shows the countdown and the teams are a secret: an hour planned before the season took "they know
--   when they are placed" stays in its row, and nobody finds out anything at it.
--
-- Nothing after a no or a withdrawal, nothing for a suspended person. The hour of the teams asks for the accepted
-- application and never for a team: whoever has none, and whoever leads one and knows already, read the same row
-- as everybody else.
create function season_dates_for(who uuid) returns setof season_dates
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id, s.name, s.time_zone, s.registration_closes_on,
         case when a.status <> 'draft' then s.answers_on end,
         case when a.status <> 'draft' then s.training_day end,
         case when a.status <> 'draft' then s.training_hour end,
         case when a.status <> 'draft' then s.training_venue end,
         case when a.status <> 'draft' then s.training_address end,
         case when a.status <> 'draft' then s.starts_on end,
         case when a.status <> 'draft' then s.ends_on end,
         case when a.status <> 'draft' then s.evaluation_day end,
         case when a.status = 'accepted' then s.contribution_due_on end,
         case when a.status = 'accepted' then s.travel_due_on end,
         o.opens_at, s.version, s.updated_at, o.version, o.set_at
    from public.application a
    join public.person p on p.id = a.person_id
    join public.season s on s.id = a.season_id
    left join public.team_opening o
      on o.season_id = s.id and o.participants = 'secret' and o.way = 'hour' and o.countdown
         and a.status = 'accepted'
   where a.person_id = season_dates_for.who
     and a.status in ('draft', 'submitted', 'in_review', 'waitlisted', 'accepted')
     and s.state <> 'draft'
     and p.suspended_at is null
   order by s.starts_on nulls last, s.id
$$;

-- For the calendar in the app: the person of a context of their own.
create function own_season_dates() returns setof season_dates
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select d.*
    from public.season_dates_for(public.ctx_person()) d
   where public.ctx_purpose() is null
$$;

-- For the link: the person of a live token, under `calendar-feed`.
create function calendar_feed_dates(token_hash bytea) returns setof season_dates
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select d.*
    from public.calendar_feed_token t
    cross join lateral public.season_dates_for(t.person_id) d
   where t.token_hash = calendar_feed_dates.token_hash
     and t.revoked_at is null
     and public.ctx_system() = 'calendar-feed'
$$;

revoke execute on function season_dates_for(uuid), own_season_dates(), calendar_feed_dates(bytea) from public;
grant execute on function own_season_dates(), calendar_feed_dates(bytea) to app_rw;

-- The days of the seasons the public site shows, for the public calendar file, which `app` writes.
create view season_dates_public with (security_barrier) as
  select s.id as season, s.name, s.time_zone, s.registration_opens_on, s.registration_closes_on, s.answers_on,
         s.training_day, s.training_hour, s.training_venue, s.training_address, s.starts_on, s.ends_on,
         s.evaluation_day, s.contribution_due_on, s.travel_due_on, s.version, s.updated_at
    from season s
   where s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks');

grant select on season_dates_public to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The events of a link, and the version of a public one.
-- ---------------------------------------------------------------------------------------------------------

-- 0072, with the audience of each event. One of a team gives its kind and its hours; its title, its words and its
-- place are null, whether or not the teams are out.
drop function calendar_feed_events(bytea);
create function calendar_feed_events(token_hash bytea)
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
     and e.ends_at >= now() - interval '90 days'
     and public.ctx_system() = 'calendar-feed'
   order by e.starts_at, e.id
$$;

revoke execute on function calendar_feed_events(bytea) from public;
grant execute on function calendar_feed_events(bytea) to app_rw;

-- 0038, with the version last.
create or replace view event_public with (security_barrier) as
  select e.id, e.season_id, s.slug as season_slug, s.name as season_name, e.kind, r.key as region,
         r.name as region_name, e.title, e.description, e.place, e.starts_at, e.ends_at, e.all_day,
         e.time_zone, e.cancelled, e.updated_at, e.version
    from event e
    left join season s on s.id = e.season_id
    left join region r on r.id = e.region_id
   where e.visibility = 'public'
     and (e.season_id is null
          or s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks'));

-- ---------------------------------------------------------------------------------------------------------
-- 4. "Tell them now".
-- ---------------------------------------------------------------------------------------------------------

alter table notification drop constraint notification_kind_check;
alter table notification add constraint notification_kind_check check (
  kind in ('announcement', 'application_status', 'team_ready', 'chat_message', 'task_assigned', 'task_due',
           'event_reminder', 'event_changed', 'survey_open', 'survey_reminder')
);
alter table notification_pref drop constraint notification_pref_kind_check;
alter table notification_pref add constraint notification_pref_kind_check check (
  kind in ('application_digest', 'contact_alert', 'campaigns', 'announcement', 'application_status', 'team_ready',
           'chat_message', 'task_assigned', 'task_due', 'event_reminder', 'event_changed', 'survey_open',
           'survey_reminder', 'trip_reminder')
);

-- The version of an event its people were last told of.
alter table event add column told_version integer check (told_version >= 1);

create policy event_change_mark on event
  for update to migrator
  using (ctx_for('events.manage'))
  with check (ctx_for('events.manage'));

-- Tells the event as it stands, once a version, to everyone who may see it, and says whether it did. It is told to the
-- people its reminder goes to (0090), but for whoever tells it. Nobody is told while nobody may see it: a season that
-- is a draft or over, a team that is not out, an evening on the big screen that still lasts; and nobody of an event
-- that has ended. Whoever tells must reach the event, as for a save.
create function event_change_tell(event uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due public.event;
begin
  select e.* into due from public.event e where e.id = event_change_tell.event for update;
  if due.id is null or not public.event_in_reach(due.season_id, due.region_id, due.visibility) then
    raise exception 'There is no such event within reach' using errcode = '42501';
  end if;
  if due.ends_at < now()
     or due.told_version is not distinct from due.version
     or exists (select from public.season s where s.id = due.season_id and s.state in ('draft', 'archived'))
     or (due.visibility = 'team'
         and (not public.team_is_out(due.team_id) or public.team_evening_lasts(due.season_id))) then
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

revoke execute on function event_change_tell(uuid) from public;
grant execute on function event_change_tell(uuid) to app_rw;
