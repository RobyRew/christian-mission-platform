-- The hardening review H6 (docs/hardening.md, "Hardening review H6"), findings X-suspended.1 to .9 and .12:
-- nothing that acts for or tells a person outside the actor reaches a suspended person (0032).
--
-- What was at fault, and what changes:
--
-- - X-suspended.1: `chat_season_people` (0047) took a season's accepted applicants, team members and staff
--   without reading `person.suspended_at`, so the roster the `chat-provisioning` job sends to the chat
--   service (`chat_roster`, 0047) kept a suspended person in the season's conversations, as a leader when
--   they held a staff role. It now leaves a suspended person out, and so do `chat_roster`, `chat_in_roster`
--   (0062) and `chat_people` (0047), which read it and are not re-created. The job builds every roster each
--   round and sends the one whose digest changed; lifting the suspension brings the person back.
-- - X-suspended.2: `announcement_recipients` (0039) named suspended people, so an announcement was mailed to
--   them and `announcement_notify` (0043), which reads it, noted it for them. It now leaves them out.
-- - X-suspended.3: `c3_reason_recipients` (0031) told a suspended Director, and when the only Directors were
--   suspended the live System Admins were told nothing. A suspended person is no longer reachable, so the
--   fallback to System Admins counts the Directors who are not suspended.
-- - X-suspended.4: `campaign_audience` (0039) kept suspended people, and `campaign_recipient_stop` (0069)
--   never stopped the delivery to a person suspended after the scheduling. The audience now leaves them out
--   (`campaign_recipient_scheduled`, 0069, still holds that the recipients are the audience), and the stop
--   answers `refused` for a person suspended since: the delivery (packages/email/src/campaigns/delivery.ts)
--   acts on `opted_out`, `left` and `refused` alone, and skips the reader on each.
-- - X-suspended.5: `survey_season_members` (0049) named suspended people, so `survey_audience` (0062) and
--   `survey_people` (0049), which read it, offered them and the opening mailed them; `survey_reminder_recipients`
--   (0049) and `survey_reminders_due` (0057) mailed them the reminders. Each now leaves them out; the guard of
--   assignments (`survey_assignment_audience`, 0069) refuses one for them through `survey_audience`.
-- - X-suspended.6: `team_announcements` (0033) listed suspended members, who were mailed their team and then
--   noted through `team_member_notify` (0043). They are now left out and stay not told.
-- - X-suspended.7: `task_people` (0045) offered a suspended member as an assignee; `task_assignee_notify` and
--   `task_due_notices` (0045) noted their tasks for them. Each now leaves them out; a task due is told once
--   the suspension is lifted, when it is still due.
-- - X-suspended.8: `application_status_notify` (0043) noted a decision for a suspended person. It no longer
--   does.
-- - The rule under them all: a notification row is not written for a suspended person, whoever writes it.
--   The trigger `notification_suspended` leaves the row out without failing the writer's statement. The
--   writers above keep their own condition where they also choose who is mailed.
-- - X-suspended.9: the push job (`claimPushes`, packages/email/src/notify/delivery.ts) joined a notification
--   to its person's devices with no condition, so a notice written before the suspension was pushed to their
--   stored devices. `push_receiver` answers, under `push-delivery` alone, whether a person's devices are
--   pushed to: not while they are suspended. Their devices stay for the day the suspension is lifted.
-- - X-suspended.12: nothing refused a grant to a suspended person, and a grant that waits for a second factor
--   mailed `role.waiting`. `role_assignment_guard` (0071) now runs on an insert too and refuses a grant made
--   by a person (`granted_by` set: a grant by hand or a delegation) to a suspended person, with the
--   constraint `role_assignment_suspended`; the roles the database gives by itself (an acceptance, a team's
--   function, the Alumni role) carry no granter and are not asked. packages/db/src/roles.ts names the refusal
--   `suspended`.
--
-- Each function below is the one of its last migration (named above each), every clause kept, with only the
-- change named. The controls of 0072 stay as they are: the feed, the reminders of events and the notices of
-- surveys.

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.1. 0047. The people of a season's chat are not suspended.
-- ---------------------------------------------------------------------------------------------------------

