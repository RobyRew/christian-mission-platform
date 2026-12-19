-- The hardening reviews H2 and H3 (docs/hardening.md, "Hardening review H2 and H3"): the money of 0048 and
-- 0053, findings P3-01.1, P3-01.2 and P3-04.1.
--
-- What was at fault, and what changes:
--
-- - P3-01.1: the policy `cash_advance_confirm` (0048) lets the leader an advance was handed to update its row
--   in their own context, and `app_rw` holds column rights on `confirmed_at`, `voided_at` and `version`; the
--   void branch of `cash_advance_guard` asked only for a person. The leader could therefore void the cash
--   handed to them (the guard wrote them as `voided_by`), which took it out of `team_ledger` and
--   `team_ledger_pending`, so the reconciliation they confirm no longer counted it. `cash_advance_guard` now
--   refuses, in a live context, an update that neither confirms nor voids (`cash_advance_guard`), a void by
--   the person the advance was handed to (`cash_advance_self`) and a void in a context that does not reach
--   `advances.record` for the season (`cash_advance_void_reach`); and it writes the version itself, one
--   above the row's. The leader's write is the confirmation and nothing else. Every other clause is as 0048
--   wrote it.
-- - P3-01.2: a move of an expense (submit, answer, accept, query, reject) compared the version the caller
--   read with a plain `select` (packages/season/src/finance/expenses.ts `move`) and wrote the event after;
--   `expense_event_guard` locks the row but compares no version. An author's revision committed between the
--   two was accepted under a version the reviewer never read. `expense_lock` is new: it locks the expense the
--   context sees, as `expense_event_guard` and `expense_revision_guard` lock it, and gives its version, so
--   that `move` compares the version under the row's lock, held to the end of its transaction. `app_rw`
--   holds no update right on `expense`, so it cannot take that lock with `select ... for update` itself.
-- - P3-04.1: the check of `team_reconciliation_guard` (no expense or advance waiting) and the check of
--   `money_team_guard` (no reconciliation holding the ledger) each read committed rows only and took no lock
--   of the team: a leader's confirmation and a new expense of the same team at the same moment both passed,
--   leaving a confirmed reconciliation with a draft its figures left out. Both now take one lock of the team,
--   a transaction's advisory lock on `team-money/<team>`, before their check: a confirmation (an insert, or a
--   returned reconciliation confirmed again) takes it alone, and an expense, a revision, an event, an advance
--   recorded, confirmed or voided, or a photograph of the team takes it shared, so that writers of one team
--   do not wait for each other. Whichever comes second waits for the first to end and then checks what it
--   committed: under READ COMMITTED each statement of these guards reads afresh after the lock is taken.
--   Every other clause of both functions is as 0053 wrote it.

-- ---------------------------------------------------------------------------------------------------------
-- P3-01.1: the leader confirms, someone else who records advances voids.
-- ---------------------------------------------------------------------------------------------------------

create or replace function cash_advance_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  live boolean := public.ctx_live();
  season uuid;
