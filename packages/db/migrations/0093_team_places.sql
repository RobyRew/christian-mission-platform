-- Moving people between the teams of a season (docs/slices/P1-22.md, 3.5; docs/slices/P1-23.md, section 8):
--
-- 1. a team may say how many places it has. Nobody has to: without a number it is never full, and a full one takes one
--    more, for the number is a word and not a rule;
-- 2. one press moves one person or many, into a team, to a place of its leaders, or out of it. Whoever cannot go stays
--    where they are with the reason, and the others are moved. What each stood in before is kept for the seconds of an
--    Undo, so that one Undo takes back the whole move: first places, moves and places taken away alike.
--
-- What `team_move_undo` of 0089 does for one membership stays; a person who had opened their team has a secret again
-- by a move, and the Undo puts back that they had opened it (docs/slices/P1-24.md, rule 8).

-- ---------------------------------------------------------------------------------------------------------
-- 1. The number of places.
-- ---------------------------------------------------------------------------------------------------------

alter table team add column places integer check (places between 1 and 99);

grant insert (places), update (places) on team to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 2. A move of one or several people, and what stood before it. Class C2: who is in which team, and who moved them.
--    No role reads the two tables; the functions below do, for whoever made the move.
-- ---------------------------------------------------------------------------------------------------------

create table team_act (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id) on delete cascade,
  -- Where they went; null for a move out of their teams.
  team_id uuid references team (id) on delete cascade,
  acted_by uuid not null references person (id) on delete cascade,
  acted_at timestamptz not null default clock_timestamp(),
  undone_at timestamptz,
  -- The transaction that is putting it back.
  undoing xid8
);

create index team_act_acted_at on team_act (acted_at);

create table team_act_person (
  act_id uuid not null references team_act (id) on delete cascade,
  person_id uuid not null references person (id) on delete cascade,
  -- The application they are in the season by. What is kept of them goes with it: an erasure and the deletion of a
  -- season's data remove the application and keep the row of the person.
  application_id uuid not null references application (id) on delete cascade,
  outcome text not null check (outcome in ('moved', 'same', 'self', 'candidate', 'consent', 'changed')),
  -- The person will be told of it: their team is open to them, and the message leaves after the seconds of the Undo.
  told boolean not null default false,
  -- They knew the team they left.
  knew boolean not null default false,
  -- They led the team they left, and an advance of its money is in their name.
  cash boolean not null default false,
  -- The membership and the tasks as they stood; null for whoever had no team.
  member jsonb,
  tasks jsonb,
  -- The membership as the move left it, by which a later change of anybody is seen; null once they are in no team.
  member_id uuid,
  left_at timestamptz,
  primary key (act_id, person_id)
);

create index team_act_person_person on team_act_person (person_id);
create index team_act_person_application on team_act_person (application_id);

alter table team_act enable row level security;
alter table team_act force row level security;
alter table team_act_person enable row level security;
alter table team_act_person force row level security;

create policy team_act_owner on team_act for all to migrator using (true) with check (true);
create policy team_act_person_owner on team_act_person for all to migrator using (true) with check (true);

-- Whether this transaction is taking a move back: what it puts in place stood there half a minute earlier.
create function team_act_undoing() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select exists (select from public.team_act a where a.undoing = pg_current_xact_id_if_assigned()) $$;

revoke execute on function team_act_undoing() from public;
grant execute on function team_act_undoing() to app_rw, worker_rw;

-- The functions below place people as the owner, and in the reach of whoever asks alone.
create policy team_member_owner_place on team_member
  for insert to migrator
  with check (season_in_reach('teams.manage', season_id));

-- They hold the applications of whom they place until they are done, as a decision and a withdrawal do, and write
-- nothing in them: whoever leaves the season in the same moment is waited for, and is not placed.
create policy application_place_lock on application
  for update to migrator
  using (season_in_reach('teams.manage', season_id))
  with check (false);

-- A task that comes back with its person is no new one to tell them of.
drop trigger task_assignee_notify on task_assignee;
create trigger task_assignee_notify
  after insert on task_assignee
  for each row when (not public.application_undoing() and not public.team_act_undoing())
  execute function task_assignee_notify();

