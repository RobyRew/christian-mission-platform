-- The hardening reviews H2 and H3 (docs/hardening.md, "Hardening review H2 and H3"): the teams of 0033 and
-- the teams of an archived season.
--
-- What was at fault, and what changes:
--
-- - P2-03.1: the policy `person_team_level` (0033) let a context made for `teams.manage` update the whole row
--   of a person accepted in a season it reaches, and `app_rw` holds column rights on their name, birth date,
--   country, region, city, sizes and language for the person's own row (0021, 0034): such a context rewrote
--   all of them. The policy goes; the level is set by `team_set_level`, an owner's function that writes that
--   column alone, under the same reach and the guard of 0065. A new guard `person_team_guard` refuses, in a
--   context made for `teams.manage`, a change of any column of a person but `experience_level`, whoever runs
--   the statement, and a change of the level by any statement but the owner's: a context that also holds
--   `applications.decide` for the organisation reaches people without an account through `person_merge`
--   (0032). `app_rw` keeps its column right, so that a write of one's own level is still refused by
--   `person_experience_guard`, as 0065 has it.
-- - P2-03.2: the policy `person_team_read` (0033) opened every column of those people (birth date, city,
--   account, suspension) to a context made for `teams.manage`, where the board draws only what
--   `team_candidates` gives. It goes. Its one reader was the board's `setLevel` (its WHERE and RETURNING read
--   the row), which now calls `team_set_level`; the board, the team pages and the functions of 0033 and later
--   read people through owner's functions (`team_candidates`, `team_announcements`, `own_teams`,
--   `team_roster`, `task_people`, `money_names`) that do not use the policy.
-- - P2-03.3: the policy `team_own_role` (0033) counted any assignment of the person on the team, a revoked or
--   ended one too, in any of their contexts: a leader moved out of a team read its row (album link included)
--   for good. It now counts an assignment that is not revoked, has begun and has not ended, in the person's
--   own context. A Team Leader waiting for their second factor (inactive, 03 §4) still counts: the
--   second-factor page names the team of the role it asks them to activate (apps/app/src/activation.ts),
--   and the person is a published member of that team, who reads the same through `own_teams`.
-- - P2-03.4: `team_member_guard` (0033) returned early for an update that changed neither team nor function,
--   before its self and archived checks, and let `notified_at` be set back to null: a membership's mark was
--   cleared, also in an archived season and on the actor's own membership. The self and archived checks now
--   come before that return, and a mark once set does not change (a change of team or function still clears
--   it, as 0033 does). The delete path is as 0033 left it: a person whose application stopped being accepted
--   leaves first, which is how a season's deletion (0064) removes the members of an archived season.
--   One change of one's own row passes the self check: the mark that one was told, set from null to now()
--   with nothing else of the row changed. The announcement (packages/season/src/teams/publish.ts) marks every
--   member it tells, and a staff member who announces may be placed in a team of that season: with the self
--   check on their own mark, their announcement was refused as a whole. The mark is kept rather than their
--   row left out of the announcement, because a member left out is never told (no email, and the board asks
--   again at every announcement); the mark moves nobody and gives no role, and it is set once to now(), so it
--   is neither cleared nor dated by anyone. Placing, moving or removing oneself and one's own function stay
--   refused.
-- - P2-03.5: `role_assignment_change` (0016) let a context made for `roles.assign` revoke or end any
--   assignment, Team Leader and Assistant Leader included, which only the sync of their team gives and takes
--   (03 §4: automatic roles are never granted, revoked or delegated by hand). `role_assignment_guard` (0065)
--   now refuses a change of the end or the revocation of a team role in a context made for `roles.assign`,
--   and any such change but the sync's (`team_roles_sync`, a role its function no longer wants), the
--   erasure's (0065), a delegation following its source (0042) and a delegator revoking their own delegation
--   (packages/db/src/delegations.ts `revokeDelegation`).
-- - P4-01.1: `team_publication` had no check of its season's state: a publication inserted in an archived
--   season gave Team Leader and Assistant Leader roles there (`team_publication_roles`), and an announcement
--   was written there. The guard `team_publication_guard` refuses both.
-- - P4-01.2: the table `team` had no trigger, and `team_manage` (0033) lets a context made for `teams.manage`
--   insert, change and remove a team in any state of its season. The guard `team_guard` refuses all three in
--   an archived season; a delete under the system context `retention` passes, as 0064 lets the deletion of
--   a season's personal data through the task guards.
--
-- `role_assignment_guard` and `team_member_guard` are the functions of their last migrations (0065 and 0033),
-- every clause kept, with the change named above.

