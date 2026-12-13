-- docs/slices/P2-03.md: locations, teams, their members and functions, the publication of a season's
-- assignments, the experience level of a person, and the roles that follow the functions (TEA-01 to TEA-06).
--
-- What the database holds here, whoever wrote the statements: only a person accepted for the season is in one
-- of its teams, in one team of a season at most; nobody places themselves or sets their own level; a team of an
-- archived season does not change; a member's own team is theirs to read only once the season's assignments
-- are published; a published leader holds Team Leader for the team, an assistant leader Assistant Leader, and
-- loses it when the function, the team or the membership goes.

-- ---------------------------------------------------------------------------------------------------------
-- The experience level (TEA-02; A-19, I-11): stored and shown, nothing derived from it.
-- ---------------------------------------------------------------------------------------------------------

alter table person add column experience_level smallint check (experience_level between 1 and 3);

-- ---------------------------------------------------------------------------------------------------------
-- Reach: a context made for a permission that holds it for the organisation, or names the season.
-- ---------------------------------------------------------------------------------------------------------

create function season_in_reach(permission text, season uuid) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has(permission), false)
      or (coalesce(public.ctx_for(permission), false)
          and coalesce(season = any (public.ctx_seasons()), false))
$$;

revoke execute on function season_in_reach(text, uuid) from public;
grant execute on function season_in_reach(text, uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The catalogue of locations (TEA-01). Class C1: places, no person.
-- ---------------------------------------------------------------------------------------------------------

create table location (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120 and name !~ '[\u0001-\u001F\u007F-\u009F]'),
  -- The village or town and its district.
  place text check (char_length(place) between 1 and 200 and place !~ '[\u0001-\u001F\u007F-\u009F]'),
  -- What the teams going there should know: how to reach it, the hall, the host church.
  note text check (
    char_length(note) between 1 and 1000 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  archived boolean not null default false,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index location_name on location (fold_text(name));

alter table location enable row level security;
alter table location force row level security;

grant select on location to app_rw;
grant insert (name, place, note) on location to app_rw;
grant update (name, place, note, archived, version, updated_at) on location to app_rw;

-- Read by a context made for the teams, wherever it reaches: a team names its location.
create policy location_teams_read on location
  for select to app_rw
  using (ctx_for('teams.manage') or ctx_for('teams.read'));

-- Written by whoever holds teams.manage somewhere (the slice's choice 2).
create policy location_teams_add on location
  for insert to app_rw
  with check (
    ctx_for('teams.manage') and (ctx_has('teams.manage') or cardinality(ctx_seasons()) > 0)
  );
create policy location_teams_change on location
  for update to app_rw
  using (ctx_for('teams.manage') and (ctx_has('teams.manage') or cardinality(ctx_seasons()) > 0))
  with check (
    ctx_for('teams.manage') and (ctx_has('teams.manage') or cardinality(ctx_seasons()) > 0)
  );

create policy location_owner on location
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- Teams (TEA-01): a location in a season. Class C1: structures, no person.
-- ---------------------------------------------------------------------------------------------------------

-- An age group is a range of whole years from 0 to 18; a team has at most eight (the slice's choice 7).
create function team_age_groups(value jsonb) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'array' then
      jsonb_array_length(value) <= 8
      -- A case is read in its order: each test runs only on what the ones before it let through.
      and not exists (
        select from jsonb_array_elements(value) as item (body)
         where case
                 when jsonb_typeof(item.body) is distinct from 'object' then true
                 when (select count(*) from jsonb_object_keys(item.body)) <> 2 then true
                 when jsonb_typeof(item.body -> 'from') is distinct from 'number' then true
                 when jsonb_typeof(item.body -> 'to') is distinct from 'number' then true
                 when (item.body ->> 'from') !~ '^[0-9]{1,2}$' then true
                 when (item.body ->> 'to') !~ '^[0-9]{1,2}$' then true
                 else (item.body ->> 'from')::integer > (item.body ->> 'to')::integer
                      or (item.body ->> 'to')::integer > 18
               end
      )
    else false
  end
$$;

grant execute on function team_age_groups(jsonb) to app_rw;

create table team (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  location_id uuid not null references location (id),
  name text not null check (char_length(name) between 1 and 120 and name !~ '[\u0001-\u001F\u007F-\u009F]'),
  expected_children integer check (expected_children between 0 and 9999),
  age_groups jsonb not null default '[]' check (team_age_groups(age_groups)),
  -- The team's external photo album for the season (TEA-05, I-16).
  album_url text check (char_length(album_url) <= 500 and album_url ~ '^https://[^[:space:]<>"]+$'),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_location_once unique (season_id, location_id),
  constraint team_of_season unique (id, season_id)
);

create unique index team_name on team (season_id, fold_text(name));

alter table team enable row level security;
alter table team force row level security;

grant select, delete on team to app_rw;
grant insert (season_id, location_id, name, expected_children, age_groups, album_url) on team to app_rw;
grant update (name, location_id, expected_children, age_groups, album_url, version, updated_at)
  on team to app_rw;

create policy team_manage on team
  for all to app_rw
  using (season_in_reach('teams.manage', season_id))
  with check (season_in_reach('teams.manage', season_id));

create policy team_read on team
  for select to app_rw
  using (
    season_in_reach('teams.read', season_id)
    or (ctx_for('teams.read') and id = any (ctx_teams()))
  );

create policy team_owner on team
  for select to migrator
  using (true);

-- The season of a team, for the actor of a role held in it: an id for an id, and nothing else.
create function team_season(team uuid) returns uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.season_id from public.team t where t.id = team_season.team
$$;

revoke execute on function team_season(uuid) from public;
grant execute on function team_season(uuid) to app_rw, worker_rw;

-- The scope of a role held in a team (P-52): the column of its kind, and the check that one is set.
alter table role_assignment add column team_id uuid references team (id);
alter table role_assignment drop constraint role_assignment_scope_type_check;
alter table role_assignment
  add constraint role_assignment_scope_type_check
  check (scope_type in ('org', 'season', 'region', 'team'));
alter table role_assignment drop constraint role_assignment_scope;
alter table role_assignment
  add constraint role_assignment_scope check (
    (scope_type = 'season') = (season_id is not null)
    and (scope_type = 'region') = (region_id is not null)
    and (scope_type = 'team') = (team_id is not null)
  );

create index role_assignment_team on role_assignment (team_id) where team_id is not null;

-- The name of a team on the second-factor page: a person reads the teams they hold a role in.
create policy team_own_role on team
  for select to app_rw
  using (
    exists (
      select from role_assignment a where a.team_id = team.id and a.person_id = ctx_person()
    )
  );

-- ---------------------------------------------------------------------------------------------------------
-- The publication of a season's assignments (TEA-03). Class C1: it names staff, as form_definition does.
-- ---------------------------------------------------------------------------------------------------------

create table team_publication (
  season_id uuid primary key references season (id),
  published_at timestamptz not null default now(),
  published_by uuid not null default ctx_person() references person (id),
  -- The last time the people whose team or function changed were told.
  announced_at timestamptz not null default now(),
  announced_by uuid not null default ctx_person() references person (id)
);

alter table team_publication enable row level security;
alter table team_publication force row level security;

grant select on team_publication to app_rw;
grant insert (season_id) on team_publication to app_rw;
grant update (announced_at, announced_by) on team_publication to app_rw;

create policy team_publication_read on team_publication
  for select to app_rw
  using (season_in_reach('teams.read', season_id) or season_in_reach('teams.manage', season_id));

create policy team_publication_publish on team_publication
  for insert to app_rw
  with check (
    season_in_reach('teams.manage', season_id)
    and published_by = ctx_person()
    and announced_by = ctx_person()
    and published_at = now()
    and announced_at = now()
  );

create policy team_publication_announce on team_publication
  for update to app_rw
  using (season_in_reach('teams.manage', season_id))
  with check (
    season_in_reach('teams.manage', season_id) and announced_by = ctx_person() and announced_at = now()
  );

create policy team_publication_owner on team_publication
  for select to migrator
  using (true);

-- Whether a season's assignments are published, under any context.
create function team_published(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select from public.team_publication p where p.season_id = team_published.season)
$$;

revoke execute on function team_published(uuid) from public;
grant execute on function team_published(uuid) to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Members and their function (TEA-02, TEA-03). Class C2: who is in which team.
-- ---------------------------------------------------------------------------------------------------------

create table team_member (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  season_id uuid not null references season (id),
  person_id uuid not null references person (id),
  function text not null default 'helper' check (
    function in ('leader', 'assistant_leader', 'teacher', 'helper', 'other')
  ),
  placed_by uuid default ctx_person() references person (id),
  -- When the person was told of this team and function; cleared by a change of either.
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_member_team foreign key (team_id, season_id) references team (id, season_id),
  constraint team_member_once unique (team_id, person_id),
  -- One team of a season (the slice's choice 1).
  constraint team_member_one_team unique (season_id, person_id)
);

create index team_member_person on team_member (person_id);

alter table team_member enable row level security;
alter table team_member force row level security;

grant select, delete on team_member to app_rw;
grant insert (team_id, season_id, person_id, function) on team_member to app_rw;
grant update (team_id, function, notified_at, updated_at) on team_member to app_rw;

create policy team_member_manage on team_member
  for all to app_rw
  using (season_in_reach('teams.manage', season_id))
  with check (season_in_reach('teams.manage', season_id));

create policy team_member_read on team_member
  for select to app_rw
  using (
    season_in_reach('teams.read', season_id)
    or (ctx_for('teams.read') and team_id = any (ctx_teams()))
  );

-- A person's own membership, once the season's assignments are published.
create policy team_member_own on team_member
  for select to app_rw
  using (person_id = ctx_person() and team_published(season_id));

create policy team_member_owner on team_member
  for select to migrator
  using (true);
create policy team_member_owner_leave on team_member
  for delete to migrator
  using (true);

-- What no statement may do to a membership, whoever runs it (the slice's choices 1 and 5).
create function team_member_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  accepted boolean;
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
    if new.team_id is not distinct from old.team_id and new.function is not distinct from old.function then
      -- Telling the person is the one change of an unchanged membership. A write outside every context is
      -- the seed's or a superuser's, which writes the moment it was told.
      if new.notified_at is not null and new.notified_at <> now() and public.ctx_live() then
        raise exception 'A member is told now, never at another moment'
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

  if person is not null and person = new.person_id then
    raise exception 'Nobody places themselves in a team or chooses their own function'
      using errcode = '23514', constraint = 'team_member_self';
  end if;
  if not exists (
    select from public.application a
     where a.person_id = new.person_id and a.season_id = new.season_id and a.status = 'accepted'
  ) then
    raise exception 'Only a person accepted for the season is placed in one of its teams'
      using errcode = '23514', constraint = 'team_member_candidate';
  end if;
  if exists (select from public.season s where s.id = new.season_id and s.state = 'archived') then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_member_archived';
  end if;
  return new;
end
$$;

revoke execute on function team_member_guard() from public;

create trigger team_member_guard
  before insert or update or delete on team_member
  for each row execute function team_member_guard();
alter table team_member enable always trigger team_member_guard;

-- ---------------------------------------------------------------------------------------------------------
-- The roles that follow a function (TEA-06; 03 §4). Given once the season's assignments are published; Team
-- Leader is a staff role and is stored waiting for the person's second factor, Assistant Leader is not.
-- ---------------------------------------------------------------------------------------------------------

create policy role_assignment_team_grant on role_assignment
  for insert to migrator
  with check (
    role in ('team_leader', 'assistant_leader')
    and scope_type = 'team'
    and granted_by is null
    and delegated_from is null
    and reason is null
    and ends_at is null
    and revoked_at is null
    and revoked_by is null
  );
create policy role_assignment_team_end on role_assignment
  for update to migrator
  using (role in ('team_leader', 'assistant_leader') and scope_type = 'team')
  with check (role in ('team_leader', 'assistant_leader') and scope_type = 'team');

-- The role a function gives in its team, or nothing.
create function team_role_of(function text) returns text
language sql immutable
as $$
  select case function when 'leader' then 'team_leader' when 'assistant_leader' then 'assistant_leader' end
$$;

grant execute on function team_role_of(text) to app_rw, worker_rw;

-- Whether a person is now, by a published membership, in the function that gives `role` in `team`.
create function team_role_wanted(person uuid, team uuid, role text) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.team_member m
     where m.person_id = team_role_wanted.person
       and m.team_id = team_role_wanted.team
       and public.team_role_of(m.function) = team_role_wanted.role
       and public.team_published(m.season_id)
  )
$$;

revoke execute on function team_role_wanted(uuid, uuid, text) from public;
grant execute on function team_role_wanted(uuid, uuid, text) to app_rw, worker_rw;

-- Brings a person's team roles of a season in step with their published membership: revokes what no
-- membership wants any more and gives what it wants and they do not hold.
create function team_roles_sync(person uuid, season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  for changed in
    update public.role_assignment s
       set revoked_at = now(), revoked_by = public.ctx_person()
     where s.person_id = team_roles_sync.person
       and s.scope_type = 'team'
       and s.role in ('team_leader', 'assistant_leader')
       and s.revoked_at is null
       and (s.ends_at is null or s.ends_at > now())
       and exists (
         select from public.team t where t.id = s.team_id and t.season_id = team_roles_sync.season
       )
       and not public.team_role_wanted(s.person_id, s.team_id, s.role)
    returning s.id
  loop
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id)
      values ('role_assignment.revoke', 'role_assignment', changed::text);
    end if;
  end loop;

  if not public.team_published(team_roles_sync.season) then
    return;
  end if;
  for changed in
    insert into public.role_assignment (person_id, role, scope_type, team_id, active)
    select m.person_id, public.team_role_of(m.function), 'team', m.team_id,
           -- Team Leader waits for a second factor (03 §4); Assistant Leader is no staff role.
           m.function = 'assistant_leader'
      from public.team_member m
     where m.person_id = team_roles_sync.person
       and m.season_id = team_roles_sync.season
       and public.team_role_of(m.function) is not null
       and not exists (
         select from public.role_assignment s
          where s.person_id = m.person_id
            and s.team_id = m.team_id
            and s.role = public.team_role_of(m.function)
            and s.revoked_at is null
            and (s.ends_at is null or s.ends_at > now())
       )
    returning id
  loop
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id)
      values ('role_assignment.grant', 'role_assignment', changed::text);
    end if;
  end loop;
end
$$;

revoke execute on function team_roles_sync(uuid, uuid) from public;

create function team_member_roles() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.team_roles_sync(old.person_id, old.season_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.team_roles_sync(new.person_id, new.season_id);
  end if;
  return null;
end
$$;

revoke execute on function team_member_roles() from public;

create trigger team_member_roles
  after insert or update of team_id, function or delete on team_member
  for each row execute function team_member_roles();
alter table team_member enable always trigger team_member_roles;

create function team_publication_roles() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member uuid;
begin
  for member in
    select distinct m.person_id from public.team_member m where m.season_id = new.season_id
  loop
    perform public.team_roles_sync(member, new.season_id);
  end loop;
  return null;
end
$$;

revoke execute on function team_publication_roles() from public;

create trigger team_publication_roles
  after insert on team_publication
  for each row execute function team_publication_roles();
alter table team_publication enable always trigger team_publication_roles;

-- A person whose application stops being accepted leaves their team of that season, whoever moved the status.
create function application_team_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.status = 'accepted' and new.status is distinct from 'accepted' then
    delete from public.team_member m
     where m.person_id = new.person_id and m.season_id = new.season_id;
  end if;
  return null;
end
$$;

revoke execute on function application_team_leave() from public;

create trigger application_team_leave
  after update of status on application
  for each row execute function application_team_leave();
alter table application enable always trigger application_team_leave;

-- The guard of an assignment, as 0031 left it, with the team's column among what never changes and one more
-- revocation a person may cause on their own assignment: a team role whose function they no longer hold
-- there, after their application stopped being accepted.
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
-- The level, set by staff in a context made for the teams, never on themselves (TEA-02; the slice's choice 5).
-- ---------------------------------------------------------------------------------------------------------

-- Whether a person has an accepted application of a season the context reaches for teams.manage.
create function person_in_team_reach(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.person_id = person_in_team_reach.person
       and a.status = 'accepted'
       and public.season_in_reach('teams.manage', a.season_id)
  )
$$;

revoke execute on function person_in_team_reach(uuid) from public;
grant execute on function person_in_team_reach(uuid) to app_rw;

grant update (experience_level) on person to app_rw;

create policy person_team_read on person
  for select to app_rw
  using (ctx_for('teams.manage') and person_in_team_reach(id));
create policy person_team_level on person
  for update to app_rw
  using (ctx_for('teams.manage') and person_in_team_reach(id))
  with check (ctx_for('teams.manage') and person_in_team_reach(id));

create function person_experience_guard() returns trigger
language plpgsql
as $$
begin
  if new.experience_level is distinct from old.experience_level
     and public.ctx_live()
     and (public.ctx_purpose() is distinct from 'teams.manage' or new.id = public.ctx_person()) then
    raise exception 'The experience level is set by staff who place people, and never on oneself'
      using errcode = '23514', constraint = 'person_experience_guard';
  end if;
  return new;
end
$$;

create trigger person_experience_guard
  before update of experience_level on person
  for each row execute function person_experience_guard();
alter table person enable always trigger person_experience_guard;

-- ---------------------------------------------------------------------------------------------------------
-- What crosses a context, as only what a screen draws.
-- ---------------------------------------------------------------------------------------------------------

-- The people accepted for a season, as the board and the views draw them: names, age on the season's first
-- day, languages, region, level, wishes. Nothing unless the context reaches the season for the teams.
create function team_candidates(season uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  age integer,
  minor boolean,
  languages text[],
  other_language text,
  region uuid,
  experience_level smallint,
  serve_with text,
  preferred_location text,
  returnee boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.person_id,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         extract(year from age(
           s.starts_on::timestamp,
           case when a.core ->> 'birthDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  and pg_input_is_valid(a.core ->> 'birthDate', 'date')
                then (a.core ->> 'birthDate')::date::timestamp end))::integer,
         a.minor,
         case when jsonb_typeof(a.core -> 'languages') = 'array'
              then array(select jsonb_array_elements_text(a.core -> 'languages'))
              else '{}'::text[] end,
         nullif(a.core ->> 'otherLanguage', ''),
         a.region_id,
         p.experience_level,
         nullif(a.core ->> 'serveWith', ''),
         nullif(a.core ->> 'preferredLocation', ''),
         a.returnee
    from public.application a
    join public.season s on s.id = a.season_id
    join public.person p on p.id = a.person_id
   where a.season_id = team_candidates.season
     and a.status = 'accepted'
     and (public.season_in_reach('teams.manage', team_candidates.season)
          or public.season_in_reach('teams.read', team_candidates.season))
$$;

-- Whom a publication or an announcement tells: the members of the season not yet told, with their language
-- and verified address (none when they have none). Only in a context made for teams.manage that reaches the
-- season, once its assignments are published.
create function team_announcements(season uuid)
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
     and public.ctx_for('teams.manage')
     and public.season_in_reach('teams.manage', team_announcements.season)
     and public.team_published(team_announcements.season)
   order by t.name, p.family_name, p.given_name, m.id
$$;

-- The context's person's published teams (TEA-05): in their own context only.
create function own_teams()
returns table (
  team uuid,
  season uuid,
  season_slug text,
  season_name jsonb,
  season_state text,
  starts_on date,
  team_name text,
  location_name text,
  location_place text,
  album_url text,
  expected_children integer,
  age_groups jsonb,
  function text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, s.id, s.slug, s.name, s.state, s.starts_on, t.name, l.name, l.place, t.album_url,
         t.expected_children, t.age_groups, m.function
    from public.team_member m
    join public.team t on t.id = m.team_id
    join public.season s on s.id = m.season_id
    join public.location l on l.id = t.location_id
   where m.person_id = public.ctx_person()
     and public.ctx_purpose() is null
     and public.team_published(m.season_id)
   order by s.starts_on desc nulls last, s.id
$$;

-- The roster of a published team the context's person is a member of, in their own context: names and
-- functions, and the verified address and phone of its leaders and assistant leaders (the slice's choice 6).
create function team_roster(team uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  function text,
  email text,
  phone text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, p.given_name, p.family_name, m.function,
         case when m.function in ('leader', 'assistant_leader') then c.email end,
         case when m.function in ('leader', 'assistant_leader') then c.phone end
    from public.team_member m
    join public.person p on p.id = m.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where m.team_id = team_roster.team
     and public.ctx_purpose() is null
     and public.team_published(m.season_id)
     and exists (
       select from public.team_member own
        where own.team_id = team_roster.team and own.person_id = public.ctx_person()
     )
   order by case m.function
              when 'leader' then 0 when 'assistant_leader' then 1 when 'teacher' then 2
              when 'helper' then 3 else 4 end,
            p.family_name, p.given_name, m.person_id
$$;

revoke execute on function
  team_candidates(uuid),
  team_announcements(uuid),
  own_teams(),
  team_roster(uuid)
  from public;
grant execute on function
  team_candidates(uuid),
  team_announcements(uuid),
  own_teams(),
  team_roster(uuid)
  to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The email that tells a member (docs/slices/P1-14.md, decision 2: `team.assignment_published`) is queued
-- through the outbox's policy of 0010 in the publisher's context; nothing here.
-- ---------------------------------------------------------------------------------------------------------
