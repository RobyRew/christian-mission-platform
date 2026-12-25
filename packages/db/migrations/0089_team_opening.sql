-- The team is a secret until it is opened (docs/slices/P1-24.md, sections 2, 4 and 5; P-299).
--
-- Until here one row of `team_publication` opened every team of a season to its people at once, and an email named
-- the team. Two locks take its place, and one function answers for both:
--
-- 1. The office opens: a season at an hour, now, or team by team. `team_opening` holds it, and `team.opened_at` a
--    team opened by itself.
-- 2. The person opens: `team_member.opened_at`, written by their own press, or by the job from the morning after
--    the season's first day on.
-- 3. `team_open_to(person, team)` answers for one person and one team. What is shown to a person asks it.
--    `team_published` is dropped and not redefined, so that a caller left behind fails and does not answer.
-- 4. The writers are the owner's functions. No service role has a grant on a mark of an opening.
-- 5. What told people when a season was published becomes the work of a job, thirty seconds after an opening.
-- 6. What was published is carried over as opened.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The first lock: the season's opening.
-- ---------------------------------------------------------------------------------------------------------

-- Class C2: it names who opened, and holds an hour that is a secret for the season's people. A season without a row
-- has the first of each choice and nothing planned, so a new season and a copied one need no line of their own.
create table team_opening (
  season_id uuid primary key references season (id),
  -- Who may know, and when (section 2.1). `placed`: as soon as they are placed, without a press.
  participants text not null default 'secret' check (participants in ('secret', 'placed')),
  leaders text not null default 'with_all' check (leaders in ('with_all', 'before', 'placed')),
  -- The moment the choices were last changed: what `placed` opened, it opened then.
  chosen_at timestamptz not null default now(),
  -- How the office opens it: at an hour, now, or team by team in a room. None while nothing is planned.
  way text check (way in ('hour', 'now', 'room')),
  opens_at timestamptz,
  -- Whether people are shown the hour before it comes.
  countdown boolean not null default false,
  -- The hour of the leaders and assistants, while the season lets them know first.
  leaders_at timestamptz,
  -- The end of the evening on the big screen: its messages wait for it.
  ended_at timestamptz,
  set_by uuid references person (id),
  set_at timestamptz not null default now(),
  -- 0 for a row that nobody has set yet, as the page reads a season without one.
  version integer not null default 0 check (version >= 0),
  constraint team_opening_moments check (
    isfinite(chosen_at) and isfinite(opens_at) and isfinite(leaders_at) and isfinite(ended_at)
  ),
  constraint team_opening_way check ((opens_at is not null) = coalesce(way in ('hour', 'now'), false)),
  constraint team_opening_countdown check (not countdown or coalesce(way = 'hour', false)),
  -- It stands without a way once the opening of the others was taken back and a leader knows already.
  constraint team_opening_leaders check (
    leaders_at is null or (leaders = 'before' and (opens_at is null or leaders_at <= opens_at))
  ),
  constraint team_opening_evening check (ended_at is null or coalesce(way = 'room', false))
);

alter table team_opening enable row level security;
alter table team_opening force row level security;

grant select on team_opening to app_rw;

-- A Team Leader's context names teams and no season, so it reads no plan.
create policy team_opening_read on team_opening
  for select to app_rw
  using (season_in_reach('teams.read', season_id) or season_in_reach('teams.manage', season_id));

-- The functions below write it; a lock for share is an update to row security.
create policy team_opening_owner on team_opening
  for all to migrator
  using (true)
  with check (true);

alter table team
  add column opened_at timestamptz check (isfinite(opened_at)),
  add column opened_by uuid references person (id);

create policy team_owner_open on team
  for update to migrator
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------------------------------------
-- 2. The second lock: the marks of a membership.
-- ---------------------------------------------------------------------------------------------------------

alter table team_member
  -- The press of the person, or the morning after the season's first day in its place.
  add column opened_at timestamptz check (isfinite(opened_at)),
  add column opened_how text check (opened_how in ('pressed', 'day')),
  -- When they had opened it before the office closed it again: they know it, and the office is told who they are.
  add column knew_at timestamptz check (isfinite(knew_at)),
  add constraint team_member_opened check ((opened_at is null) = (opened_how is null));

-- `select` was granted on the whole table, so that a leader would read who of the team has not opened. Now by column:
-- the three marks of an opening are read through `team_openings` alone. `notified_at` is written by the job alone.
revoke select, update on team_member from app_rw;
grant select (id, team_id, season_id, person_id, function, placed_by, notified_at, created_at, updated_at),
      update (team_id, function, updated_at)
  on team_member to app_rw;

-- No page reads the raw row of one's own place; `own_teams` gives what is shown.
drop policy team_member_own on team_member;

create policy team_member_owner_mark on team_member
  for update to migrator
  using (true)
  with check (true);

-- A membership as it stood before its last move, for the seconds of its Undo: the marks of an opening are kept with
-- it, as nobody can write them back by hand. The row goes with the membership, and with the next move after a minute.
create table team_move (
  member_id uuid primary key references team_member (id) on delete cascade,
  team_id uuid not null references team (id) on delete cascade,
  function text not null,
  notified_at timestamptz,
  opened_at timestamptz,
  opened_how text,
  knew_at timestamptz,
  updated_at timestamptz not null,
  moved_by uuid not null references person (id) on delete cascade,
  moved_at timestamptz not null default now(),
  -- The transaction that is putting it back.
  undoing xid8
);

create index team_move_moved_at on team_move (moved_at);

alter table team_move enable row level security;
alter table team_move force row level security;

create policy team_move_owner on team_move
  for all to migrator
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------------------------------------
-- 3. The one question.
-- ---------------------------------------------------------------------------------------------------------

-- The moment since which the first lock of a team is open for somebody with this function in it, or null while it is
-- closed. Without a function: for everybody. The hour is compared here with the clock of the database, at each
-- question; no job and no trigger has to run for it.
create function team_lock_since(team uuid, function text) returns timestamptz
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select least(
           case when o.participants = 'placed' then o.chosen_at end,
           case when o.way in ('hour', 'now') and o.opens_at <= now() then o.opens_at end,
           case when t.opened_at <= now() then t.opened_at end,
           case when leads.it and o.leaders = 'placed' then o.chosen_at end,
           case when leads.it and o.leaders = 'before' and o.leaders_at <= now() then o.leaders_at end
         )
    from public.team t
    left join public.team_opening o on o.season_id = t.season_id
    cross join lateral (
      select coalesce(team_lock_since.function in ('leader', 'assistant_leader'), false) as it
    ) leads
   where t.id = team_lock_since.team
$$;

-- The moment from which nobody has to press any more: six in the morning after the season's first day.
create function team_morning(starts_on date, time_zone text) returns timestamptz
language sql immutable
set search_path = pg_catalog, public
as $$ select (starts_on + 1 + time '06:00') at time zone time_zone $$;