-- ---------------------------------------------------------------------------------------------------------
-- P2-03.1 and P2-03.2. The experience level, and nothing else of a person, under teams.manage.
-- ---------------------------------------------------------------------------------------------------------

drop policy person_team_read on person;
drop policy person_team_level on person;

-- The owner's update of a level, for `team_set_level` below: the reach 0033 gave `app_rw`.
create policy person_team_level_owner on person
  for update to migrator
  using (ctx_for('teams.manage') and person_in_team_reach(id))
  with check (ctx_for('teams.manage') and person_in_team_reach(id));

-- Sets, or clears, the experience level of a person accepted for a season the context reaches for
-- teams.manage; false for anyone else. `person_experience_guard` (0065) refuses one's own level.
create function team_set_level(person uuid, level smallint) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not coalesce(public.ctx_for('teams.manage'), false)
     or not public.person_in_team_reach(team_set_level.person) then
    return false;
  end if;
  update public.person p set experience_level = team_set_level.level where p.id = team_set_level.person;
  return found;
end
$$;

revoke execute on function team_set_level(uuid, smallint) from public;
grant execute on function team_set_level(uuid, smallint) to app_rw;

-- In a context made for teams.manage, a person's row changes in its experience level alone, whoever runs
-- the statement and through whichever policy; and the level only by the owner's statement, `team_set_level`.
create function person_team_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and public.ctx_purpose() is not distinct from 'teams.manage' then
    if (to_jsonb(new) - 'experience_level') is distinct from (to_jsonb(old) - 'experience_level') then
      raise exception 'Under teams.manage a person changes in their experience level alone'
        using errcode = '23514', constraint = 'person_team_guard';
    end if;
    if new.experience_level is distinct from old.experience_level
       and current_user <> (
         select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid
       ) then
      raise exception 'Under teams.manage the level is set through team_set_level'
        using errcode = '23514', constraint = 'person_team_guard';
    end if;
  end if;
  return new;
end
$$;

revoke execute on function person_team_guard() from public;

create trigger person_team_guard
  before update on person
  for each row execute function person_team_guard();
alter table person enable always trigger person_team_guard;

-- ---------------------------------------------------------------------------------------------------------
-- P2-03.3. A team's row is read by a person through a role of theirs on it that stands, in their own context.
-- ---------------------------------------------------------------------------------------------------------

drop policy team_own_role on team;

-- The name of a team on the second-factor page: a person reads, in their own context, the teams they hold a
-- role in that is not revoked, has begun and has not ended (active, or waiting for their second factor).
create policy team_own_role on team
  for select to app_rw
  using (
    ctx_purpose() is null
    and exists (
      select from role_assignment a
       where a.team_id = team.id
         and a.person_id = ctx_person()
         and a.revoked_at is null
         and a.starts_at <= now()
         and (a.ends_at is null or a.ends_at > now())
    )
  );

-- ---------------------------------------------------------------------------------------------------------
-- P2-03.4. 0033's guard of a membership: the self and archived checks before any early return, and a mark
-- set once.
-- ---------------------------------------------------------------------------------------------------------

create or replace function team_member_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  accepted boolean;
  -- An update that writes the first mark of the membership and changes nothing else of it.
  first_mark boolean := false;
