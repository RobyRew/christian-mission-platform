-- Delegation, the role editor and the digest of one season (docs/slices/P2-11.md; docs/plan/01-product.md
-- ADM-01, ADM-02, COM-06; docs/plan/03-data-and-permissions.md §2 "Access", §3 and §4).
--
-- What the database holds here, whoever wrote the statements: a delegator passes only a role they hold now,
-- or one permission of it, in its own scope, to someone else, never past its end, and a delegation follows
-- its source when that is revoked or shortened; the roles and what they hold are written only in a context
-- made for `roles.define`, and the System Admin's permissions by no one; a person's choice of one season's
-- digest is theirs alone.

-- ---------------------------------------------------------------------------------------------------------
-- Delegation (choices 1 to 5).
-- ---------------------------------------------------------------------------------------------------------

-- A delegation of one permission of its role: the assignment gives that permission alone. Null for the
-- whole role, which every assignment but a delegation is.
alter table role_assignment
  add column permission text references permission (key),
  add constraint role_assignment_one_permission check (permission is null or delegated_from is not null);

create index role_assignment_delegated_from on role_assignment (delegated_from)
  where delegated_from is not null;

-- A delegator names the source, the one permission, and a start on a later day.
grant insert (starts_at, delegated_from, permission) on role_assignment to app_rw;

-- A grant still starts at the moment it is made (P-171) and gives the whole role.
alter policy role_assignment_grant on role_assignment
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
      or (ctx_for('roles.assign') and scope_type = 'region' and region_id = any (ctx_regions()))
    )
    and person_id <> ctx_person()
    and granted_by = ctx_person()
    and exists (select 1 from role r where r.key = role_assignment.role and not r.automatic)
    and delegated_from is null
    and permission is null
    and starts_at = now()
    and revoked_at is null
    and revoked_by is null
  );

-- Whether the person of the context may delegate from `source` the row described: the source is theirs, of
-- a role that is delegated (03 §4), stands now, is no delegation itself and gives its whole role; the row is
-- for someone else, of the same role in the same scope, starts now or later, ends no later than the source,
-- and its one permission, if any, is one the role holds. The owner reads the source past row security.
create function delegation_fits(
  source uuid,
  delegate uuid,
  role text,
  scope_type text,
  season uuid,
  region uuid,
  team uuid,
  permission text,
  starts timestamptz,
  ends timestamptz
) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
     where s.id = delegation_fits.source
       and s.person_id = public.ctx_person()
       and s.person_id <> delegation_fits.delegate
       and s.delegated_from is null
       and s.permission is null
       and s.role in ('coordinator', 'treasurer', 'regional_coordinator')
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and s.role = delegation_fits.role
       and s.scope_type = delegation_fits.scope_type
       and s.season_id is not distinct from delegation_fits.season
       and s.region_id is not distinct from delegation_fits.region
       and s.team_id is not distinct from delegation_fits.team
       and delegation_fits.starts >= now()
       and (s.ends_at is null or (delegation_fits.ends is not null and delegation_fits.ends <= s.ends_at))
       and (
         delegation_fits.permission is null
         or exists (
              select from public.role_permission rp
               where rp.role = s.role and rp.permission = delegation_fits.permission
            )
       )
  )
$$;

revoke execute on function
  delegation_fits(uuid, uuid, text, text, uuid, uuid, uuid, text, timestamptz, timestamptz)
  from public;
grant execute on function
  delegation_fits(uuid, uuid, text, text, uuid, uuid, uuid, text, timestamptz, timestamptz)
  to app_rw;

-- A delegator acts in their own context, made for no permission.
create policy role_assignment_delegate on role_assignment
  for insert to app_rw
  with check (
    ctx_purpose() is null
    and delegated_from is not null
    and granted_by = ctx_person()
    and person_id <> ctx_person()
    and revoked_at is null
    and revoked_by is null
    and delegation_fits(
          delegated_from, person_id, role, scope_type, season_id, region_id, team_id, permission,
          starts_at, ends_at)
  );

-- The delegations a person made: read and revoked by them (choice 5).
create policy role_assignment_delegator_read on role_assignment
  for select to app_rw
  using (ctx_purpose() is null and delegated_from is not null and granted_by = ctx_person());

create policy role_assignment_delegator_revoke on role_assignment
  for update to app_rw
  using (
    ctx_purpose() is null
    and delegated_from is not null
    and granted_by = ctx_person()
    and person_id <> ctx_person()
  )
  with check (
    ctx_purpose() is null
    and delegated_from is not null
    and granted_by = ctx_person()
    and revoked_by = ctx_person()
    and revoked_at = now()
  );

-- The names on the delegation page: the people a person delegated to, and those who delegated to them.
create policy person_delegation_read on person
  for select to app_rw
  using (
    ctx_purpose() is null
    and exists (
      select from role_assignment a
       where a.delegated_from is not null
         and (
           (a.person_id = person.id and a.granted_by = ctx_person())
           or (a.granted_by = person.id and a.person_id = ctx_person())
         )
    )
  );

