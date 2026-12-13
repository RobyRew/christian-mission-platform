-- docs/slices/P2-14.md: the platform's side of the chat (CHT-11; docs/plan/06-chat.md §3.1, §3.7).
--
-- The chat is a service of its own, on its own origin, with a database of its own. What the platform keeps
-- here is what the sign-in hand-off and the provisioning need: the tickets of the hand-off, the state of
-- each season's roster as last sent, the unread totals the service returns for the badge, and the requests
-- to reset a person's chat access. No message content is in any of them.
--
-- The worker acts under the system context `chat-service`, and so does `app` when the chat service redeems a
-- ticket. Who is in a season's chat, who is under 18 and whether a guardian's chat consent stands are read
-- by the owner's functions below, each the one place of its rule.

-- ---------------------------------------------------------------------------------------------------------
-- The rules of who the chat serves (choices 5 and 7).
-- ---------------------------------------------------------------------------------------------------------

-- Whether a person is under 18 for the chat: by the birth date on the day it is asked (06 §3.7: re-checked
-- daily), else by the application's mark, which is the season's first day.
create function chat_minor(birth date, application_minor boolean) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select case
    when birth is not null then extract(year from age(current_date, birth)) < 18
    else coalesce(application_minor, false)
  end
$$;

-- Whether the chat serves a season: its assignments are published and it is not 12 months past its end
-- (CHT-09: read-only afterwards, which the service keeps without new rosters).
create function chat_serves(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select
      from public.season s
     where s.id = chat_serves.season
       and public.team_published(s.id)
       and (s.ends_on is null or s.ends_on + interval '12 months' >= current_date)
  )
$$;

