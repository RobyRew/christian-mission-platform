-- docs/slices/P3-01.md: a season's budget and its lines, the allocations to its teams and its central pot,
-- the cash handed to the leaders, the organisation's expense categories, and the expenses with their
-- revisions and events (FIN-01 to FIN-06, FIN-09, FIN-10; docs/plan/07-finance.md §5 and §6).
--
-- What the database holds here, whoever wrote the statements: amounts are whole minor units of one of four
-- currencies; allocations pass the budget only with a reason; an advance goes to a leader of its team, never
-- from the person recording it, and is confirmed by that leader alone; an expense belongs to a team or to the
-- season's pot and is changed only by new revisions of its author, its state only by its events; nobody
-- reviews their own expense; an archived season's money does not change. Who wrote what and when are the
-- context's person and the moment; a write outside every context is the seed's.

-- ---------------------------------------------------------------------------------------------------------
-- Reach (the slice's tables section): which money rows a context opens, written once.
-- ---------------------------------------------------------------------------------------------------------

-- Held for the organisation, or the context was made for the permission and names the season or the team.
create function money_in_reach(permission text, season uuid, team uuid) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has(permission), false)
      or (coalesce(public.ctx_for(permission), false)
          and (coalesce(season = any (public.ctx_seasons()), false)
               or coalesce(team = any (public.ctx_teams()), false)))
$$;

revoke execute on function money_in_reach(text, uuid, uuid) from public;
grant execute on function money_in_reach(text, uuid, uuid) to app_rw;

-- Who reviews an expense of a season (row 19 of the matrix): a way held plainly, or one held under
-- `entered_by_treasurer` for an expense a Treasurer entered. "Never their own" is the guard's, for everyone.
create function expense_review_reach(season uuid, by_treasurer boolean) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has('expenses.review'), false)
      or (coalesce(public.ctx_for('expenses.review'), false)
          and coalesce(season = any (public.ctx_seasons()), false))
      or (coalesce(by_treasurer, false)
          and (coalesce(public.ctx_has('expenses.review', '{entered_by_treasurer}'), false)
               or (coalesce(public.ctx_for('expenses.review', '{entered_by_treasurer}'), false)
                   and coalesce(season = any (public.ctx_seasons('{entered_by_treasurer}')), false))))
$$;

revoke execute on function expense_review_reach(uuid, boolean) from public;
grant execute on function expense_review_reach(uuid, boolean) to app_rw;

