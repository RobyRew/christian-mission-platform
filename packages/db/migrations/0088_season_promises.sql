-- What a season promises, and the ages (docs/slices/P1-22.md, "What the database has to learn", item 9; P-297,
-- answer 5).
--
-- 1. Three days and the stated age on `season`, which visitors read. Each may be empty, and an empty one promises
--    nothing: no page writes its sentence.
-- 2. `season_lowest_age`: the lowest age an application is taken at. Every context may read a whole row of
--    `season`, an applicant's too, so this value has a table of its own that only `seasons.manage` opens.
-- 3. One question for everyone else, answered with yes or no: `season_takes_age`.
-- 4. The trigger that asks it when an application is sent, and when a sent one gets another birth date.

-- ---------------------------------------------------------------------------------------------------------
-- 1. What the season says. Class C1, as the season is.
-- ---------------------------------------------------------------------------------------------------------

alter table season
  -- The day by which everyone who applied has an answer.
  add column answers_on date,
  -- The days the contribution and the travel details are due.
  add column contribution_due_on date,
  add column travel_due_on date,
  -- "From this age", as the site, the form and the emails say it.
  add column stated_age smallint,
  -- Everyone who applied in time has the answer by that day: it is not before the last day to apply.
  add constraint season_answers_order check (answers_on >= registration_closes_on),
  add constraint season_answers_before_start check (answers_on < starts_on),
  add constraint season_contribution_due check (contribution_due_on <= ends_on),
  add constraint season_travel_due check (travel_due_on <= starts_on),
  add constraint season_stated_age check (stated_age between 1 and 99);

grant insert (answers_on, contribution_due_on, travel_due_on, stated_age),
      update (answers_on, contribution_due_on, travel_due_on, stated_age)
  on season to app_rw;

-- 0084, with the four columns last: a view that is replaced keeps its columns in their order. The lowest age is
-- no column of it, nor of any other view.
create or replace view season_public with (security_barrier) as
  select s.id, s.slug, s.name, s.kind, s.state, s.featured, s.time_zone,
         s.registration_opens_on, s.registration_closes_on, s.training_day, s.starts_on, s.ends_on,
         s.evaluation_day, s.training_venue, s.training_address, s.training_hour, s.start_hour,
         case when s.starts_on is not null
           then season_start_instant(s.starts_on, s.start_hour, s.time_zone)
         end as starts_at,
         s.hero_asset_id, s.hero_alt,
         w.headline, w.sentence,
         s.place,
         s.answers_on, s.contribution_due_on, s.travel_due_on, s.stated_age
    from season s
    left join season_state_text w on w.season_id = s.id and w.state = s.state
   where s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks');

-- ---------------------------------------------------------------------------------------------------------
-- 2. The lowest age. Class C2 for its row security: a staff value that no applicant's context reads.
-- ---------------------------------------------------------------------------------------------------------

create table season_lowest_age (
  season_id uuid primary key references season (id) on delete cascade,
  age smallint not null,
  updated_at timestamptz not null default now(),
  constraint season_lowest_age_range check (age between 1 and 99)
);

alter table season_lowest_age enable row level security;
alter table season_lowest_age force row level security;

create policy season_lowest_age_manage on season_lowest_age
  for all to app_rw
  using (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  )
  with check (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  );
-- The function below reads as the owner, whom forced row security holds too.
create policy season_lowest_age_owner on season_lowest_age for select to migrator using (true);

grant select, insert, update, delete on season_lowest_age to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Whether a season takes someone born on a day: their full years on its first day, as `application_derive`
--    counts them (0032). Nothing is refused while the season has no first day, no lowest age, or no stated age,
--    since the sentence of the refusal names the stated one; a lowest age above the stated one counts as it.
-- ---------------------------------------------------------------------------------------------------------

create function season_takes_age(season uuid, born date) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select not exists (
    select from public.season s
      join public.season_lowest_age l on l.season_id = s.id
     where s.id = season_takes_age.season
       and s.stated_age is not null
       and extract(year from age(s.starts_on, season_takes_age.born)) < least(l.age, s.stated_age)
  )
$$;

revoke execute on function season_takes_age(uuid, date) from public;
grant execute on function season_takes_age(uuid, date) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. The last word on an application: whatever way it is sent, and whoever changes the birth date of a sent one.
--    A move of staff asks nothing: an age raised afterwards does not hold up what was sent before.
-- ---------------------------------------------------------------------------------------------------------

create function application_lowest_age() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  born date := public.day_of(new.core ->> 'birthDate');
begin
  if new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft'
     and new.core -> 'birthDate' is not distinct from old.core -> 'birthDate' then
    return new;
  end if;
  if born is not null and not public.season_takes_age(new.season_id, born) then
    -- The message names no age: it may be logged.
    raise exception 'The season does not take an application of this birth date'
      using errcode = '23514', constraint = 'application_lowest_age';
  end if;
  return new;
end
$$;

create trigger application_lowest_age
  before insert or update of core, status on application
  for each row execute function application_lowest_age();
alter table application enable always trigger application_lowest_age;
