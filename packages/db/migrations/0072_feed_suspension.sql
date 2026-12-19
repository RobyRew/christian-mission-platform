-- The hardening review H5 (docs/hardening.md, "Hardening review H5"): the calendar feed of 0038, a suspended
-- person, and the erasures against the guards; findings P2-07.1, P2-07.2, P2-07.3 and P4-07.1.
--
-- What was at fault, and what changes:
--
-- - P2-07.1: `calendar_feed_locale` and `calendar_feed_events` (0038) asked only that the token was not
--   revoked. A suspension (0032) leaves no person for the account and the portal's calendar shows nothing,
--   but the secret feed still answered every event the person's live roles reach. Both now answer nothing
--   while the token's person is suspended, so the feed's route answers as for an unknown link; lifting the
--   suspension gives the feed back.
-- - P2-07.3: the two functions read `calendar_feed_token`, `event` and `person` with no context, and the
--   route called them straight on the pool. They now answer only under the named system context
--   `calendar-feed` (packages/db/src/context.ts), which the feed's loader sets, as the unsubscribe page reads
--   under `mail-unsubscribe`.
-- - P2-07.2: `calendar_feed_token_guard` (0038) refused every delete, the owner's included (`enable
--   always`), so the policy `calendar_feed_token_lifecycle_remove` (0055) never took effect, and
--   `erasure_carry_out` (0065) ended with 23514 for any person who had ever made a feed link: the run is one
--   statement, so every other erasure due in it was rolled back too. The guard now lets a delete through when
--   `retention_runs()` (0071) says so, and only then; a truncate and every other delete are still refused.
-- - P4-07.1: `event_reminder_notices` (0058) told every person whose live roles reach the event, a suspended
--   person among them. It now tells no suspended person, as `delegation_notices_due` (0058) and
--   `role_activation_notices_due` (0059) already leave them out. Of the other functions of 0058 and 0059 that
--   choose who is told, `survey_open_notify` and `survey_reminder_notify` (0058) told a suspended person too,
--   and take the same condition.
--
-- Each function below is the one of its last migration (0038 or 0058), every clause kept, with only the
-- change named above.

-- ---------------------------------------------------------------------------------------------------------
-- P2-07.1 and P2-07.3. 0038. The feed answers nothing for a suspended person, and only under
-- `calendar-feed`.
-- ---------------------------------------------------------------------------------------------------------

-- The language of the person a live token is of, or null for a token that is unknown or revoked, for a
-- suspended person, and outside the context `calendar-feed`: the feed's route answers 404 then, whatever the
-- reason.
create or replace function calendar_feed_locale(token_hash bytea) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.locale
    from public.calendar_feed_token t
    join public.person p on p.id = t.person_id
   where t.token_hash = calendar_feed_locale.token_hash and t.revoked_at is null
     and p.suspended_at is null
     and public.ctx_system() = 'calendar-feed'
$$;

-- The events the person of a live token may see, from 90 days back (choice 7). The token is the only key;
-- nothing for a suspended person, and nothing outside the context `calendar-feed`.
create or replace function calendar_feed_events(token_hash bytea)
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
    join public.person p on p.id = t.person_id and p.suspended_at is null
    join public.event e on public.event_visible_to(e, t.person_id)
   where t.token_hash = calendar_feed_events.token_hash
     and t.revoked_at is null
     and e.ends_at >= now() - interval '90 days'
     and public.ctx_system() = 'calendar-feed'
   order by e.starts_at, e.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-07.2. 0038. A token is removed by the erasure under `retention_runs()`, and by nothing else.
-- ---------------------------------------------------------------------------------------------------------

-- A token is revoked once, at the moment of the transaction, and nothing else of it changes; none is removed
-- but by a statement `retention_runs()` admits (the erasure of its person).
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

-- ---------------------------------------------------------------------------------------------------------
-- P4-07.1. 0058. A suspended person is told nothing.
-- ---------------------------------------------------------------------------------------------------------

-- The job `event-reminders` (system context `reminders`): each event that is not cancelled, of a season that
-- is neither a draft nor archived, from 08:00 in its zone on the day before its first day until it starts,
-- not yet told for this start, tells everyone whose portal calendar shows it and who is not suspended, and
-- gives how many events were told.
create or replace function event_reminder_notices() returns integer
language plpgsql
volatile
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
       and e.starts_at > now()
       and e.reminded_for is distinct from e.starts_at
       and now() >= ((((e.starts_at at time zone e.time_zone)::date - 1) + time '08:00')
                     at time zone e.time_zone)
       and (s.id is null or s.state not in ('draft', 'archived'))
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

-- A survey's opening tells its person, unless they are suspended; outside every context nothing is told, and
-- nobody is told of their own act.
create or replace function survey_open_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.person_id is distinct from public.ctx_person()
     and exists (
       select from public.person w where w.id = new.person_id and w.suspended_at is null
     ) then
    perform public.notification_add(new.person_id, 'survey_open', new.season_id, new.survey_id, null);
  end if;
  return null;
end
$$;

-- A survey's reminder tells those of its people who have not sent and are not suspended.
create or replace function survey_reminder_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.reminders > old.reminders then
    perform public.notification_add(a.person_id, 'survey_reminder', new.season_id, new.id, null)
       from public.survey_assignment a
      where a.survey_id = new.id
        and a.person_id is distinct from public.ctx_person()
        and exists (
          select from public.person w where w.id = a.person_id and w.suspended_at is null
        )
        and not exists (
          select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
        );
  end if;
  return null;
end
$$;