-- A delegation follows its source (choice 3): revoked with it, and brought back to its end when the source
-- is shortened; one that would start at or after that end is revoked. Run by the owner, whatever the
-- context of the change of the source; each change leaves an audit entry when a context is set.
create policy role_assignment_follow on role_assignment
  for update to migrator
  using (delegated_from is not null)
  with check (delegated_from is not null);

create function role_assignment_follow_source() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if new.revoked_at is not null and old.revoked_at is null then
    for changed in
      update public.role_assignment d
         set revoked_at = now(), revoked_by = new.revoked_by
       where d.delegated_from = new.id
         and d.revoked_at is null
         and (d.ends_at is null or d.ends_at > now())
      returning d.id
    loop
      if public.ctx_live() then
        insert into public.audit_event (action, entity, entity_id, fields)
        values ('role_assignment.revoke', 'role_assignment', changed::text, '{revoked_at,revoked_by}');
      end if;
    end loop;
  elsif new.ends_at is not null and new.ends_at is distinct from old.ends_at then
    for changed in
      update public.role_assignment d
         set revoked_at = now(), revoked_by = public.ctx_person()
       where d.delegated_from = new.id
         and d.revoked_at is null
         and d.starts_at >= new.ends_at
         and (d.ends_at is null or d.ends_at > now())
      returning d.id
    loop
      if public.ctx_live() then
        insert into public.audit_event (action, entity, entity_id, fields)
        values ('role_assignment.revoke', 'role_assignment', changed::text, '{revoked_at,revoked_by}');
      end if;
    end loop;
    for changed in
      update public.role_assignment d
         set ends_at = new.ends_at
       where d.delegated_from = new.id
         and d.revoked_at is null
         and d.starts_at < new.ends_at
         and (d.ends_at is null or d.ends_at > new.ends_at)
         and (d.ends_at is null or d.ends_at > now())
      returning d.id
    loop
      if public.ctx_live() then
        insert into public.audit_event (action, entity, entity_id, fields)
        values ('role_assignment.change_end', 'role_assignment', changed::text, '{ends_at}');
      end if;
    end loop;
  end if;
  return null;
end
$$;

create trigger role_assignment_follow_source
  after update of revoked_at, ends_at on role_assignment
  for each row execute function role_assignment_follow_source();
alter table role_assignment enable always trigger role_assignment_follow_source;

-- The guard of 0033, with the one permission among what an assignment is, and the change a delegation
-- takes from its source, also when the delegate is the person who changed the source.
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
-- What an assignment gives: a delegation of one permission gives that permission alone. Each function and
-- policy below reads `role_permission` for an assignment; each is the one of its last migration with that
-- rule added.
-- ---------------------------------------------------------------------------------------------------------

-- 0019.
create or replace function contact_inbox_people()
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
   where public.ctx_has('inbox.manage', array['addressed_to_actor'])
     and (a.permission is null or a.permission = rp.permission)
     and (rp.reach = 'org' or a.scope_type = 'org')
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
   order by p.family_name, p.given_name, p.id
$$;

-- 0026.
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
         )
$$;

-- 0026.
create or replace function contact_message_readers(addressed_person uuid, addressed_role text)
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
   where public.ctx_has('inbox.manage', array['addressed_to_actor'])
     and (a.permission is null or a.permission = rp.permission)
     and (rp.reach = 'org' or a.scope_type = 'org')
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
     and (
       not ('addressed_to_actor' = any (rp.conditions))
       or p.id = contact_message_readers.addressed_person
       or exists (
            select from public.role_assignment held
              join public.role_permission hp on hp.role = held.role and hp.permission = 'inbox.manage'
             where held.person_id = p.id
               and held.role = contact_message_readers.addressed_role
               and (held.permission is null or held.permission = hp.permission)
               and (hp.reach = 'org' or held.scope_type = 'org')
               and held.active
               and held.revoked_at is null
               and held.starts_at <= now()
               and (held.ends_at is null or held.ends_at > now())
          )
     )
   order by p.family_name, p.given_name, p.id
$$;

-- 0031.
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

-- 0031.
alter policy c3_access_reason_give on c3_access_reason
  with check (
    person_id = ctx_person()
    and application_opens(application_id, 'applications.read')
    and not exists (
      select from application a where a.id = application_id and a.person_id = ctx_person()
    )
    and exists (
      select from role_assignment s
        join role_permission p on p.role = s.role
       where s.person_id = ctx_person()
         and (s.permission is null or s.permission = p.permission)
         and 'reason' = any (p.conditions)
         and s.active
         and s.revoked_at is null
         and s.starts_at <= now()
         and (s.ends_at is null or s.ends_at > now())
    )
  );

