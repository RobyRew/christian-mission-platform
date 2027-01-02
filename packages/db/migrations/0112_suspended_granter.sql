-- The hardening review H7 (docs/hardening.md, "Hardening review H7"): a delegation rests while the person who gave it
-- is suspended.
--
-- What was at fault: a suspension (0032) takes every role of the person from them at once, and a delegation follows
-- only the revocation or the end of the assignment it comes from (0042). Whoever a suspended person had delegated to,
-- which may be a second account of theirs, went on under that person's role.
--
-- What changes:
--
-- - `delegation_rests(assignment)` says whether a delegation rests. Nothing is written when a person is suspended, so
--   the delegation comes back by itself when the suspension is lifted, with its own start and end. `readActor`
--   (packages/db/src/actor.ts) leaves out an assignment that rests, and every guard and every context is made from its
--   answer.
-- - The functions below ask the assignments themselves, past the context, what else the acting person holds or who
--   holds a role: each leaves out a delegation that rests. Each is the one of its last migration (named above it),
--   every clause kept, with that one added.
--
-- A role a suspended person granted stays: a grant is an act of the office, and names no assignment of theirs as its
-- source. The functions that only offer or count people by role (a region's contact, who may fetch somebody, the
-- readers of a message, the audience of a survey, the list of everybody) are left as they are: being named there opens
-- nothing.

-- Whether the assignment is a delegation whose giver is suspended. The giver is the holder of the assignment it comes
-- from (`delegation_fits`, 0042). The owner reads both past row security, and says yes or no alone: in a context made
-- for a permission the delegate does not read the giver's record. Of an assignment that is no delegation, and of an id
-- that names none, it says no.
create function delegation_rests(assignment uuid) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment d
      join public.role_assignment s on s.id = d.delegated_from
      join public.person p on p.id = s.person_id
     where d.id = delegation_rests.assignment
       and p.suspended_at is not null
  )
$$;

revoke execute on function delegation_rests(uuid) from public;
grant execute on function delegation_rests(uuid) to app_rw, worker_rw;

-- 0038. Whether an assignment counts now: active, not revoked, begun, not ended and not resting. Read for the calendar
-- and its reminders, the packs of a season's money (0073) and whoever may receive cash (0097).
create or replace function event_assignment_live(a public.role_assignment) returns boolean
language sql stable
as $$
  select a.active and a.revoked_at is null and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
     and (a.delegated_from is null or not public.delegation_rests(a.id))
$$;

-- 0062. The groups of an application that one role opens with a reason and another without one.
create or replace function application_opens_sensitive(
  application uuid, permission text, held text[] default '{}'
) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.id = application_opens_sensitive.application
       and a.submitted_at is not null
       and a.person_id is distinct from public.ctx_person()
       and public.application_in_reach(
             application_opens_sensitive.permission, a.season_id, a.region_id,
             application_opens_sensitive.held)
       and (
         application_opens_sensitive.permission <> 'applications.read_medical'
         or not exists (
              select from public.season se where se.id = a.season_id and se.state = 'archived'
            )
       )
       and case
             when public.ctx_reason() is not null then exists (
               select from public.c3_access_reason r
                where r.id = public.ctx_reason()
                  and r.person_id = public.ctx_person()
                  and r.application_id = a.id
                  and r.expires_at > now()
             )
             else exists (
               select from public.role_assignment s
                 join public.role_permission p on p.role = s.role
                where s.person_id = public.ctx_person()
                  and p.permission = application_opens_sensitive.permission
                  and (s.permission is null or s.permission = p.permission)
                  and not ('reason' = any (p.conditions))
                  and s.active
                  and s.revoked_at is null
                  and s.starts_at <= now()
                  and (s.ends_at is null or s.ends_at > now())
                  and (s.delegated_from is null or not public.delegation_rests(s.id))
             )
           end
  )
$$;

-- 0099. What the lists of everybody, of a message and of the history say besides, to whoever holds one thing more.
create or replace function also_holds(permission text, season uuid, region uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
      join public.role_permission p on p.role = s.role
     where s.person_id = public.ctx_person()
       and p.permission = also_holds.permission
       and (s.permission is null or s.permission = p.permission)
       and p.conditions = '{}'
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and (s.delegated_from is null or not public.delegation_rests(s.id))
       and (s.scope_type = 'org'
            or (s.scope_type = 'season' and s.season_id = also_holds.season)
            or (s.scope_type = 'region' and s.region_id = also_holds.region))
  )
$$;

