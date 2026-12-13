-- docs/slices/P3-05.md: the tasks of a team (TSK-01 to TSK-03), their assignees and their checklist items, and
-- the notifications `task_assigned` and `task_due` (COM-09, P-265).
--
-- What the database holds here, whoever wrote the statements: a task belongs to one team of one season; only a
-- member of the team is assigned; a member who leaves the team or moves loses its assignments; an assignee
-- changes the state of their task and ticks its items, and nothing else; nothing of an archived season changes.

-- ---------------------------------------------------------------------------------------------------------
-- Reach.
-- ---------------------------------------------------------------------------------------------------------

-- A context made for tasks.manage that reaches the team's season (a Coordinator, a Director) or names the
-- team (a Team Leader, an Assistant Leader: A-22).
create function task_in_reach(team uuid, season uuid) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_for('tasks.manage'), false)
     and (coalesce(public.season_in_reach('tasks.manage', season), false)
          or coalesce(team = any (public.ctx_teams()), false))
$$;

revoke execute on function task_in_reach(uuid, uuid) from public;
grant execute on function task_in_reach(uuid, uuid) to app_rw;

-- The context's person is a member of the team and its season's assignments are published, in their own
-- context: what a member reads (03 §5, row 32).
create function task_member(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_purpose() is null
     and public.ctx_person() is not null
     and exists (
       select from public.team_member m
        where m.team_id = task_member.team
          and m.person_id = public.ctx_person()
          and public.team_published(m.season_id)
     )
$$;

revoke execute on function task_member(uuid) from public;
grant execute on function task_member(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Tasks (TSK-01). Class C2: a description may name a person, and the task names who made it.
-- ---------------------------------------------------------------------------------------------------------

create table task (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  season_id uuid not null references season (id),
  title text not null check (char_length(title) between 1 and 200 and title !~ '[\u0001-\u001F\u007F-\u009F]'),
  description text check (
    char_length(description) between 1 and 4000
    and description !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  due_on date,
  state text not null default 'todo' check (state in ('todo', 'doing', 'done')),
  -- One optional file of the media store; its download name is kept here, under the row's security.
  attachment_id uuid references media_asset (id),
  attachment_name text check (
    char_length(attachment_name) between 1 and 200 and attachment_name !~ '[\u0001-\u001F\u007F-\u009F/\\]'
  ),
  created_by uuid default ctx_person() references person (id),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  constraint task_team foreign key (team_id, season_id) references team (id, season_id),
  constraint task_of_team unique (id, team_id),
  constraint task_attachment_named check (attachment_name is null or attachment_id is not null),
  constraint task_done_at check ((state = 'done') = (done_at is not null))
);

create index task_team_state on task (team_id, state);
create index task_season on task (season_id);
create index task_attachment on task (attachment_id) where attachment_id is not null;

alter table task enable row level security;
alter table task force row level security;

grant select, delete on task to app_rw;
grant insert (team_id, season_id, title, description, due_on, state, done_at) on task to app_rw;
grant update (
  title, description, due_on, state, attachment_id, attachment_name, version, updated_at, done_at
) on task to app_rw;

create policy task_manage on task
  for all to app_rw
  using (task_in_reach(team_id, season_id))
  with check (task_in_reach(team_id, season_id) and created_by is not distinct from ctx_person());

-- An update by a manager keeps who made the task: the check above names the creator as the actor only for a
-- new row, so an update is checked by this policy too.
create policy task_manage_change on task
  for update to app_rw
  using (task_in_reach(team_id, season_id))
  with check (task_in_reach(team_id, season_id));

create policy task_member_read on task
  for select to app_rw
  using (task_member(team_id));

create policy task_owner on task
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- Assignees (TSK-01, TSK-02). Class C2: a person given a task.
-- ---------------------------------------------------------------------------------------------------------

create table task_assignee (
  task_id uuid not null,
  team_id uuid not null,
  person_id uuid not null references person (id),
  assigned_by uuid default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  -- The due date the person was told of by `task_due` (the slice's choice 6).
  due_told_on date,
  primary key (task_id, person_id),
  constraint task_assignee_task foreign key (task_id, team_id) references task (id, team_id)
    on delete cascade
);

create index task_assignee_person on task_assignee (person_id);
create index task_assignee_team on task_assignee (team_id, person_id);

alter table task_assignee enable row level security;
alter table task_assignee force row level security;

grant select, delete on task_assignee to app_rw;
grant insert (task_id, team_id, person_id) on task_assignee to app_rw;

-- Whether the context's person is an assignee of the task, under any context: the policies of `task` and
-- `task_check_item` ask it without reading `task_assignee` through its own policies.
create function task_assigned(task uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_person() is not null
     and exists (
       select from public.task_assignee a
        where a.task_id = task_assigned.task and a.person_id = public.ctx_person()
     )
$$;

revoke execute on function task_assigned(uuid) from public;
grant execute on function task_assigned(uuid) to app_rw;

create policy task_assignee_manage on task_assignee
  for all to app_rw
  using (task_in_reach(team_id, team_season(team_id)))
  with check (task_in_reach(team_id, team_season(team_id)));

create policy task_assignee_member_read on task_assignee
  for select to app_rw
  using (task_member(team_id));

-- The definer functions and triggers below read, tell and remove assignees as the owner.
create policy task_assignee_owner on task_assignee
  for all to migrator
  using (true)
  with check (true);

-- An assignee moves the state of their own task (TSK-02); `task_guard` holds them to it.
create policy task_assignee_state on task
  for update to app_rw
  using (task_member(team_id) and task_assigned(id))
  with check (task_member(team_id) and task_assigned(id));

-- ---------------------------------------------------------------------------------------------------------
-- Checklist items (TSK-01). Class C2: who ticked an item.
-- ---------------------------------------------------------------------------------------------------------

create table task_check_item (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  team_id uuid not null,
  label text not null check (char_length(label) between 1 and 200 and label !~ '[\u0001-\u001F\u007F-\u009F]'),
  done boolean not null default false,
  done_by uuid references person (id),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  constraint task_check_item_task foreign key (task_id, team_id) references task (id, team_id)
    on delete cascade,
  constraint task_check_item_done check (done = (done_at is not null))
);

create index task_check_item_task on task_check_item (task_id, created_at);

alter table task_check_item enable row level security;
alter table task_check_item force row level security;

grant select, delete on task_check_item to app_rw;
grant insert (task_id, team_id, label) on task_check_item to app_rw;
grant update (label, done, done_by, done_at) on task_check_item to app_rw;

create policy task_check_item_manage on task_check_item
  for all to app_rw
  using (task_in_reach(team_id, team_season(team_id)))
  with check (task_in_reach(team_id, team_season(team_id)));

create policy task_check_item_member_read on task_check_item
  for select to app_rw
  using (task_member(team_id));

create policy task_check_item_tick on task_check_item
  for update to app_rw
  using (task_member(team_id) and task_assigned(task_id))
  with check (task_member(team_id) and task_assigned(task_id));

create policy task_check_item_owner on task_check_item
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- What no statement may do, whoever runs it (the slice's choices 4, 5 and 10).
-- ---------------------------------------------------------------------------------------------------------

-- Whether a season is archived, under any context.
create function task_season_archived(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select from public.season s where s.id = task_season_archived.season and s.state = 'archived')
$$;

revoke execute on function task_season_archived(uuid) from public;

create function task_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.task_season_archived(case when tg_op = 'DELETE' then old.season_id else new.season_id end) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.team_id is distinct from old.team_id
       or new.season_id is distinct from old.season_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'A task stays the task of its team, made by whoever made it'
        using errcode = '23514', constraint = 'task_guard';
    end if;
    -- An assignee in their own context moves the state, and nothing else (choice 4).
    if public.ctx_live() and public.ctx_purpose() is distinct from 'tasks.manage'
       and (new.title is distinct from old.title
            or new.description is distinct from old.description
            or new.due_on is distinct from old.due_on
            or new.attachment_id is distinct from old.attachment_id
            or new.attachment_name is distinct from old.attachment_name) then
      raise exception 'An assignee changes the state of a task and nothing else'
        using errcode = '23514', constraint = 'task_assignee_only';
    end if;
    new.updated_at := now();
  end if;
  -- The moment a task is done is the database's.
  if new.state = 'done' then
    if tg_op = 'INSERT' or old.state is distinct from 'done' then
      new.done_at := coalesce(new.done_at, now());
      if public.ctx_live() then
        new.done_at := now();
      end if;
    end if;
  else
    new.done_at := null;
  end if;
  return new;
end
$$;

revoke execute on function task_guard() from public;

create trigger task_guard
  before insert or update or delete on task
  for each row execute function task_guard();
alter table task enable always trigger task_guard;

create function task_assignee_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if public.task_season_archived(public.team_season(team)) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if not exists (
    select from public.team_member m where m.team_id = new.team_id and m.person_id = new.person_id
  ) then
    raise exception 'A task is given to a member of its team'
      using errcode = '23514', constraint = 'task_assignee_member';
  end if;
  return new;
end
$$;

revoke execute on function task_assignee_guard() from public;

create trigger task_assignee_guard
  before insert or delete on task_assignee
  for each row execute function task_assignee_guard();
alter table task_assignee enable always trigger task_assignee_guard;

create function task_check_item_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if public.task_season_archived(public.team_season(team)) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.task_id is distinct from old.task_id or new.team_id is distinct from old.team_id then
      raise exception 'An item stays the item of its task'
        using errcode = '23514', constraint = 'task_guard';
    end if;
    if public.ctx_live() and public.ctx_purpose() is distinct from 'tasks.manage'
       and new.label is distinct from old.label then
      raise exception 'An assignee ticks an item and changes nothing else'
        using errcode = '23514', constraint = 'task_assignee_only';
    end if;
  end if;
  -- Who ticked an item and when are the database's.
  if new.done and (tg_op = 'INSERT' or not old.done) then
    if public.ctx_live() then
      new.done_by := public.ctx_person();
      new.done_at := now();
    else
      new.done_at := coalesce(new.done_at, now());
    end if;
  elsif not new.done then
    new.done_by := null;
    new.done_at := null;
  end if;
  return new;
end
$$;

revoke execute on function task_check_item_guard() from public;

create trigger task_check_item_guard
  before insert or update or delete on task_check_item
  for each row execute function task_check_item_guard();
alter table task_check_item enable always trigger task_check_item_guard;

-- A member who leaves a team, or moves to another, loses the assignments of the team they left (choice 5).
create function team_member_task_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' or new.team_id is distinct from old.team_id then
    delete from public.task_assignee a where a.team_id = old.team_id and a.person_id = old.person_id;
  end if;
  return null;
end
$$;

revoke execute on function team_member_task_leave() from public;

create trigger team_member_task_leave
  after update of team_id or delete on team_member
  for each row execute function team_member_task_leave();
alter table team_member enable always trigger team_member_task_leave;

-- ---------------------------------------------------------------------------------------------------------
-- The people of a team, as the task pages draw them: names and functions, nothing else.
-- ---------------------------------------------------------------------------------------------------------

-- For a context that manages the team's tasks, or a member in their own context once the season's teams are
-- published.
create function task_people(team uuid)
returns table (person uuid, given_name text, family_name text, function text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, p.given_name, p.family_name, m.function
    from public.team_member m
    join public.person p on p.id = m.person_id
   where m.team_id = task_people.team
     and (public.task_in_reach(m.team_id, m.season_id) or public.task_member(m.team_id))
   order by p.given_name, p.family_name, m.person_id
$$;

revoke execute on function task_people(uuid) from public;
grant execute on function task_people(uuid) to app_rw;

-- The teams whose tasks the context reads, with their season: of one season, or of every season when it is
-- null. A member reads their published teams in their own context; a context made for tasks.manage the teams
-- it reaches. Names and the season's facts only: the team table itself is read under teams.read.
create function task_teams(season uuid)
returns table (
  team uuid,
  season uuid,
  name text,
  season_slug text,
  season_name jsonb,
  season_state text,
  starts_on date
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, s.id, t.name, s.slug, s.name, s.state, s.starts_on
    from public.team t
    join public.season s on s.id = t.season_id
   where (task_teams.season is null or t.season_id = task_teams.season)
     and (public.task_in_reach(t.id, t.season_id) or public.task_member(t.id))
   order by s.starts_on desc nulls last, s.id, t.name, t.id
$$;

revoke execute on function task_teams(uuid) from public;
grant execute on function task_teams(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Notifications (COM-09; docs/slices/P2-12.md).
-- ---------------------------------------------------------------------------------------------------------

-- Assigning tells the person, unless they assigned themselves or no person acted (the seed), and only once
-- the season's teams are published (choice 7).
create function task_assignee_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  season uuid := public.team_season(new.team_id);
begin
  if public.ctx_person() is not null
     and new.person_id is distinct from public.ctx_person()
     and public.team_published(season) then
    perform public.notification_add(new.person_id, 'task_assigned', season, new.task_id, null);
  end if;
  return null;
end
$$;

revoke execute on function task_assignee_notify() from public;

create trigger task_assignee_notify
  after insert on task_assignee
  for each row execute function task_assignee_notify();

-- The job `task-due` (system context `reminders`): tells each assignee of a task that is not done and falls
-- due tomorrow, today or earlier, once per due date (choice 6), and gives how many were told.
create function task_due_notices() returns integer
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

revoke execute on function task_due_notices() from public;
grant execute on function task_due_notices() to worker_rw;