-- The state of one place in a team. A press older than the lock belongs to an opening that was taken back, and
-- counts for nothing. That morning takes the place of the press, never of the office.
create function team_state(team uuid, function text, opened timestamptz) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
           when since.at is null then 'closed'
           when team_state.opened >= since.at
             or o.participants = 'placed'
             or (o.leaders = 'placed' and team_state.function in ('leader', 'assistant_leader'))
             or public.team_morning(s.starts_on, s.time_zone) <= now() then 'open'
           else 'ready'
         end
    from public.team t
    join public.season s on s.id = t.season_id
    left join public.team_opening o on o.season_id = t.season_id
    cross join lateral (select public.team_lock_since(t.id, team_state.function) as at) since
   where t.id = team_state.team
$$;

-- Whether this person may know this team: they are in it, and both locks are open.
create function team_open_to(person uuid, team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.team_member m
     where m.person_id = team_open_to.person
       and m.team_id = team_open_to.team
       and public.team_state(m.team_id, m.function, m.opened_at) = 'open'
  )
$$;

-- The same for the person of a context of their own: the one of these a policy may ask.
create function own_team_open(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_purpose() is null
     and public.ctx_person() is not null
     and exists (
       select from public.person p where p.id = public.ctx_person() and p.suspended_at is null
     )
     and public.team_open_to(public.ctx_person(), own_team_open.team)
$$;

-- The first lock for everybody. Until it is open an early leader has the place of their team, its numbers and who
-- leads with them (rule 3 of P1-24, 2.3): its people, its tasks, its chat, their travel and the role ask this as well.
create function team_is_out(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select public.team_lock_since(team_is_out.team, null) is not null $$;

-- The same for a season as a whole, whatever teams it has: its hour has come, or it keeps none of them a secret.
create function season_is_out(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.team_opening o
     where o.season_id = season_is_out.season
       and (o.participants = 'placed' or (o.way in ('hour', 'now') and o.opens_at <= now()))
  )
$$;

-- For what pairs a person with a team in front of staff: the team is out for everybody, or whoever reads holds
-- `teams.read` for its season by an assignment that stands, whatever permission the context was made for.
create function team_secret_read(team uuid) returns boolean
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
           and (s.scope_type = 'org' or (s.scope_type = 'season' and s.season_id = t.season_id))
      )
$$;

-- Whether an evening on the big screen goes on: teams are being opened one by one, and nobody has ended it. One that
-- nobody ends is over twelve hours after its last team, or its people would never be written to.
create function team_evening_lasts(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.team_opening o
     where o.season_id = team_evening_lasts.season
       and o.way = 'room'
       and o.ended_at is null
       and exists (
         select from public.team t
          where t.season_id = o.season_id and t.opened_at > now() - interval '12 hours'
       )
  )
$$;

revoke execute on function team_morning(date, text), team_lock_since(uuid, text), team_state(uuid, text, timestamptz),
  team_open_to(uuid, uuid), own_team_open(uuid), team_is_out(uuid), season_is_out(uuid), team_secret_read(uuid),
  team_evening_lasts(uuid) from public;
-- `worker_rw` asks it through `role_assignment_self`, which is its policy too.
grant execute on function own_team_open(uuid) to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. What is carried over.
-- ---------------------------------------------------------------------------------------------------------

-- A season whose teams were published stays open to its people: they were shown their team, whether or not an email
-- about it had left. The press is written as of the moment they could first read it, and the marks of who was told
-- stay. A press asks for no message, so the job writes to nobody about a season of before. The roles of these
-- teams follow the publication already. The guard refuses an archived season, whose people keep their team as well,
-- so it is off for this statement; the owner's own statements pass row security while it is not forced.
insert into team_opening (season_id, way, opens_at, chosen_at, set_by, set_at, version)
select p.season_id, 'now', p.published_at, p.published_at, p.published_by, p.published_at, 1
  from team_publication p;

alter table team_member disable trigger team_member_guard;
update team_member m
   set opened_at = greatest(p.published_at, coalesce(m.notified_at, m.updated_at)), opened_how = 'pressed'
  from team_publication p
 where p.season_id = m.season_id;
alter table team_member enable always trigger team_member_guard;

-- One kind of notice for both sorts of season, with neither a team as its subject nor a function as its detail. The
-- rows of the old kind held both, and its person reads them; a choice to be told or not goes over with it.
alter table notification drop constraint notification_kind_check;
alter table notification_pref drop constraint notification_pref_kind_check;
alter table notification no force row level security;
alter table notification_pref no force row level security;
update notification set kind = 'team_ready', subject_id = null, detail = null where kind = 'team_published';
update notification_pref set kind = 'team_ready' where kind = 'team_published';
alter table notification force row level security;
alter table notification_pref force row level security;
alter table notification
  add constraint notification_kind_check check (
    kind in ('announcement', 'application_status', 'team_ready', 'chat_message', 'task_assigned', 'task_due',
             'event_reminder', 'survey_open', 'survey_reminder')
  ),
  add constraint notification_team_ready check (
    kind <> 'team_ready' or (subject_id is null and detail is null)
  );
alter table notification_pref add constraint notification_pref_kind_check check (
  kind in ('application_digest', 'contact_alert', 'campaigns', 'announcement', 'application_status', 'team_ready',
           'chat_message', 'task_assigned', 'task_due', 'event_reminder', 'survey_open', 'survey_reminder',
           'trip_reminder')
);

-- A closing takes back the word that a team is ready.
create policy notification_opening_read on notification
  for select to migrator
  using (kind = 'team_ready');
create policy notification_opening_remove on notification
  for delete to migrator
  using (kind = 'team_ready');

-- ---------------------------------------------------------------------------------------------------------
-- 5. The guard and the marks of a membership.
-- ---------------------------------------------------------------------------------------------------------

-- 0066, but for the marks. It let one's own first `notified_at` pass, and held that a mark was set once and to now().
-- No service role writes a mark any more, so it asks instead whether anything but the marks changed: one's own press
-- and the job write on the acting person's own row too. What becomes of the marks is in `team_member_marks`.
create or replace function team_member_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  marks constant text[] := '{notified_at,opened_at,opened_how,knew_at}';
  person uuid := public.ctx_person();
  accepted boolean;
  marks_only boolean := false;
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
    marks_only := (to_jsonb(new) - marks) = (to_jsonb(old) - marks);
  end if;

  if person is not null and person = new.person_id and not marks_only then
    raise exception 'Nobody places themselves in a team or chooses their own function'
      using errcode = '23514', constraint = 'team_member_self';
  end if;
  if exists (select from public.season s where s.id = new.season_id and s.state = 'archived') then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_member_archived';
  end if;
  if tg_op = 'UPDATE'
     and new.team_id is not distinct from old.team_id
     and new.function is not distinct from old.function then
    return new;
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

-- What a new place, a move, another function and a row put back do to the marks. It runs after the guard, and also
-- for the rows `application_undo_take` puts back, which the guard lets by.
create function team_member_marks() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  kept public.team_move;
  since timestamptz;
  knew boolean;
begin
  if tg_op = 'INSERT' then
    -- A write outside every context is the seed's or a superuser's, which writes the marks it means.
    if not public.ctx_live() then
      return new;
    end if;
    if not public.application_undoing() then
      new.notified_at := null;
      new.opened_at := null;
      new.opened_how := null;
      new.knew_at := null;
    end if;
  elsif new.team_id is not distinct from old.team_id and new.function is not distinct from old.function then
    return new;
  else
    select u.* into kept
      from public.team_move u
     where u.member_id = new.id and u.undoing = pg_current_xact_id_if_assigned();
    if found then
      new.notified_at := kept.notified_at;
      new.opened_at := kept.opened_at;
      new.opened_how := kept.opened_how;
      new.knew_at := kept.knew_at;
      new.updated_at := kept.updated_at;
    else
      if public.ctx_person() is not null then
        -- What nobody can take back any more goes with the next move, as the acts of `application_undo` do.
        delete from public.team_move u
         where u.member_id in (
           select o.member_id from public.team_move o
            where o.moved_at < now() - interval '1 minute'
              for update skip locked
         );
        insert into public.team_move
          (member_id, team_id, function, notified_at, opened_at, opened_how, knew_at, updated_at, moved_by)
        values (old.id, old.team_id, old.function, old.notified_at, old.opened_at, old.opened_how, old.knew_at,
                old.updated_at, public.ctx_person())
        on conflict (member_id) do update
          set team_id = excluded.team_id, function = excluded.function, notified_at = excluded.notified_at,
              opened_at = excluded.opened_at, opened_how = excluded.opened_how, knew_at = excluded.knew_at,
              updated_at = excluded.updated_at, moved_by = excluded.moved_by, moved_at = now(), undoing = null;
      end if;
      new.updated_at := now();
      knew := public.team_state(old.team_id, old.function, old.opened_at) = 'open';
      if new.team_id is distinct from old.team_id then
        -- Another team is a secret again, for this person alone. Whoever knew the old one is told; whoever did not is
        -- moved without a word, for a second message would say that something changed (rule 8 of P1-24, 2.3).
        if knew then
          new.notified_at := null;
        end if;
        new.opened_at := null;
        new.opened_how := null;
        new.knew_at := null;
      elsif exists (
        select from public.team_opening o where o.season_id = new.season_id and o.participants = 'placed'
      ) then
        -- Without a secret the message names the function, so another one is told again.
        new.notified_at := null;
      end if;
    end if;
  end if;

  -- A mark older than the lock, or without one, is of an opening that is not theirs any more: the office closed it
  -- while the row was away, or the new function does not know first. They press again, and are told again. Where the
  -- team is open without the press, by the season's choice or the morning, they know it and the marks stay.
  if public.team_state(new.team_id, new.function, new.opened_at) <> 'open' then
    since := public.team_lock_since(new.team_id, new.function);
    new.knew_at := coalesce(new.opened_at, new.knew_at);
    new.opened_at := null;
    new.opened_how := null;
    if since is null or new.notified_at < since then
      new.notified_at := null;
    end if;
  end if;
  return new;
end
$$;

revoke execute on function team_member_marks() from public;

create trigger team_member_marks
  before insert or update of team_id, function on team_member
  for each row execute function team_member_marks();
alter table team_member enable always trigger team_member_marks;

-- ---------------------------------------------------------------------------------------------------------
-- 6. The roles follow the opening, and not the board.
-- ---------------------------------------------------------------------------------------------------------

-- A role opens the people of a team to its leader, so it waits until the team is out for everybody.
create or replace function team_role_wanted(person uuid, team uuid, role text) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.team_member m
     where m.person_id = team_role_wanted.person
       and m.team_id = team_role_wanted.team
       and public.team_role_of(m.function) = team_role_wanted.role
       and public.team_state(m.team_id, m.function, m.opened_at) = 'open'
       and public.team_is_out(m.team_id)
  )
