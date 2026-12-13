-- docs/slices/P3-04.md: the reconciliation of each team's cash at the season's end, the closing of a season's
-- money and what the season summary reads of the contributions (FIN-11, FIN-12, FIN-15; docs/plan/07-finance.md
-- §1, §5 and §6).
--
-- What the database holds here, whoever wrote the statements: a team's reconciliation is confirmed by one of
-- its leaders once every expense of the team is decided and every advance is confirmed or voided, with the
-- figures the database counts itself; it is reviewed by someone who reviews the season's expenses plainly and
-- closed by someone who closes its reconciliations, never by the person who confirmed it; from the
-- confirmation the team's money does not change until the reconciliation is sent back; a season's money is
-- closed once every team that has money is closed and every expense of its pot is decided, and nothing of it
-- changes after. Who did what and when are the context's person and the moment; a write outside every context
-- is the seed's.

-- ---------------------------------------------------------------------------------------------------------
-- The ledger of a team as its reconciliation counts it (the slice's choice 2), run by the reader: row security
-- gives a reader what they reach, and the guard below, owned by the migrator, every row of the team.
-- ---------------------------------------------------------------------------------------------------------

-- Per currency: the cash handed and confirmed, the accepted expenses (their latest revision) paid from it,
-- from the leader's own money and otherwise, and the balance: positive is cash to return, negative is owed to
-- the leader. An expense paid otherwise is not the leader's cash and is not in the balance.
create function team_ledger(team uuid) returns jsonb
language sql stable
set search_path = pg_catalog, public
as $$
  with handed as (
    select a.currency, sum(a.amount_minor) as amount
      from public.cash_advance a
     where a.team_id = team_ledger.team and a.confirmed_at is not null and a.voided_at is null
     group by a.currency
  ),
  spent as (
    select r.currency,
           coalesce(sum(r.amount_minor) filter (where r.paid_from = 'advance'), 0) as advance,
           coalesce(sum(r.amount_minor) filter (where r.paid_from = 'own'), 0) as own,
           coalesce(sum(r.amount_minor) filter (where r.paid_from = 'other'), 0) as other
      from public.expense e
      join lateral (
        select x.currency, x.amount_minor, x.paid_from from public.expense_revision x
         where x.expense_id = e.id order by x.number desc limit 1
      ) r on true
     where e.team_id = team_ledger.team and e.state = 'accepted'
     group by r.currency
  ),
  currencies as (
    select currency from handed union select currency from spent
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', c.currency,
           'handed', coalesce(h.amount, 0),
           'advance', coalesce(s.advance, 0),
           'own', coalesce(s.own, 0),
           'other', coalesce(s.other, 0),
           'balance', coalesce(h.amount, 0) - coalesce(s.advance, 0) - coalesce(s.own, 0)
         ) order by c.currency), '[]'::jsonb)
    from currencies c
    left join handed h on h.currency = c.currency
    left join spent s on s.currency = c.currency
$$;

revoke execute on function team_ledger(uuid) from public;
grant execute on function team_ledger(uuid) to app_rw;

-- What still waits in a team's ledger (the slice's choice 4): its expenses not decided, a draft included, and
-- its advances neither confirmed nor voided.
create function team_ledger_pending(team uuid) returns integer
language sql stable
set search_path = pg_catalog, public
as $$
  select ((select count(*) from public.expense e
            where e.team_id = team_ledger_pending.team and e.state in ('draft', 'submitted', 'queried'))
        + (select count(*) from public.cash_advance a
            where a.team_id = team_ledger_pending.team and a.confirmed_at is null and a.voided_at is null)
         )::integer
$$;

revoke execute on function team_ledger_pending(uuid) from public;
grant execute on function team_ledger_pending(uuid) to app_rw;

