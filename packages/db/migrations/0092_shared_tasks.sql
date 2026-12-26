-- One task given to several teams (docs/slices/P1-22.md, "What the database has to learn", item 6; P1-23.md).
--
-- Each team keeps a task of its own, with its own state, people, list and file: everything 0045 says of a task
-- holds for it. `shared_id` says that they are one task given to several teams, which is what "5 of 7 teams have
-- done it" is counted from. A task of one team has none.
--
-- Who reads what is as it was: a member reads their own team's row, and the row says no more of the others than
-- that there are some. The count is asked under `tasks.manage`, of the teams that context reaches.

alter table task add column shared_id uuid;

-- A team has a shared task once. The index also answers the count.
create unique index task_shared_team on task (shared_id, team_id) where shared_id is not null;

-- Named when the task is made, and never afterwards: `update` is not granted.
grant insert (shared_id) on task to app_rw;

-- 0070's guard, with the two rules of a shared task: it stays the one it was made as, and all its teams are of one
-- season and were given it by one person, so that nobody joins their own task to somebody else's and moves its count.
create or replace function task_guard() returns trigger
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
  if tg_op = 'INSERT' and new.shared_id is not null and exists (
    select from public.task t
     where t.shared_id = new.shared_id
       and (t.season_id is distinct from new.season_id or t.created_by is distinct from new.created_by)
  ) then
    raise exception 'A task given to several teams is of one season and made by one person'
      using errcode = '23514', constraint = 'task_shared';
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.team_id is distinct from old.team_id
       or new.season_id is distinct from old.season_id
       or new.shared_id is distinct from old.shared_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'A task stays the task of its team, made by whoever made it'
        using errcode = '23514', constraint = 'task_guard';
    end if;
    -- An assignee in their own context moves the state, and nothing else (0045, choice 4).
    if public.ctx_live() and public.ctx_purpose() is distinct from 'tasks.manage'
       and (new.title is distinct from old.title
            or new.description is distinct from old.description
            or new.due_on is distinct from old.due_on
            or new.attachment_id is distinct from old.attachment_id
            or new.attachment_name is distinct from old.attachment_name) then
      raise exception 'An assignee changes the state of a task and nothing else'
        using errcode = '23514', constraint = 'task_assignee_only';
    end if;
    -- 0070: set once, until the task is no longer done.
    if old.state = 'done' and new.state = 'done' and new.done_at is distinct from old.done_at then
      raise exception 'The moment a task was done stays as it was while it is done'
        using errcode = '23514', constraint = 'task_done_moment';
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