-- 0038.
create or replace function event_portal_reader(who uuid, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
      join public.role_permission rp on rp.role = a.role and rp.permission = 'portal.read'
     where a.person_id = event_portal_reader.who
       and (a.permission is null or a.permission = rp.permission)
       and public.event_assignment_live(a)
       and (
         event_portal_reader.season is null
         or rp.reach = 'org'
         or a.scope_type = 'org'
         or (a.scope_type = 'season' and a.season_id = event_portal_reader.season)
         or (a.scope_type = 'team' and rp.reach = 'season'
             and public.team_season(a.team_id) = event_portal_reader.season)
       )
  )
$$;

-- 0038: a holder of a role holds the whole role; a delegation of one permission is no holder of it.
create or replace function event_role_holder(who uuid, role text, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
     where a.person_id = event_role_holder.who
       and a.role = event_role_holder.role
       and a.permission is null
       and public.event_assignment_live(a)
       and (
         event_role_holder.season is null
         or a.scope_type in ('org', 'region')
         or (a.scope_type = 'season' and a.season_id = event_role_holder.season)
         or (a.scope_type = 'team' and public.team_season(a.team_id) = event_role_holder.season)
       )
  )
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The role editor (ADM-02; choices 6 to 9). The roles and what they hold stay tables of class C1, read by
-- every service and written by no role of the platform (0007): a change goes through the three functions
-- below, which the owner runs, each only in a context made for `roles.define` plainly. The rules of which
-- change is allowed are code (packages/core/src/access/definitions.ts); what the functions hold beside,
-- whoever calls them: the System Admin's permissions never change (invariant 3), an added role is a staff
-- role held in the organisation, a season or a region, never automatic and never one of the platform's.
-- ---------------------------------------------------------------------------------------------------------

create function role_define_add(key text, name text, scopes text[]) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not coalesce(public.ctx_has('roles.define'), false) then
    raise exception 'A role is added only in a context made for roles.define'
      using errcode = '42501';
  end if;
  if cardinality(scopes) = 0
     or not scopes <@ array['org', 'season', 'region'] then
    raise exception 'An added role is held in the organisation, a season or a region'
      using errcode = '23514', constraint = 'role_define_scopes';
  end if;
  insert into public.role (key, name, system, automatic, staff)
  values (role_define_add.key, role_define_add.name, false, false, true);
  insert into public.role_scope (role, scope_type)
  select role_define_add.key, scope from unnest(scopes) as scope;
end
$$;

create function role_define_grant(role text, permission text, conditions text[], reach text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not coalesce(public.ctx_has('roles.define'), false) then
    raise exception 'A role is changed only in a context made for roles.define'
      using errcode = '42501';
  end if;
  if role_define_grant.role = 'system_admin' then
    raise exception 'The permissions of the System Admin do not change'
      using errcode = '23514', constraint = 'role_define_fixed';
  end if;
  insert into public.role_permission (role, permission, conditions, reach)
  values (role_define_grant.role, role_define_grant.permission, role_define_grant.conditions,
          role_define_grant.reach);
end
$$;

create function role_define_take(role text, permission text) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not coalesce(public.ctx_has('roles.define'), false) then
    raise exception 'A role is changed only in a context made for roles.define'
      using errcode = '42501';
  end if;
  if role_define_take.role = 'system_admin' then
    raise exception 'The permissions of the System Admin do not change'
      using errcode = '23514', constraint = 'role_define_fixed';
  end if;
  delete from public.role_permission rp
   where rp.role = role_define_take.role and rp.permission = role_define_take.permission;
end
$$;

revoke execute on function
  role_define_add(text, text, text[]),
  role_define_grant(text, text, text[], text),
  role_define_take(text, text)
  from public;
grant execute on function
  role_define_add(text, text, text[]),
  role_define_grant(text, text, text[], text),
  role_define_take(text, text)
  to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The digest of one season (COM-06; choice 12). Class C2: a person's own choice. No row means on.
-- ---------------------------------------------------------------------------------------------------------

create table notification_season_pref (
  person_id uuid not null references person (id) on delete cascade,
  season_id uuid not null references season (id),
  kind text not null default 'application_digest' check (kind = 'application_digest'),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (person_id, season_id, kind)
);

alter table notification_season_pref enable row level security;
alter table notification_season_pref force row level security;

create policy notification_season_pref_self on notification_season_pref
  for all to app_rw
  using (person_id = ctx_person())
  with check (person_id = ctx_person());

-- The digest's job reads every choice, as it reads `notification_pref` (0015).
create policy notification_season_pref_digest on notification_season_pref
  for select to worker_rw
  using (ctx_system() = 'digest');

grant select, insert (person_id, season_id, kind, enabled), update (enabled, updated_at)
  on notification_season_pref to app_rw;
grant select on notification_season_pref to worker_rw;