-- 0089. A team that is still a secret.
create or replace function team_secret_read(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.team_is_out(team_secret_read.team)
      or exists (
        select from public.role_assignment s
          join public.role_permission p on p.role = s.role
          join public.team t on t.id = team_secret_read.team
         where s.person_id = public.ctx_person()
           and p.permission = 'teams.read'
           and (s.permission is null or s.permission = p.permission)
           and p.conditions = '{}'
           and s.active
           and s.revoked_at is null
           and s.starts_at <= now()
           and (s.ends_at is null or s.ends_at > now())
           and (s.delegated_from is null or not public.delegation_rests(s.id))
           and (s.scope_type = 'org' or (s.scope_type = 'season' and s.season_id = t.season_id))
      )
$$;

-- 0086. What is owed, in a reminder.
create or replace function reminder_tells_contribution(season uuid, region uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
      join public.role_permission p on p.role = s.role
     where s.person_id = public.ctx_person()
       and p.permission = 'applications.read_contribution'
       and (s.permission is null or s.permission = p.permission)
       and p.conditions = '{}'
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and (s.delegated_from is null or not public.delegation_rests(s.id))
       and (s.scope_type = 'org'
            or (s.scope_type = 'season' and s.season_id = reminder_tells_contribution.season)
            or (s.scope_type = 'region' and s.region_id = reminder_tells_contribution.region))
  )
$$;

-- 0096. Who has not opened their team, in a reminder.
create or replace function reminder_tells_team(season uuid) returns boolean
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
       and (s.delegated_from is null or not public.delegation_rests(s.id))
       and (s.scope_type = 'org' or (s.scope_type = 'season' and s.season_id = reminder_tells_team.season))
  )
$$;

-- 0062. The record of a guardian's consent to a testimonial.
create or replace function testimonial_guardian_recorder() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
      join public.role_permission p on p.role = a.role
     where a.person_id = public.ctx_person()
       and p.permission = 'applications.record_consent'
       and (a.permission is null or a.permission = p.permission)
       and p.conditions = '{}'
       and (a.scope_type = 'org' or p.reach = 'org')
       and a.active
       and a.revoked_at is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
       and (a.delegated_from is null or not public.delegation_rests(a.id))
  )
$$;

-- 0042. The messages of the inbox that are addressed to a role.
create or replace function contact_addressed_to_actor(person uuid, role text) returns boolean
language sql stable
as $$
  select person = public.ctx_person()
      or exists (
           select from public.role_assignment a
             join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
            where a.person_id = public.ctx_person()
              and a.role = contact_addressed_to_actor.role
              and (a.permission is null or a.permission = rp.permission)
              and (rp.reach = 'org' or a.scope_type = 'org')
              and a.active
              and a.revoked_at is null
              and a.starts_at <= now()
              and (a.ends_at is null or a.ends_at > now())
              and (a.delegated_from is null or not public.delegation_rests(a.id))
         )
$$;

-- 0089. The announcements of a season, for whoever is of it.
create or replace function season_member(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_person() is not null
     and (
       exists (
         select from public.application a
          where a.person_id = public.ctx_person() and a.season_id = season_member.season
            and a.status = 'accepted'
       )
       or exists (
         select from public.role_assignment r
           left join public.team t on t.id = r.team_id
          where r.person_id = public.ctx_person()
            and r.role <> 'applicant'
            and r.active
            and r.revoked_at is null
            and r.starts_at <= now()
            and (r.ends_at is null or r.ends_at > now())
            and (r.delegated_from is null or not public.delegation_rests(r.id))
            and (r.season_id = season_member.season or t.season_id = season_member.season)
       )
     )
$$;

-- 0099. Whom an announcement is emailed and noted to: whoever may read it.
create or replace function announcement_recipients(season uuid, teams uuid[] default '{}')
returns table (person uuid, given_name text, locale text, email text, tells boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with members as (
    select a.person_id as id
      from public.application a
     where cardinality(announcement_recipients.teams) = 0
       and a.season_id = announcement_recipients.season and a.status = 'accepted'
    union
    select r.person_id
      from public.role_assignment r
      left join public.team t on t.id = r.team_id
     where cardinality(announcement_recipients.teams) = 0
       and r.role <> 'applicant'
       and r.active
       and r.revoked_at is null
       and r.starts_at <= now()
       and (r.ends_at is null or r.ends_at > now())
       and (r.delegated_from is null or not public.delegation_rests(r.id))
       and (r.season_id = announcement_recipients.season or t.season_id = announcement_recipients.season)
    union
    select m.person_id
      from public.team_member m
     where m.team_id = any (announcement_recipients.teams)
       and m.season_id = announcement_recipients.season
       and public.team_is_out(m.team_id)
  )
  select p.id, p.given_name, p.locale, c.email,
         cardinality(announcement_recipients.teams) = 0
           or exists (
             select from unnest(announcement_recipients.teams) as named (team)
              where public.team_tells(p.id, named.team)
           )
    from members
    join public.person p on p.id = members.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where public.ctx_for('announcements.write')
     and public.season_in_reach('announcements.write', announcement_recipients.season)
     and p.suspended_at is null
   order by p.family_name, p.given_name, p.id
$$;

-- 0062. The staff of a season's chat, whose roster leaves the platform.
create or replace function chat_staff_role(person uuid, season uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.role
    from public.role_assignment r
   where r.person_id = chat_staff_role.person
     and r.role in ('director', 'coordinator', 'system_admin')
     and r.permission is null
     and r.active
     and r.revoked_at is null
     and r.starts_at <= now()
     and (r.ends_at is null or r.ends_at > now())
     and (r.delegated_from is null or not public.delegation_rests(r.id))
     and (r.scope_type = 'org' or (r.scope_type = 'season' and r.season_id = chat_staff_role.season))
   order by case r.role when 'director' then 0 when 'coordinator' then 1 else 2 end
   limit 1
$$;