-- The staff role that puts a person in a season's chat (CHT-02: its Coordinators, Directors and System
-- Admins), the one that weighs most in the leaders' conversation first; null for none.
create function chat_staff_role(person uuid, season uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.role
    from public.role_assignment r
   where r.person_id = chat_staff_role.person
     and r.role in ('director', 'coordinator', 'system_admin')
     and r.active
     and r.revoked_at is null
     and r.starts_at <= now()
     and (r.ends_at is null or r.ends_at > now())
     and (r.scope_type = 'org' or (r.scope_type = 'season' and r.season_id = chat_staff_role.season))
   order by case r.role when 'director' then 0 when 'coordinator' then 1 else 2 end
   limit 1
$$;

-- The people of a season's chat: its accepted applicants, its team members and its staff.
create function chat_season_people(season uuid) returns setof uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.person_id
    from public.application a
   where a.season_id = chat_season_people.season and a.status = 'accepted'
  union
  select m.person_id from public.team_member m where m.season_id = chat_season_people.season
  union
  select r.person_id
    from public.role_assignment r
   where public.chat_staff_role(r.person_id, chat_season_people.season) is not null
$$;

-- Whether the last answer of a guardian to the chat consent of an application is yes.
create function chat_guardian_consent(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce((
    select c.given
      from public.consent c
     where c.application_id = chat_guardian_consent.application and c.kind = 'guardian_chat'
     order by c.created_at desc, c.id desc
     limit 1
  ), false)
$$;

-- Whether a person is in the chat of a season the chat serves now.
create function chat_in_roster(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select
      from public.season s
     where public.chat_serves(s.id)
       and chat_in_roster.person in (select public.chat_season_people(s.id))
  )
$$;

revoke execute on function
  chat_minor(date, boolean),
  chat_serves(uuid),
  chat_staff_role(uuid, uuid),
  chat_season_people(uuid),
  chat_guardian_consent(uuid),
  chat_in_roster(uuid)
  from public;
grant execute on function chat_in_roster(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The tickets of the sign-in hand-off (06 §3.1; choices 1 and 2). Class C2: a ticket names its person.
-- ---------------------------------------------------------------------------------------------------------

create table chat_ticket (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id) on delete cascade,
  -- The SHA-256 of the ticket. The ticket itself is in the fragment of the frame's address and nowhere else.
  digest bytea not null unique check (octet_length(digest) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '60 seconds',
  used_at timestamptz,
  constraint chat_ticket_life check (expires_at = created_at + interval '60 seconds'),
  constraint chat_ticket_used check (used_at is null or used_at >= created_at)
);

create index chat_ticket_expires on chat_ticket (expires_at);

alter table chat_ticket enable row level security;
alter table chat_ticket force row level security;

-- A person adds their own, in their own context; the moments are the table's.
create policy chat_ticket_issue on chat_ticket
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null);

-- The chat service, through `app` under `chat-service`, reads a ticket and marks it used: once, within its
-- 60 seconds.
create policy chat_ticket_read on chat_ticket
  for select to app_rw
  using (ctx_system() = 'chat-service');

create policy chat_ticket_redeem on chat_ticket
  for update to app_rw
  using (ctx_system() = 'chat-service' and used_at is null and expires_at > now())
  with check (ctx_system() = 'chat-service' and used_at is not null);

grant insert (person_id, digest) on chat_ticket to app_rw;
grant select (id, person_id, digest, expires_at, used_at) on chat_ticket to app_rw;
grant update (used_at) on chat_ticket to app_rw;

-- The worker removes the tickets an hour past their end.
create policy chat_ticket_sweep on chat_ticket
  for select to worker_rw
  using (ctx_system() = 'chat-service');

create policy chat_ticket_remove on chat_ticket
  for delete to worker_rw
  using (ctx_system() = 'chat-service' and expires_at < now() - interval '1 hour');

grant select (id, expires_at), delete on chat_ticket to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The state of each season's roster as last sent (choice 4). Class C1: counts of a season, no person.
-- ---------------------------------------------------------------------------------------------------------

create table chat_roster_sync (
  season_id uuid primary key references season (id) on delete cascade,
  -- The digest of the roster the service last took; null until it took one.
  digest text check (digest ~ '^[0-9a-f]{64}$'),
  -- The counts of the roster last built: its people, its conversations, the groups that are closed (below
  -- three members with two adults), the people waiting for a guardian's consent, and those under 18.
  people integer not null default 0 check (people >= 0),
  conversations integer not null default 0 check (conversations >= 0),
  closed integer not null default 0 check (closed >= 0),
  gated integer not null default 0 check (gated >= 0),
  supervised integer not null default 0 check (supervised >= 0),
  tried_at timestamptz not null default now(),
  sent_at timestamptz,
  -- What the last try met when it failed; null after a try the service took.
  failure text check (failure in ('refused', 'unreachable', 'answer')),
  constraint chat_roster_sync_sent check ((digest is null) = (sent_at is null))
);

-- Class C1, so no row security (classes.ts): the worker reads and writes it, and `app` reads it only through
-- `chat_roster_states()` below, under `chat.reset_access`.
grant select, insert on chat_roster_sync to worker_rw;
grant update (digest, people, conversations, closed, gated, supervised, tried_at, sent_at, failure)
  on chat_roster_sync to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The unread totals the service returns (choice 9). Class C2: a person's count. A row only above 0.
-- ---------------------------------------------------------------------------------------------------------

create table chat_unread (
  person_id uuid primary key references person (id) on delete cascade,
  unread integer not null check (unread between 1 and 1000000),
  updated_at timestamptz not null default now()
);

alter table chat_unread enable row level security;
alter table chat_unread force row level security;

create policy chat_unread_self on chat_unread
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

grant select on chat_unread to app_rw;

create policy chat_unread_worker on chat_unread
  for all to worker_rw
  using (ctx_system() = 'chat-service')
  with check (ctx_system() = 'chat-service');

grant select, insert, delete on chat_unread to worker_rw;
grant update (unread, updated_at) on chat_unread to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The requests to reset a person's chat access (CHT-12; choice 8). Class C2: who asked about whom.
-- ---------------------------------------------------------------------------------------------------------

create table chat_reset_request (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  requested_by uuid not null default ctx_person() references person (id),
  requested_at timestamptz not null default now(),
  sent_at timestamptz,
  -- When the service says the reset takes effect, unless the person cancels it from its email.
  effective_at timestamptz,
  failure text check (failure in ('refused', 'unreachable', 'answer')),
  -- Tries that failed; at ten the request is given up (choice 8).
  tries smallint not null default 0 check (tries between 0 and 10),
  constraint chat_reset_request_sent check ((sent_at is null) = (effective_at is null)),
  constraint chat_reset_request_order check (sent_at is null or sent_at >= requested_at)
);

-- One request waiting per person.
create unique index chat_reset_request_waiting on chat_reset_request (person_id)
  where sent_at is null and tries < 10;
create index chat_reset_request_recent on chat_reset_request (requested_at desc);

alter table chat_reset_request enable row level security;
alter table chat_reset_request force row level security;

create policy chat_reset_request_staff on chat_reset_request
  for select to app_rw
  using (ctx_has('chat.reset_access'));

create policy chat_reset_request_ask on chat_reset_request
  for insert to app_rw
  with check (
    ctx_has('chat.reset_access')
    and requested_by = ctx_person()
    and requested_at = now()
    and public.chat_in_roster(person_id)
  );

grant select on chat_reset_request to app_rw;
grant insert (person_id) on chat_reset_request to app_rw;

create policy chat_reset_request_worker on chat_reset_request
  for all to worker_rw
  using (ctx_system() = 'chat-service')
  with check (ctx_system() = 'chat-service');

grant select on chat_reset_request to worker_rw;
grant update (sent_at, effective_at, failure, tries) on chat_reset_request to worker_rw;

-- The owner's function below reads the requests with their names.
create policy chat_reset_request_owner on chat_reset_request
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- What each reader reads through the owner (choices 5 to 7).
-- ---------------------------------------------------------------------------------------------------------

-- The seasons the chat serves, with the day their chat turns read-only.
create function chat_seasons()
returns table (season uuid, slug text, name jsonb, writable_until date)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id, s.slug, s.name, (s.ends_on + interval '12 months')::date
    from public.season s
   where public.chat_serves(s.id)
     and (public.ctx_system() = 'chat-service' or public.ctx_has('chat.reset_access'))
   order by s.starts_on nulls last, s.id
$$;

-- The seasons the chat serves with what was last sent of each, for whoever resets chat access: the panel's
-- page of the chat.
create function chat_roster_states()
returns table (
  season uuid,
  slug text,
  name jsonb,
  writable_until date,
  people integer,
  conversations integer,
  closed integer,
  gated integer,
  supervised integer,
  tried_at timestamptz,
  sent_at timestamptz,
  failure text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.season, s.slug, s.name, s.writable_until, y.people, y.conversations, y.closed, y.gated,
         y.supervised, y.tried_at, y.sent_at, y.failure
    from public.chat_seasons() s
    left join public.chat_roster_sync y on y.season_id = s.season
   where public.ctx_has('chat.reset_access')
$$;

-- The roster of a season the chat serves, one row per person, under `chat-service` only: their name and
-- language, whether they are under 18, the guardian's chat consent of their application, their team and
-- function, and the staff role that puts them in the chat.
create function chat_roster(season uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  locale text,
  minor boolean,
  guardian_chat boolean,
  team uuid,
  team_name text,
  function text,
  staff text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.given_name, p.family_name, p.locale,
         public.chat_minor(p.birth_date, a.minor),
         a.id is not null and public.chat_guardian_consent(a.id),
         m.team_id, t.name, m.function,
         public.chat_staff_role(p.id, chat_roster.season)
    from (select public.chat_season_people(chat_roster.season) as id) x
    join public.person p on p.id = x.id
    left join public.application a on a.person_id = p.id and a.season_id = chat_roster.season
    left join public.team_member m on m.person_id = p.id and m.season_id = chat_roster.season
    left join public.team t on t.id = m.team_id
   where public.ctx_system() = 'chat-service'
     and public.chat_serves(chat_roster.season)
   order by p.family_name, p.given_name, p.id
$$;

-- The context's person's accepted applications to seasons the chat serves, in their own context: whether
-- they are under 18 and whether the guardian's chat consent stands, for the Chat tab to say (A-24).
create function chat_own_gates()
returns table (season uuid, slug text, name jsonb, minor boolean, guardian_chat boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select s.id, s.slug, s.name, public.chat_minor(p.birth_date, a.minor),
         public.chat_guardian_consent(a.id)
    from public.application a
    join public.season s on s.id = a.season_id
    join public.person p on p.id = a.person_id
   where a.person_id = public.ctx_person()
     and public.ctx_purpose() is null
     and a.status = 'accepted'
     and public.chat_serves(s.id)
   order by s.starts_on nulls last, s.id
$$;

-- The people the chat serves whose name holds `query`, at most 20, for whoever resets chat access.
create function chat_people(query text)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.given_name, p.family_name
    from public.person p
   where public.ctx_has('chat.reset_access')
     and char_length(btrim(chat_people.query)) between 2 and 100
     and strpos(public.fold_text(p.given_name || ' ' || p.family_name),
                public.fold_text(chat_people.query)) > 0
     and public.chat_in_roster(p.id)
   order by p.family_name, p.given_name, p.id
   limit 20
$$;

-- The newest 50 reset requests with the names of the person and of who asked, for whoever resets chat access.
create function chat_resets()
returns table (
  id uuid,
  person uuid,
  given_name text,
  family_name text,
  by_given_name text,
  by_family_name text,
  requested_at timestamptz,
  sent_at timestamptz,
  effective_at timestamptz,
  failure text,
  tries smallint
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.id, r.person_id, p.given_name, p.family_name, b.given_name, b.family_name, r.requested_at,
         r.sent_at, r.effective_at, r.failure, r.tries
    from public.chat_reset_request r
    join public.person p on p.id = r.person_id
    join public.person b on b.id = r.requested_by
   where public.ctx_has('chat.reset_access')
   order by r.requested_at desc, r.id
   limit 50
$$;

revoke execute on function
  chat_seasons(),
  chat_roster_states(),
  chat_roster(uuid),
  chat_own_gates(),
  chat_people(text),
  chat_resets()
  from public;
grant execute on function chat_seasons() to app_rw, worker_rw;
grant execute on function chat_roster(uuid) to worker_rw;
grant execute on function chat_roster_states(), chat_own_gates(), chat_people(text), chat_resets()
  to app_rw;
