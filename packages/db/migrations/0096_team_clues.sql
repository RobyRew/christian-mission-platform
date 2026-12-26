-- What the last look for traces of the secret teams asked of the database (docs/slices/P1-24.md, 2.3 and section 4):
-- the reminder of a team nobody opened, the name of who fetches a person, the push of an application the office opened,
-- and the village beside a person on the public site.

-- ---------------------------------------------------------------------------------------------------------
-- The reminder
-- ---------------------------------------------------------------------------------------------------------

-- The reminder of 0086 names one thing more: a team that is open and that its person has not opened
-- (docs/slices/P1-24.md, section 4, "Remind"). The email says that there is a team to open, and never which.
--
-- Two questions stand before it. Whoever sends reminders reads what is missing by name:
--
-- - The team is out for everybody. A leader who may open theirs before the others would otherwise be the one person of
--   the list whose team is missing, and so be known to lead (rule 3 of P1-24, 2.3).
-- - They hold `teams.manage` for the season: who has not opened theirs is named to nobody else (section 4). A Regional
--   Coordinator sends reminders as well, and theirs speak of the other things.
--
-- The same holds afterwards: what a reminder named is read on a person's record (`reminder_last`), and one of the team
-- alone would say by its day that they had not opened it. Whoever does not manage the teams is given neither.
--
-- `reminder_state` and `reminder_last` are written again whole, from 0086, with the one case more. Their rights stay as
-- they are: `create or replace` keeps them.

-- Whether the acting person manages the teams of `season` by a live assignment, whatever permission the context was made
-- for: as `reminder_tells_contribution` (0086) asks it for what is owed.
create function reminder_tells_team(season uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
      join public.role_permission p on p.role = s.role
     where s.person_id = public.ctx_person()
       and p.permission = 'teams.manage'
       and (s.permission is null or s.permission = p.permission)
       and p.conditions = '{}'
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and (s.scope_type = 'org' or (s.scope_type = 'season' and s.season_id = reminder_tells_team.season))
  )
$$;

revoke execute on function reminder_tells_team(uuid) from public;

alter table reminder drop constraint reminder_things;
alter table reminder add constraint reminder_things check (
  cardinality(things) between 1 and 5
  and things <@ array['contribution', 'travel', 'rules', 'guardian', 'team']
);

