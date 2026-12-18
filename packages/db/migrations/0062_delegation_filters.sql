-- What a one-permission delegation counts for where the database asks who holds a role, a delegation's end,
-- the chat's roster question and the health group of an archived season (docs/hardening.md, "Hardening
-- review H1": P2-11.2, P2-11.3, P2-11.4, P2-11.7, P2-11.8, P2-14.2 and P1-13.3).
--
-- Each function below is the one of its last migration, every clause kept, with the change its comment names.

-- ---------------------------------------------------------------------------------------------------------
-- A one-permission delegation gives that permission alone (docs/slices/P2-11.md, choice 1).
-- ---------------------------------------------------------------------------------------------------------

-- 0040. It read every live assignment of a role holding `applications.record_consent`, so a person whose
-- organisation row was a delegation of another permission of the Coordinator (testimonials.moderate, say)
-- passed, and `testimonial_guard` took their recording of a guardian's consent. A delegation now counts only
-- when the permission it gives is this one, as 0042 reads `role_permission` elsewhere.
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
  )
$$;

-- 0047. It counted any live row of the three roles, so a one-permission delegation of a Coordinator put its
-- delegate in the season's chat as staff `coordinator`, a leader of the leaders' conversation. Only an
-- assignment of the whole role counts now.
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
     and (r.scope_type = 'org' or (r.scope_type = 'season' and r.season_id = chat_staff_role.season))
   order by case r.role when 'director' then 0 when 'coordinator' then 1 else 2 end
   limit 1
$$;

-- 0048. It counted any live Treasurer row, so an expense entered by the delegate of one permission of the
-- Treasurer (money.view, say) was marked `entered_by_treasurer` and opened to the Coordinator's and the
-- Director's `expenses.review {entered_by_treasurer}`. Only an assignment of the whole role counts now.
create or replace function expense_entered_by_treasurer(person uuid, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
     where a.person_id = expense_entered_by_treasurer.person
       and a.role = 'treasurer'
       and a.permission is null
       and a.active
       and a.revoked_at is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
       and (a.scope_type = 'org'
            or (a.scope_type = 'season' and a.season_id = expense_entered_by_treasurer.season))
  )
$$;

-- 0049. Its list of roles matched any row of a named role that had not ended, a one-permission delegation and
-- a role still waiting for its holder's second factor among them. A role named now matches an active
-- assignment of the whole role.
create or replace function survey_audience(survey uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  locale text,
  email text,
  team uuid,
  team_name text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select s.id, s.season_id, s.audience,
           public.campaign_words(s.audience, 'statuses') as statuses,
           public.campaign_ids(s.audience, 'regions') as regions,
           public.campaign_ids(s.audience, 'teams') as teams,
           public.campaign_words(s.audience, 'roles') as roles,
           public.campaign_ids(s.audience, 'people') as people
      from public.survey s
     where s.id = survey_audience.survey
       and public.season_in_reach('surveys.manage', s.season_id)
  ),
  members as (
    select member.id
      from target
      cross join lateral public.survey_season_members(target.season_id) as member (id)
  ),
  chosen as (
    select members.id
      from members
      cross join target
     where (cardinality(target.people) = 0
            or cardinality(target.statuses) + cardinality(target.regions) + cardinality(target.teams)
               + cardinality(target.roles) > 0)
       and (cardinality(target.statuses) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.status = any (target.statuses)))
       and (cardinality(target.regions) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.region_id = any (target.regions)))
       and (cardinality(target.teams) = 0 or exists (
             select from public.team_member m
              where m.person_id = members.id and m.team_id = any (target.teams)))
       and (cardinality(target.roles) = 0 or exists (
             select from public.role_assignment r
               left join public.team t on t.id = r.team_id
              where r.person_id = members.id
                and r.role = any (target.roles)
                and r.permission is null
                and r.active
                and r.revoked_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())
                and (r.season_id = target.season_id or t.season_id = target.season_id)))
    union
    select members.id
      from members
      cross join target
     where members.id = any (target.people)
  )
  select p.id, p.given_name, p.family_name, p.locale, c.email, m.team_id, t.name
    from chosen
    cross join target
    join public.person p on p.id = chosen.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
    left join public.team_member m on m.person_id = p.id and m.season_id = target.season_id
    left join public.team t on t.id = m.team_id
   order by p.family_name, p.given_name, p.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- A delegation's end follows its source alone (docs/slices/P2-11.md, choices 3 and 5).
-- ---------------------------------------------------------------------------------------------------------

-- The guard of 0042. Its last check refused a change of the end only on one's own row or in a system context,
-- so a granter of the role (`roles.assign`) could move a delegation's end past its source's, or take it away,
-- with a statement of their own; only `changeAssignmentEnd` in code refused it. A change of a delegation's end
-- is now refused unless it is the one 0042's `role_assignment_follow_source` writes: brought back to its
-- source's end.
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
-- The chat's roster question (docs/slices/P2-14.md).
-- ---------------------------------------------------------------------------------------------------------

-- 0047. It checked no context: any `app_rw` session, in any context or none, could ask of any person id
-- whether they are an accepted applicant, a team member or staff of a season the chat serves, read past the
-- row security of those tables. Its callers ask it under `chat.reset_access` (`requestReset`, the policy
-- `chat_reset_request_ask`, `chat_people`); it now answers false in any other context but the chat
-- service's, as `chat_seasons` does.
create or replace function chat_in_roster(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select (coalesce(public.ctx_system() = 'chat-service', false) or public.ctx_has('chat.reset_access'))
     and exists (
       select
         from public.season s
        where public.chat_serves(s.id)
          and chat_in_roster.person in (select public.chat_season_people(s.id))
     )
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The health group of an archived season (docs/slices/P1-13.md, decision 14).
-- ---------------------------------------------------------------------------------------------------------

-- 0042. It never read the season's state: in an archived season it opened health to a Director or a
-- Coordinator, whom the policy `application_medical_staff` (0031) then showed no row, so the page drew
-- "Nothing was given" for a group it could not read. It now closes `applications.read_medical` in an archived
-- season, as that policy does.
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
             )
           end
  )
$$;
