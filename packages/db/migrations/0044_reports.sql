-- docs/slices/P2-13.md: the statistics, the audit explorer, the system panels, the health email and the
-- weekly statistics email. A person's choice of the two emails; the daily totals of the visits; the probes of
-- uptime, certificates and backups; and the functions that give staff counts, never rows of a person, each
-- asking the context first.

-- ---------------------------------------------------------------------------------------------------------
-- A person's choice of the two reports (choice 8): no row is daily for the health email and none for the
-- statistics email, which is weekly or nothing.
-- ---------------------------------------------------------------------------------------------------------

create table report_pref (
  person_id uuid not null references person (id) on delete cascade,
  report text not null check (report in ('health', 'statistics')),
  cadence text not null check (cadence in ('off', 'daily', 'weekly')),
  updated_at timestamptz not null default now(),
  primary key (person_id, report),
  constraint report_pref_statistics_weekly check (report = 'health' or cadence <> 'daily')
);

alter table report_pref enable row level security;
alter table report_pref force row level security;

-- A person reads and changes their own choices, under whichever context of theirs the page runs.
create policy report_pref_self on report_pref
  for all to app_rw
  using (person_id = ctx_person())
  with check (person_id = ctx_person());

-- The jobs of the two reports run under `digest` (choice 5) and read every choice.
create policy report_pref_digest on report_pref
  for select to worker_rw
  using (ctx_system() = 'digest');

grant select, insert (person_id, report, cadence), update (cadence, updated_at) on report_pref to app_rw;
grant select on report_pref to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The daily totals of the analytics service (choice 4): a day in UTC, a country, how many visitors and how
-- many pages they saw. No visitor and no address. Written by the job that copies them, which a later slice
-- gives its settings; read through `visit_figures` alone.
-- ---------------------------------------------------------------------------------------------------------

create table visit_day (
  day date not null,
  -- ISO 3166-1 alpha-2; ZZ where the country is not known.
  country text not null check (country ~ '^[A-Z]{2}$'),
  visitors integer not null check (visitors >= 0),
  views integer not null check (views >= 0),
  primary key (day, country)
);

-- ---------------------------------------------------------------------------------------------------------
-- What the worker and the host saw (choice 7): whether a service answered and how fast, how many days a
-- certificate has left, how large a backup was. A target is a short name, never an address with a path.
-- ---------------------------------------------------------------------------------------------------------

create table system_probe (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('uptime', 'certificate', 'backup')),
  target text not null check (target ~ '^[a-z0-9][a-z0-9.:-]{0,99}$'),
  ok boolean not null,
  -- Milliseconds for uptime, whole days left for a certificate, bytes for a backup.
  value bigint check (value >= 0),
  observed_at timestamptz not null default now()
);

create index system_probe_latest on system_probe (kind, target, observed_at desc);

-- The probe job adds rows and removes those past 40 days; staff read them through `probe_figures`.
grant select, insert (kind, target, ok, value), delete on system_probe to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The record tables are read newest first, by person.
-- ---------------------------------------------------------------------------------------------------------

create index audit_event_occurred on audit_event (occurred_at desc, id desc);
create index audit_event_actor on audit_event (actor_person, occurred_at desc);
create index data_access_event_occurred on data_access_event (occurred_at desc, id desc);
create index data_access_event_actor on data_access_event (actor_person, occurred_at desc);


