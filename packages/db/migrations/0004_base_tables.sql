-- The three tables everything else refers to (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md
-- §2). Each carries the columns whose values the plan settles; the others arrive with the slices that fill
-- them.

-- One row per human, with or without an account. Personal data: row security is forced, and the one policy
-- so far lets a person read their own row. Wider reading comes with the slices that give someone a reason.
create table person (
  id uuid primary key default gen_random_uuid(),
  given_name text not null check (length(given_name) between 1 and 100),
  family_name text not null check (length(family_name) between 1 and 100),
  birth_date date,
  country text check (country ~ '^[A-Z]{2}$'),
  city text check (length(city) <= 100),
  locale text not null default 'en' check (locale in ('en', 'ro', 'es')),
  source text not null check (source in ('self', 'imported', 'staff')),
  -- The identity provider's id of the person's account.
  account_sub text unique check (account_sub <> '' and length(account_sub) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table person enable row level security;
alter table person force row level security;

create policy person_self on person
  for select to app_rw, worker_rw
  using (id = ctx_person());

grant select on person to app_rw, worker_rw;

-- A text in the languages of the platform (docs/plan/01-product.md PUB-12): an object with a text for
-- English, the base language, and for no key but en, ro and es, each a text that is not empty and no longer
-- than `longest`.
create function is_translation(value jsonb, longest integer) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'object' then
      value ? 'en'
      and not exists (
        select
          from jsonb_each(value) as entry (language, words)
         where entry.language not in ('en', 'ro', 'es')
            or jsonb_typeof(entry.words) <> 'string'
            or entry.words #>> '{}' = ''
            or length(entry.words #>> '{}') > longest
      )
    else false
  end
$$;

-- One mission trip or event (SEA-01, SEA-02). Its dates are days in its own time zone.
create table season (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  -- A text per language; English, the base language, is always there.
  name jsonb not null check (is_translation(name, 200)),
  kind text not null default 'mission' check (kind in ('mission', 'event', 'training')),
  time_zone text not null check (time_zone <> '' and length(time_zone) <= 64),
  featured boolean not null default false,
  state text not null default 'draft' check (
    state in (
      'draft', 'announced', 'registration_open', 'preparation', 'in_mission', 'thanks', 'archived'
    )
  ),
  registration_opens_on date,
  registration_closes_on date,
  training_day date,
  starts_on date,
  ends_on date,
  evaluation_day date,
  training_venue text check (length(training_venue) <= 200),
  training_address text check (length(training_address) <= 300),
  training_hour time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint season_registration_order check (registration_closes_on >= registration_opens_on),
  constraint season_dates_order check (ends_on >= starts_on)
);

grant select on season to app_rw, worker_rw;

-- A role a person holds, in a scope. The role is a key until the roles are records (P0-02b). A scope is a
-- type and the column of that type: the organisation has none, a season has season_id. The columns for a
-- region and a team arrive with their tables.
create table role_assignment (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  role text not null check (role ~ '^[a-z][a-z0-9_]*$' and length(role) <= 60),
  scope_type text not null check (scope_type in ('org', 'season')),
  season_id uuid references season (id),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  granted_by uuid references person (id),
  delegated_from uuid references role_assignment (id),
  reason text check (length(reason) <= 500),
  revoked_at timestamptz,
  -- False while a staff role waits for the person's second factor (docs/plan/03-data-and-permissions.md §4).
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint role_assignment_scope check ((scope_type = 'season') = (season_id is not null)),
  constraint role_assignment_period check (ends_at is null or ends_at > starts_at)
);

create index role_assignment_person on role_assignment (person_id);

alter table role_assignment enable row level security;
alter table role_assignment force row level security;

create policy role_assignment_self on role_assignment
  for select to app_rw, worker_rw
  using (person_id = ctx_person());

grant select on role_assignment to app_rw, worker_rw;