-- An archived season's money does not change (the slice's choice 10).
create function money_season_open(season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (select from public.season s where s.id = money_season_open.season and s.state = 'archived') then
    raise exception 'The money of an archived season does not change'
      using errcode = '23514', constraint = 'money_archived';
  end if;
end
$$;

revoke execute on function money_season_open(uuid) from public;

-- ---------------------------------------------------------------------------------------------------------
-- Expense categories (FIN-04; the slice's choice 9). Class C1: the organisation's catalogue, no person; read
-- by app_rw, written as the guards below allow.
-- ---------------------------------------------------------------------------------------------------------

-- A category's name: English, and Romanian and Spanish when given, each one line of 1 to 60 characters.
create function expense_category_name_ok(value jsonb) returns boolean
language sql immutable
set search_path = pg_catalog, public
as $$
  select jsonb_typeof(value) = 'object'
     and value ? 'en'
     and not exists (
       select from jsonb_each(value) e
        where e.key not in ('en', 'ro', 'es')
           or jsonb_typeof(e.value) <> 'string'
           or char_length(e.value #>> '{}') not between 1 and 60
           or (e.value #>> '{}') ~ '[\u0001-\u001F\u007F-\u009F]'
     )
$$;

grant execute on function expense_category_name_ok(jsonb) to app_rw;

create table expense_category (
  id uuid primary key default gen_random_uuid(),
  -- The built-in ones of 07 §1 have a key; one a person adds has none.
  key text unique check (key ~ '^[a-z][a-z_]{0,39}$'),
  name jsonb not null check (expense_category_name_ok(name)),
  position integer not null default 100 check (position between 0 and 9999),
  archived boolean not null default false,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index expense_category_name on expense_category (fold_text(name ->> 'en'));

-- The ten of 07 §1, which D-33 kept, written before the guard below holds the writes. Their ids are fixed,
-- so that every database names them alike.
insert into expense_category (id, key, name, position) values
  ('ca7e0000-0000-4000-8000-000000000001', 'food', '{"en":"Food","ro":"Mâncare","es":"Comida"}', 10),
  ('ca7e0000-0000-4000-8000-000000000002', 'transport', '{"en":"Transport and fuel","ro":"Transport și combustibil","es":"Transporte y combustible"}', 20),
  ('ca7e0000-0000-4000-8000-000000000003', 'accommodation', '{"en":"Accommodation","ro":"Cazare","es":"Alojamiento"}', 30),
  ('ca7e0000-0000-4000-8000-000000000004', 'materials', '{"en":"Materials and crafts","ro":"Materiale și lucru manual","es":"Materiales y manualidades"}', 40),
  ('ca7e0000-0000-4000-8000-000000000005', 'family_help', '{"en":"Help for families","ro":"Ajutor pentru familii","es":"Ayuda a familias"}', 50),
  ('ca7e0000-0000-4000-8000-000000000006', 'printing', '{"en":"Printing","ro":"Tipărire","es":"Impresión"}', 60),
  ('ca7e0000-0000-4000-8000-000000000007', 'programme', '{"en":"Programme and events","ro":"Program și evenimente","es":"Programa y eventos"}', 70),
  ('ca7e0000-0000-4000-8000-000000000008', 'health', '{"en":"Health","ro":"Sănătate","es":"Salud"}', 80),
  ('ca7e0000-0000-4000-8000-000000000009', 'communications', '{"en":"Communications","ro":"Comunicații","es":"Comunicaciones"}', 90),
  ('ca7e0000-0000-4000-8000-000000000010', 'other', '{"en":"Other","ro":"Altele","es":"Otros"}', 100);

grant select on expense_category to app_rw;
grant insert (name, position) on expense_category to app_rw;
grant update (name, position, archived, version, updated_at) on expense_category to app_rw;

-- Who writes the catalogue, for every role but one that passes row security (the seed): budgets.set held for
-- the organisation, whose catalogue it is (FIN-04). Class C1 has no row security (classes.ts): this guard is
-- what holds the writes.
create function expense_category_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not public.ctx_has('budgets.set')
     and not exists (
       select from pg_catalog.pg_roles
        where rolname = current_user and (rolsuper or rolbypassrls)
     ) then
    raise exception 'The categories are written under budgets.set for the organisation'
      using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger expense_category_guard
  before insert or update on expense_category
  for each row execute function expense_category_guard();
alter table expense_category enable always trigger expense_category_guard;

-- The categories a season hides (FIN-04). Class C1.
create table expense_category_hidden (
  season_id uuid not null references season (id),
  category_id uuid not null references expense_category (id),
  created_at timestamptz not null default now(),
  primary key (season_id, category_id)
);

grant select, delete on expense_category_hidden to app_rw;
grant insert (season_id, category_id) on expense_category_hidden to app_rw;

-- Who hides a category in a season: budgets.set reaching the season, for every role but one that passes row
-- security (the seed); an archived season's choice does not change.
create function expense_category_hidden_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  season uuid;
begin
  if tg_op = 'DELETE' then
    season := old.season_id;
  else
    season := new.season_id;
  end if;
  if not exists (
       select from pg_catalog.pg_roles
        where rolname = session_user and (rolsuper or rolbypassrls)
     ) and not public.money_in_reach('budgets.set', season, null) then
    raise exception 'A season hides a category under budgets.set for the season'
      using errcode = '42501';
  end if;
  perform public.money_season_open(season);
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

revoke execute on function expense_category_hidden_guard() from public;

create trigger expense_category_hidden_guard
  before insert or delete on expense_category_hidden
  for each row execute function expense_category_hidden_guard();
alter table expense_category_hidden enable always trigger expense_category_hidden_guard;

-- ---------------------------------------------------------------------------------------------------------
-- The budget, its lines and its allocations (FIN-01, FIN-02; the slice's choices 2 and 3). Class C2: each
-- names who set it.
-- ---------------------------------------------------------------------------------------------------------

create table budget (
  season_id uuid primary key references season (id),
  currency text not null default 'USD' check (currency in ('MDL', 'EUR', 'USD', 'RON')),
  total_minor bigint not null check (total_minor between 0 and 100000000000),
  note text check (
    char_length(note) between 1 and 500 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- Why the total is below what is allocated, when the write that left it so said why.
  reason text check (
    char_length(reason) between 1 and 500 and reason !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  set_by uuid not null references person (id),
  set_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now()
);

alter table budget enable row level security;
alter table budget force row level security;

grant select on budget to app_rw;
grant insert (season_id, currency, total_minor, note, reason) on budget to app_rw;
grant update (currency, total_minor, note, reason, version) on budget to app_rw;

create policy budget_read on budget
  for select to app_rw
  using (money_in_reach('money.view', season_id, null) or money_in_reach('budgets.set', season_id, null));
create policy budget_set on budget
  for insert to app_rw
  with check (money_in_reach('budgets.set', season_id, null));
create policy budget_change on budget
  for update to app_rw
  using (money_in_reach('budgets.set', season_id, null))
  with check (money_in_reach('budgets.set', season_id, null));
-- The owner's guards read a budget and hold its row while they sum its allocations.
create policy budget_owner on budget
  for select to migrator
  using (true);
create policy budget_owner_lock on budget
  for update to migrator
  using (true);

create table budget_line (
  season_id uuid not null references budget (season_id),
  category_id uuid not null references expense_category (id),
  amount_minor bigint not null check (amount_minor between 0 and 100000000000),
  set_by uuid not null references person (id),
  set_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  primary key (season_id, category_id)
);

alter table budget_line enable row level security;
alter table budget_line force row level security;

grant select, delete on budget_line to app_rw;
grant insert (season_id, category_id, amount_minor) on budget_line to app_rw;
grant update (amount_minor, version) on budget_line to app_rw;

create policy budget_line_read on budget_line
  for select to app_rw
  using (money_in_reach('money.view', season_id, null) or money_in_reach('budgets.set', season_id, null));
create policy budget_line_set on budget_line
  for all to app_rw
  using (money_in_reach('budgets.set', season_id, null))
  with check (money_in_reach('budgets.set', season_id, null));
create policy budget_line_owner on budget_line
  for select to migrator
  using (true);

create table allocation (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references budget (season_id),
  -- The team, or none for the season's central pot.
  team_id uuid,
  amount_minor bigint not null check (amount_minor between 0 and 100000000000),
  -- The budget's currency, written by the guard: a leader reads their allocation and not the budget.
  currency text not null check (currency in ('MDL', 'EUR', 'USD', 'RON')),
  note text check (
    char_length(note) between 1 and 500 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- Why this write left the allocations above the budget, when it did.
  reason text check (
    char_length(reason) between 1 and 500 and reason !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  set_by uuid not null references person (id),
  set_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint allocation_team foreign key (team_id, season_id) references team (id, season_id),
  constraint allocation_once unique nulls not distinct (season_id, team_id)
);

create index allocation_team_index on allocation (team_id);

alter table allocation enable row level security;
alter table allocation force row level security;

grant select on allocation to app_rw;
grant insert (season_id, team_id, amount_minor, note, reason) on allocation to app_rw;
grant update (amount_minor, note, reason, version) on allocation to app_rw;

-- A team's leaders read their team's allocation (row 15: "own team").
create policy allocation_read on allocation
  for select to app_rw
  using (
    money_in_reach('money.view', season_id, team_id)
    or money_in_reach('budgets.set', season_id, null)
  );
create policy allocation_set on allocation
  for insert to app_rw
  with check (money_in_reach('budgets.set', season_id, null));
create policy allocation_change on allocation
  for update to app_rw
  using (money_in_reach('budgets.set', season_id, null))
  with check (money_in_reach('budgets.set', season_id, null));
create policy allocation_owner on allocation
  for select to migrator
  using (true);

-- Who set a budget, a line or an allocation and when are the context's; a write outside every context is
-- the seed's. What a row belongs to does not change.
create function money_set_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
begin
  perform public.money_season_open(new.season_id);
  if tg_op = 'UPDATE' and (new.season_id is distinct from old.season_id
                           or new.created_at is distinct from old.created_at) then
    raise exception 'What a row of a budget belongs to does not change'
      using errcode = '23514', constraint = tg_table_name || '_guard';
  end if;
  if public.ctx_live() then
    if person is null then
      raise exception 'A budget is set by a person' using errcode = '23514', constraint = tg_table_name || '_guard';
    end if;
    new.set_by := person;
    new.set_at := now();
  end if;
  return new;
end
$$;

revoke execute on function money_set_guard() from public;

-- The budget: its currency changes only while nothing is allocated or lined; a total below the allocations
-- needs a reason, and one within them keeps none.
create function budget_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  allocated bigint;
begin
  select coalesce(sum(a.amount_minor), 0) into allocated
    from public.allocation a where a.season_id = new.season_id;
  if tg_op = 'UPDATE' and new.currency is distinct from old.currency
     and (allocated > 0 or exists (select from public.allocation a where a.season_id = new.season_id)
          or exists (select from public.budget_line l where l.season_id = new.season_id)) then
    raise exception 'The currency of a budget with allocations or lines does not change'
      using errcode = '23514', constraint = 'budget_currency';
  end if;
  if allocated > new.total_minor then
    if new.reason is null then
      raise exception 'A total below the allocations needs a reason'
        using errcode = '23514', constraint = 'budget_under';
    end if;
  else
    new.reason := null;
  end if;
  return new;
end
$$;

revoke execute on function budget_guard() from public;

create trigger budget_set_guard
  before insert or update on budget
  for each row execute function money_set_guard();
create trigger budget_guard
  before insert or update on budget
  for each row execute function budget_guard();
alter table budget enable always trigger budget_set_guard;
alter table budget enable always trigger budget_guard;

create trigger budget_line_set_guard
  before insert or update on budget_line
  for each row execute function money_set_guard();
alter table budget_line enable always trigger budget_line_set_guard;

create function budget_line_unset_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.money_season_open(old.season_id);
  return old;
end
$$;

revoke execute on function budget_line_unset_guard() from public;

create trigger budget_line_unset_guard
  before delete on budget_line
  for each row execute function budget_line_unset_guard();
alter table budget_line enable always trigger budget_line_unset_guard;

-- An allocation: its team is of its season, and the sum of the season's allocations passes the budget only
-- with a reason (FIN-02). The budget's row is held while the sum is taken, so two writes take turns.
create function allocation_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  total bigint;
  written_in text;
  others bigint;
begin
  if tg_op = 'UPDATE' and new.team_id is distinct from old.team_id then
    raise exception 'What an allocation is for does not change'
      using errcode = '23514', constraint = 'allocation_guard';
  end if;
  select b.total_minor, b.currency into total, written_in
    from public.budget b where b.season_id = new.season_id for update;
  if not found then
    raise exception 'No such budget' using errcode = '23503', constraint = 'allocation_budget';
  end if;
  new.currency := written_in;
  select coalesce(sum(a.amount_minor), 0) into others
    from public.allocation a where a.season_id = new.season_id and a.id <> new.id;
  if others + new.amount_minor > total then
    if new.reason is null then
      raise exception 'The allocations pass the budget without a reason'
        using errcode = '23514', constraint = 'allocation_over';
    end if;
  else
    new.reason := null;
  end if;
  return new;
end
$$;

revoke execute on function allocation_guard() from public;

create trigger allocation_set_guard
  before insert or update on allocation
  for each row execute function money_set_guard();
create trigger allocation_guard
  before insert or update on allocation
  for each row execute function allocation_guard();
alter table allocation enable always trigger allocation_set_guard;
alter table allocation enable always trigger allocation_guard;

-- ---------------------------------------------------------------------------------------------------------
-- Cash advances (FIN-03; the slice's choice 4). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table cash_advance (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  team_id uuid not null,
  leader_id uuid not null references person (id),
  amount_minor bigint not null check (amount_minor between 1 and 100000000000),
  currency text not null check (currency in ('MDL', 'EUR', 'USD', 'RON')),
  handed_on date not null,
  note text check (
    char_length(note) between 1 and 500 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  handed_by uuid not null references person (id),
  recorded_at timestamptz not null default now(),
  confirmed_at timestamptz,
  voided_at timestamptz,
  voided_by uuid references person (id),
  version integer not null default 1 check (version >= 1),
  constraint cash_advance_team foreign key (team_id, season_id) references team (id, season_id),
  constraint cash_advance_void check ((voided_at is null) = (voided_by is null)),
  constraint cash_advance_one_end check (confirmed_at is null or voided_at is null)
);

create index cash_advance_season on cash_advance (season_id);
create index cash_advance_team_index on cash_advance (team_id);
create index cash_advance_leader on cash_advance (leader_id);

alter table cash_advance enable row level security;
alter table cash_advance force row level security;

grant select on cash_advance to app_rw;
grant insert (season_id, team_id, leader_id, amount_minor, currency, handed_on, note) on cash_advance to app_rw;
grant update (confirmed_at, voided_at, version) on cash_advance to app_rw;

-- The visibility of an advance: whoever sees its team's money, whoever records advances in its season, and
-- the leader it was handed to.
create function cash_advance_visible(season uuid, team uuid, leader uuid) returns boolean
language sql stable
as $$
  select public.money_in_reach('money.view', season, team)
      or public.money_in_reach('advances.record', season, null)
      or coalesce(leader = public.ctx_person(), false)
$$;

revoke execute on function cash_advance_visible(uuid, uuid, uuid) from public;
grant execute on function cash_advance_visible(uuid, uuid, uuid) to app_rw;

create policy cash_advance_read on cash_advance
  for select to app_rw
  using (cash_advance_visible(season_id, team_id, leader_id));
create policy cash_advance_record on cash_advance
  for insert to app_rw
  with check (money_in_reach('advances.record', season_id, null));
create policy cash_advance_void on cash_advance
  for update to app_rw
  using (money_in_reach('advances.record', season_id, null))
  with check (money_in_reach('advances.record', season_id, null));
-- The leader confirms in their own context, made for no permission: receiving cash is their own act.
create policy cash_advance_confirm on cash_advance
  for update to app_rw
  using (leader_id = ctx_person() and ctx_purpose() is null)
  with check (leader_id = ctx_person() and ctx_purpose() is null);
create policy cash_advance_owner on cash_advance
  for select to migrator
  using (true);

create function cash_advance_guard() returns trigger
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
      new.voided_by := person;
      new.voided_at := now();
    end if;
  end if;
  return new;
end
$$;

revoke execute on function cash_advance_guard() from public;

create trigger cash_advance_guard
  before insert or update on cash_advance
  for each row execute function cash_advance_guard();
alter table cash_advance enable always trigger cash_advance_guard;

-- ---------------------------------------------------------------------------------------------------------
-- Expenses, their revisions and their events (FIN-05, FIN-06, FIN-09, FIN-10; the slice's choices 5 to 7).
-- Class C2: each names its author.
-- ---------------------------------------------------------------------------------------------------------

create table expense (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  -- The team, or none for the season's pot: never both (07 §5).
  team_id uuid,
  author_id uuid not null references person (id),
  state text not null default 'draft' check (
    state in ('draft', 'submitted', 'accepted', 'queried', 'rejected')
  ),
  -- The accepted expense this one corrects (FIN-10), by a signed difference.
  corrects uuid references expense (id),
  -- The author held Treasurer for the season when they entered it: the condition of row 19.
  entered_by_treasurer boolean not null default false,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expense_team foreign key (team_id, season_id) references team (id, season_id)
);

create index expense_season on expense (season_id);
create index expense_team_index on expense (team_id);
create index expense_author on expense (author_id);
create index expense_corrects on expense (corrects);

alter table expense enable row level security;
alter table expense force row level security;

grant select on expense to app_rw;
grant insert (season_id, team_id, corrects) on expense to app_rw;

-- The visibility of an expense: whoever sees or enters its team's or its season's money, and its reviewers.
create function expense_visible(season uuid, team uuid, by_treasurer boolean) returns boolean
language sql stable
as $$
  select public.money_in_reach('money.view', season, team)
      or public.money_in_reach('expenses.enter', season, team)
      or public.expense_review_reach(season, by_treasurer)
$$;

revoke execute on function expense_visible(uuid, uuid, boolean) from public;
grant execute on function expense_visible(uuid, uuid, boolean) to app_rw;

create policy expense_read on expense
  for select to app_rw
  using (expense_visible(season_id, team_id, entered_by_treasurer));
create policy expense_enter on expense
  for insert to app_rw
  with check (money_in_reach('expenses.enter', season_id, team_id));
-- The owner's guards hold an expense while they check a revision or an event, and write its state.
create policy expense_owner on expense
  for select to migrator
  using (true);
create policy expense_owner_state on expense
  for update to migrator
  using (true);

-- Whether a person held Treasurer for the season, or for the organisation, at this moment.
create function expense_entered_by_treasurer(person uuid, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
     where a.person_id = expense_entered_by_treasurer.person
       and a.role = 'treasurer'
       and a.active
       and a.revoked_at is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
       and (a.scope_type = 'org'
            or (a.scope_type = 'season' and a.season_id = expense_entered_by_treasurer.season))
  )
$$;

revoke execute on function expense_entered_by_treasurer(uuid, uuid) from public;

create function expense_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  season uuid;
  target record;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.season_id is distinct from old.season_id
       or new.team_id is distinct from old.team_id or new.author_id is distinct from old.author_id
       or new.corrects is distinct from old.corrects
       or new.entered_by_treasurer is distinct from old.entered_by_treasurer
       or new.created_at is distinct from old.created_at then
      raise exception 'What an expense belongs to does not change'
        using errcode = '23514', constraint = 'expense_guard';
    end if;
    return new;
  end if;

  if new.team_id is not null then
    select t.season_id into season from public.team t where t.id = new.team_id;
    if not found then
      raise exception 'No such team' using errcode = '23503', constraint = 'expense_team';
    end if;
    new.season_id := season;
  end if;
  perform public.money_season_open(new.season_id);
  if new.corrects is not null then
    select e.season_id, e.team_id, e.state, e.corrects into target
      from public.expense e where e.id = new.corrects;
    if not found then
      raise exception 'No such expense' using errcode = '23503', constraint = 'expense_corrects';
    end if;
    if target.state <> 'accepted' or target.corrects is not null
       or target.season_id <> new.season_id or target.team_id is distinct from new.team_id then
      raise exception 'A correcting entry names an accepted original of its own team or season'
        using errcode = '23514', constraint = 'expense_corrects';
    end if;
  end if;
  if public.ctx_live() then
    if person is null then
      raise exception 'An expense is entered by a person' using errcode = '23514', constraint = 'expense_author';
    end if;
    new.author_id := person;
    new.state := 'draft';
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
    new.entered_by_treasurer := public.expense_entered_by_treasurer(person, new.season_id);
  end if;
  return new;
end
$$;

revoke execute on function expense_guard() from public;

create trigger expense_guard
  before insert or update on expense
  for each row execute function expense_guard();
alter table expense enable always trigger expense_guard;

create table expense_revision (
  expense_id uuid not null references expense (id),
  number integer not null check (number between 1 and 1000),
  -- A correcting entry holds a signed difference; any other expense a positive amount (the guard).
  amount_minor bigint not null check (amount_minor between -100000000000 and 100000000000 and amount_minor <> 0),
  currency text not null check (currency in ('MDL', 'EUR', 'USD', 'RON')),
  spent_on date not null,
  category_id uuid not null references expense_category (id),
  merchant text check (
    char_length(merchant) between 1 and 120 and merchant !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  document text not null check (document in ('fiscal_receipt', 'invoice', 'voucher', 'none')),
  paid_from text not null check (paid_from in ('advance', 'own', 'other')),
  note text check (
    char_length(note) between 1 and 1000 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  written_by uuid not null references person (id),
  written_at timestamptz not null default now(),
  primary key (expense_id, number),
  -- FIN-06: an expense without a document is allowed with a note.
  constraint expense_revision_note check (document <> 'none' or note is not null)
);

create index expense_revision_category on expense_revision (category_id);

alter table expense_revision enable row level security;
alter table expense_revision force row level security;

grant select on expense_revision to app_rw;
grant insert (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document,
              paid_from, note)
  on expense_revision to app_rw;

create policy expense_revision_read on expense_revision
  for select to app_rw
  using (exists (select from expense e where e.id = expense_id));
create policy expense_revision_write on expense_revision
  for insert to app_rw
  with check (exists (
    select from expense e
     where e.id = expense_id and money_in_reach('expenses.enter', e.season_id, e.team_id)
  ));
create policy expense_revision_owner on expense_revision
  for select to migrator
  using (true);

create function expense_revision_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  parent record;
  last record;
  original_currency text;
begin
  select e.season_id, e.author_id, e.state, e.corrects into parent
    from public.expense e where e.id = new.expense_id for update;
  if not found then
    raise exception 'No such expense' using errcode = '23503', constraint = 'expense_revision_expense';
  end if;
  perform public.money_season_open(parent.season_id);
  select r.number, r.category_id into last
    from public.expense_revision r where r.expense_id = new.expense_id
   order by r.number desc limit 1;
  if new.number <> coalesce(last.number, 0) + 1 then
    raise exception 'The expense changed since it was read'
      using errcode = '23514', constraint = 'expense_stale';
  end if;
  if new.amount_minor < 0 and parent.corrects is null then
    raise exception 'Only a correcting entry holds a negative amount'
      using errcode = '23514', constraint = 'expense_amount';
  end if;
  if parent.corrects is not null then
    select r.currency into original_currency
      from public.expense_revision r where r.expense_id = parent.corrects
     order by r.number desc limit 1;
    if original_currency is distinct from new.currency then
      raise exception 'A correcting entry is in the currency of what it corrects'
        using errcode = '23514', constraint = 'expense_currency';
    end if;
  end if;
  if new.spent_on > current_date + 1 then
    raise exception 'An expense is not spent in the future'
      using errcode = '23514', constraint = 'expense_date';
  end if;
  -- A category archived or hidden by the season is not chosen again; the one already chosen stays usable.
  if new.category_id is distinct from last.category_id and (
       exists (select from public.expense_category c where c.id = new.category_id and c.archived)
       or exists (select from public.expense_category_hidden h
                   where h.season_id = parent.season_id and h.category_id = new.category_id)) then
    raise exception 'The category is not used in this season'
      using errcode = '23514', constraint = 'expense_category';
  end if;
  if public.ctx_live() then
    if person is null or person <> parent.author_id then
      raise exception 'Only its author revises an expense'
        using errcode = '23514', constraint = 'expense_author';
    end if;
    if parent.state not in ('draft', 'submitted', 'queried') then
      raise exception 'An expense in this state is not revised'
        using errcode = '23514', constraint = 'expense_state';
    end if;
    new.written_by := person;
    new.written_at := now();
  end if;
  return new;
end
$$;

revoke execute on function expense_revision_guard() from public;

create trigger expense_revision_guard
  before insert on expense_revision
  for each row execute function expense_revision_guard();
alter table expense_revision enable always trigger expense_revision_guard;

-- A revision after the first makes the expense a version newer.
create function expense_revision_after() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.number > 1 then
    update public.expense set version = version + 1, updated_at = now() where id = new.expense_id;
  end if;
  return null;
end
$$;

revoke execute on function expense_revision_after() from public;

create trigger expense_revision_after
  after insert on expense_revision
  for each row execute function expense_revision_after();
alter table expense_revision enable always trigger expense_revision_after;

create table expense_event (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references expense (id),
  kind text not null check (kind in ('submitted', 'answered', 'accepted', 'queried', 'rejected')),
  note text check (
    char_length(note) between 1 and 1000 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  person_id uuid not null references person (id),
  at timestamptz not null default now(),
  -- A query says what to answer, an answer answers it, a rejection says why.
  constraint expense_event_note check (kind not in ('queried', 'answered', 'rejected') or note is not null)
);

create index expense_event_expense on expense_event (expense_id);

alter table expense_event enable row level security;
alter table expense_event force row level security;

grant select on expense_event to app_rw;
grant insert (expense_id, kind, note) on expense_event to app_rw;

create policy expense_event_read on expense_event
  for select to app_rw
  using (exists (select from expense e where e.id = expense_id));
create policy expense_event_author on expense_event
  for insert to app_rw
  with check (kind in ('submitted', 'answered') and exists (
    select from expense e
     where e.id = expense_id and money_in_reach('expenses.enter', e.season_id, e.team_id)
  ));
create policy expense_event_review on expense_event
  for insert to app_rw
  with check (kind in ('accepted', 'queried', 'rejected') and exists (
    select from expense e
     where e.id = expense_id and expense_review_reach(e.season_id, e.entered_by_treasurer)
  ));
create policy expense_event_owner on expense_event
  for select to migrator
  using (true);

-- The moves of an expense's state (FIN-09): its author submits a draft and answers a query; anyone else who
-- reviews accepts, queries or rejects a submitted one. Nobody reviews their own (03 §4, invariant 4).
create function expense_event_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  parent record;
begin
  select e.season_id, e.author_id, e.state into parent
    from public.expense e where e.id = new.expense_id for update;
  if not found then
    raise exception 'No such expense' using errcode = '23503', constraint = 'expense_event_expense';
  end if;
  perform public.money_season_open(parent.season_id);
  if not public.ctx_live() then
    return new;
  end if;
  if person is null then
    raise exception 'An expense moves by a person' using errcode = '23514', constraint = 'expense_author';
  end if;
  new.person_id := person;
  new.at := now();
  if new.kind in ('submitted', 'answered') then
    if person <> parent.author_id then
      raise exception 'Only its author submits an expense or answers a query'
        using errcode = '23514', constraint = 'expense_author';
    end if;
    if (new.kind = 'submitted' and parent.state <> 'draft')
       or (new.kind = 'answered' and parent.state <> 'queried') then
      raise exception 'An expense in this state does not move so'
        using errcode = '23514', constraint = 'expense_state';
    end if;
  else
    if person = parent.author_id then
      raise exception 'Nobody reviews their own expense'
        using errcode = '23514', constraint = 'expense_self';
    end if;
    if parent.state <> 'submitted' then
      raise exception 'Only a submitted expense is reviewed'
        using errcode = '23514', constraint = 'expense_state';
    end if;
  end if;
  return new;
end
$$;

revoke execute on function expense_event_guard() from public;

create trigger expense_event_guard
  before insert on expense_event
  for each row execute function expense_event_guard();
alter table expense_event enable always trigger expense_event_guard;

-- The state an event leaves: an answer submits again.
create function expense_event_after() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() then
    update public.expense
       set state = case when new.kind = 'answered' then 'submitted' else new.kind end,
           version = version + 1,
           updated_at = now()
     where id = new.expense_id;
  end if;
  return null;
end
$$;

revoke execute on function expense_event_after() from public;

create trigger expense_event_after
  after insert on expense_event
  for each row execute function expense_event_after();
alter table expense_event enable always trigger expense_event_after;

-- Revisions and events are kept as written (FIN-10); the retention job alone removes them.
create function expense_record_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.ctx_system() = 'retention' then
    return old;
  end if;
  raise exception 'A record of an expense is kept as it was written'
    using errcode = '23514', constraint = tg_table_name || '_guard';
end
$$;

create trigger expense_revision_record
  before update or delete on expense_revision
  for each row execute function expense_record_guard();
create trigger expense_revision_record_truncate
  before truncate on expense_revision
  for each statement execute function expense_record_guard();
create trigger expense_event_record
  before update or delete on expense_event
  for each row execute function expense_record_guard();
create trigger expense_event_record_truncate
  before truncate on expense_event
  for each statement execute function expense_record_guard();
alter table expense_revision enable always trigger expense_revision_record;
alter table expense_revision enable always trigger expense_revision_record_truncate;
alter table expense_event enable always trigger expense_event_record;
alter table expense_event enable always trigger expense_event_record_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- What the screens draw across tables: the teams and the names a reader's money rows name.
-- ---------------------------------------------------------------------------------------------------------

-- The teams of a season whose money the context reaches: a team its role names, or every team of a season
-- it reaches for any permission of money.
create function money_teams(season uuid)
returns table (id uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.name
    from public.team t
   where t.season_id = money_teams.season
     and (public.money_in_reach('money.view', t.season_id, t.id)
          or public.money_in_reach('expenses.enter', t.season_id, t.id)
          or public.money_in_reach('advances.record', t.season_id, null)
          or public.money_in_reach('budgets.set', t.season_id, null)
          or public.expense_review_reach(t.season_id, true))
   order by public.fold_text(t.name), t.id
$$;

revoke execute on function money_teams(uuid) from public;
grant execute on function money_teams(uuid) to app_rw;

-- The names of the people the reader's money rows of a season name: authors and writers of the expenses it
-- sees, the leaders, handers and voiders of the advances it sees, who set what it sees of the budget, and
-- the leaders of the teams whose money it reaches (an advance is handed to one of them). Names cross here
-- and nothing else of a person does.
create function money_names(season uuid)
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
  ),
  leaders as (
    select m.person_id, m.team_id
      from public.team_member m
     where m.season_id = money_names.season
       and m.function = 'leader'
       and (public.money_in_reach('advances.record', m.season_id, null)
            or public.money_in_reach('money.view', m.season_id, m.team_id))
  )
  select p.id, p.given_name, p.family_name, l.team_id, l.team_id is not null
    from public.person p
    left join leaders l on l.person_id = p.id
   where p.id in (select s.person from seen s where s.person is not null)
      or l.team_id is not null
$$;

revoke execute on function money_names(uuid) from public;
grant execute on function money_names(uuid) to app_rw;