create or replace function reminder_state(of_application uuid)
returns table (
  application uuid,
  season uuid,
  person uuid,
  given_name text,
  family_name text,
  locale text,
  email text,
  season_name jsonb,
  slug text,
  today date,
  recipient text,
  things text[],
  left_out text,
  reminded_at timestamptz,
  amount_minor bigint,
  currency text,
  contribution_due date,
  travel_due date
)
language sql stable
set search_path = pg_catalog, public
as $$
  select a.id, a.season_id, a.person_id,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         p.locale, c.email, s.name, s.slug, own.today, own.recipient, missing.things,
         case
           when s.state = 'archived' then 'archived'
           when cardinality(missing.things) = 0 then 'nothing'
           when p.suspended_at is not null then 'suspended'
           when own.recipient = 'guardian' and asked.declined then 'declined'
           when sent.at is not null then 'today'
           when a.status = 'accepted' and exists (
             select from public.application_undo u
              where u.application_id = a.id
                and clock_timestamp() < u.decided_at + public.undo_time() + interval '5 seconds'
           ) then 'accepted_now'
           when own.recipient = 'guardian' and (asked.recent >= 3 or asked.total >= 10) then 'limit'
           when own.recipient = 'person' and exists (
             select from public.notification_pref n
              where n.person_id = p.id and n.kind = 'trip_reminder' and not n.enabled
           ) then 'muted'
           when own.recipient = 'person' and c.email is null then 'address'
         end,
         sent.at,
         case when 'contribution' = any (missing.things) then owed.amount_minor end,
         case when 'contribution' = any (missing.things) then owed.currency end,
         -- The season's days by their names: their columns are another migration's, and a season without them promises
         -- none. A day that has gone by is left out, as in the message of the acceptance.
         case when 'contribution' = any (missing.things) and to_jsonb(s) ->> 'contribution_due_on' >= own.today::text
           then (to_jsonb(s) ->> 'contribution_due_on')::date end,
         case when 'travel' = any (missing.things) and to_jsonb(s) ->> 'travel_due_on' >= own.today::text
           then (to_jsonb(s) ->> 'travel_due_on')::date end
    from public.application a
    join public.person p on p.id = a.person_id
    join public.season s on s.id = a.season_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
    left join public.contribution g on g.application_id = a.id
    cross join lateral (
      select (now() at time zone s.time_zone)::date as today,
             case when a.status in ('submitted', 'in_review', 'waitlisted') then 'guardian' else 'person' end
               as recipient,
             coalesce(public.application_in_reach('campaigns.send', a.season_id, a.region_id), false) as all_things,
             coalesce(public.application_in_reach('contributions.set', a.season_id, a.region_id), false)
               as contribution
    ) own
    cross join lateral (
      select coalesce(g.amount_minor, k.amount_minor) as amount_minor,
             case when g.amount_minor is null then k.currency else g.currency end as currency
    ) owed
    cross join lateral (
      select count(*) as total,
             count(*) filter (where r.created_at > now() - interval '24 hours') as recent,
             -- The link that left on this day, whoever asked for it.
             max(r.created_at) filter (
               where r.outbox_id is not null
                 and (r.created_at at time zone s.time_zone)::date = own.today
             ) as today_at,
             exists (
               select from public.consent o
                where o.application_id = a.id
                  and o.kind in ('guardian_processing', 'guardian_rules')
                  and not exists (
                    select from public.guardian_consent_request later
                     where later.application_id = a.id and later.created_at > o.created_at
                  )
             ) as declined
        from public.guardian_consent_request r
       where r.application_id = a.id
    ) asked
    cross join lateral (
      select array_remove(array[
        case when a.status = 'accepted'
                  and coalesce(g.state, 'pending') = 'pending'
                  and owed.amount_minor > 0
                  and (own.contribution or public.reminder_tells_contribution(a.season_id, a.region_id))
          then 'contribution' end,
        case when own.all_things
                  and a.status = 'accepted'
                  and s.state not in ('in_mission', 'thanks', 'archived')
                  and not exists (select from public.travel_details t where t.application_id = a.id)
          then 'travel' end,
        case when own.all_things
                  and a.status = 'accepted'
                  and s.state not in ('thanks', 'archived')
                  and public.rules_revision() is not null
                  and not exists (
                    select from public.rules_ack r
                     where r.person_id = a.person_id and r.revision_id = public.rules_revision()
                  )
          then 'rules' end,
        case when own.all_things
                  and a.minor
                  and a.status in ('submitted', 'in_review', 'waitlisted', 'accepted')
                  and not public.application_guardian_consent(a.id)
                  -- Whoever is in is not told to ask a parent who has answered no: that is staff's to talk about.
                  and not (a.status = 'accepted' and asked.declined)
          then 'guardian' end,
        -- Their team is open and they have not looked: `ready` is exactly that. Whoever has nothing to open yet, or no
        -- team at all, is told nothing of it.
        case when own.all_things
                  and a.status = 'accepted'
                  and s.state not in ('thanks', 'archived')
                  and public.reminder_tells_team(a.season_id)
                  and exists (
                    select from public.team_member m
                     where m.person_id = a.person_id
                       and m.season_id = a.season_id
                       and public.team_is_out(m.team_id)
                       and public.team_state(m.team_id, m.function, m.opened_at) = 'ready'
                  )
          then 'team' end
      ], null) as things
    ) missing
    cross join lateral (
      select greatest(
               (select max(r.created_at) from public.reminder r
                 where r.person_id = a.person_id and r.recipient = own.recipient and r.day = own.today),
               case when own.recipient = 'guardian' then asked.today_at end
             ) as at
    ) sent
   where a.id = of_application
     and a.submitted_at is not null
     and (own.all_things or own.contribution)