-- Until here the owner read only the messages of an application (0031, `email_outbox_application_state`),
-- and `application_mail_states` leaned on that policy for the kinds it answers. Below, the owner reads every
-- row where the context reaches the system's figures, so the function names the kinds itself; nothing else
-- of it changes.
create or replace function application_mail_states(application uuid)
returns table (event uuid, state text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, m.state
    from public.application_event e
    join public.email_outbox m on m.id = e.outbox_id and m.kind like 'application.%'
   where e.application_id = application_mail_states.application
     and public.application_opens(application_mail_states.application, 'applications.read')
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Statistics of applications (ADM-06): sent applications only, a draft being nobody's but its person's.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the context counts the applications of a season and a region: `statistics.people` where the actor
-- holds it, or the reports' job.
create function report_reach(season uuid, region uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_system() = 'digest', false)
      or public.application_in_reach('statistics.people', season, region)
$$;

-- The band of an age on the season's first day (choice 2).
create function age_band(born date, first_day date) returns text
language sql immutable
set search_path = pg_catalog, public
as $$
  select case
    when born is null or first_day is null or born > first_day then 'unknown'
    when extract(year from age(first_day, born)) < 16 then 'under_16'
    when extract(year from age(first_day, born)) < 18 then '16_17'
    when extract(year from age(first_day, born)) < 25 then '18_24'
    when extract(year from age(first_day, born)) < 35 then '25_34'
    when extract(year from age(first_day, born)) < 50 then '35_49'
    else '50_plus'
  end
$$;

-- The sent applications of one season, or of every season when none is named, that the context reaches,
-- counted by status, region (its key, empty for none), country (ZZ for none), age band and the Monday of
-- the week they were sent in UTC.
create function application_figures(season uuid)
returns table (dimension text, bucket text, total integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with sent as (
    select a.status,
           coalesce(r.key, '') as region,
           coalesce(a.country, 'ZZ') as country,
           public.age_band(public.day_of(a.core ->> 'birthDate'), s.starts_on) as age,
           to_char(date_trunc('week', a.submitted_at at time zone 'UTC'), 'YYYY-MM-DD') as week
      from public.application a
      join public.season s on s.id = a.season_id
      left join public.region r on r.id = a.region_id
     where a.submitted_at is not null
       and (application_figures.season is null or a.season_id = application_figures.season)
       and public.report_reach(a.season_id, a.region_id)
  )
  select 'status', sent.status, count(*)::integer from sent group by sent.status
  union all
  select 'region', sent.region, count(*)::integer from sent group by sent.region
  union all
  select 'country', sent.country, count(*)::integer from sent group by sent.country
  union all
  select 'age', sent.age, count(*)::integer from sent group by sent.age
  union all
  select 'week', sent.week, count(*)::integer from sent group by sent.week
$$;

-- Every season with a sent application the context reaches, with its applications by status (ADM-06, the
-- season comparison).
create function season_figures()
returns table (season uuid, name jsonb, state text, starts_on date, status text, total integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id, s.name, s.state, s.starts_on, a.status, count(*)::integer
    from public.application a
    join public.season s on s.id = a.season_id
   where a.submitted_at is not null
     and public.report_reach(a.season_id, a.region_id)
   group by s.id, s.name, s.state, s.starts_on, a.status
$$;

-- The applications sent in each week since a season's registration opened (choice 3), by season.
create function season_curve()
returns table (season uuid, week integer, total integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id,
         greatest(0, ((a.submitted_at at time zone 'UTC')::date
                      - coalesce(s.registration_opens_on, s.starts_on - 182,
                                 (a.submitted_at at time zone 'UTC')::date)) / 7)::integer,
         count(*)::integer
    from public.application a
    join public.season s on s.id = a.season_id
   where a.submitted_at is not null
     and public.report_reach(a.season_id, a.region_id)
   group by 1, 2
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Statistics of the public site: visits and the donate action.
-- ---------------------------------------------------------------------------------------------------------

create function visit_figures(first date, last date)
returns table (day date, country text, visitors integer, views integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select v.day, v.country, v.visitors, v.views
    from public.visit_day v
   where v.day between visit_figures.first and visit_figures.last
     and (public.ctx_has('statistics.visits') or coalesce(public.ctx_system() = 'digest', false))
$$;

create function donate_figures(first date, last date)
returns table (day date, country text, referrer text, total bigint)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select c.day, c.country, c.referrer, c.count
    from public.stat_counter c
   where c.kind = 'donate'
     and c.day between donate_figures.first and donate_figures.last
     and (public.ctx_has('statistics.visits') or coalesce(public.ctx_system() = 'digest', false))
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The system panels (SYS-01) and the health email (SYS-02): aggregates, no message and no form content.
-- ---------------------------------------------------------------------------------------------------------

create function system_reach() returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select public.ctx_has('system.manage') or coalesce(public.ctx_system() = 'digest', false)
$$;

-- The owner's functions below count the messages and the suppressed addresses, and only where the context
-- reaches the system's figures: in any other context the owner reads the outbox as before (the guardian's
-- messages and those of an application, 0030 and 0031), and no suppressed address.
create policy email_outbox_figures on email_outbox
  for select to migrator
  using (public.system_reach());
create policy email_suppression_figures on email_suppression
  for select to migrator
  using (public.system_reach());

-- The files of the store by kind and visibility.
create function storage_figures()
returns table (kind text, visibility text, files integer, bytes bigint)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.kind, m.visibility, count(*)::integer, coalesce(sum(m.byte_size), 0)::bigint
    from public.media_asset m
   where public.system_reach()
   group by m.kind, m.visibility
$$;

-- The people who uploaded the most, by the bytes of their files; a file whose uploader's record is gone has
-- no person. Names a person, so the page records the read; never under the job's context.
create function storage_people(most integer)
returns table (person uuid, given_name text, family_name text, files integer, bytes bigint)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.uploaded_by, p.given_name, p.family_name, count(*)::integer,
         coalesce(sum(m.byte_size), 0)::bigint
    from public.media_asset m
    left join public.person p on p.id = m.uploaded_by
   where public.ctx_has('system.manage')
   group by m.uploaded_by, p.given_name, p.family_name
   order by 5 desc, 1
   limit least(greatest(coalesce(storage_people.most, 10), 1), 100)
$$;

-- The messages of the outbox made since a moment, by day in UTC, the first word of their kind and state.
create function mail_figures(since timestamptz)
returns table (day date, family text, state text, total integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select (m.created_at at time zone 'UTC')::date, split_part(m.kind, '.', 1), m.state, count(*)::integer
    from public.email_outbox m
   where m.created_at >= mail_figures.since
     and public.system_reach()
   group by 1, 2, 3
$$;

-- The suppression list by reason and source, with how many were added since a moment.
create function suppression_figures(since timestamptz)
returns table (reason text, source text, total integer, recent integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.reason, s.source, count(*)::integer,
         (count(*) filter (where s.created_at >= suppression_figures.since))::integer
    from public.email_suppression s
   where public.system_reach()
   group by s.reason, s.source
$$;

-- The people linked to an account who hold a role now, by the country of their record (choice 6).
create function account_figures()
returns table (country text, accounts integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(p.country, 'ZZ'), count(*)::integer
    from public.person p
   where p.account_sub is not null
     and exists (
       select from public.role_assignment a
        where a.person_id = p.id and a.active and a.revoked_at is null and a.starts_at <= now()
          and (a.ends_at is null or a.ends_at > now())
     )
     and public.system_reach()
   group by 1
$$;

-- The probes since a moment by kind and target, with the latest of each.
create function probe_figures(since timestamptz)
returns table (kind text, target text, probes integer, ok integer, latest_ok boolean, latest_value bigint,
               latest_at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.kind, p.target, count(*)::integer, (count(*) filter (where p.ok))::integer,
         (array_agg(p.ok order by p.observed_at desc))[1],
         (array_agg(p.value order by p.observed_at desc))[1],
         max(p.observed_at)
    from public.system_probe p
   where (p.observed_at >= probe_figures.since or p.kind = 'backup')
     and public.system_reach()
   group by p.kind, p.target
$$;

-- The server's version and the migrations applied.
create function version_figures()
returns table (server text, migrations integer, latest text, applied_at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select current_setting('server_version'), (select count(*)::integer from public.schema_migration),
         m.name, m.applied_at
    from (select 1) as one
    left join lateral (
      select l.name, l.applied_at from public.schema_migration l order by l.name desc limit 1
    ) m on true
   where public.system_reach()
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The audit explorer (ADM-05, SYS-03): the two records, newest first, with the names of the people in them.
-- The page records each read of them.
-- ---------------------------------------------------------------------------------------------------------

-- The changes: by person, by the start of the action or the entity, between two moments, before an id.
create function audit_trail(
  by_person uuid, prefix text, since timestamptz, until timestamptz, before bigint, most integer
)
returns table (id bigint, occurred_at timestamptz, actor_person uuid, actor_system text, given_name text,
               family_name text, action text, entity text, entity_id text, fields text[])
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.occurred_at, e.actor_person, e.actor_system, p.given_name, p.family_name, e.action,
         e.entity, e.entity_id, e.fields
    from public.audit_event e
    left join public.person p on p.id = e.actor_person
   where public.ctx_has('audit.read')
     and (audit_trail.by_person is null or e.actor_person = audit_trail.by_person)
     and (audit_trail.prefix is null
          or left(e.action, length(audit_trail.prefix)) = audit_trail.prefix
          or e.entity = audit_trail.prefix)
     and (audit_trail.since is null or e.occurred_at >= audit_trail.since)
     and (audit_trail.until is null or e.occurred_at < audit_trail.until)
     and (audit_trail.before is null or e.id < audit_trail.before)
   order by e.id desc
   limit least(greatest(coalesce(audit_trail.most, 50), 1), 200)
$$;

-- The reads and exports: by person, kind, subject, between two moments, before an id.
create function access_trail(
  by_person uuid, of_kind text, of_subject text, since timestamptz, until timestamptz, before bigint,
  most integer
)
returns table (id bigint, occurred_at timestamptz, actor_person uuid, actor_system text, given_name text,
               family_name text, kind text, subject text, filter jsonb, row_count integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.occurred_at, e.actor_person, e.actor_system, p.given_name, p.family_name, e.kind,
         e.subject, e.filter, e.row_count
    from public.data_access_event e
    left join public.person p on p.id = e.actor_person
   where public.ctx_has('audit.read')
     and (access_trail.by_person is null or e.actor_person = access_trail.by_person)
     and (access_trail.of_kind is null or e.kind = access_trail.of_kind)
     and (access_trail.of_subject is null or e.subject = access_trail.of_subject)
     and (access_trail.since is null or e.occurred_at >= access_trail.since)
     and (access_trail.until is null or e.occurred_at < access_trail.until)
     and (access_trail.before is null or e.id < access_trail.before)
   order by e.id desc
   limit least(greatest(coalesce(access_trail.most, 50), 1), 200)
$$;

-- The people a filter may name: whoever holds or held a staff role, by name.
create function audit_actors()
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.given_name, p.family_name
    from public.person p
   where public.ctx_has('audit.read')
     and exists (
       select from public.role_assignment a
         join public.role r on r.key = a.role
        where a.person_id = p.id and r.staff
     )
   order by p.family_name, p.given_name, p.id
   limit 500
$$;

revoke execute on function
  report_reach(uuid, uuid),
  age_band(date, date),
  system_reach(),
  application_figures(uuid),
  season_figures(),
  season_curve(),
  visit_figures(date, date),
  donate_figures(date, date),
  storage_figures(),
  storage_people(integer),
  mail_figures(timestamptz),
  suppression_figures(timestamptz),
  account_figures(),
  probe_figures(timestamptz),
  version_figures(),
  audit_trail(uuid, text, timestamptz, timestamptz, bigint, integer),
  access_trail(uuid, text, text, timestamptz, timestamptz, bigint, integer),
  audit_actors()
  from public;
grant execute on function
  application_figures(uuid),
  season_figures(),
  season_curve(),
  visit_figures(date, date),
  donate_figures(date, date),
  storage_figures(),
  storage_people(integer),
  mail_figures(timestamptz),
  suppression_figures(timestamptz),
  account_figures(),
  probe_figures(timestamptz),
  version_figures(),
  audit_trail(uuid, text, timestamptz, timestamptz, bigint, integer),
  access_trail(uuid, text, text, timestamptz, timestamptz, bigint, integer),
  audit_actors()
  to app_rw;
-- What the two reports put in an email.
grant execute on function
  application_figures(uuid),
  visit_figures(date, date),
  donate_figures(date, date),
  storage_figures(),
  mail_figures(timestamptz),
  suppression_figures(timestamptz),
  probe_figures(timestamptz)
  to worker_rw;