begin
  if tg_op = 'INSERT' then
    select t.season_id into season from public.team t where t.id = new.team_id;
    if not found then
      raise exception 'No such team' using errcode = '23503', constraint = 'cash_advance_team';
    end if;
    new.season_id := season;
    perform public.money_season_open(new.season_id);
    if not exists (
      select from public.team_member m
       where m.team_id = new.team_id and m.person_id = new.leader_id and m.function = 'leader'
    ) then
      raise exception 'An advance goes to a leader of its team'
        using errcode = '23514', constraint = 'cash_advance_leader';
    end if;
    if live then
      if person is null then
        raise exception 'An advance is recorded by a person'
          using errcode = '23514', constraint = 'cash_advance_guard';
      end if;
      new.handed_by := person;
      new.recorded_at := now();
      new.confirmed_at := null;
      new.voided_at := null;
      new.voided_by := null;
    end if;
    if new.handed_by = new.leader_id then
      raise exception 'Nobody records an advance to themselves'
        using errcode = '23514', constraint = 'cash_advance_self';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id or new.season_id is distinct from old.season_id
     or new.team_id is distinct from old.team_id or new.leader_id is distinct from old.leader_id
     or new.amount_minor is distinct from old.amount_minor or new.currency is distinct from old.currency
     or new.handed_on is distinct from old.handed_on or new.note is distinct from old.note
     or new.handed_by is distinct from old.handed_by or new.recorded_at is distinct from old.recorded_at then
    raise exception 'What an advance says does not change'
      using errcode = '23514', constraint = 'cash_advance_guard';
  end if;
  perform public.money_season_open(new.season_id);
  if old.confirmed_at is not null or old.voided_at is not null then
    if new.confirmed_at is distinct from old.confirmed_at or new.voided_at is distinct from old.voided_at
       or new.voided_by is distinct from old.voided_by then
      raise exception 'A confirmed or voided advance does not change'
        using errcode = '23514', constraint = 'cash_advance_done';
    end if;
    return new;
  end if;
  if new.confirmed_at is not null and new.voided_at is not null then
    raise exception 'An advance is confirmed or voided, not both'
      using errcode = '23514', constraint = 'cash_advance_done';
  end if;
  -- 0068 (P3-01.1): a person's update of a waiting advance is its confirmation or its void, and nothing
  -- else; the version is the guard's.
  if live then
    if new.confirmed_at is null and new.voided_at is null then
      raise exception 'An advance changes by its confirmation or its void'
        using errcode = '23514', constraint = 'cash_advance_guard';
    end if;
    new.version := old.version + 1;
  end if;
  if new.confirmed_at is not null then
    if live and person is distinct from old.leader_id then
      raise exception 'Only the leader confirms an advance'
        using errcode = '23514', constraint = 'cash_advance_confirm';
    end if;
    if live then
      new.confirmed_at := now();
    end if;
  elsif new.voided_at is not null then
    if live then
      if person is null then
        raise exception 'An advance is voided by a person'
          using errcode = '23514', constraint = 'cash_advance_guard';
      end if;
      -- 0068 (P3-01.1): the leader it was handed to does not void it, and a void asks `advances.record`
      -- for the season, whichever policy let the row through.
      if person = old.leader_id then
        raise exception 'Nobody voids an advance handed to themselves'
          using errcode = '23514', constraint = 'cash_advance_self';
      end if;
      if not public.money_in_reach('advances.record', old.season_id, null) then
        raise exception 'An advance is voided by someone who records advances in its season'
          using errcode = '23514', constraint = 'cash_advance_void_reach';
      end if;
      new.voided_by := person;
      new.voided_at := now();
    end if;
  end if;
  return new;
end
$$;

revoke execute on function cash_advance_guard() from public;

-- ---------------------------------------------------------------------------------------------------------
-- P3-01.2: the version of an expense, read under the row's lock.
-- ---------------------------------------------------------------------------------------------------------

-- Locks an expense the context sees until the end of the transaction and gives its version; nothing for one
-- the context does not see. The visibility is `expense_read`'s.
create function expense_lock(expense uuid) returns integer
language sql
security definer
set search_path = pg_catalog, public
as $$
  select e.version from public.expense e
   where e.id = expense_lock.expense
     and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
     for update
$$;

revoke execute on function expense_lock(uuid) from public;
grant execute on function expense_lock(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- P3-04.1: one lock of a team for its confirmation and for the writes of its money.
-- ---------------------------------------------------------------------------------------------------------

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
     and public.reconciliation_review_reach(new.season_id) then
    new.reviewed_by := person;
    new.reviewed_at := now();
    return new;
  end if;
  if new.state = 'closed' and old.state = 'reviewed'
     and public.money_in_reach('reconciliation.close', new.season_id, null) then
    new.closed_by := person;
    new.closed_at := now();
    new.note := old.note;
    return new;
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

create or replace function money_team_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid;
begin
  if not public.ctx_live() then
    return new;
  end if;
  if tg_table_name in ('expense_revision', 'expense_event') then
    select e.team_id into team from public.expense e where e.id = new.expense_id;
  else
    team := new.team_id;
  end if;
  if team is null then
    return new;
  end if;
  -- 0068 (P3-04.1): the team's lock, shared, before the check: a confirmation that has not ended is waited
  -- for, and the check below reads what it committed.
  perform pg_advisory_xact_lock_shared(hashtextextended('team-money/' || team::text, 0));
  if exists (
    select from public.team_reconciliation r where r.team_id = team and r.state <> 'returned'
  ) then
    raise exception 'The money of a team held for its reconciliation does not change'
      using errcode = '23514', constraint = 'ledger_locked';
  end if;
  return new;
end
$$;

revoke execute on function money_team_guard() from public;
