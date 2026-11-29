-- Granting, changing and revoking a role (docs/slices/P1-02.md; docs/plan/03-data-and-permissions.md §4).
--
-- The rules of who may grant what are code (packages/core/src/access). What the database holds here is
-- what a transaction may touch whoever wrote its statements: a granter acts within the reach of a context
-- made for granting, never on their own assignment, and writes their own id as the granter or the revoker;
-- what an assignment is never changes; a revoked assignment never changes; an assignment is never deleted.

-- A context names the permission it was made for (docs/slices/P1-02.md, decision 22). A context made for a
-- season said only the season: a policy that compares a row's season with ctx_seasons() could not tell a
-- context made for granting from one made for anything else its person holds there. A policy over rows of
-- a scope asks ctx_for() with its permission beside the scope.
create function ctx_purpose() returns text
language sql stable
as $$
  select case when public.ctx_live()
    then nullif(current_setting('platform.purpose', true), '')
  end
$$;

create function ctx_for(permission text, held text[] default '{}') returns boolean
language sql stable
as $$
  select coalesce(permission = public.ctx_purpose(), false)
     and public.ctx_conditions() <@ coalesce(held, '{}')
$$;

grant execute on function ctx_purpose(), ctx_for(text, text[]) to app_rw, worker_rw;

-- The permission of the roles screen (ADM-01), row 34 of the matrix: grant, change the end of and revoke a
-- role, and see the assignments in reach. Who may grant which role is the table of 03 §4, in code.
insert into permission (key) values ('roles.assign');

insert into role_permission (role, permission, conditions, reach) values
  ('system_admin', 'roles.assign', '{}', 'scope'),
  ('director', 'roles.assign', '{}', 'scope'),
  ('coordinator', 'roles.assign', '{}', 'scope');

-- Who revoked an assignment, beside when: the history of the roles screen names both, and a Coordinator
-- reads it there, not in the audit trail. An assignment revoked under a system context has no person.
alter table role_assignment
  add column revoked_by uuid references person (id),
  add constraint role_assignment_revoked_by check (revoked_by is null or revoked_at is not null);

-- A grant starts at the moment of its transaction and comes from nobody else: the columns a granter may
-- not write keep their defaults (the id, the start, the creation; no source of a delegation, not revoked).
grant insert (person_id, role, scope_type, season_id, ends_at, granted_by, reason, active)
  on role_assignment to app_rw;
grant update (ends_at, revoked_at, revoked_by, active) on role_assignment to app_rw;

-- A granter reads the assignments in reach: all of them where the context holds the permission for the
-- organisation, those of a season where it was made for granting and holds that season.
create policy role_assignment_granter_read on role_assignment
  for select to app_rw
  using (
    ctx_has('roles.assign')
    or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
  );

create policy role_assignment_grant on role_assignment
  for insert to app_rw
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    )
    and person_id <> ctx_person()
    and granted_by = ctx_person()
    and exists (select 1 from role r where r.key = role_assignment.role and not r.automatic)
    and delegated_from is null
    and revoked_at is null
    and revoked_by is null
  );

create policy role_assignment_change on role_assignment
  for update to app_rw
  using (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    )
    and person_id <> ctx_person()
  )
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    )
    and person_id <> ctx_person()
    -- A revocation names its granter and the moment it is made: none is left without a name, and none is
    -- dated back or ahead.
    and (revoked_at is null or (revoked_by = ctx_person() and revoked_at = now()))
  );

-- A staff role given to an account without a second factor waits, inactive. The person's own session
-- makes it active once the provider says a second factor is enrolled, and so does the provider's event.
-- What else such a transaction might change of the row is refused by the trigger below.
create policy role_assignment_activate_own on role_assignment
  for update to app_rw
  using (person_id = ctx_person() and not active and revoked_at is null)
  with check (person_id = ctx_person());

-- The event's context reads the assignments that are not revoked, waiting or active: the database checks a
-- changed row against what its context may read, so a row the event activates has to stay in its sight.
create policy role_assignment_webhook_read on role_assignment
  for select to app_rw
  using (ctx_system() = 'idp-webhook' and revoked_at is null);

create policy role_assignment_webhook_activate on role_assignment
  for update to app_rw
  using (ctx_system() = 'idp-webhook' and not active and revoked_at is null)
  with check (ctx_system() = 'idp-webhook');

-- The names on the roles screen. A granter for the organisation reads the people who have an account,
-- to whom a role can be given, and the people who hold an assignment; a granter of a season, the people
-- who hold an assignment in it.
create policy person_granter_read on person
  for select to app_rw
  using (
    (
      ctx_has('roles.assign')
      and (
        account_sub is not null
        or exists (select 1 from role_assignment a where a.person_id = person.id)
      )
    )
    or (
      ctx_for('roles.assign')
      and exists (
        select 1 from role_assignment a
        where a.person_id = person.id
          and a.scope_type = 'season'
          and a.season_id = any (ctx_seasons())
      )
    )
  );

-- What no statement may do to an assignment, whoever runs it. It reads the old row, the new row and the
-- context, and no other row, so row security hides nothing from it.
create function role_assignment_guard() returns trigger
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
     or new.starts_at is distinct from old.starts_at
     or new.granted_by is distinct from old.granted_by
     or new.delegated_from is distinct from old.delegated_from
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'What an assignment is does not change: its person, role, scope, start, granter, source and reason'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.revoked_at is not null then
    raise exception 'A revoked assignment does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- Its history stays as it was: holding the role again is a new assignment.
  if old.ends_at is not null and old.ends_at <= now() then
    raise exception 'An assignment that has ended does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.active and not new.active then
    raise exception 'An active assignment is not made inactive: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- A waiting assignment becomes active in its person's own transaction, or by the provider's event.
  if new.active and not old.active
     and not coalesce(old.person_id = public.ctx_person() or public.ctx_system() = 'idp-webhook', false) then
    raise exception 'A waiting assignment is made active by its own person, or by the event of the identity provider'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- On a person's own assignment, and under a system context, the one change is from waiting to active.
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

create trigger role_assignment_guard
  before update or delete on role_assignment
  for each row execute function role_assignment_guard();

create trigger role_assignment_guard_truncate
  before truncate on role_assignment
  for each statement execute function role_assignment_guard();

alter table role_assignment enable always trigger role_assignment_guard;
alter table role_assignment enable always trigger role_assignment_guard_truncate;
