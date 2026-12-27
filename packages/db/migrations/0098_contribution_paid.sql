-- docs/slices/P1-23.md, step C, Money, Contributions: what a contribution came to is written down on the day it is
-- marked paid.
--
-- What was at fault: `contribution` held an amount only when staff set one. A paid contribution without one was read
-- as the season's cost for its region at the moment of the reading (0035, 0053), so a price changed in July rewrote
-- what somebody had paid in May, in the list, in the season's income and on the person's own page.
--
-- - `paid_minor` and `paid_currency` hold the sum a contribution had when it was marked paid: the one staff set, else
--   the season's cost for the region of the application. The amount staff set stays apart, so that a contribution
--   taken back to "to pay" is again what it was before.
-- - The database writes them, whoever wrote the statement: no service is given a grant on them, and what a statement
--   says of them is not taken. While the contribution stays paid they change only with the amount staff set.
-- - `contribution_list` gives them, and `money_income` sums them.
-- - Neither is there for a contribution paid where no sum is asked and none was named.
--
-- The export of a person and of a season and the deletions take the rows of `contribution` whole.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The sum that was paid.
-- ---------------------------------------------------------------------------------------------------------

alter table contribution
  add column paid_minor bigint check (paid_minor between 0 and 100000000000),
  add column paid_currency text check (paid_currency ~ '^[A-Z]{3}$'),
  add constraint contribution_paid_amount check ((paid_minor is null) = (paid_currency is null)),
  add constraint contribution_paid_state check (state = 'paid' or paid_minor is null);

-- The guard of 0067 with the sum at its end; every other clause is as it was.
create or replace function contribution_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent record;
  person uuid := public.ctx_person();
begin
  if public.ctx_live()
     and not coalesce(public.application_opens(new.application_id, 'contributions.set'), false) then
    raise exception 'new row violates row-level security policy for table "contribution"'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.season_id is distinct from old.season_id
       or new.created_at is distinct from old.created_at then
      raise exception 'What a contribution belongs to does not change'
        using errcode = '23514', constraint = 'contribution_guard';
    end if;
  end if;

  select a.season_id, a.region_id, a.person_id, a.status, s.state into parent
    from public.application a
    join public.season s on s.id = a.season_id
   where a.id = new.application_id;
  if not found then
    raise exception 'No such application' using errcode = '23503', constraint = 'contribution_application';
  end if;
  if person is not null and person = parent.person_id then
    raise exception 'Nobody sets their own contribution'
      using errcode = '23514', constraint = 'contribution_self';
  end if;
  if parent.status <> 'accepted' then
    raise exception 'Only an accepted application has a contribution'
      using errcode = '23514', constraint = 'contribution_accepted';
  end if;
  if parent.state = 'archived' then
    raise exception 'The contributions of an archived season do not change'
      using errcode = '23514', constraint = 'contribution_archived';
  end if;

  new.season_id := parent.season_id;
  if public.ctx_live() then
    if person is null then
      raise exception 'A contribution is set by a person'
        using errcode = '23514', constraint = 'contribution_guard';
    end if;
    new.set_by := person;
    new.set_at := now();
  end if;

  if new.state <> 'paid' then
    new.paid_minor := null;
    new.paid_currency := null;
  elsif tg_op = 'UPDATE' and old.state = 'paid'
        and new.amount_minor is not distinct from old.amount_minor
        and new.currency is not distinct from old.currency then
    -- It was paid before: the price of today says nothing of it.
    new.paid_minor := old.paid_minor;
    new.paid_currency := old.paid_currency;
  elsif new.amount_minor is not null then
    new.paid_minor := new.amount_minor;
    new.paid_currency := new.currency;
  else
    select k.amount_minor, k.currency into new.paid_minor, new.paid_currency
      from public.season_cost k
     where k.season_id = parent.season_id and k.region_id = parent.region_id;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. What was paid before this day.
-- ---------------------------------------------------------------------------------------------------------

-- Nothing says what the price was on the day each was marked: the present one is written, which is what every page
-- showed until now. The guard refuses an archived season and would write who set it anew, so it is off for this
-- statement; the owner's own statements pass row security while it is not forced.
alter table contribution no force row level security;
alter table contribution disable trigger contribution_guard;
update contribution c
   set paid_minor = coalesce(c.amount_minor, k.amount_minor),
       paid_currency = case when c.amount_minor is null then k.currency else c.currency end
  from application a
  left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
 where a.id = c.application_id and c.state = 'paid';
alter table contribution enable always trigger contribution_guard;
alter table contribution force row level security;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Who reads it.
-- ---------------------------------------------------------------------------------------------------------

-- The list of 0067 with the sum that was paid; every other column and the reach are as they were. A function that
-- gives more columns is made anew.
drop function contribution_list(uuid);
create function contribution_list(season uuid)
returns table (
  application uuid,
  person uuid,
  given_name text,
  family_name text,
  region uuid,
  country text,
  cost_minor bigint,
  cost_currency text,
  state text,
  amount_minor bigint,
  currency text,
  paid_minor bigint,
  paid_currency text,
  set_by_given text,
  set_by_family text,
  set_at timestamptz,
  version integer
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, a.person_id,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         a.region_id,
         case when public.application_in_reach('applications.read', a.season_id, a.region_id)
           then a.country
         end,
         k.amount_minor, k.currency,
         coalesce(c.state, 'pending'), c.amount_minor, c.currency, c.paid_minor, c.paid_currency,
         b.given_name, b.family_name, c.set_at, c.version
    from public.application a
    join public.person p on p.id = a.person_id
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
    left join public.contribution c on c.application_id = a.id
    left join public.person b on b.id = c.set_by
   where a.season_id = contribution_list.season
     and a.status = 'accepted'
     and (public.application_in_reach('applications.read_contribution', a.season_id, a.region_id)
          or public.application_in_reach('contributions.set', a.season_id, a.region_id))
$$;

revoke execute on function contribution_list(uuid) from public;
grant execute on function contribution_list(uuid) to app_rw;

-- The income of 0053: a paid contribution counts what was paid, one paid without a sum none, and any other the amount
-- staff set, else the season's cost for its region.
create or replace function money_income(season uuid)
returns table (state text, currency text, amount_minor bigint, count integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select owed.state, owed.currency, sum(owed.amount_minor)::bigint, count(*)::integer
    from public.application a
    left join public.contribution c on c.application_id = a.id
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
    cross join lateral (
      select coalesce(c.state, 'pending') as state,
             case when c.state = 'paid' then c.paid_currency else coalesce(c.currency, k.currency) end as currency,
             case when c.state = 'paid' then c.paid_minor else coalesce(c.amount_minor, k.amount_minor) end
               as amount_minor
    ) owed
   where a.season_id = money_income.season
     and a.status = 'accepted'
     and public.money_in_reach('money.view', money_income.season, null)
   group by 1, 2
   order by 1, 2
$$;
