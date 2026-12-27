-- The cash that came back from a team (docs/slices/P1-22.md, "What the database has to learn", item 7, and question 6;
-- docs/slices/P1-23.md, section 10).
--
-- Until now a team was closed without a word of who had received the cash its leader gave back, or when: the balance of
-- its reconciliation said how much, and nobody could be asked for it. `team_reconciliation` has two fields more,
-- `cash_received_by` and `cash_received_on`. They are written once, by the move that closes the team, and what a closed
-- reconciliation says never changes (0053). The change is in the audit with its fields, as every move is
-- (packages/season/src/finance/reconciliation.ts).
--
-- What the guard holds, whoever wrote the statement: a team whose confirmed figures give cash back, in any currency, is
-- closed with both fields, and any other team with neither; the cash is received by somebody who hands cash out in the
-- season and never by a leader of the team, by somebody its cash was handed to who leads it no more, or by whoever
-- confirmed the sum; the day lies between the first cash that was handed over and today. A team that was closed before
-- has neither field, and its page says so.

alter table team_reconciliation
  add column cash_received_by uuid references person (id),
  add column cash_received_on date,
  add constraint team_reconciliation_cash check (
    (cash_received_by is null) = (cash_received_on is null)
    and (cash_received_by is null or state = 'closed')
  );

grant update (cash_received_by, cash_received_on) on team_reconciliation to app_rw;

-- Who may receive cash that comes back in a season: whoever hands it out there (`advances.record`), by a role that holds
-- it for the organisation or for the season, now, and is not suspended. Answers only a context that closes the season's
-- reconciliations.
create function money_receivers(season uuid)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'advances.record'
   where public.money_in_reach('reconciliation.close', money_receivers.season, null)
     and rp.conditions = '{}'
     and (a.permission is null or a.permission = rp.permission)
     and public.event_assignment_live(a)
     and p.suspended_at is null
     and (rp.reach = 'org' or a.scope_type = 'org'
          or (a.scope_type = 'season' and a.season_id = money_receivers.season))
   order by 3, 2, 1
$$;

revoke execute on function money_receivers(uuid) from public;
grant execute on function money_receivers(uuid) to app_rw;

-- 0068, with the cash that came back: every other clause is as it was.
create or replace function team_reconciliation_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  live boolean := public.ctx_live();
  season uuid;
  confirming boolean;
  gives_back boolean;
begin
  if tg_op = 'INSERT' then
    select t.season_id into season from public.team t where t.id = new.team_id;
    if not found then
      raise exception 'No such team' using errcode = '23503', constraint = 'team_reconciliation_team';
    end if;
    new.season_id := season;
  elsif new.team_id is distinct from old.team_id or new.season_id is distinct from old.season_id
        or new.created_at is distinct from old.created_at then
    raise exception 'What a reconciliation belongs to does not change'
      using errcode = '23514', constraint = 'team_reconciliation_guard';
  end if;
  perform public.money_season_open(new.season_id);
  if not live then
    return new;
  end if;
  if person is null then
    raise exception 'A reconciliation moves by a person'
      using errcode = '23514', constraint = 'reconciliation_state';
  end if;

  confirming := tg_op = 'INSERT' or (old.state = 'returned' and new.state = 'confirmed');
  if tg_op = 'UPDATE' and old.state = 'closed' then
    raise exception 'A closed reconciliation does not change'
      using errcode = '23514', constraint = 'reconciliation_state';
  end if;

  if confirming then
    if public.ctx_purpose() is not null or not public.team_led_by_ctx(new.team_id) then
      raise exception 'Only a leader of the team confirms its reconciliation'
        using errcode = '23514', constraint = 'reconciliation_leader';
    end if;
    -- 0068 (P3-04.1): the team's lock, alone, before the count: a write of the team's money that has not
    -- ended is waited for, and the count below reads what it committed.
    perform pg_advisory_xact_lock(hashtextextended('team-money/' || new.team_id::text, 0));
    if public.team_ledger_pending(new.team_id) > 0 then
      raise exception 'The team has expenses or advances still waiting'
        using errcode = '23514', constraint = 'reconciliation_pending';
    end if;
    new.state := 'confirmed';
    new.figures := public.team_ledger(new.team_id);
    new.confirmed_by := person;
    new.confirmed_at := now();
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.returned_by := null;
    new.returned_at := null;
    new.closed_by := null;
    new.closed_at := null;
    new.cash_received_by := null;
    new.cash_received_on := null;
    new.note := null;
    if tg_op = 'INSERT' then
      new.version := 1;
      new.created_at := now();
    else
      new.version := old.version + 1;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    raise exception 'A reconciliation starts by its confirmation'
      using errcode = '23514', constraint = 'reconciliation_state';
  end if;
  if new.figures is distinct from old.figures or new.confirmed_by is distinct from old.confirmed_by
     or new.confirmed_at is distinct from old.confirmed_at then
    raise exception 'What the leader confirmed does not change'
      using errcode = '23514', constraint = 'team_reconciliation_guard';
  end if;
  if person = old.confirmed_by then
    raise exception 'Nobody reviews or closes what they confirmed'
      using errcode = '23514', constraint = 'reconciliation_self';
  end if;
  new.version := old.version + 1;
  if new.state = 'reviewed' and old.state = 'confirmed'
     and new.cash_received_by is null and new.cash_received_on is null
     and public.reconciliation_review_reach(new.season_id) then
    new.reviewed_by := person;
    new.reviewed_at := now();
    return new;
  end if;
  if new.state = 'closed' and old.state = 'reviewed'
     and public.money_in_reach('reconciliation.close', new.season_id, null) then
    -- 0097: a team that gives cash back is closed with who received it and on which day; one that gives nothing back,
    -- with neither.
    gives_back := exists (
      select from jsonb_array_elements(old.figures) f where (f ->> 'balance')::bigint > 0
    );
    if gives_back is distinct from (new.cash_received_by is not null and new.cash_received_on is not null) then
      raise exception 'A team that gives cash back is closed with who received it and when, and no other'
        using errcode = '23514', constraint = 'reconciliation_cash';
    end if;
    if gives_back then
      if exists (
        select from public.team_member m
         where m.team_id = new.team_id and m.person_id = new.cash_received_by and m.function = 'leader'
      ) or exists (
        select from public.cash_advance a
         where a.team_id = new.team_id and a.leader_id = new.cash_received_by and a.voided_at is null
      ) or new.cash_received_by = old.confirmed_by then
        raise exception 'Whoever gives the cash back does not receive it'
          using errcode = '23514', constraint = 'reconciliation_cash_self';
      end if;
      if not exists (
        select from public.money_receivers(new.season_id) k where k.person = new.cash_received_by
      ) then
        raise exception 'The cash of a season comes back to somebody who hands it out'
          using errcode = '23514', constraint = 'reconciliation_cash_by';
      end if;
      if new.cash_received_on > current_date + 1 or new.cash_received_on < (
        select min(a.handed_on) from public.cash_advance a
         where a.team_id = new.team_id and a.voided_at is null
      ) then
        raise exception 'The cash came back between the day it was handed over and today'
          using errcode = '23514', constraint = 'reconciliation_cash_on';
      end if;
    end if;
    new.closed_by := person;
    new.closed_at := now();
    new.note := old.note;
    return new;
  end if;
  -- 0097: every other move says nothing of the cash.
  if new.cash_received_by is not null or new.cash_received_on is not null then
    raise exception 'The cash that came back is written when the team is closed'
      using errcode = '23514', constraint = 'team_reconciliation_guard';
  end if;
  if new.state = 'returned' and old.state in ('confirmed', 'reviewed')
     and (public.reconciliation_review_reach(new.season_id)
          or public.money_in_reach('reconciliation.close', new.season_id, null)) then
    new.returned_by := person;
    new.returned_at := now();
    return new;
  end if;
  raise exception 'The reconciliation does not move so, or not for this person'
    using errcode = '23514', constraint = 'reconciliation_state';