begin
  if tg_op = 'DELETE' then
    accepted := exists (
      select from public.application a
       where a.person_id = old.person_id and a.season_id = old.season_id and a.status = 'accepted'
    );
    -- A person whose application stopped being accepted leaves, whoever moved the status.
    if not accepted then
      return old;
    end if;
    if person is not null and person = old.person_id then
      raise exception 'Nobody takes themselves out of a team'
        using errcode = '23514', constraint = 'team_member_self';
    end if;
    if exists (select from public.season s where s.id = old.season_id and s.state = 'archived') then
      raise exception 'The teams of an archived season do not change'
        using errcode = '23514', constraint = 'team_member_archived';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.person_id is distinct from old.person_id
       or new.season_id is distinct from old.season_id
       or new.placed_by is distinct from old.placed_by
       or new.created_at is distinct from old.created_at then
      raise exception 'What a membership is does not change: its person, its season and who placed them'
        using errcode = '23514', constraint = 'team_member_guard';
    end if;
    first_mark := old.notified_at is null
                  and new.notified_at is not null
                  and (to_jsonb(new) - 'notified_at') = (to_jsonb(old) - 'notified_at');
  end if;

  -- 0066: these two come before the return of an unchanged membership below, which let a mark be written on
  -- one's own membership and in an archived season. One's own first mark passes the self check (see the
  -- header): the announcement marks the announcer's own membership with the others. That it is now() is
  -- checked below with every mark.
  if person is not null and person = new.person_id and not first_mark then
    raise exception 'Nobody places themselves in a team or chooses their own function'
      using errcode = '23514', constraint = 'team_member_self';
  end if;
  if exists (select from public.season s where s.id = new.season_id and s.state = 'archived') then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_member_archived';
  end if;

  if tg_op = 'UPDATE' then
    if new.team_id is not distinct from old.team_id and new.function is not distinct from old.function then
      -- Telling the person is the one change of an unchanged membership, once: a mark is set to the moment
      -- it is written and is then kept (0066: 0033 let it be set back to null). A write outside every context
      -- is the seed's or a superuser's, which writes the moment it was told.
      if public.ctx_live()
         and ((old.notified_at is not null and new.notified_at is distinct from old.notified_at)
              or (new.notified_at is not null and new.notified_at <> now())) then
        raise exception 'A member is told once, now, and the mark stays'
          using errcode = '23514', constraint = 'team_member_guard';
      end if;
      return new;
    end if;
    -- A new team or function is not yet told.
    new.notified_at := null;
    new.updated_at := now();
  elsif public.ctx_live() then
    new.notified_at := null;
  end if;

  if not exists (
    select from public.application a
     where a.person_id = new.person_id and a.season_id = new.season_id and a.status = 'accepted'
  ) then
    raise exception 'Only a person accepted for the season is placed in one of its teams'
      using errcode = '23514', constraint = 'team_member_candidate';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-03.5. 0065's guard of an assignment: a team role changes only by the sync of its team.
-- ---------------------------------------------------------------------------------------------------------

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
  -- The erasure of its person revokes it (0065): the owner's function under `retention`, of a person (or a
  -- record merged into one) whose erasure is decided and not yet carried out, setting `revoked_at` alone.
  -- The tests are nested so that the erasure is read only for the owner's statement.
  if new.revoked_at is not null
     and new.revoked_by is null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and public.ctx_system() is not distinct from 'retention' then
    if current_user = (
         select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid
       ) then
      if exists (
        select
          from public.person p
          join public.erasure e on e.person_id = p.id or e.person_id = p.merged_into
         where p.id = old.person_id and e.state = 'scheduled'
      ) then
        return new;
      end if;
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

-- ---------------------------------------------------------------------------------------------------------
-- P4-01.1 and P4-01.2. Nothing of an archived season's teams changes.
-- ---------------------------------------------------------------------------------------------------------

-- No publication and no announcement in an archived season: the publication gives team roles there.
create function team_publication_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select from public.season s
     where s.id in (new.season_id, case when tg_op = 'UPDATE' then old.season_id end)
       and s.state = 'archived'
  ) then
    raise exception 'The teams of an archived season are not published or announced'
      using errcode = '23514', constraint = 'team_publication_archived';
  end if;
  return new;
end
$$;

revoke execute on function team_publication_guard() from public;

create trigger team_publication_guard
  before insert or update on team_publication
  for each row execute function team_publication_guard();
alter table team_publication enable always trigger team_publication_guard;

-- No team of an archived season is added, changed or removed. Under `retention` a removal passes: the
-- deletion of a season's personal data runs in its archived season (0064).
create function team_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' and public.ctx_system() is not distinct from 'retention' then
    return old;
  end if;
  if exists (
    select from public.season s
     where s.id in (
             case when tg_op in ('INSERT', 'UPDATE') then new.season_id end,
             case when tg_op in ('UPDATE', 'DELETE') then old.season_id end
           )
       and s.state = 'archived'
  ) then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

revoke execute on function team_guard() from public;

create trigger team_guard
  before insert or update or delete on team
  for each row execute function team_guard();
alter table team enable always trigger team_guard;