-- 0089, but that a place put back by the Undo of a whole move keeps the marks it had, as one put back by
-- `application_undo_take` does.
create or replace function team_member_marks() returns trigger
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
    if not public.application_undoing() and not public.team_act_undoing() then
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

-- ---------------------------------------------------------------------------------------------------------
-- 3. Whoever may not be placed for want of an adult's agreement.
-- ---------------------------------------------------------------------------------------------------------

-- Under 18 on the season's first day, and no agreement of a parent or guardian stands. An acceptance asks for one
-- (0021), so this is somebody whose agreement was taken back since, or whose first day moved.
create function team_consent_missing(a application, starts_on date) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
           extract(year from age(
             team_consent_missing.starts_on::timestamp,
             case when (a).core ->> 'birthDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    and pg_input_is_valid((a).core ->> 'birthDate', 'date')
                  then ((a).core ->> 'birthDate')::date::timestamp end)) < 18, false)
     and not public.application_guardian_consent((a).id)
$$;

-- What the page of a season's teams says beside `team_candidates`: the application, by which a card leads to the
-- person's own page, and whether that agreement is missing, so that the reason stands on the card before anybody takes
-- it. Null, and not false, for whoever reads the teams and places nobody: it is no matter of theirs.
create function team_people(season uuid) returns table (person uuid, application uuid, consent_missing boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.person_id, a.id,
         case when public.season_in_reach('teams.manage', team_people.season)
              then public.team_consent_missing(a, s.starts_on) end
    from public.application a
    join public.season s on s.id = a.season_id
   where a.season_id = team_people.season
     and a.status = 'accepted'
     and (public.season_in_reach('teams.manage', team_people.season)
          or public.season_in_reach('teams.read', team_people.season))
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. The move.
-- ---------------------------------------------------------------------------------------------------------

-- Moves the people named by `items` into a team of the season with a function, or out of their teams when `team` is
-- null, and gives the act by which `team_act_read` says what became of each and `team_act_undo` takes it back.
--
-- An item names a person, or an application as the list of people does, and may say in which team the page showed them
-- (`seen`, null for none): somebody else's move since then is not run over, it is a reason to look again. Without a
-- function, whoever has a team keeps theirs and whoever has none is a helper. Whoever has sent no application for the
-- season is nobody here, whether the id is a person's or not.
--
-- Not moved: oneself, whoever is not accepted, and whoever is under 18 without an agreement that stands. The
-- applications are held first, in the order of their ids: two moves of the same people wait for each other, and so do a
-- move and a decision or a withdrawal. The season's opening is held for share after them and the memberships last, as an
-- opening and a closing take those two. The same press sent twice is one act: the second gives the first one's id.
create function team_act_move(season uuid, team uuid, function text, items jsonb) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  act uuid;
  who record;
  people uuid[];
  stood public.team_member;
  stands public.team_member;
  asked public.application;
  first_day date;
  wanted text;
  became text;
  knew boolean;
  cash boolean;
  told boolean;
  kept jsonb;
begin
  if public.ctx_person() is null
     or not coalesce(public.season_in_reach('teams.manage', team_act_move.season), false) then
    raise exception 'The teams of this season are not in reach' using errcode = '42501';
  end if;
  if exists (select from public.season s where s.id = team_act_move.season and s.state = 'archived') then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_member_archived';
  end if;
  if team_act_move.team is not null and not exists (
    select from public.team t where t.id = team_act_move.team and t.season_id = team_act_move.season
  ) then
    raise exception 'The season has no such team' using errcode = '42501';
  end if;
  if jsonb_typeof(team_act_move.items) is distinct from 'array'
     or jsonb_array_length(team_act_move.items) not between 1 and 100 then
    raise exception 'A move names one to a hundred people' using errcode = '22023';
  end if;
  select s.starts_on into first_day from public.season s where s.id = team_act_move.season;

  select array_agg(distinct a.person_id) into people
    from jsonb_array_elements(team_act_move.items) i (item)
    join public.application a
      on a.season_id = team_act_move.season
     and a.submitted_at is not null
     and (a.id = (i.item ->> 'application')::uuid or a.person_id = (i.item ->> 'person')::uuid);
  if people is null then
    raise exception 'Nobody of this season is named' using errcode = '42501';
  end if;

  perform from public.application a
    where a.season_id = team_act_move.season and a.person_id = any (people)
    order by a.id
      for no key update;
  perform from public.team_opening o where o.season_id = team_act_move.season for share;
  perform from public.team_member m
    where m.season_id = team_act_move.season and m.person_id = any (people)
    order by m.id
      for update;

  -- A press that came twice: the same people, whom the same hand has just moved to the same place, and who stand there as
  -- that act left them. A second act would say that they are there already, and offer no Undo for the first.
  select c.id into act
    from public.team_act c
   where c.season_id = team_act_move.season
     and c.acted_by = public.ctx_person()
     and c.team_id is not distinct from team_act_move.team
     and c.undone_at is null
     and c.acted_at > clock_timestamp() - public.undo_time()
     and (select count(*) from public.team_act_person w where w.act_id = c.id) = cardinality(people)
     and not exists (
       select from public.team_act_person w
         left join public.team_member m on m.season_id = c.season_id and m.person_id = w.person_id
        where w.act_id = c.id
          and (w.outcome <> 'moved'
               or w.person_id <> all (people)
               or m.id is distinct from w.member_id
               or m.updated_at is distinct from w.left_at
               or m.function is distinct from coalesce(team_act_move.function, m.function))
     )
   order by c.acted_at desc
   limit 1;
  if act is not null then
    return act;
  end if;

  -- What nobody can take back any more goes with the next move, as in 0085 and 0089.
  delete from public.team_act a
   where a.id in (
     select o.id from public.team_act o
      where o.acted_at < clock_timestamp() - interval '1 minute'
        for update skip locked
   );
  insert into public.team_act (season_id, team_id, acted_by)
  values (team_act_move.season, team_act_move.team, public.ctx_person())
  returning id into act;

  for who in
    select p.person, min(i.item ->> 'seen') as seen, bool_or(i.item ? 'seen') as says
      from jsonb_array_elements(team_act_move.items) with ordinality i (item, at)
      left join public.application a
        on a.id = (i.item ->> 'application')::uuid and a.season_id = team_act_move.season
      cross join lateral (select coalesce(a.person_id, (i.item ->> 'person')::uuid) as person) p
     where p.person = any (people)
     group by p.person
     order by min(i.at)
  loop
    stood := null;
    stands := null;
    asked := null;
    knew := false;
    cash := false;
    told := false;
    kept := null;
    select m.* into stood
      from public.team_member m
     where m.season_id = team_act_move.season and m.person_id = who.person;
    select a.* into asked
      from public.application a
     where a.season_id = team_act_move.season and a.person_id = who.person;
    wanted := coalesce(team_act_move.function, stood.function, 'helper');

    if who.person = public.ctx_person() then
      became := 'self';
    elsif stood.team_id is not distinct from team_act_move.team
          and (stood.id is null or stood.function = wanted) then
      -- Whoever stands where they were to go is there, whoever put them there.
      became := 'same';
    elsif who.says and who.seen is distinct from stood.team_id::text then
      became := 'changed';
    elsif team_act_move.team is null then
      became := 'moved';
    elsif asked.status <> 'accepted' then
      became := 'candidate';
    elsif public.team_consent_missing(asked, first_day) then
      became := 'consent';
    else
      became := 'moved';
    end if;

    if became = 'moved' and stood.id is not null then
      knew := public.team_state(stood.team_id, stood.function, stood.opened_at) = 'open';
      cash := stood.function in ('leader', 'assistant_leader')
              and (team_act_move.team is distinct from stood.team_id
                   or wanted not in ('leader', 'assistant_leader'))
              and exists (
                select from public.cash_advance c
                 where c.team_id = stood.team_id and c.leader_id = who.person and c.voided_at is null
              );
      if team_act_move.team is distinct from stood.team_id then
        select jsonb_agg(to_jsonb(k)) into kept
          from public.task_assignee k
         where k.team_id = stood.team_id and k.person_id = who.person;
      end if;
    end if;

    if became <> 'moved' then
      null;
    elsif team_act_move.team is null then
      delete from public.team_member m where m.id = stood.id;
    elsif stood.id is not null then
      update public.team_member m
         set team_id = team_act_move.team, function = wanted
       where m.id = stood.id
      returning m.* into stands;
    else
      insert into public.team_member (team_id, season_id, person_id, function)
      values (team_act_move.team, team_act_move.season, who.person, wanted)
      on conflict do nothing
      returning * into stands;
      -- Somebody placed them between the reading of this page and now.
      if stands.id is null then
        became := 'changed';
      end if;
    end if;

    -- What the job will do of itself once the seconds of the Undo are over (`team_openings_tell`).
    if stands.id is not null then
      told := stands.notified_at is null
              and public.team_lock_since(stands.team_id, stands.function) is not null
              and exists (
                select from public.person x where x.id = who.person and x.suspended_at is null
              );
    end if;
    if became = 'moved' then
      insert into public.audit_event (action, entity, entity_id, fields)
      values (case when stood.id is null then 'team_member.place'
                   when stands.id is null then 'team_member.remove'
                   else 'team_member.move' end,
              'team_member', coalesce(stands.id, stood.id)::text,
              case when stood.id is null then '{team_id,person_id,function}'::text[]
                   when stands.id is null then '{}'::text[]
                   when stood.team_id = stands.team_id then '{function}'::text[]
                   else '{team_id,function}'::text[] end);
    end if;
    insert into public.team_act_person
      (act_id, person_id, application_id, outcome, told, knew, cash, member, tasks, member_id, left_at)
    values (act, who.person, asked.id, became, told, knew, cash,
            case when became = 'moved' and stood.id is not null then to_jsonb(stood) end, kept,
            case when became = 'moved' then stands.id end,
            case when became = 'moved' then stands.updated_at end);
  end loop;
  return act;
end
$$;

-- What became of a move, for whoever made it, while it is kept: each person with the reason or what follows from it.
-- A name is given for somebody accepted, as the page of the teams has it; the list of people names the others itself.
create function team_act_read(act uuid)
returns table (
  person uuid, application uuid, given_name text, family_name text, outcome text, told boolean, knew boolean,
  cash boolean, from_team uuid, from_name text, to_team uuid, function text, season uuid, until timestamptz,
  undone boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select w.person_id, w.application_id,
         case when a.status = 'accepted' then coalesce(nullif(a.core ->> 'givenName', ''), p.given_name) end,
         case when a.status = 'accepted' then coalesce(nullif(a.core ->> 'familyName', ''), p.family_name) end,
         w.outcome, w.told, w.knew, w.cash, came.team, t.name, c.team_id, m.function, c.season_id,
         c.acted_at + public.undo_time(), c.undone_at is not null
    from public.team_act c
    join public.team_act_person w on w.act_id = c.id
    join public.person p on p.id = w.person_id
    join public.application a on a.id = w.application_id
    left join public.team_member m on m.person_id = w.person_id and m.season_id = c.season_id
    -- The team they left, or the one somebody else put them in since the page was drawn.
    cross join lateral (
      select case when w.outcome = 'changed' then m.team_id else (w.member ->> 'team_id')::uuid end as team
    ) came
    left join public.team t on t.id = came.team
   where c.id = team_act_read.act
     and c.acted_by = public.ctx_person()
     and public.season_in_reach('teams.manage', c.season_id)
   order by public.fold_text(p.family_name), public.fold_text(p.given_name), p.id
$$;

-- Puts everybody back as they stood before a move, in one: `undone`, also for the same press a second time, or why
-- nothing was: `none` for no such move of theirs, `late` after the seconds, `changed` when anybody moved one of them
-- since or their team is gone. The marks of an opening come back with a place, unless it was closed in between
-- (`team_member_marks`), and so do the tasks that went with a move out of a team.
create function team_act_undo(act uuid) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  kept public.team_act;
  who public.team_act_person;
  stood public.team_member;
begin
  select a.* into kept from public.team_act a where a.id = team_act_undo.act for update;
  if not found or public.ctx_person() is null or kept.acted_by is distinct from public.ctx_person()
     or not coalesce(public.season_in_reach('teams.manage', kept.season_id), false) then
    return 'none';
  end if;
  if kept.undone_at is not null then
    return 'undone';
  end if;
  if exists (select from public.season s where s.id = kept.season_id and s.state = 'archived') then
    return 'changed';
  end if;
  perform from public.application a
    where a.id in (select w.application_id from public.team_act_person w where w.act_id = kept.id)
    order by a.id
      for no key update;
  perform from public.team_opening o where o.season_id = kept.season_id for share;
  perform from public.team_member m
    where m.season_id = kept.season_id
      and m.person_id in (
        select w.person_id from public.team_act_person w where w.act_id = kept.id and w.outcome = 'moved'
      )
    order by m.id
      for update;
  if clock_timestamp() > kept.acted_at + public.undo_time() then
    return 'late';
  end if;
  if exists (
    select from public.team_act_person w
      left join public.team_member m on m.person_id = w.person_id and m.season_id = kept.season_id
      join public.application a on a.id = w.application_id
     where w.act_id = kept.id and w.outcome = 'moved'
       and (m.id is distinct from w.member_id
            or m.updated_at is distinct from w.left_at
            or (w.member is not null and (
              a.status <> 'accepted'
              or not exists (select from public.team t where t.id = (w.member ->> 'team_id')::uuid)
            )))
  ) then
    return 'changed';
  end if;

  update public.team_act a set undoing = pg_current_xact_id() where a.id = kept.id;
  for who in
    select w.* from public.team_act_person w
     where w.act_id = kept.id and w.outcome = 'moved'
     order by w.person_id
  loop
    if who.member is null then
      delete from public.team_member m where m.id = who.member_id;
    else
      stood := jsonb_populate_record(null::public.team_member, who.member);
      if who.member_id is null then
        insert into public.team_member select stood.*;
      else
        -- The marks are put back by `team_member_marks`, from the row 0089 keeps of the last move of a membership.
        update public.team_move u set undoing = pg_current_xact_id() where u.member_id = who.member_id;
        update public.team_member m
           set team_id = stood.team_id, function = stood.function
         where m.id = who.member_id;
        delete from public.team_move u where u.member_id = who.member_id;
      end if;
      insert into public.task_assignee
      select k.* from jsonb_populate_recordset(null::public.task_assignee, who.tasks) k
       where exists (
         select from public.task t where t.id = k.task_id and t.team_id = k.team_id
       )
      on conflict do nothing;
    end if;
    insert into public.audit_event (action, entity, entity_id, fields)
    values (case when who.member is null then 'team_member.remove'
                 when who.member_id is null then 'team_member.place'
                 else 'team_member.move' end,
            'team_member', coalesce(who.member_id, stood.id)::text,
            case when who.member is null then '{}'::text[]
                 when who.member_id is null then '{team_id,person_id,function}'::text[]
                 else '{team_id,function}'::text[] end);
  end loop;
  -- What was kept of them has done its part; the act stays for the second press and goes with the next move.
  update public.team_act_person w set member = null, tasks = null where w.act_id = kept.id;
  update public.team_act a set undone_at = clock_timestamp(), undoing = null where a.id = kept.id;
  return 'undone';
end
$$;

revoke execute on function
  team_consent_missing(application, date), team_people(uuid), team_act_move(uuid, uuid, text, jsonb),
  team_act_read(uuid), team_act_undo(uuid)
  from public;
grant execute on function
  team_people(uuid), team_act_move(uuid, uuid, text, jsonb), team_act_read(uuid), team_act_undo(uuid)
  to app_rw;