$$;

create or replace function reminder_last(applications uuid[])
returns table (application uuid, recipient text, things text[], reminded_at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct on (r.application_id, r.recipient)
         r.application_id, r.recipient,
         sees.things, r.created_at
    from public.reminder r
    join public.application a on a.id = r.application_id
    cross join lateral (
      select coalesce(public.application_in_reach('applications.read', a.season_id, a.region_id)
                      or public.application_in_reach('campaigns.send', a.season_id, a.region_id), false)
               as all_things,
             coalesce(public.application_in_reach('contributions.set', a.season_id, a.region_id)
                      or public.application_in_reach('applications.read_contribution', a.season_id, a.region_id), false)
               as contribution
    ) may
    cross join lateral (
      select case
               when may.all_things then
                 array_remove(
                   array_remove(
                     r.things,
                     case when not public.reminder_tells_contribution(a.season_id, a.region_id) then 'contribution' end
                   ),
                   case when not public.reminder_tells_team(a.season_id) then 'team' end
                 )
               when may.contribution and 'contribution' = any (r.things) then array['contribution']
               else '{}'
             end as things
    ) sees
   where r.application_id = any (applications)
     and cardinality(sees.things) > 0
   order by r.application_id, r.recipient, r.created_at desc
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Who fetches a person
-- ---------------------------------------------------------------------------------------------------------

-- As 0091 made it, with the second lock: a leader mostly fetches their own, so the name of a driver who is of a team
-- said who leads it to somebody who had not opened theirs yet. The name comes once the person's own door is no longer
-- a secret: opened, or the office has said that it is still choosing their team. That somebody comes is said all the
-- same, and a driver of the office or a name in words was never a clue.
create or replace function own_arrival_fetchers()
returns table (application uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.application_id,
         case when t.fetcher_name is not null then t.fetcher_name
              when d.office or (
                exists (
                  select from public.team_member m
                   where m.season_id = t.season_id and m.person_id = t.fetcher_id and public.team_is_out(m.team_id)
                )
                and not exists (
                  select from public.own_team_doors() o
                   where o.season = t.season_id and o.state in ('closed', 'ready')
                )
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

-- ---------------------------------------------------------------------------------------------------------
-- An application the office opened
-- ---------------------------------------------------------------------------------------------------------

-- That somebody of the office opened an application is told to nobody (docs/slices/P1-24.md, 2.3, rule 10). The list and
-- the count of notices leave such a row out (packages/email/src/notify/store.ts), and the job of the pushes, which reads
-- the kind of a row and not its detail, sent it to the phone. No row is written for it; an answer that is opened again
-- still writes one.
create or replace function application_status_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('in_review', 'accepted', 'waitlisted', 'declined')
     and not (old.status = 'submitted' and new.status = 'in_review')
     and new.person_id is distinct from public.ctx_person()
     and exists (
       select from public.person w where w.id = new.person_id and w.suspended_at is null
     ) then
    perform public.notification_add(new.person_id, 'application_status', new.season_id, new.id, new.status);
  end if;
  return null;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The public site
-- ---------------------------------------------------------------------------------------------------------

-- A village stands on the public site as a place, never beside a person (P-300). No page read it from here; the column
-- goes, so that none can.
drop view testimonial_public;
create view testimonial_public with (security_barrier) as
  select t.id, t.name, t.quote,
         case when a.visibility = 'public' and a.state = 'ready' then t.photo_asset_id end as photo_asset_id,
         t.published_at, s.slug as season_slug, s.name as season_name, s.state = 'archived' as season_archived
    from testimonial t
    left join season s on s.id = t.season_id and s.state <> 'draft'
    left join media_asset a on a.id = t.photo_asset_id
   where t.status = 'published';

grant select on testimonial_public to web_ro;