-- Whether the context's person leads the team (03 note 3: an assistant leader handles no money).
create function team_led_by_ctx(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(exists (
    select from public.team_member m
     where m.team_id = team_led_by_ctx.team
       and m.person_id = public.ctx_person()
       and m.function = 'leader'
  ), false)
$$;

revoke execute on function team_led_by_ctx(uuid) from public;
grant execute on function team_led_by_ctx(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The reconciliation of a team (FIN-11; the slice's choices 2 to 5). Class C2: it names who confirmed,
-- reviewed and closed it.
-- ---------------------------------------------------------------------------------------------------------

create table team_reconciliation (
  team_id uuid primary key,
  season_id uuid not null references season (id),
  state text not null default 'confirmed' check (state in ('confirmed', 'reviewed', 'returned', 'closed')),
  -- What `team_ledger` counted at the confirmation: the ledger is held from then (the slice's choice 3).
  figures jsonb not null default '[]' check (jsonb_typeof(figures) = 'array'),
  confirmed_by uuid not null references person (id),
  confirmed_at timestamptz not null default now(),
  reviewed_by uuid references person (id),
  reviewed_at timestamptz,
  returned_by uuid references person (id),
  returned_at timestamptz,
  closed_by uuid references person (id),
  closed_at timestamptz,
  -- A review's remark, or why it was sent back.
  note text check (
    char_length(note) between 1 and 1000 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint team_reconciliation_team foreign key (team_id, season_id) references team (id, season_id),
  constraint team_reconciliation_note check (state <> 'returned' or note is not null)
);

create index team_reconciliation_season on team_reconciliation (season_id);

alter table team_reconciliation enable row level security;
alter table team_reconciliation force row level security;

grant select on team_reconciliation to app_rw;
grant insert (team_id) on team_reconciliation to app_rw;
grant update (state, note, version) on team_reconciliation to app_rw;

-- Who reviews a reconciliation: `expenses.review` held plainly for the organisation or made for the season
-- (the Treasurer's part; a way held under `entered_by_treasurer` reviews expenses alone).
create function reconciliation_review_reach(season uuid) returns boolean
language sql stable
as $$
  select public.expense_review_reach(season, false)
$$;

revoke execute on function reconciliation_review_reach(uuid) from public;
grant execute on function reconciliation_review_reach(uuid) to app_rw;

create policy team_reconciliation_read on team_reconciliation
  for select to app_rw
  using (
    money_in_reach('money.view', season_id, team_id)
    or reconciliation_review_reach(season_id)
    or money_in_reach('reconciliation.close', season_id, null)
    or (ctx_purpose() is null and team_led_by_ctx(team_id))
  );
-- The leader confirms in their own context, made for no permission, as they confirm an advance.
create policy team_reconciliation_confirm on team_reconciliation
  for insert to app_rw
  with check (ctx_purpose() is null and team_led_by_ctx(team_id));
create policy team_reconciliation_confirm_again on team_reconciliation
  for update to app_rw
  using (ctx_purpose() is null and team_led_by_ctx(team_id))
  with check (ctx_purpose() is null and team_led_by_ctx(team_id));
create policy team_reconciliation_review on team_reconciliation
  for update to app_rw
  using (reconciliation_review_reach(season_id))
  with check (reconciliation_review_reach(season_id));
create policy team_reconciliation_close on team_reconciliation
  for update to app_rw
  using (money_in_reach('reconciliation.close', season_id, null))
  with check (money_in_reach('reconciliation.close', season_id, null));
-- The owner's guards read whether a team's ledger is held.
create policy team_reconciliation_owner on team_reconciliation
  for select to migrator
  using (true);

-- The moves of a reconciliation (FIN-11): a leader confirms, and confirms a returned one again; a reviewer
-- reviews a confirmed one; a closer closes a reviewed one; either sends a confirmed or reviewed one back with
-- a note. The context decides who may make each move, whatever policy let the row through.
create function team_reconciliation_guard() returns trigger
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

create trigger team_reconciliation_guard
  before insert or update on team_reconciliation
  for each row execute function team_reconciliation_guard();
alter table team_reconciliation enable always trigger team_reconciliation_guard;

create function team_reconciliation_no_delete() returns trigger
language plpgsql
as $$
begin
  raise exception 'A reconciliation is kept'
    using errcode = '23514', constraint = 'team_reconciliation_guard';
end
$$;

create trigger team_reconciliation_no_delete
  before delete on team_reconciliation
  for each row execute function team_reconciliation_no_delete();
alter table team_reconciliation enable always trigger team_reconciliation_no_delete;

-- ---------------------------------------------------------------------------------------------------------
-- The ledger held (the slice's choice 3): while a team's reconciliation is confirmed, reviewed or closed,
-- nothing of the team's money is written by a person: no expense, revision or event, no advance recorded,
-- confirmed or voided, no photograph added.
-- ---------------------------------------------------------------------------------------------------------

create function money_team_guard() returns trigger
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
  if team is not null and exists (
    select from public.team_reconciliation r where r.team_id = team and r.state <> 'returned'
  ) then
    raise exception 'The money of a team held for its reconciliation does not change'
      using errcode = '23514', constraint = 'ledger_locked';
  end if;
  return new;
end
$$;

revoke execute on function money_team_guard() from public;

create trigger expense_ledger_open
  before insert on expense
  for each row execute function money_team_guard();
create trigger expense_revision_ledger_open
  before insert on expense_revision
  for each row execute function money_team_guard();
create trigger expense_event_ledger_open
  before insert on expense_event
  for each row execute function money_team_guard();
create trigger cash_advance_ledger_open
  before insert or update on cash_advance
  for each row execute function money_team_guard();
create trigger receipt_file_ledger_open
  before insert on receipt_file
  for each row execute function money_team_guard();
alter table expense enable always trigger expense_ledger_open;
alter table expense_revision enable always trigger expense_revision_ledger_open;
alter table expense_event enable always trigger expense_event_ledger_open;
alter table cash_advance enable always trigger cash_advance_ledger_open;
alter table receipt_file enable always trigger receipt_file_ledger_open;

-- ---------------------------------------------------------------------------------------------------------
-- The closing of a season's money (the slice's choice 6). Class C2: it names who closed it.
-- ---------------------------------------------------------------------------------------------------------

create table season_money_close (
  season_id uuid primary key references season (id),
  note text check (
    char_length(note) between 1 and 1000 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  closed_by uuid not null references person (id),
  closed_at timestamptz not null default now()
);

alter table season_money_close enable row level security;
alter table season_money_close force row level security;

grant select on season_money_close to app_rw;
grant insert (season_id, note) on season_money_close to app_rw;

create policy season_money_close_read on season_money_close
  for select to app_rw
  using (
    money_in_reach('money.view', season_id, null)
    or money_in_reach('reconciliation.close', season_id, null)
  );
create policy season_money_close_write on season_money_close
  for insert to app_rw
  with check (money_in_reach('reconciliation.close', season_id, null));
create policy season_money_close_owner on season_money_close
  for select to migrator
  using (true);

-- What keeps a season's money open: a team with an advance or an expense whose reconciliation is not closed,
-- and an expense of the pot not decided.
create function season_money_pending(season uuid) returns integer
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select ((select count(*) from public.team t
            where t.season_id = season_money_pending.season
              and (exists (select from public.cash_advance a where a.team_id = t.id)
                   or exists (select from public.expense e where e.team_id = t.id))
              and not exists (select from public.team_reconciliation r
                               where r.team_id = t.id and r.state = 'closed'))
        + (select count(*) from public.expense e
            where e.season_id = season_money_pending.season and e.team_id is null
              and e.state in ('draft', 'submitted', 'queried'))
         )::integer
$$;

revoke execute on function season_money_pending(uuid) from public;
grant execute on function season_money_pending(uuid) to app_rw;

create function season_money_close_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
begin
  if tg_op <> 'INSERT' then
    if tg_op = 'DELETE' and public.ctx_system() = 'retention' then
      return old;
    end if;
    raise exception 'The close of a season''s money is kept as it was written'
      using errcode = '23514', constraint = 'season_money_close_guard';
  end if;
  perform public.money_season_open(new.season_id);
  if not public.ctx_live() then
    return new;
  end if;
  if person is null then
    raise exception 'A season''s money is closed by a person'
      using errcode = '23514', constraint = 'season_money_close_guard';
  end if;
  if public.season_money_pending(new.season_id) > 0 then
    raise exception 'Teams or expenses of the season are still open'
      using errcode = '23514', constraint = 'money_close_pending';
  end if;
  new.closed_by := person;
  new.closed_at := now();
  return new;
end
$$;

revoke execute on function season_money_close_guard() from public;

create trigger season_money_close_guard
  before insert or update or delete on season_money_close
  for each row execute function season_money_close_guard();
alter table season_money_close enable always trigger season_money_close_guard;

-- An archived season's money does not change (0048), nor, for a person, a season whose money is closed.
create or replace function money_season_open(season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (select from public.season s where s.id = money_season_open.season and s.state = 'archived') then
    raise exception 'The money of an archived season does not change'
      using errcode = '23514', constraint = 'money_archived';
  end if;
  if public.ctx_live()
     and exists (select from public.season_money_close c where c.season_id = money_season_open.season) then
    raise exception 'The money of a closed season does not change'
      using errcode = '23514', constraint = 'money_closed';
  end if;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Income (FIN-15; the slice's choice 8): the contributions of a season's accepted applications by state and
-- currency, summed; no person crosses. A contribution without an amount counts the season's cost for its
-- region; one with neither has no currency and no sum.
-- ---------------------------------------------------------------------------------------------------------

create function money_income(season uuid)
returns table (state text, currency text, amount_minor bigint, count integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(c.state, 'pending'),
         coalesce(c.currency, k.currency),
         sum(coalesce(c.amount_minor, k.amount_minor))::bigint,
         count(*)::integer
    from public.application a
    left join public.contribution c on c.application_id = a.id
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
   where a.season_id = money_income.season
     and a.status = 'accepted'
     and public.money_in_reach('money.view', money_income.season, null)
   group by 1, 2
   order by 1, 2
$$;

revoke execute on function money_income(uuid) from public;
grant execute on function money_income(uuid) to app_rw;
