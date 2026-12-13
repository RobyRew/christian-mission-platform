-- docs/slices/P3-03.md: the daily exchange rates and the conversion of each expense into its season's base
-- currency (FIN-08; docs/plan/07-finance.md §4 and §5).
--
-- What the database holds here, whoever wrote the statements: a rate is MDL per unit of EUR, USD or RON on
-- one day, kept as written; a correction is a new row naming the current one it replaces; the bank's rates
-- come only through the job's context, entered ones only under `expenses.review` held plainly. Each revision
-- of an expense has its conversion, written by the database alone: the original amount stays in the
-- revision, the amount in the base currency, the rate, its day and its source beside it here. An expense not
-- yet decided is rated again when a rate it uses arrives or the budget's currency changes; an accepted or a
-- rejected one never is.

-- ---------------------------------------------------------------------------------------------------------
-- Rates (07 §4; the slice's choices 1 to 3). Class C1: a day, a currency and a number, no person. Who entered
-- or corrected a rate is the audit trail's.
-- ---------------------------------------------------------------------------------------------------------

create table fx_rate (
  id uuid primary key default gen_random_uuid(),
  rate_on date not null,
  -- MDL is the unit itself: its rate is 1 on every day and is not stored.
  currency text not null check (currency in ('EUR', 'USD', 'RON')),
  mdl_per_unit numeric(14, 6) not null check (mdl_per_unit > 0 and mdl_per_unit < 100000),
  -- `bnm`: fetched from the National Bank of Moldova by the job; `entered`: written by a person.
  source text not null default 'entered' check (source in ('bnm', 'entered')),
  note text check (
    char_length(note) between 1 and 500 and note !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- The rate of the same day and currency this one corrects.
  replaces uuid references fx_rate (id),
  created_at timestamptz not null default now(),
  -- A rate a person entered says why.
  constraint fx_rate_note check (source <> 'entered' or note is not null)
);

-- One first rate a day for each currency; each rate is replaced once, so the current one is the end of a
-- chain.
create unique index fx_rate_first on fx_rate (rate_on, currency) where replaces is null;
create unique index fx_rate_replaced_once on fx_rate (replaces);
create index fx_rate_day on fx_rate (currency, rate_on desc);

grant select on fx_rate to app_rw, worker_rw;
grant insert (rate_on, currency, mdl_per_unit, note, replaces) on fx_rate to app_rw;
grant insert (rate_on, currency, mdl_per_unit) on fx_rate to worker_rw;

-- Who enters or corrects a rate (the slice's choice 1): `expenses.review` held plainly, for the organisation
-- or in a context made for it. A way held only for what a Treasurer entered does not reach the rates.
create function fx_rate_writer() returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has('expenses.review'), false)
      or coalesce(public.ctx_for('expenses.review'), false)
$$;

revoke execute on function fx_rate_writer() from public;
grant execute on function fx_rate_writer() to app_rw;

-- A rate's insert: the job's rows are the bank's, a person's are entered and say why; a role that passes
-- row security (the seed) writes what it gives. A correction names the current rate of its day and currency.
-- Nothing is updated or deleted.
create function fx_rate_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  replaced record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'A rate is kept as it was written'
      using errcode = '23514', constraint = 'fx_rate_guard';
  end if;
  if public.ctx_system() = 'fx-rates' then
    new.source := 'bnm';
    new.note := null;
    new.replaces := null;
    new.created_at := now();
  elsif public.ctx_person() is not null and public.fx_rate_writer() then
    new.source := 'entered';
    new.created_at := now();
  elsif not exists (
          select from pg_catalog.pg_roles
           where rolname = session_user and (rolsuper or rolbypassrls)
        ) then
    raise exception 'A rate is entered under expenses.review' using errcode = '42501';
  end if;
  if new.rate_on > current_date + 1 then
    raise exception 'A rate is not kept for a day after tomorrow'
      using errcode = '23514', constraint = 'fx_rate_date';
  end if;
  if new.replaces is not null then
    select r.rate_on, r.currency into replaced
      from public.fx_rate r where r.id = new.replaces for update;
    if not found or replaced.rate_on <> new.rate_on or replaced.currency <> new.currency
       or exists (select from public.fx_rate n where n.replaces = new.replaces) then
      raise exception 'A correction replaces the current rate of its day and currency'
        using errcode = '23514', constraint = 'fx_rate_replaces';
    end if;
  end if;
  return new;
end
$$;

revoke execute on function fx_rate_guard() from public;

create trigger fx_rate_guard
  before insert or update or delete on fx_rate
  for each row execute function fx_rate_guard();
create trigger fx_rate_guard_truncate
  before truncate on fx_rate
  for each statement execute function fx_rate_guard();
alter table fx_rate enable always trigger fx_rate_guard;
alter table fx_rate enable always trigger fx_rate_guard_truncate;

-- The current rate of `currency` for `day`: the latest day on or before it, its last correction (the
-- slice's choice 4).
create function fx_rate_at(currency text, day date)
returns table (id uuid, rate_on date, mdl_per_unit numeric, source text)
language sql stable
set search_path = pg_catalog, public
as $$
  select r.id, r.rate_on, r.mdl_per_unit, r.source
    from public.fx_rate r
   where r.currency = fx_rate_at.currency
     and r.rate_on <= fx_rate_at.day
     and not exists (select from public.fx_rate n where n.replaces = r.id)
   order by r.rate_on desc
   limit 1
$$;

grant execute on function fx_rate_at(text, date) to app_rw;

-- `amount` minor units of `from_currency` in `to_currency` at the rates of `day`, through MDL (07 §4),
-- rounded half away from zero; the rate (units of `to_currency` per unit of `from_currency`) to ten
-- decimals; the earliest day of the rates used; their source (`entered` when either leg was); provisional
-- while no rate of that day or a later one is stored for a currency used. Nothing at all when a currency has
-- no rate on or before the day (`source` `none`).
create function fx_convert(amount bigint, from_currency text, to_currency text, day date)
returns table (amount_minor bigint, rate numeric, rate_on date, source text, provisional boolean)
language plpgsql stable
set search_path = pg_catalog, public
as $$
declare
  leg record;
  mdl_from numeric := 1;
  mdl_to numeric := 1;
  on_from date;
  on_to date;
  entered boolean := false;
  later boolean := true;
begin
  if from_currency = to_currency then
    return query select amount, 1::numeric, day, 'same'::text, false;
    return;
  end if;
  if from_currency <> 'MDL' then
    select * into leg from public.fx_rate_at(from_currency, day);
    if not found then
      return query select null::bigint, null::numeric, null::date, 'none'::text, true;
      return;
    end if;
    mdl_from := leg.mdl_per_unit;
    on_from := leg.rate_on;
    entered := entered or leg.source = 'entered';
    later := later and exists (
      select from public.fx_rate r where r.currency = from_currency and r.rate_on >= day
    );
  end if;
  if to_currency <> 'MDL' then
    select * into leg from public.fx_rate_at(to_currency, day);
    if not found then
      return query select null::bigint, null::numeric, null::date, 'none'::text, true;
      return;
    end if;
    mdl_to := leg.mdl_per_unit;
    on_to := leg.rate_on;
    entered := entered or leg.source = 'entered';
    later := later and exists (
      select from public.fx_rate r where r.currency = to_currency and r.rate_on >= day
    );
  end if;
  return query
    select round(amount * mdl_from / mdl_to)::bigint,
           round(mdl_from / mdl_to, 10),
           least(on_from, on_to),
           case when entered then 'entered' else 'bnm' end,
           not later;
end
$$;

grant execute on function fx_convert(bigint, text, text, date) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The conversion of each revision of an expense (FIN-08; the slice's choices 4 to 6). Class C2: it is read
-- as its expense is, by row security.
-- ---------------------------------------------------------------------------------------------------------

create table expense_rate (
  expense_id uuid not null,
  number integer not null,
  -- The season's base currency when it was rated: the budget's, USD without one.
  base_currency text not null check (base_currency in ('MDL', 'EUR', 'USD', 'RON')),
  base_minor bigint,
  -- Units of the base currency per unit of the original, to ten decimals.
  rate numeric(24, 10) check (rate > 0),
  rate_on date,
  source text not null check (source in ('same', 'bnm', 'entered', 'none')),
  provisional boolean not null,
  rated_at timestamptz not null default now(),
  primary key (expense_id, number),
  constraint expense_rate_revision foreign key (expense_id, number)
    references expense_revision (expense_id, number) on delete cascade,
  constraint expense_rate_none check (
    (source = 'none') = (base_minor is null) and (base_minor is null) = (rate is null)
  )
);

alter table expense_rate enable row level security;
alter table expense_rate force row level security;

grant select on expense_rate to app_rw;

create policy expense_rate_read on expense_rate
  for select to app_rw
  using (exists (select from expense e where e.id = expense_id));
-- The owner's functions below write and read the conversions.
create policy expense_rate_owner on expense_rate
  for all to migrator
  using (true)
  with check (true);

-- The base currency of a season: its budget's, USD without one (D-33).
create function money_base_currency(season uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select b.currency from public.budget b where b.season_id = money_base_currency.season),
    'USD'
  )
$$;

revoke execute on function money_base_currency(uuid) from public;

-- Rates one revision at the rates of its day into its season's base currency, and keeps the figures when
-- they changed.
create function expense_rate_write(of_expense uuid, of_number integer) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  spent record;
  converted record;
  base text;
begin
  select x.amount_minor, x.currency, x.spent_on, e.season_id into spent
    from public.expense_revision x
    join public.expense e on e.id = x.expense_id
   where x.expense_id = of_expense and x.number = of_number;
  if not found then
    return;
  end if;
  base := public.money_base_currency(spent.season_id);
  select * into converted from public.fx_convert(spent.amount_minor, spent.currency, base, spent.spent_on);
  insert into public.expense_rate as k
         (expense_id, number, base_currency, base_minor, rate, rate_on, source, provisional, rated_at)
  values (of_expense, of_number, base, converted.amount_minor, converted.rate, converted.rate_on,
          converted.source, converted.provisional, now())
  on conflict (expense_id, number) do update
     set base_currency = excluded.base_currency,
         base_minor = excluded.base_minor,
         rate = excluded.rate,
         rate_on = excluded.rate_on,
         source = excluded.source,
         provisional = excluded.provisional,
         rated_at = excluded.rated_at
   where (k.base_currency, k.base_minor, k.rate, k.rate_on, k.source, k.provisional)
         is distinct from
         (excluded.base_currency, excluded.base_minor, excluded.rate, excluded.rate_on, excluded.source,
          excluded.provisional);
end
$$;

revoke execute on function expense_rate_write(uuid, integer) from public;

-- An accepted or a rejected expense keeps the figure it was decided with (07 §4).
create function expense_rate_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (
       select from public.expense e
        where e.id = old.expense_id and e.state in ('accepted', 'rejected')
     ) then
    raise exception 'The conversion of a decided expense does not change'
      using errcode = '23514', constraint = 'expense_rate_fixed';
  end if;
  if new.expense_id is distinct from old.expense_id or new.number is distinct from old.number then
    raise exception 'What a conversion belongs to does not change'
      using errcode = '23514', constraint = 'expense_rate_fixed';
  end if;
  return new;
end
$$;

revoke execute on function expense_rate_guard() from public;

create trigger expense_rate_guard
  before update on expense_rate
  for each row execute function expense_rate_guard();
alter table expense_rate enable always trigger expense_rate_guard;

-- Rates again the last revision of each expense not yet decided: of one season, or one whose original or
-- base currency is `of_currency` and that was spent on `from_day` or later. Returns how many it looked at.
create function expense_rate_refresh(of_season uuid, of_currency text, from_day date) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target record;
  looked integer := 0;
begin
  for target in
    select x.expense_id, x.number
      from public.expense e
      join lateral (
        select r.expense_id, r.number, r.currency, r.spent_on
          from public.expense_revision r
         where r.expense_id = e.id
         order by r.number desc
         limit 1
      ) x on true
      left join public.expense_rate k on k.expense_id = x.expense_id and k.number = x.number
     where e.state in ('draft', 'submitted', 'queried')
       and (of_season is null or e.season_id = of_season)
       and (of_currency is null or x.currency = of_currency or k.base_currency = of_currency
            or k.base_currency is null)
       and (from_day is null or x.spent_on >= from_day)
  loop
    perform public.expense_rate_write(target.expense_id, target.number);
    looked := looked + 1;
  end loop;
  return looked;
end
$$;

revoke execute on function expense_rate_refresh(uuid, text, date) from public;

-- Each revision is rated as it is written, whoever writes it.
create function expense_revision_rate() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.expense_rate_write(new.expense_id, new.number);
  return null;
end
$$;

revoke execute on function expense_revision_rate() from public;

create trigger expense_revision_rate
  after insert on expense_revision
  for each row execute function expense_revision_rate();
alter table expense_revision enable always trigger expense_revision_rate;

-- A rate that arrives, or corrects another, rates again the expenses not yet decided that it reaches.
create function fx_rate_after() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.expense_rate_refresh(null, new.currency, new.rate_on);
  return null;
end
$$;

revoke execute on function fx_rate_after() from public;

create trigger fx_rate_after
  after insert on fx_rate
  for each row execute function fx_rate_after();
alter table fx_rate enable always trigger fx_rate_after;

-- A budget set in another currency rates its season's expenses not yet decided again.
create function budget_rate_after() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' or new.currency is distinct from old.currency then
    perform public.expense_rate_refresh(new.season_id, null, null);
  end if;
  return null;
end
$$;

revoke execute on function budget_rate_after() from public;

create trigger budget_rate_after
  after insert or update on budget
  for each row execute function budget_rate_after();
alter table budget enable always trigger budget_rate_after;

-- The revisions written before this migration, rated at the rates there are (none yet: each is `none`, or
-- `same` in its base currency).
do $$
declare
  each_revision record;
begin
  for each_revision in select r.expense_id, r.number from expense_revision r loop
    perform expense_rate_write(each_revision.expense_id, each_revision.number);
  end loop;
end
$$;
