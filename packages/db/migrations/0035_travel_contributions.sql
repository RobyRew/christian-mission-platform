-- docs/slices/P2-04.md: the travel details of a person accepted for a season (APL-18), the state of their
-- contribution (APL-19), and the counts of the season's T-shirt order (TEA-07).
--
-- What the database holds here, whoever wrote the statements: travel details belong to an accepted
-- application, are written by its person alone, in a context of their own, and only until the season is in
-- mission; a contribution belongs to an accepted application, is set only in a context made for
-- contributions.set that reaches the application, never by its own person and never in an archived season;
-- who set it and when are the database's. The season and the person of a row are read from its application,
-- never taken from the statement. No payment is taken or recorded as one: a state and an amount expected.

-- ---------------------------------------------------------------------------------------------------------
-- Travel details (APL-18; the slice's choices 1 to 3). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table travel_details (
  application_id uuid primary key references application (id),
  season_id uuid not null references season (id),
  person_id uuid not null references person (id),
  arrival_on date not null,
  arrival_time time,
  -- Where the person arrives: an airport, a station, a town.
  arrival_place text check (
    char_length(arrival_place) between 1 and 120 and arrival_place !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  departure_on date not null,
  departure_time time,
  departure_place text check (
    char_length(departure_place) between 1 and 120 and departure_place !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  -- How the person travels to the country of the mission.
  transport text not null check (transport in ('plane', 'train', 'bus', 'car', 'other')),
  -- How the person reaches the meeting point from where they arrive.
  meeting text not null check (meeting in ('own_way', 'pickup', 'with_someone')),
  -- A flight or a train number, who drives: free text, line breaks kept.
  details text check (
    char_length(details) between 1 and 500 and details !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- What staff should know: arriving late, leaving early, travelling with a child.
  special text check (
    char_length(special) between 1 and 1000 and special !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint travel_details_order check (departure_on >= arrival_on)
);

create index travel_details_season on travel_details (season_id);

alter table travel_details enable row level security;
alter table travel_details force row level security;

grant select on travel_details to app_rw;
grant insert (application_id, arrival_on, arrival_time, arrival_place, departure_on, departure_time,
              departure_place, transport, meeting, details, special)
  on travel_details to app_rw;
grant update (arrival_on, arrival_time, arrival_place, departure_on, departure_time, departure_place,
              transport, meeting, details, special, version)
  on travel_details to app_rw;

-- The person's own, in a context made for no permission: a context made for a permission acts on others.
create policy travel_details_own on travel_details
  for select to app_rw
  using (person_id = ctx_person());
create policy travel_details_own_insert on travel_details
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null);
create policy travel_details_own_update on travel_details
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null)
  with check (person_id = ctx_person() and ctx_purpose() is null);

-- Staff who read the application read its travel (the slice's choice 2).
create policy travel_details_staff on travel_details
  for select to app_rw
  using (application_opens(application_id, 'applications.read'));

-- What no statement may do to travel details, whoever runs it: the season and the person are the
-- application's; only an accepted application has them; they change until the season is in mission.
create function travel_details_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent record;
begin
  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.season_id is distinct from old.season_id
       or new.person_id is distinct from old.person_id
       or new.created_at is distinct from old.created_at then
      raise exception 'What travel details belong to does not change'
        using errcode = '23514', constraint = 'travel_details_guard';
    end if;
  end if;

  select a.season_id, a.person_id, a.status, s.state into parent
    from public.application a
    join public.season s on s.id = a.season_id
   where a.id = new.application_id;
  if not found then
    raise exception 'No such application' using errcode = '23503', constraint = 'travel_details_application';
  end if;
  if parent.status <> 'accepted' then
    raise exception 'Only an accepted application has travel details'
      using errcode = '23514', constraint = 'travel_details_accepted';
  end if;
  if parent.state in ('in_mission', 'thanks', 'archived') then
    raise exception 'Travel details do not change once the season is in mission'
      using errcode = '23514', constraint = 'travel_details_closed';
  end if;

  new.season_id := parent.season_id;
  new.person_id := parent.person_id;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end
$$;

revoke execute on function travel_details_guard() from public;

create trigger travel_details_guard
  before insert or update on travel_details
  for each row execute function travel_details_guard();
alter table travel_details enable always trigger travel_details_guard;

-- ---------------------------------------------------------------------------------------------------------
-- Contributions (APL-19; D-18; the slice's choices 4, 5 and 8). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table contribution (
  application_id uuid primary key references application (id),
  season_id uuid not null references season (id),
  state text not null default 'pending' check (state in ('pending', 'paid', 'scholarship', 'waived')),
  -- The amount expected, when staff set one; without it the season's cost for the region is expected.
  amount_minor bigint check (amount_minor between 0 and 100000000000),
  currency text check (currency ~ '^[A-Z]{3}$'),
  set_by uuid not null references person (id),
  set_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint contribution_amount check ((amount_minor is null) = (currency is null))
);

create index contribution_season on contribution (season_id);

alter table contribution enable row level security;
alter table contribution force row level security;

grant select on contribution to app_rw;
grant insert (application_id, state, amount_minor, currency) on contribution to app_rw;
grant update (state, amount_minor, currency, version) on contribution to app_rw;

-- The person's own: the application is theirs.
create policy contribution_own on contribution
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));

-- Staff: whoever sees the name and the contribution, and whoever sets it (row 5 and row 17 of the matrix).
create policy contribution_staff on contribution
  for select to app_rw
  using (
    application_opens(application_id, 'applications.read_contribution')
    or application_opens(application_id, 'contributions.set')
  );
create policy contribution_set on contribution
  for insert to app_rw
  with check (application_opens(application_id, 'contributions.set'));
create policy contribution_change on contribution
  for update to app_rw
  using (application_opens(application_id, 'contributions.set'))
  with check (application_opens(application_id, 'contributions.set'));

-- The owner's functions below read it.
create policy contribution_owner on contribution
  for select to migrator
  using (true);

-- What no statement may do to a contribution, whoever runs it: its season is its application's, only an
-- accepted application has one, nobody sets their own, an archived season's do not change; who set it and
-- when are the context's person and the moment. A write outside every context is the seed's.
create function contribution_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent record;
  person uuid := public.ctx_person();
begin
  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.season_id is distinct from old.season_id
       or new.created_at is distinct from old.created_at then
      raise exception 'What a contribution belongs to does not change'
        using errcode = '23514', constraint = 'contribution_guard';
    end if;
  end if;

  select a.season_id, a.person_id, a.status, s.state into parent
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
  return new;
end
$$;

revoke execute on function contribution_guard() from public;

create trigger contribution_guard
  before insert or update on contribution
  for each row execute function contribution_guard();
alter table contribution enable always trigger contribution_guard;

-- The contributions of a season as the staff page draws them: each accepted application the context reaches
-- under applications.read_contribution or contributions.set, with the person's names, the region and
-- country of the application, the season's cost there, the state and amount set, and who set it. A
-- Treasurer holds the contribution's permission and not the application's, whose policies would open every
-- answer; names cross here and nothing else does.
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
         a.region_id, a.country,
         k.amount_minor, k.currency,
         coalesce(c.state, 'pending'), c.amount_minor, c.currency,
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

-- ---------------------------------------------------------------------------------------------------------
-- The T-shirt order of a season (TEA-07; the slice's choice 7): counts, no person.
-- ---------------------------------------------------------------------------------------------------------

-- The functions of the owner read the dependents of an application.
create policy dependent_owner on dependent
  for select to migrator
  using (true);

-- The accepted applications of a season by the size and the cut each answered (`adult`), and their children
-- by size (`child`); a size or a cut that is not one of the form's is counted as not given (null). Nothing
-- unless the context reaches the season for the teams.
create function tshirt_order(season uuid)
returns table (kind text, size text, fit text, count integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select 'adult',
         case when a.core ->> 'tshirtSize' in ('xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl')
              then a.core ->> 'tshirtSize' end,
         case when a.core ->> 'tshirtFit' in ('fitted', 'straight') then a.core ->> 'tshirtFit' end,
         count(*)::integer
    from public.application a
   where a.season_id = tshirt_order.season
     and a.status = 'accepted'
     and public.season_in_reach('teams.read', tshirt_order.season)
   group by 2, 3
  union all
  select 'child', d.tshirt_size, null, count(*)::integer
    from public.dependent d
    join public.application a on a.id = d.application_id
   where a.season_id = tshirt_order.season
     and a.status = 'accepted'
     and public.season_in_reach('teams.read', tshirt_order.season)
   group by 2
$$;

revoke execute on function tshirt_order(uuid) from public;
grant execute on function tshirt_order(uuid) to app_rw;