-- The people of a season's chat: its accepted applicants, its team members and its staff, of whom none is
-- suspended.
create or replace function chat_season_people(season uuid) returns setof uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select x.id
    from (
      select a.person_id as id
        from public.application a
       where a.season_id = chat_season_people.season and a.status = 'accepted'
      union
      select m.person_id from public.team_member m where m.season_id = chat_season_people.season
      union
      select r.person_id
        from public.role_assignment r
       where public.chat_staff_role(r.person_id, chat_season_people.season) is not null
    ) x
   where exists (select from public.person w where w.id = x.id and w.suspended_at is null)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.2. 0039. An announcement is mailed and noted to nobody suspended.
-- ---------------------------------------------------------------------------------------------------------

-- Everyone in a season who is not suspended, with their language and verified address (none when they have
-- none), for the email of an announcement: only in a context made for announcements.write that reaches the
-- season.
create or replace function announcement_recipients(season uuid)
returns table (person uuid, given_name text, locale text, email text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with members as (
    select a.person_id as id
      from public.application a
     where a.season_id = announcement_recipients.season and a.status = 'accepted'
    union
    select m.person_id
      from public.team_member m
     where m.season_id = announcement_recipients.season and public.team_published(m.season_id)
    union
    select r.person_id
      from public.role_assignment r
      left join public.team t on t.id = r.team_id
     where r.role <> 'applicant'
       and r.active
       and r.revoked_at is null
       and r.starts_at <= now()
       and (r.ends_at is null or r.ends_at > now())
       and (r.season_id = announcement_recipients.season or t.season_id = announcement_recipients.season)
  )
  select p.id, p.given_name, p.locale, c.email
    from members
    join public.person p on p.id = members.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where public.ctx_for('announcements.write')
     and public.season_in_reach('announcements.write', announcement_recipients.season)
     and p.suspended_at is null
   order by p.family_name, p.given_name, p.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.3. 0031. A sensitive-access reason is told to no suspended person; the fallback to System
-- Admins counts the Directors who are not suspended.
-- ---------------------------------------------------------------------------------------------------------

-- Whom a reason is told to: every Director with a verified address but its giver; with none, the other System
-- Admins. A suspended person is none of them. Rows only in the transaction that gave one.
create or replace function c3_reason_recipients()
returns table (person uuid, given_name text, email text, locale text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with given as (
    select 1 from public.c3_access_reason r
     where r.person_id = public.ctx_person() and r.created_at = now()
     limit 1
  ),
  holders as (
    select distinct s.role, s.person_id
      from public.role_assignment s
     where s.role in ('director', 'system_admin')
       and s.person_id <> public.ctx_person()
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
  ),
  reachable as (
    select h.role, p.id, p.given_name, c.email, p.locale
      from holders h
      join public.person p on p.id = h.person_id and p.suspended_at is null
      join public.person_contact c on c.person_id = p.id and c.verified_at is not null
  )
  select distinct r.id, r.given_name, r.email, r.locale
    from reachable r, given
   where r.role = 'director'
      or not exists (select from reachable d where d.role = 'director')
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.4. 0039 and 0069. A campaign reaches nobody suspended, and its delivery stops for a person
-- suspended since the scheduling.
-- ---------------------------------------------------------------------------------------------------------

-- Who a campaign reaches (choice 1): the people with a sent application to one of its seasons that passes
-- every filter it names, and the people it picks, each limited to its region, none of them suspended; with
-- the region of the application of its own season first, the verified address and whether the person stopped
-- campaigns. Only in a context that reaches the campaign.
create or replace function campaign_audience(campaign uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  locale text,
  region_key text,
  email text,
  opted_out boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select c.*, public.campaign_seasons(c.audience, c.season_id) as seasons
      from public.campaign c
     where c.id = campaign_audience.campaign
       and c.kind = 'campaign'
       and public.campaign_in_reach(c.season_id, c.region_id, c.audience)
  ),
  chosen as (
    select a.person_id
      from target
      join public.application a on a.season_id = any (target.seasons)
     where a.status <> 'draft'
       and (target.region_id is null or a.region_id = target.region_id)
       and (cardinality(public.campaign_words(target.audience, 'statuses')) = 0
            or a.status = any (public.campaign_words(target.audience, 'statuses')))
       and (cardinality(public.campaign_ids(target.audience, 'regions')) = 0
            or a.region_id = any (public.campaign_ids(target.audience, 'regions')))
       and (cardinality(public.campaign_ids(target.audience, 'teams')) = 0
            or exists (
              select from public.team_member m
               where m.person_id = a.person_id
                 and m.team_id = any (public.campaign_ids(target.audience, 'teams'))
            ))
       and (cardinality(public.campaign_words(target.audience, 'roles')) = 0
            or exists (
              select from public.role_assignment r
                left join public.team t on t.id = r.team_id
               where r.person_id = a.person_id
                 and r.role = any (public.campaign_words(target.audience, 'roles'))
                 and r.active
                 and r.revoked_at is null
                 and r.starts_at <= now()
                 and (r.ends_at is null or r.ends_at > now())
                 and (r.season_id = a.season_id or t.season_id = a.season_id)
            ))
    union
    select a.person_id
      from target
      join public.application a
        on a.person_id = any (public.campaign_ids(target.audience, 'people'))
     where a.status <> 'draft'
       and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
       and (target.region_id is null or a.region_id = target.region_id)
  )
  select distinct on (p.id)
         p.id, p.given_name, p.family_name, p.locale, r.key, c.email,
         coalesce((select not n.enabled from public.notification_pref n
                    where n.person_id = p.id and n.kind = 'campaigns'), false)
    from chosen
    join public.person p on p.id = chosen.person_id
    cross join target
    left join public.application a
      on a.person_id = p.id and a.status <> 'draft'
     and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
    left join public.region r on r.id = a.region_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where p.suspended_at is null
   order by p.id, (a.season_id = target.season_id) desc nulls last, a.created_at desc nulls last
$$;

-- `opted_out` when the person stopped campaigns, `left` when the subscriber left, `refused` when the address
-- is on the suppression list (kept trimmed and in lower case, 0010) or the person is suspended; null when the
-- message may go, or when the recipient is not waiting or the context is not the job's.
create or replace function campaign_recipient_stop(recipient uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
           when r.person_id is not null and exists (
             select from public.notification_pref n
              where n.person_id = r.person_id and n.kind = 'campaigns' and not n.enabled
           ) then 'opted_out'
           when r.subscription_id is not null and exists (
             select from public.newsletter_subscription s
              where s.id = r.subscription_id and s.unsubscribed_at is not null
           ) then 'left'
           when exists (
             select from public.email_suppression e where e.address = lower(btrim(r.email))
           ) then 'refused'
           when r.person_id is not null and exists (
             select from public.person w where w.id = r.person_id and w.suspended_at is not null
           ) then 'refused'
         end
    from public.campaign_recipient r
   where r.id = campaign_recipient_stop.recipient
     and r.state = 'waiting'
     and public.ctx_system() is not distinct from 'campaign-delivery'
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.5. 0049 and 0057. A survey is sent and reminded to nobody suspended.
-- ---------------------------------------------------------------------------------------------------------

-- Everyone in a season (P2-08, choice 10) who is not suspended: an accepted application, a membership of one
-- of its published teams, or a role held in the season or in one of its teams (not Applicant) that has not
-- ended. A role that waits for its holder's second factor counts: the person holds the function. The owner's
-- alone.
create or replace function survey_season_members(season uuid) returns setof uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select x.id
    from (
      select a.person_id as id
        from public.application a
       where a.season_id = survey_season_members.season and a.status = 'accepted'
      union
      select m.person_id
        from public.team_member m
       where m.season_id = survey_season_members.season and public.team_published(m.season_id)
      union
      select r.person_id
        from public.role_assignment r
        left join public.team t on t.id = r.team_id
       where r.role <> 'applicant'
         and r.revoked_at is null
         and r.starts_at <= now()
         and (r.ends_at is null or r.ends_at > now())
         and (r.season_id = survey_season_members.season or t.season_id = survey_season_members.season)
    ) x
   where exists (select from public.person w where w.id = x.id and w.suspended_at is null)
$$;

-- Whom a reminder goes to: the people of an open survey without a sent response who are not suspended, with
-- their verified address (none when they have none) and language. Only in a context that reaches it.
create or replace function survey_reminder_recipients(survey uuid)
returns table (assignment uuid, given_name text, locale text, email text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, p.given_name, p.locale, c.email
    from public.survey s
    join public.survey_assignment a on a.survey_id = s.id
    join public.person p on p.id = a.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where s.id = survey_reminder_recipients.survey
     and s.state = 'open'
     and public.season_in_reach('surveys.manage', s.season_id)
     and p.suspended_at is null
     and not exists (
       select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
     )
   order by p.family_name, p.given_name, p.id
$$;

-- The automatic reminders of a survey (0057), with one change: a suspended person is neither emailed nor
-- marked reminded, and a survey whose only people left to remind are suspended is not marked.
create or replace function survey_reminders_due()
returns table (
  survey uuid,
  season uuid,
  title jsonb,
  closes_on date,
  season_name jsonb,
  season_slug text,
  given_name text,
  locale text,
  email text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Surveys are reminded automatically by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select v.id, v.season_id, v.title, v.closes_on, s.name, s.slug
      from public.survey v
      join public.season s on s.id = v.season_id
     where v.state = 'open'
       and v.closes_on is not null
       and s.state <> 'archived'
       and v.closes_on >= (now() at time zone s.time_zone)::date
       and coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '20 hours'
       and (
         coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '7 days'
         or (
           (now() at time zone s.time_zone)::date >= v.closes_on - 2
           and coalesce(v.reminded_at, v.opened_at, v.updated_at)
               < ((v.closes_on - 2)::timestamp at time zone s.time_zone)
         )
       )
       and exists (
         select from public.survey_assignment a
          where a.survey_id = v.id
            and exists (
              select from public.person w where w.id = a.person_id and w.suspended_at is null
            )
            and not exists (
              select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
            )
       )
     order by v.closes_on, v.id
     for update of v skip locked
  loop
    return query
      select due.id, due.season_id, due.title, due.closes_on, due.name, due.slug,
             p.given_name, p.locale, c.email
        from public.survey_assignment a
        join public.person p on p.id = a.person_id and p.suspended_at is null
        join public.person_contact c on c.person_id = p.id and c.verified_at is not null
       where a.survey_id = due.id
         and not exists (
           select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
         )
       order by p.family_name, p.given_name, p.id;
    update public.survey_assignment a
       set reminded_at = now()
     where a.survey_id = due.id
       and not exists (
         select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
       )
       and exists (
         select from public.person_contact c where c.person_id = a.person_id and c.verified_at is not null
       )
       and exists (
         select from public.person w where w.id = a.person_id and w.suspended_at is null
       );
    update public.survey v
       set reminded_at = now(), reminders = v.reminders + 1, version = v.version + 1
     where v.id = due.id;
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('survey.remind', 'survey', due.id::text, '{reminded_at,reminders}');
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.6. 0033. A team's publication tells no suspended member.
-- ---------------------------------------------------------------------------------------------------------

-- Whom a publication or an announcement tells: the members of the season not yet told and not suspended, with
-- their language and verified address (none when they have none). Only in a context made for teams.manage
-- that reaches the season, once its assignments are published.
create or replace function team_announcements(season uuid)
returns table (
  member uuid,
  person uuid,
  given_name text,
  locale text,
  email text,
  team_name text,
  function text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.id, m.person_id, p.given_name, p.locale, c.email, t.name, m.function
    from public.team_member m
    join public.team t on t.id = m.team_id
    join public.person p on p.id = m.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where m.season_id = team_announcements.season
     and m.notified_at is null
     and p.suspended_at is null
     and public.ctx_for('teams.manage')
     and public.season_in_reach('teams.manage', team_announcements.season)
     and public.team_published(team_announcements.season)
   order by t.name, p.family_name, p.given_name, m.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.7. 0045. No suspended person is offered as an assignee or told of a task.
-- ---------------------------------------------------------------------------------------------------------

-- For a context that manages the team's tasks, or a member in their own context once the season's teams are
-- published. A suspended member is not listed.
create or replace function task_people(team uuid)
returns table (person uuid, given_name text, family_name text, function text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, p.given_name, p.family_name, m.function
    from public.team_member m
    join public.person p on p.id = m.person_id
   where m.team_id = task_people.team
     and p.suspended_at is null
     and (public.task_in_reach(m.team_id, m.season_id) or public.task_member(m.team_id))
   order by p.given_name, p.family_name, m.person_id
$$;

-- Assigning tells the person, unless they assigned themselves, no person acted (the seed) or they are
-- suspended, and only once the season's teams are published (choice 7).
create or replace function task_assignee_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  season uuid := public.team_season(new.team_id);
begin
  if public.ctx_person() is not null
     and new.person_id is distinct from public.ctx_person()
     and public.team_published(season)
     and exists (
       select from public.person w where w.id = new.person_id and w.suspended_at is null
     ) then
    perform public.notification_add(new.person_id, 'task_assigned', season, new.task_id, null);
  end if;
  return null;
end
$$;

-- The job `task-due` (system context `reminders`): tells each assignee who is not suspended of a task that is
-- not done and falls due tomorrow, today or earlier, once per due date (choice 6), and gives how many were
-- told. A suspended assignee is not marked told, and is told once the suspension is lifted if it is still due.
create or replace function task_due_notices() returns integer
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
    raise exception 'Tasks due are told by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select a.task_id, a.person_id, t.season_id, t.due_on
      from public.task_assignee a
      join public.task t on t.id = a.task_id
      join public.season s on s.id = t.season_id
     where t.state <> 'done'
       and t.due_on is not null
       and t.due_on <= current_date + 1
       and a.due_told_on is distinct from t.due_on
       and s.state <> 'archived'
       and public.team_published(t.season_id)
       and exists (
         select from public.person w where w.id = a.person_id and w.suspended_at is null
       )
     order by t.due_on, a.task_id, a.person_id
     limit 500
       for update of a skip locked
  loop
    perform public.notification_add(due.person_id, 'task_due', due.season_id, due.task_id, null);
    update public.task_assignee a
       set due_told_on = due.due_on
     where a.task_id = due.task_id and a.person_id = due.person_id;
    told := told + 1;
  end loop;
  return told;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.8. 0043. A decision on an application is noted to nobody suspended.
-- ---------------------------------------------------------------------------------------------------------

-- A decision on an application tells its person, unless they made the change themselves (choice 3) or they
-- are suspended: a send or a withdrawal is the person's own act.
create or replace function application_status_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('in_review', 'accepted', 'waitlisted', 'declined')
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
-- X-suspended.5 to .8. No notification row for a suspended person, whoever writes it.
-- ---------------------------------------------------------------------------------------------------------

-- Before each insert into `notification`: a row for a suspended person is left out (the statement goes on,
-- and its other rows are written). The owner's, as it reads `person`.
create function notification_suspended() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select from public.person w where w.id = new.person_id and w.suspended_at is not null
  ) then
    return null;
  end if;
  return new;
end
$$;

revoke execute on function notification_suspended() from public;

create trigger notification_suspended
  before insert on notification
  for each row execute function notification_suspended();
alter table notification enable always trigger notification_suspended;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.9. A suspended person's devices are not pushed to.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the devices of `person` are pushed to: under the system context `push-delivery` alone, and not
-- while the person is suspended. Their devices are kept.
create function push_receiver(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_system() = 'push-delivery', false)
     and exists (
       select from public.person w where w.id = push_receiver.person and w.suspended_at is null
     )
$$;

revoke execute on function push_receiver(uuid) from public;
grant execute on function push_receiver(uuid) to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- X-suspended.12. 0071. A grant to a suspended person is refused.
-- ---------------------------------------------------------------------------------------------------------

-- Whether `person` is suspended, for the guard of `role_assignment` alone: it answers only inside a trigger
-- (`pg_trigger_depth()`), so that a session that may insert an assignment cannot ask it of any person by a
-- call of its own. The guard runs as the inserting role, which reads no person row it does not reach.
create function role_grantee_suspended(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select pg_catalog.pg_trigger_depth() > 0
     and exists (
       select from public.person w where w.id = role_grantee_suspended.person and w.suspended_at is not null
     )
$$;

revoke execute on function role_grantee_suspended(uuid) from public;
grant execute on function role_grantee_suspended(uuid) to app_rw, worker_rw;

-- 0071, with one change: on an insert, a grant made by a person (`granted_by` set) to a suspended person is
-- refused (`role_assignment_suspended`); every other insert passes as before, when the trigger did not run on
-- inserts. Updates and deletes are judged as in 0071.
create or replace function role_assignment_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.granted_by is not null and public.role_grantee_suspended(new.person_id) then
      raise exception 'A role is not granted to a suspended person'
        using errcode = '23514', constraint = 'role_assignment_suspended';
    end if;
    return new;
  end if;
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
     or new.team_id is distinct from old.team_id
     or new.starts_at is distinct from old.starts_at
     or new.granted_by is distinct from old.granted_by
     or new.delegated_from is distinct from old.delegated_from
     or new.permission is distinct from old.permission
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
  -- 0066: a team role is given and taken by the sync of its team (03 §4: an automatic role is never revoked
  -- or given an end by hand). A context made for roles.assign changes neither its end nor its revocation,
  -- also when its function no longer wants it.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and public.ctx_purpose() is not distinct from 'roles.assign'
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'A team role changes only with its function in the team'
      using errcode = '23514', constraint = 'role_assignment_team';
  end if;
  -- The erasure of its person revokes it (0065): a statement `retention_runs` lets through (0071), of a
  -- person (or a record merged into one) whose erasure is decided and not yet carried out, setting
  -- `revoked_at` alone. The tests are nested so that the erasure is read only for such a statement.
  if new.revoked_at is not null
     and new.revoked_by is null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and public.retention_runs() then
    if exists (
      select
        from public.person p
        join public.erasure e on e.person_id = p.id or e.person_id = p.merged_into
       where p.id = old.person_id and e.state = 'scheduled'
    ) then
      return new;
    end if;
  end if;
  -- The role that came with an acceptance ends with it, also when the person withdraws themselves
  -- (docs/slices/P1-13.md, decision 12): the one revocation a person may cause on their own assignment.
  if old.role = 'missionary'
     and old.scope_type = 'season'
     and new.revoked_at is not null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and not exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id and a.status = 'accepted'
     )
     and exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id
     ) then
    return new;
  end if;
  -- A team role ends with the function that gave it (docs/slices/P2-03.md), also when its person withdraws.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and new.revoked_at is not null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and not public.team_role_wanted(old.person_id, old.team_id, old.role) then
    return new;
  end if;
  -- A delegation follows its source (docs/slices/P2-11.md, choice 3): revoked with it, or brought to its end.
  if old.delegated_from is not null
     and new.active is not distinct from old.active
     and exists (
       select from public.role_assignment s
        where s.id = old.delegated_from
          and (
            (s.revoked_at is not null and new.revoked_at is not null
             and new.ends_at is not distinct from old.ends_at)
            or (s.ends_at is not null and new.revoked_at is null and new.ends_at = s.ends_at
                and (old.ends_at is null or new.ends_at < old.ends_at))
            or (s.ends_at is not null and new.revoked_at is not null and old.starts_at >= s.ends_at
                and new.ends_at is not distinct from old.ends_at)
          )
     ) then
    return new;
  end if;
  -- Nobody else changes a delegation's end (choice 5): a different period is a new delegation.
  if old.delegated_from is not null and new.ends_at is distinct from old.ends_at then
    raise exception 'A delegation''s end changes only with its source''s'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- 0066: no other change of a team role's end or revocation, but its delegator's revoking a delegation of
  -- it, in their own context.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by)
     and not coalesce(
       old.delegated_from is not null
       and old.granted_by = public.ctx_person()
       and public.ctx_purpose() is null
       and new.revoked_at is not null
       and new.ends_at is not distinct from old.ends_at,
       false
     ) then
    raise exception 'A team role changes only with its function in the team'
      using errcode = '23514', constraint = 'role_assignment_team';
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

-- The guard of 0013 ran before an update or a delete; it now runs before an insert too.
drop trigger role_assignment_guard on role_assignment;
create trigger role_assignment_guard
  before insert or update or delete on role_assignment
  for each row execute function role_assignment_guard();
alter table role_assignment enable always trigger role_assignment_guard;