$$;

-- 0071, but that the second half gives a role to whoever has opened their team, where it asked for a published season.
create or replace function team_roles_sync(person uuid, season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if public.retention_runs()
     and exists (
       select from public.season_erasure e
        where e.season_id = team_roles_sync.season and e.state = 'scheduled'
     ) then
    return;
  end if;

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

  for changed in
    insert into public.role_assignment (person_id, role, scope_type, team_id, active)
    select m.person_id, public.team_role_of(m.function), 'team', m.team_id,
           -- Team Leader waits for a second factor (03 §4); Assistant Leader is no staff role.
           m.function = 'assistant_leader'
      from public.team_member m
     where m.person_id = team_roles_sync.person
       and m.season_id = team_roles_sync.season
       and public.team_role_of(m.function) is not null
       and public.team_role_wanted(m.person_id, m.team_id, public.team_role_of(m.function))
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

drop trigger team_member_roles on team_member;
create trigger team_member_roles
  after insert or delete or update of team_id, function, opened_at on team_member
  for each row execute function team_member_roles();
alter table team_member enable always trigger team_member_roles;

-- 0066, with the question beside the role: a role that outlived a closing would read the team's name still.
drop policy team_own_role on team;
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
    and own_team_open(id)
  );

-- One's own assignments, revoked ones too: a revoked one names a team, which is read only while it is open to them.
drop policy role_assignment_self on role_assignment;
create policy role_assignment_self on role_assignment
  for select to app_rw, worker_rw
  using (person_id = ctx_person() and (team_id is null or revoked_at is null or own_team_open(team_id)));

-- 0033 opened the whole catalogue of places to any context made for `teams.read`. A leader's names teams and no
-- season: it reads the places of those teams, or a leader would see where teams go that are a secret still.
drop policy location_teams_read on location;
create policy location_teams_read on location
  for select to app_rw
  using (
    ctx_for('teams.manage')
    or (
      ctx_for('teams.read')
      and (
        ctx_has('teams.read')
        or cardinality(ctx_seasons()) > 0
        or exists (select from team t where t.location_id = location.id and t.id = any (ctx_teams()))
      )
    )
  );

-- ---------------------------------------------------------------------------------------------------------
-- 7. What a person reads of it.
-- ---------------------------------------------------------------------------------------------------------