end
$$;

revoke execute on function team_reconciliation_guard() from public;

-- 0090, with the people of the closing: a page that says who closed a team or received its cash has their name, for
-- whoever reads that row. Every other clause is as it was.
create or replace function money_names(season uuid)
returns table (person uuid, given_name text, family_name text, team uuid, leader boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with seen as (
    select e.author_id as person
      from public.expense e
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select r.written_by
      from public.expense_revision r
      join public.expense e on e.id = r.expense_id
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select v.person_id
      from public.expense_event v
      join public.expense e on e.id = v.expense_id
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select unnest(array[a.leader_id, a.handed_by, a.voided_by])
      from public.cash_advance a
     where a.season_id = money_names.season
       and public.cash_advance_visible(a.season_id, a.team_id, a.leader_id)
    union
    select b.set_by from public.budget b
     where b.season_id = money_names.season
       and (public.money_in_reach('money.view', b.season_id, null)
            or public.money_in_reach('budgets.set', b.season_id, null))
    union
    select l.set_by from public.allocation l
     where l.season_id = money_names.season
       and (public.money_in_reach('money.view', l.season_id, l.team_id)
            or public.money_in_reach('budgets.set', l.season_id, null))
    union
    -- 0097: whoever confirmed, reviewed, sent back or closed a team's sum, or received its cash, and who closed the season's.
    select unnest(array[r.confirmed_by, r.reviewed_by, r.returned_by, r.closed_by, r.cash_received_by])
      from public.team_reconciliation r
     where r.season_id = money_names.season
       and (public.money_in_reach('money.view', r.season_id, r.team_id)
            or public.reconciliation_review_reach(r.season_id)
            or public.money_in_reach('reconciliation.close', r.season_id, null))
    union
    select c.closed_by from public.season_money_close c
     where c.season_id = money_names.season
       and public.money_in_reach('money.view', c.season_id, null)
  ),
  leaders as (
    select m.person_id, m.team_id
      from public.team_member m
     where m.season_id = money_names.season
       and m.function = 'leader'
       and public.team_is_out(m.team_id)
       and (public.money_in_reach('advances.record', m.season_id, null)
            or public.money_in_reach('money.view', m.season_id, m.team_id))
  )
  select p.id, p.given_name, p.family_name, l.team_id, l.team_id is not null
    from public.person p
    left join leaders l on l.person_id = p.id
   where p.id in (select s.person from seen s where s.person is not null)
      or l.team_id is not null
$$;