-- One row a season for whoever is accepted for it: closed, ready, open, or none. The hour is given only where the
-- office shows the countdown, and is the same for everybody, an early leader too. A person who has no team is told so
-- once nobody placed can stand at closed any more; before that they are closed as the others are. A season that is
-- over is read by whoever has a team in it. `at` is the clock of the database, by which the hour counts.
create function own_team_doors() returns table (season uuid, state text, opens_at timestamptz, at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id,
         door.state,
         case when o.countdown and o.opens_at > now() then o.opens_at end,
         now()
    from public.application a
    join public.season s on s.id = a.season_id
    join public.person p on p.id = a.person_id
    left join public.team_opening o on o.season_id = s.id
    left join public.team_member m on m.season_id = s.id and m.person_id = a.person_id
    cross join lateral (
      select case
               when m.id is not null then public.team_state(m.team_id, m.function, m.opened_at)
               when public.season_is_out(s.id) then 'none'
               when not public.team_evening_lasts(s.id)
                 and exists (select from public.team t where t.season_id = s.id and public.team_is_out(t.id))
                 and not exists (
                   select from public.team t
                    where t.season_id = s.id
                      and not public.team_is_out(t.id)
                      and exists (select from public.team_member x where x.team_id = t.id)
                 ) then 'none'
               else 'closed'
             end as state
    ) door
   where a.person_id = public.ctx_person()
     and public.ctx_purpose() is null
     and a.status = 'accepted'
     and p.suspended_at is null
     and s.state <> 'draft'
     and (
       door.state = 'open'
       or (s.state not in ('thanks', 'archived')
           and (s.ends_on is null or s.ends_on >= (now() at time zone s.time_zone)::date))
     )
   order by s.starts_on desc nulls last, s.id
$$;

revoke execute on function own_team_doors() from public;
grant execute on function own_team_doors() to app_rw;

-- 0033, asking for both locks; `is_out` is false while an early leader's team is a secret for the others.
drop function own_teams();
create function own_teams()
returns table (
  team uuid, season uuid, season_slug text, season_name jsonb, season_state text, starts_on date, team_name text,
  location_name text, location_place text, album_url text, expected_children integer, age_groups jsonb,
  function text, is_out boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, s.id, s.slug, s.name, s.state, s.starts_on, t.name, l.name, l.place, t.album_url,
         t.expected_children, t.age_groups, m.function, public.team_is_out(t.id)
    from public.team_member m
    join public.team t on t.id = m.team_id
    join public.season s on s.id = m.season_id
    join public.location l on l.id = t.location_id
   where m.person_id = public.ctx_person()
     and public.own_team_open(m.team_id)
   order by s.starts_on desc nulls last, s.id
$$;

revoke execute on function own_teams() from public;
grant execute on function own_teams() to app_rw;

-- 0033, asking for both locks. A leader who knows first reads who leads with them, and the others once the team is out.
-- Thirty days after the last day of the season its telephone numbers go (rule 1 of P1-24, 2.3).
create or replace function team_roster(team uuid)
returns table (person uuid, given_name text, family_name text, function text, email text, phone text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, p.given_name, p.family_name, m.function,
         case when m.function in ('leader', 'assistant_leader') then c.email end,
         case when m.function in ('leader', 'assistant_leader')
                and coalesce(s.ends_on + 30 >= (now() at time zone s.time_zone)::date, true) then c.phone end
    from public.team_member m
    join public.season s on s.id = m.season_id
    join public.person p on p.id = m.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where m.team_id = team_roster.team
     and public.own_team_open(team_roster.team)
     and (m.function in ('leader', 'assistant_leader') or public.team_is_out(team_roster.team))
   order by case m.function
              when 'leader' then 0 when 'assistant_leader' then 1 when 'teacher' then 2
              when 'helper' then 3 else 4 end,
            p.family_name, p.given_name, m.person_id
$$;

-- What a leader or an assistant prepares with before the others know: how many go, and how many of them have each age
-- on the first day, each language and each T-shirt size. It names nobody.
create function own_team_numbers(team uuid)
returns table (people integer, ages jsonb, languages jsonb, shirts jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with going as (
    select a.core, coalesce(s.starts_on, (now() at time zone s.time_zone)::date) as first_day
      from public.team_member m
      join public.season s on s.id = m.season_id
      join public.application a on a.season_id = m.season_id and a.person_id = m.person_id and a.status = 'accepted'
     where m.team_id = own_team_numbers.team
       and public.own_team_open(own_team_numbers.team)
       and exists (
         select from public.team_member own
          where own.team_id = own_team_numbers.team
            and own.person_id = public.ctx_person()
            and own.function in ('leader', 'assistant_leader')
       )
  ), said (kind, value) as (
    select 'age', extract(year from age(g.first_day::timestamp, (g.core ->> 'birthDate')::date::timestamp))::text
      from going g
     where g.core ->> 'birthDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and pg_input_is_valid(g.core ->> 'birthDate', 'date')
    union all
    select 'language', spoken.value
      from going g
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(g.core -> 'languages') = 'array' then g.core -> 'languages' else '[]' end
      ) as spoken (value)
    union all
    select 'shirt', g.core ->> 'tshirtSize'
      from going g
     where g.core ->> 'tshirtSize' in ('xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl')
  ), counted as (
    select kind, value, count(*) as many from said group by kind, value
  )
  select count(*)::integer,
         (select coalesce(jsonb_object_agg(value, many), '{}') from counted where kind = 'age'),
         (select coalesce(jsonb_object_agg(value, many), '{}') from counted where kind = 'language'),
         (select coalesce(jsonb_object_agg(value, many), '{}') from counted where kind = 'shirt')
    from going
  having count(*) > 0
$$;

revoke execute on function own_team_numbers(uuid) from public;
grant execute on function own_team_numbers(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 8. The press.
-- ---------------------------------------------------------------------------------------------------------

-- Opens the acting person's own team of a season, and says whether it is open. It names a season and never a team,
-- and answers false alike for an hour that has not come, a season without an opening and a person without a team;
-- nothing is written then. A second press finds it open and writes nothing.
--
-- The season's row is held for share before the membership is read, and a closing holds it for update: whichever
-- comes second waits, and reads what the first one left.
create function team_open_mine(season uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  who uuid := public.ctx_person();
  mine public.team_member;
  state text;
begin
  if who is null or public.ctx_purpose() is not null
     or exists (select from public.person p where p.id = who and p.suspended_at is not null) then
    return false;
  end if;
  perform from public.team_opening o where o.season_id = team_open_mine.season for share;
  if not found then
    return false;
  end if;
  select m.* into mine
    from public.team_member m
   where m.season_id = team_open_mine.season and m.person_id = who
     for update;
  if not found then
    return false;
  end if;
  state := public.team_state(mine.team_id, mine.function, mine.opened_at);
  -- A season put away before its first day: its teams do not change, and the answer is the one of every other no.
  if state = 'ready'
     and exists (select from public.season s where s.id = team_open_mine.season and s.state <> 'archived') then
    update public.team_member m
       set opened_at = now(), opened_how = 'pressed', knew_at = null
     where m.id = mine.id;
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('team_member.open', 'team_member', mine.id::text, '{opened_at}');
    return true;
  end if;
  return state = 'open';
end
$$;

revoke execute on function team_open_mine(uuid) from public;
grant execute on function team_open_mine(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 9. What the office writes.
-- ---------------------------------------------------------------------------------------------------------

-- The season's row, held for update until the end of the transaction, for a context made for one of these permissions
-- that reaches the season. The first write of a season makes the row.
create function team_opening_hold(season uuid, variadic permissions text[]) returns team_opening
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held public.team_opening;
  stands text;
begin
  select s.state into stands from public.season s where s.id = team_opening_hold.season;
  if public.ctx_person() is null
     or stands is null
     or not exists (
       select from unnest(permissions) p where public.season_in_reach(p, team_opening_hold.season)
     ) then
    raise exception 'The teams of this season are not in reach' using errcode = '42501';
  end if;
  if stands = 'archived' then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_archived';
  end if;
  insert into public.team_opening (season_id) values (team_opening_hold.season) on conflict do nothing;
  select o.* into held from public.team_opening o where o.season_id = team_opening_hold.season for update;
  return held;
end
$$;

-- The memberships of a season whose people know their team: a change may not close one of them. A team opened by hand
-- has thirty seconds, counted by the clock and not by the start of the transaction, which may have waited for the row;
-- an hour has none, for "now" is an hour thirty seconds ahead. The seconds are for whoever that team opened to: a
-- leader who had opened it before the others knows it whatever the office does. A team that opened by being placed is
-- known once its person has been told.
create function team_known(season uuid) returns uuid[]
language sql volatile
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(m.id), '{}')
    from public.team_member m
    join public.team t on t.id = m.team_id
    left join public.team_opening o on o.season_id = m.season_id
   where m.season_id = team_known.season
     and public.team_state(m.team_id, m.function, m.opened_at) = 'open'
     and not coalesce(t.opened_at + public.undo_time() > clock_timestamp()
                      and public.team_lock_since(m.team_id, m.function) = t.opened_at, false)
     and (m.opened_at is not null
          or m.notified_at is not null
          or not coalesce(
            o.participants = 'placed'
            or (o.leaders = 'placed' and m.function in ('leader', 'assistant_leader')), false))
$$;

-- The hour of the leaders that stays when the opening of the others is moved or taken back: it has come, and one of
-- them knows their team. Without it nothing could be taken back once a leader had opened theirs.
create function team_leaders_stay(held team_opening, known uuid[]) returns timestamptz
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select (team_leaders_stay.held).leaders_at
   where (team_leaders_stay.held).leaders_at <= now()
     and exists (
       select from public.team_member m
        where m.id = any (team_leaders_stay.known) and m.function in ('leader', 'assistant_leader')
     )
$$;

-- After a change of the first lock: refuses one that closes a team to somebody who knows it (`known`, read before the
-- change), clears the marks of whoever it closed, takes back the word that it was ready, and brings the roles in line.
-- Gives the memberships that had been opened: their people know it.
create function team_opening_settle(season uuid, known uuid[]) returns uuid[]
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  closed record;
  quicker uuid[] := '{}';
begin
  if exists (
    select from public.team_member m
     where m.id = any (known) and public.team_state(m.team_id, m.function, m.opened_at) <> 'open'
  ) then
    raise exception 'Somebody has opened their team: it is not closed again'
      using errcode = '23514', constraint = 'team_opening_known';
  end if;
  for closed in
    select m.id, m.person_id, m.opened_at
      from public.team_member m
      cross join lateral (select public.team_lock_since(m.team_id, m.function) as at) since
     where m.season_id = team_opening_settle.season
       and (m.opened_at is not null or m.notified_at is not null)
       and (since.at is null or m.opened_at < since.at)
       and public.team_state(m.team_id, m.function, m.opened_at) <> 'open'
     order by m.id
       for update of m
  loop
    update public.team_member m
       set knew_at = coalesce(m.opened_at, m.knew_at), opened_at = null, opened_how = null, notified_at = null
     where m.id = closed.id;
    if closed.opened_at is not null then
      quicker := quicker || closed.id;
    end if;
    delete from public.notification n
     where n.person_id = closed.person_id and n.kind = 'team_ready'
       and n.season_id = team_opening_settle.season;
  end loop;
  for closed in
    select m.person_id
      from public.team_member m
     where m.season_id = team_opening_settle.season and public.team_role_of(m.function) is not null
     order by m.person_id
  loop
    perform public.team_roles_sync(closed.person_id, team_opening_settle.season);
  end loop;
  return quicker;
end
$$;

revoke execute on function team_opening_hold(uuid, text[]), team_known(uuid),
  team_leaders_stay(team_opening, uuid[]), team_opening_settle(uuid, uuid[]) from public;

-- Plans an opening, moves it, or opens now, and gives the new version. `expected` is the version the page was drawn
-- from. An hour is ahead by the clock of the database. Now means in thirty seconds, so that an Undo until then leaves
-- no trace (docs/slices/P1-24.md, rule 7); said twice it keeps the first moment. An hour of the leaders that has passed
-- means now as well. An hour for the leaders lets them know first in this season.
create function team_opening_set(
  season uuid, way text, opens_at timestamptz, countdown boolean, leaders_at timestamptz, expected integer
) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held public.team_opening := public.team_opening_hold(team_opening_set.season, 'teams.manage');
  known uuid[];
  hour timestamptz;
  first_hour timestamptz;
begin
  if held.version is distinct from team_opening_set.expected then
    raise exception 'The opening has changed since it was read'
      using errcode = '23514', constraint = 'team_opening_stale';
  end if;
  if team_opening_set.way = 'hour' then
    hour := team_opening_set.opens_at;
    if hour is null or not isfinite(hour) or hour <= now() then
      raise exception 'The hour of an opening is ahead'
        using errcode = '23514', constraint = 'team_opening_hour';
    end if;
  elsif team_opening_set.way = 'now' then
    hour := least(case when held.way in ('hour', 'now') then held.opens_at end, now() + public.undo_time());
  elsif team_opening_set.way is distinct from 'room' then
    raise exception 'Teams are opened at an hour, now, or one by one'
      using errcode = '23514', constraint = 'team_opening_way';
  end if;
  known := public.team_known(team_opening_set.season);
  first_hour := case
    when held.leaders = 'placed' then null
    -- What has come for them stays when the others follow.
    when team_opening_set.way = 'now' then case when held.leaders_at <= now() then held.leaders_at end
    when team_opening_set.leaders_at is null then public.team_leaders_stay(held, known)
    when team_opening_set.leaders_at = held.leaders_at then held.leaders_at
    else greatest(team_opening_set.leaders_at, least(hour, now() + public.undo_time()))
  end;
  if first_hour > hour then
    raise exception 'The leaders know before the others, or with them'
      using errcode = '23514', constraint = 'team_opening_leaders_hour';
  end if;
  update public.team_opening o
     set way = team_opening_set.way,
         opens_at = hour,
         countdown = team_opening_set.way = 'hour' and coalesce(team_opening_set.countdown, false),
         leaders = case when first_hour is not null then 'before' else o.leaders end,
         leaders_at = first_hour,
         ended_at = null,
         set_by = public.ctx_person(),
         set_at = now(),
         version = o.version + 1
   where o.season_id = team_opening_set.season;
  perform public.team_opening_settle(team_opening_set.season, known);
  return held.version + 1;
end
$$;

-- The two choices of the season (section 2.1), from its settings or from the teams. Back to a secret only while
-- nobody has been told.
create function team_opening_choose(season uuid, participants text, leaders text, expected integer) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held public.team_opening :=
    public.team_opening_hold(team_opening_choose.season, 'teams.manage', 'seasons.manage');
  known uuid[];
begin
  if held.version is distinct from team_opening_choose.expected then
    raise exception 'The opening has changed since it was read'
      using errcode = '23514', constraint = 'team_opening_stale';
  end if;
  if held.participants = team_opening_choose.participants and held.leaders = team_opening_choose.leaders then
    return held.version;
  end if;
  known := public.team_known(team_opening_choose.season);
  update public.team_opening o
     set participants = team_opening_choose.participants,
         leaders = team_opening_choose.leaders,
         leaders_at = case when team_opening_choose.leaders = 'before' then o.leaders_at end,
         chosen_at = now(),
         set_by = public.ctx_person(),
         set_at = now(),
         version = o.version + 1
   where o.season_id = team_opening_choose.season;
  perform public.team_opening_settle(team_opening_choose.season, known);
  return held.version + 1;
end
$$;

-- Opens one team, by hand or as the next one of an evening. False when it was out already.
create function team_open(team uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  its_season uuid;
begin
  select t.season_id into its_season from public.team t where t.id = team_open.team;
  perform public.team_opening_hold(its_season, 'teams.manage');
  if public.team_is_out(team_open.team) then
    return false;
  end if;
  update public.team t set opened_at = now(), opened_by = public.ctx_person() where t.id = team_open.team;
  update public.team_opening o
     set set_by = public.ctx_person(), set_at = now(), version = o.version + 1
   where o.season_id = its_season;
  return true;
end
$$;

-- The next team of an evening, by chance, of those with people that are not out yet: null when none is left. `already`
-- is how many were out when the page was drawn, so that a press sent twice opens one team. The page asks for the next
-- one and is given its id: it cannot name a team that is still to come.
create function team_open_next(season uuid, already integer) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  chosen uuid;
begin
  perform public.team_opening_hold(team_open_next.season, 'teams.manage');
  if team_open_next.already is distinct from (
    select count(*) from public.team t where t.season_id = team_open_next.season and public.team_is_out(t.id)
  ) then
    raise exception 'The opening has changed since it was read'
      using errcode = '23514', constraint = 'team_opening_stale';
  end if;
  select t.id into chosen
    from public.team t
   where t.season_id = team_open_next.season
     and not public.team_is_out(t.id)
     and exists (select from public.team_member m where m.team_id = t.id)
   order by random()
   limit 1;
  if chosen is not null then
    perform public.team_open(chosen);
  end if;
  return chosen;
end
$$;

-- Ends the evening: from here its emails and notices are due. False when none was going on.
create function team_opening_end(season uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held public.team_opening := public.team_opening_hold(team_opening_end.season, 'teams.manage');
begin
  if held.way is distinct from 'room' or held.ended_at is not null then
    return false;
  end if;
  update public.team_opening o
     set ended_at = now(), set_by = public.ctx_person(), set_at = now(), version = o.version + 1
   where o.season_id = team_opening_end.season;
  return true;
end
$$;

-- Takes an opening back: of one team, or of the season with every team opened by hand, and the plan of an hour that
-- has not come. Refused once somebody knows; within thirty seconds of a team opened by hand it closes that team also
-- for whoever was quicker, whose memberships it gives. Leaders who opened theirs before the others keep it.
create function team_opening_close(season uuid, team uuid default null) returns uuid[]
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  held public.team_opening := public.team_opening_hold(team_opening_close.season, 'teams.manage');
  known uuid[];
begin
  if team_opening_close.team is not null and not exists (
    select from public.team t
     where t.id = team_opening_close.team and t.season_id = team_opening_close.season
  ) then
    raise exception 'The season has no such team' using errcode = '42501';
  end if;
  known := public.team_known(team_opening_close.season);
  update public.team t
     set opened_at = null, opened_by = null
   where t.season_id = team_opening_close.season
     and t.opened_at is not null
     and (team_opening_close.team is null or t.id = team_opening_close.team);
  update public.team_opening o
     set way = case when team_opening_close.team is null then null else o.way end,
         opens_at = case when team_opening_close.team is null then null else o.opens_at end,
         countdown = team_opening_close.team is not null and o.countdown,
         leaders_at = case when team_opening_close.team is null then public.team_leaders_stay(held, known)
                           else o.leaders_at end,
         ended_at = case when team_opening_close.team is null then null else o.ended_at end,
         set_by = public.ctx_person(),
         set_at = now(),
         version = o.version + 1
   where o.season_id = team_opening_close.season;
  return public.team_opening_settle(team_opening_close.season, known);
end
$$;

-- Puts a membership back as it stood before its last move, the marks of its opening with it, for whoever moved it and
-- within the seconds of an Undo: `undone`, or why not (`none`, `changed`, `late`). `team_member_marks` drops a mark
-- of an opening that was closed in between.
create function team_move_undo(member uuid) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  kept public.team_move;
  placed public.team_member;
begin
  select m.* into placed from public.team_member m where m.id = team_move_undo.member;
  if not found or public.ctx_person() is null
     or not public.season_in_reach('teams.manage', placed.season_id) then
    return 'none';
  end if;
  perform from public.team_opening o where o.season_id = placed.season_id for share;
  select m.* into placed from public.team_member m where m.id = team_move_undo.member for update;
  select u.* into kept
    from public.team_move u
   where u.member_id = team_move_undo.member
     for update;
  if placed.id is null or kept.member_id is null then
    return 'none';
  end if;
  if kept.moved_by is distinct from public.ctx_person() or placed.updated_at is distinct from kept.moved_at then
    return 'changed';
  end if;
  if clock_timestamp() > kept.moved_at + public.undo_time() then
    return 'late';
  end if;
  update public.team_move u set undoing = pg_current_xact_id() where u.member_id = kept.member_id;
  update public.team_member m set team_id = kept.team_id, function = kept.function where m.id = kept.member_id;
  delete from public.team_move u where u.member_id = kept.member_id;
  insert into public.audit_event (action, entity, entity_id, fields)
  values ('team_member.move', 'team_member', kept.member_id::text,
          case when placed.team_id = kept.team_id then '{function}'::text[] else '{team_id,function}'::text[] end);
  return 'undone';
end
$$;

revoke execute on function
  team_opening_set(uuid, text, timestamptz, boolean, timestamptz, integer),
  team_opening_choose(uuid, text, text, integer), team_open(uuid), team_open_next(uuid, integer),
  team_opening_end(uuid), team_opening_close(uuid, uuid), team_move_undo(uuid) from public;
grant execute on function
  team_opening_set(uuid, text, timestamptz, boolean, timestamptz, integer),
  team_opening_choose(uuid, text, text, integer), team_open(uuid), team_open_next(uuid, integer),
  team_opening_end(uuid), team_opening_close(uuid, uuid), team_move_undo(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 10. What the office reads.
-- ---------------------------------------------------------------------------------------------------------

-- The opening of a season with what its page says of it, one row, for `teams.read` or `teams.manage` that reaches the
-- season. The counts name nobody. `closable` is false once somebody knows a team that a closing would close, which is
-- not a leader who knew before the others.
create function team_opening_read(season uuid)
returns table (
  participants text, leaders text, way text, opens_at timestamptz, countdown boolean, leaders_at timestamptz,
  ended_at timestamptz, evening boolean, version integer, at timestamptz, undo_until timestamptz, closable boolean,
  waiting integer, people integer, opened integer, told integer, teams integer, teams_out integer,
  leaderless uuid[], unreachable uuid[]
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with places as (
    select m.id, m.team_id, m.function, m.notified_at, m.person_id,
           public.team_state(m.team_id, m.function, m.opened_at) as state
      from public.team_member m
     where m.season_id = team_opening_read.season
  ), out_teams as (
    select t.id, t.opened_at, public.team_is_out(t.id) as is_out
      from public.team t
     where t.season_id = team_opening_read.season
  ), last as (
    -- The end of the thirty seconds: of a "now" that is still ahead, or of the last team opened by hand.
    select greatest(
             case when o.way = 'now' then o.opens_at end,
             (select max(t.opened_at) from out_teams t) + public.undo_time()
           ) as until
      from (select) one
      left join public.team_opening o on o.season_id = team_opening_read.season
  )
  select coalesce(o.participants, 'secret'), coalesce(o.leaders, 'with_all'), o.way, o.opens_at,
         coalesce(o.countdown, false), o.leaders_at, o.ended_at, public.team_evening_lasts(s.id),
         coalesce(o.version, 0), now(),
         case when last.until > now() then last.until end,
         not exists (
           select from public.team_member m
            where m.id = any (public.team_known(s.id))
              and not (o.participants = 'placed'
                       or (m.function in ('leader', 'assistant_leader')
                           and (o.leaders = 'placed' or coalesce(o.leaders_at <= now(), false))))
         ),
         (select count(*)::integer from public.application a
           where a.season_id = s.id and a.status = 'accepted'
             and not exists (select from places p where p.person_id = a.person_id)),
         (select count(*)::integer from places),
         (select count(*)::integer from places p where p.state = 'open'),
         (select count(*)::integer from places p where p.notified_at is not null),
         (select count(*)::integer from out_teams),
         (select count(*)::integer from out_teams t where t.is_out),
         (select coalesce(array_agg(t.id), '{}') from out_teams t
           where not exists (select from places p where p.team_id = t.id and p.function = 'leader')),
         (select coalesce(array_agg(p.id), '{}') from places p
           where not exists (
             select from public.person_contact c
              where c.person_id = p.person_id and c.email is not null and c.verified_at is not null
           ))
    from public.season s
    cross join last
    left join public.team_opening o on o.season_id = s.id
   where s.id = team_opening_read.season
     and (public.season_in_reach('teams.read', s.id) or public.season_in_reach('teams.manage', s.id))
$$;

-- Who has opened their team and who has not, by name, for whoever may manage the teams of the season. `knew_at` marks
-- those who had opened it before it was closed again.
create function team_openings(season uuid)
returns table (
  member uuid, person uuid, given_name text, family_name text, team uuid, function text, state text,
  opened_at timestamptz, opened_how text, told_at timestamptz, knew_at timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.id, p.id, p.given_name, p.family_name, m.team_id, m.function,
         public.team_state(m.team_id, m.function, m.opened_at), m.opened_at, m.opened_how, m.notified_at, m.knew_at
    from public.team_member m
    join public.person p on p.id = m.person_id
   where m.season_id = team_openings.season
     and public.season_in_reach('teams.manage', team_openings.season)
   order by public.fold_text(p.family_name), public.fold_text(p.given_name), p.id
$$;

revoke execute on function team_opening_read(uuid), team_openings(uuid) from public;
grant execute on function team_opening_read(uuid), team_openings(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 11. The job of every minute.
-- ---------------------------------------------------------------------------------------------------------

create or replace function system_context_roles() returns table (context text, roles text[])
language sql immutable
as $$
  select v.context, v.roles
    from (values
      ('digest',             array['worker_rw']),
      ('campaign-delivery',  array['worker_rw']),
      ('reminders',          array['worker_rw']),
      ('season-advance',     array['worker_rw']),
      ('retention',          array['worker_rw']),
      ('import-link',        array[]::text[]),
      ('guardian-consent',   array['app_rw']),
      ('idp-webhook',        array['app_rw']),
      ('mail-webhook',       array['worker_rw']),
      ('social-sync',        array['worker_rw']),
      ('media-processing',   array['worker_rw']),
      ('mail-delivery',      array['worker_rw']),
      ('contact-alert',      array['worker_rw']),
      ('mail-unsubscribe',   array['app_rw']),
      ('push-delivery',      array['worker_rw']),
      ('page-schedule',      array['worker_rw']),
      ('newsletter-confirm', array['app_rw', 'worker_rw']),
      ('chat-service',       array['app_rw', 'worker_rw']),
      ('fx-rates',           array['worker_rw']),
      ('calendar-feed',      array['app_rw']),
      ('role-invitation',    array['app_rw']),
      ('applicant-code',     array['app_rw']),
      ('season-pictures',    array['worker_rw']),
      ('team-opening',       array['worker_rw'])
    ) as v (context, roles)
$$;

-- What the job does, in one transaction, so that everything it writes carries the same moment:
--
-- 1. From the morning after the first day it writes 'day' for whoever has not pressed, and their role follows. They
--    read their team from that morning without it.
-- 2. A leader who opened theirs before the others is given the role once the team is out for everybody, and one whose
--    place crossed with a closing loses the role that was given meanwhile.
-- 3. Thirty seconds after an opening, a place or a move, it writes the notice and gives the rows of the emails, in an
--    order that chance makes. Nothing leaves while an evening on the big screen lasts, for its leaders neither.
--    Whoever has pressed by then is marked told with the others, at the same moment, so that the mark does not say who
--    was quick; there is nothing to tell them.
--
-- A row names the team and the function only in a season without a secret. The season's row is held for share: a
-- closing waits for the messages, or they find the team closed.
create function team_openings_tell()
returns table (
  season uuid, season_slug text, season_name jsonb, given_name text, locale text, email text, placed boolean,
  team_name text, function text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  due record;
begin
  if public.ctx_system() is distinct from 'team-opening' then
    raise exception 'An opening is told by its job' using errcode = '42501';
  end if;
  perform from public.team_opening o order by o.season_id for share;

  update public.team_member m
     set opened_at = now(), opened_how = 'day', knew_at = null
    from public.season s
   where s.id = m.season_id
     and s.state <> 'archived'
     and m.opened_at is null
     and public.team_morning(s.starts_on, s.time_zone) <= now()
     and public.team_lock_since(m.team_id, m.function) is not null
     and not exists (
       select from public.team_opening o where o.season_id = m.season_id and o.participants = 'placed'
     );

  for due in
    select m.person_id, m.season_id
      from public.team_member m
      join public.season s on s.id = m.season_id
     where s.state <> 'archived'
       and public.team_role_of(m.function) is not null
       and public.team_role_wanted(m.person_id, m.team_id, public.team_role_of(m.function)) <> exists (
         select from public.role_assignment r
          where r.person_id = m.person_id and r.team_id = m.team_id
            and r.role = public.team_role_of(m.function) and r.revoked_at is null
       )
     order by m.person_id
  loop
    perform public.team_roles_sync(due.person_id, due.season_id);
  end loop;

  for due in
    select m.id, m.person_id, m.season_id, s.slug, s.name, p.given_name, p.locale, c.email,
           o.participants = 'placed' as placed, t.name as team, m.function as function,
           coalesce(m.opened_how = 'pressed', false) and o.participants <> 'placed' as knows
      from public.team_member m
      join public.season s on s.id = m.season_id
      join public.team t on t.id = m.team_id
      join public.person p on p.id = m.person_id
      join public.team_opening o on o.season_id = m.season_id
      left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
     where m.notified_at is null
       and s.state <> 'archived'
       and p.suspended_at is null
       and greatest(public.team_lock_since(m.team_id, m.function), m.updated_at, o.ended_at)
             + public.undo_time() <= now()
       and public.team_lock_since(m.team_id, m.function) is not null
       and not public.team_evening_lasts(m.season_id)
     order by random()
       for update of m skip locked
  loop
    update public.team_member m set notified_at = now() where m.id = due.id;
    continue when due.knows;
    perform public.notification_add(due.person_id, 'team_ready', due.season_id, null, null);
    season := due.season_id;
    season_slug := due.slug;
    season_name := due.name;
    given_name := due.given_name;
    locale := due.locale;
    email := due.email;
    placed := due.placed;
    team_name := case when due.placed then due.team end;
    function := case when due.placed then due.function end;
    return next;
  end loop;
end
$$;

revoke execute on function team_openings_tell() from public;
grant execute on function team_openings_tell() to worker_rw;

-- The email that names a team is for a season without a secret, to somebody just told of a place in it. The table has
-- no season, so the address and the moment are what say whose it is; the job writes both in one transaction.
create function email_outbox_team_named() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not exists (
    select from public.person_contact c
      join public.team_member m on m.person_id = c.person_id
      join public.team_opening o on o.season_id = m.season_id
     where c.email = new.recipient
       and c.verified_at is not null
       and m.notified_at = now()
       and o.participants = 'placed'
  ) then
    raise exception 'An email names a team only in a season without a secret'
      using errcode = '23514', constraint = 'email_outbox_team_named';
  end if;
  return new;
end
$$;

revoke execute on function email_outbox_team_named() from public;

create trigger email_outbox_team_named
  before insert on email_outbox
  for each row when (new.kind = 'team.assignment_published')
  execute function email_outbox_team_named();
alter table email_outbox enable always trigger email_outbox_team_named;

-- ---------------------------------------------------------------------------------------------------------
-- 12. What asked whether a season was published. Migration 0090 goes on from here.
-- ---------------------------------------------------------------------------------------------------------

-- A person in a team is accepted for the season, so these three lose nothing with their part on teams.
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
            and (r.season_id = season_member.season or t.season_id = season_member.season)
       )
     )
$$;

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

create or replace function event_visible_to(e event, who uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when e.season_id is not null
         and exists (select from public.season s where s.id = e.season_id and s.state = 'draft') then false
    when e.visibility = 'public' then true
    when who is null then false
    when not public.event_portal_reader(who, e.season_id) then false
    when e.visibility = 'season' then true
    when e.visibility = 'region' then
      exists (select from public.person p where p.id = who and p.region_id = e.region_id)
      or exists (
           select from public.role_assignment a
            where a.person_id = who and a.scope_type = 'region' and a.region_id = e.region_id
              and public.event_assignment_live(a)
         )
    when e.visibility = 'team' then public.team_open_to(who, e.team_id) and public.team_is_out(e.team_id)
    when e.visibility = 'role' then public.event_role_holder(who, e.role, e.season_id)
    else false
  end
$$;

create or replace function task_member(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select public.own_team_open(task_member.team) and public.team_is_out(task_member.team) $$;

create or replace function task_assignee_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_person() is not null
     and new.person_id is distinct from public.ctx_person()
     and public.team_open_to(new.person_id, new.team_id)
     and public.team_is_out(new.team_id)
     and exists (
       select from public.person w where w.id = new.person_id and w.suspended_at is null
     ) then
    perform public.notification_add(new.person_id, 'task_assigned', public.team_season(new.team_id), new.task_id,
                                     null);
  end if;
  return null;
end
$$;

create or replace function task_due_notices() returns integer
language plpgsql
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
       and public.team_open_to(a.person_id, a.team_id)
       and public.team_is_out(a.team_id)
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

-- The chat opens with the first team that is out, for the whole season at once; a person stands in the room of a team
-- once it is out for everybody and open to them, so an early leader stands in none yet.
create or replace function chat_serves(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select
      from public.season s
     where s.id = chat_serves.season
       and (public.season_is_out(s.id)
            or exists (select from public.team t where t.season_id = s.id and public.team_is_out(t.id)))
       and (s.ends_on is null or s.ends_on + interval '12 months' >= current_date)
  )
$$;

create or replace function chat_roster(season uuid)
returns table (
  person uuid, given_name text, family_name text, locale text, minor boolean, guardian_chat boolean, team uuid,
  team_name text, function text, staff text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.given_name, p.family_name, p.locale,
         public.chat_minor(p.birth_date, a.minor),
         a.id is not null and public.chat_guardian_consent(a.id),
         t.id, t.name, case when t.id is not null then m.function end,
         public.chat_staff_role(p.id, chat_roster.season)
    from (select public.chat_season_people(chat_roster.season) as id) x
    join public.person p on p.id = x.id
    left join public.application a on a.person_id = p.id and a.season_id = chat_roster.season
    left join public.team_member m on m.person_id = p.id and m.season_id = chat_roster.season
    left join public.team t
      on t.id = m.team_id and public.team_is_out(t.id) and public.team_open_to(p.id, t.id)
   where public.ctx_system() = 'chat-service'
     and public.chat_serves(chat_roster.season)
   order by p.family_name, p.given_name, p.id
$$;

-- A leader reads the travel of the members of a team that is out for everybody and open to them; whoever holds its
-- role without being in it, by a delegation, once it is out.
create or replace function travel_team_opens(season uuid, person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_for('applications.read', '{assignments_published}'), false)
     and exists (
       select from public.team_member m
        where m.season_id = travel_team_opens.season
          and m.person_id = travel_team_opens.person
          and m.team_id = any (public.ctx_teams('{assignments_published}'))
          and public.team_is_out(m.team_id)
          and (public.team_open_to(public.ctx_person(), m.team_id)
               or not exists (
                 select from public.team_member own
                  where own.team_id = m.team_id and own.person_id = public.ctx_person()
               ))
     )
$$;

create or replace function team_led_by_ctx(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(exists (
    select from public.team_member m
     where m.team_id = team_led_by_ctx.team
       and m.person_id = public.ctx_person()
       and m.function = 'leader'
       and public.team_open_to(m.person_id, m.team_id)
       and public.team_is_out(m.team_id)
  ), false)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 13. What goes. Last, so that a function still asking for a publication would have been seen above.
-- ---------------------------------------------------------------------------------------------------------

drop trigger team_member_notify on team_member;
drop function team_member_notify();
drop function team_announcements(uuid);
drop table team_publication;
drop function team_publication_guard();
drop function team_publication_roles();
drop function team_published(uuid);
