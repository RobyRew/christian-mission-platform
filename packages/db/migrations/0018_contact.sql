-- Contact messages and location proposals (docs/slices/P1-09.md): the routes a visitor chooses among, the
-- messages and proposals the public site stores through one function, the replies kept as a thread, and
-- the inbox's reading of them under `inbox.manage`.

-- ---------------------------------------------------------------------------------------------------------
-- The routes (decision 3). Class C1: a route names a person by id or a role, never a name.
-- ---------------------------------------------------------------------------------------------------------

create table contact_route (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label jsonb check (label is null or is_translation(label, 60)),
  addressed_person uuid references person (id),
  addressed_role text references role (key),
  listed boolean not null default true,
  position smallint not null check (position between 0 and 99),
  built_in boolean not null default false,
  version integer not null default 1 check (version >= 1),
  updated_by uuid references person (id),
  updated_at timestamptz not null default now(),
  constraint contact_route_addressee check (num_nonnulls(addressed_person, addressed_role) = 1),
  constraint contact_route_label check (label is not null or built_in),
  constraint contact_route_location check (key <> 'location' or not listed)
);

insert into contact_route (key, label, addressed_role, listed, position, built_in) values
  ('general', null, 'coordinator', true, 0, true),
  ('location', null, 'coordinator', false, 0, true);

-- A built-in route keeps its key and stays; no route changes its key.
create function contact_route_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The routes are not truncated'
      using errcode = '23514', constraint = 'contact_route_guard';
  end if;
  if tg_op = 'DELETE' then
    if old.built_in then
      raise exception 'A built-in route is not removed'
        using errcode = '23514', constraint = 'contact_route_guard';
    end if;
    return old;
  end if;
  if new.key is distinct from old.key or new.built_in is distinct from old.built_in then
    raise exception 'A route keeps its key and whether it is built in'
      using errcode = '23514', constraint = 'contact_route_guard';
  end if;
  return new;
end
$$;

create trigger contact_route_guard
  before update or delete on contact_route
  for each row execute function contact_route_guard();
create trigger contact_route_guard_truncate
  before truncate on contact_route
  for each statement execute function contact_route_guard();
alter table contact_route enable always trigger contact_route_guard;
alter table contact_route enable always trigger contact_route_guard_truncate;

grant select, delete on contact_route to app_rw;
grant insert (key, label, addressed_person, addressed_role, listed, position, updated_by)
  on contact_route to app_rw;
grant update (label, addressed_person, addressed_role, listed, position, version, updated_by, updated_at)
  on contact_route to app_rw;

-- What the public form offers: the key, the label and the order, never the addressee.
create view contact_route_public with (security_barrier) as
  select key, label, position from contact_route where listed;

grant select on contact_route_public to web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- The messages (decisions 2, 5, 12 and 16). Class C2: a visitor's name and address.
-- ---------------------------------------------------------------------------------------------------------

create table contact_message (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique,
  kind text not null check (kind in ('message', 'location')),
  route text not null references contact_route (key),
  addressed_person uuid references person (id),
  addressed_role text references role (key),
  locale text not null check (locale in ('en', 'ro', 'es')),
  name text not null check (
    char_length(name) between 1 and 80 and name !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  email text not null check (is_mail_address(email)),
  body text,
  status text not null default 'new' check (status in ('new', 'open', 'closed')),
  assignee uuid references person (id),
  spam_at timestamptz,
  spam_by uuid references person (id),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contact_message_addressee check (num_nonnulls(addressed_person, addressed_role) = 1),
  constraint contact_message_spam check (num_nonnulls(spam_at, spam_by) <> 1),
  constraint contact_message_body check (
    (kind = 'message' and char_length(body) between 10 and 4000
       and body !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]')
    or (kind = 'location' and body is null)
  ),
  -- The key a proposal names its message by, with the kind it must have (location_proposal).
  constraint contact_message_id_kind unique (id, kind)
);

create index contact_message_status on contact_message (status, created_at);
create index contact_message_person on contact_message (addressed_person);
create index contact_message_role on contact_message (addressed_role);

-- What a message keeps for good; how its status moves; every write raising its version. A message is
-- removed only by the retention job of P4-02.
create function contact_message_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The messages are not truncated'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_system() is distinct from 'retention' then
      raise exception 'A message is removed by the retention job alone'
        using errcode = '23514', constraint = 'contact_message_guard';
    end if;
    return old;
  end if;
  if row(new.id, new.submission_id, new.kind, new.route, new.addressed_person, new.addressed_role,
         new.locale, new.name, new.email, new.body, new.created_at)
     is distinct from
     row(old.id, old.submission_id, old.kind, old.route, old.addressed_person, old.addressed_role,
         old.locale, old.name, old.email, old.body, old.created_at) then
    raise exception 'What a visitor sent is kept as it was sent'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if new.status is distinct from old.status
     and not (
       (old.status = 'new' and new.status in ('open', 'closed'))
       or (old.status = 'open' and new.status = 'closed')
       or (old.status = 'closed' and new.status = 'open')
     ) then
    raise exception 'A message moves new to open or closed, open to closed, closed to open'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Every write of a message raises its version by one'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  return new;
end
$$;

create trigger contact_message_guard
  before update or delete on contact_message
  for each row execute function contact_message_guard();
create trigger contact_message_guard_truncate
  before truncate on contact_message
  for each statement execute function contact_message_guard();
alter table contact_message enable always trigger contact_message_guard;
alter table contact_message enable always trigger contact_message_guard_truncate;

grant select, update (status, assignee, spam_at, spam_by, version, updated_at) on contact_message to app_rw;

alter table contact_message enable row level security;
alter table contact_message force row level security;

-- The insert function's owner writes a new message and nothing else.
create policy contact_message_submit on contact_message
  for insert to migrator
  with check (status = 'new' and assignee is null and spam_at is null and spam_by is null);

-- Those who hold inbox.manage plainly read and change every message.
create policy contact_message_inbox on contact_message
  for select to app_rw
  using (ctx_has('inbox.manage'));
create policy contact_message_inbox_change on contact_message
  for update to app_rw
  using (ctx_has('inbox.manage'))
  with check (ctx_has('inbox.manage'));

-- Under the condition addressed_to_actor, the messages addressed to the person, or to a role the person
-- holds by an assignment that is active, begun, not ended and not revoked (decision 5).
create function contact_addressed_to_actor(person uuid, role text) returns boolean
language sql stable
as $$
  select person = public.ctx_person()
      or exists (
           select from public.role_assignment a
            where a.person_id = public.ctx_person()
              and a.role = contact_addressed_to_actor.role
              and a.active
              and a.revoked_at is null
              and a.starts_at <= now()
              and (a.ends_at is null or a.ends_at > now())
         )
$$;

revoke execute on function contact_addressed_to_actor(uuid, text) from public;
grant execute on function contact_addressed_to_actor(uuid, text) to app_rw;

create policy contact_message_addressed on contact_message
  for select to app_rw
  using (
    ctx_has('inbox.manage', array['addressed_to_actor'])
    and contact_addressed_to_actor(addressed_person, addressed_role)
  );
create policy contact_message_addressed_change on contact_message
  for update to app_rw
  using (
    ctx_has('inbox.manage', array['addressed_to_actor'])
    and contact_addressed_to_actor(addressed_person, addressed_role)
  )
  with check (
    ctx_has('inbox.manage', array['addressed_to_actor'])
    and contact_addressed_to_actor(addressed_person, addressed_role)
  );

-- ---------------------------------------------------------------------------------------------------------
-- The proposals (decision 7). Class C2. A proposal names its message with the kind `location`, so that a
-- key, not a trigger, holds that its message is a proposal: a trigger run by the insert function's owner
-- would not see the message under forced row security.
-- ---------------------------------------------------------------------------------------------------------

create table location_proposal (
  message_id uuid primary key,
  kind text not null default 'location' check (kind = 'location'),
  phone text check (phone is null or (char_length(phone) between 6 and 24 and phone ~ '^[0-9 +().-]+$')),
  country text not null check (country ~ '^[A-Z]{2}$'),
  region text check (
    region is null or (char_length(region) between 1 and 80 and region !~ '[\u0001-\u001F\u007F-\u009F]')
  ),
  place text not null check (
    char_length(place) between 1 and 120 and place !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  site text not null check (site in ('school', 'church', 'yard', 'other')),
  site_detail text check (
    site_detail is null
    or (char_length(site_detail) between 1 and 200 and site_detail !~ '[\u0001-\u001F\u007F-\u009F]')
  ),
  aim text not null check (
    char_length(aim) between 10 and 2000 and aim !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  reason text not null check (
    char_length(reason) between 10 and 2000 and reason !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  constraint location_proposal_message foreign key (message_id, kind)
    references contact_message (id, kind),
  constraint location_proposal_detail check (site <> 'other' or site_detail is not null)
);

-- A proposal is kept as it was sent.
create function location_proposal_guard() returns trigger
language plpgsql
as $$
begin
  raise exception 'A proposal is kept as it was sent'
    using errcode = '23514', constraint = 'location_proposal_guard';
end
$$;

create trigger location_proposal_guard
  before update or delete on location_proposal
  for each row execute function location_proposal_guard();
create trigger location_proposal_guard_truncate
  before truncate on location_proposal
  for each statement execute function location_proposal_guard();
alter table location_proposal enable always trigger location_proposal_guard;
alter table location_proposal enable always trigger location_proposal_guard_truncate;

grant select on location_proposal to app_rw;

alter table location_proposal enable row level security;
alter table location_proposal force row level security;

create policy location_proposal_submit on location_proposal
  for insert to migrator
  with check (true);
-- A proposal is read with its message, under the message's own policies.
create policy location_proposal_inbox on location_proposal
  for select to app_rw
  using (exists (select from contact_message m where m.id = message_id));

-- ---------------------------------------------------------------------------------------------------------
-- The replies (decision 17). Class C2. Written once, never changed or removed.
-- ---------------------------------------------------------------------------------------------------------

create table contact_reply (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references contact_message (id),
  author uuid not null references person (id),
  body text not null check (
    char_length(body) between 1 and 8000 and body !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- No key: the outbox's rows are emptied and later removed (P4-02).
  outbox_id uuid not null,
  created_at timestamptz not null default now()
);

create index contact_reply_message on contact_reply (message_id, created_at);

create function contact_reply_guard() returns trigger
language plpgsql
as $$
begin
  raise exception 'A reply is kept as it was sent'
    using errcode = '23514', constraint = 'contact_reply_guard';
end
$$;

create trigger contact_reply_guard
  before update or delete on contact_reply
  for each row execute function contact_reply_guard();
create trigger contact_reply_guard_truncate
  before truncate on contact_reply
  for each statement execute function contact_reply_guard();
alter table contact_reply enable always trigger contact_reply_guard;
alter table contact_reply enable always trigger contact_reply_guard_truncate;

grant select, insert (message_id, author, body, outbox_id) on contact_reply to app_rw;

alter table contact_reply enable row level security;
alter table contact_reply force row level security;

create policy contact_reply_inbox on contact_reply
  for select to app_rw
  using (exists (select from contact_message m where m.id = message_id));
create policy contact_reply_write on contact_reply
  for insert to app_rw
  with check (author = ctx_person() and exists (select from contact_message m where m.id = message_id));

-- ---------------------------------------------------------------------------------------------------------
-- The one function the public site writes with (decision 13).
-- ---------------------------------------------------------------------------------------------------------

create function submit_contact_message(
  submission uuid, kind text, route text, locale text, name text, email text, body text, location jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  target text;
  chosen record;
  -- The id is made here, not read back, and a submission seen before is told by its unique key: a
  -- `returning` or an `on conflict` would need the owner to read the message, and the owner reads no
  -- message (forced row security, and no policy of select for it).
  stored uuid := gen_random_uuid();
  broken text;
begin
  if kind is null or kind not in ('message', 'location') then
    raise exception 'The argument kind is not one the function takes' using errcode = '22023';
  end if;
  target := case when kind = 'location' then 'location' else route end;
  select r.key, r.addressed_person, r.addressed_role, r.listed
    into chosen
    from public.contact_route r
   where r.key = target;
  if not found then
    raise exception 'The argument route names no route' using errcode = '22023';
  end if;
  if kind = 'message' and not chosen.listed then
    raise exception 'The argument route names a route the form does not offer' using errcode = '22023';
  end if;
  if (kind = 'location') <> (location is not null) then
    raise exception 'The argument location goes with a proposal and only with one' using errcode = '22023';
  end if;

  begin
    insert into public.contact_message
      (id, submission_id, kind, route, addressed_person, addressed_role, locale, name, email, body)
    values
      (stored, submission, kind, target, chosen.addressed_person, chosen.addressed_role, locale, name,
       email, case when kind = 'message' then body end);
  exception when unique_violation then
    get stacked diagnostics broken = constraint_name;
    if broken = 'contact_message_submission_id_key' then
      return 'duplicate';
    end if;
    raise;
  end;

  if kind = 'location' then
    insert into public.location_proposal
      (message_id, phone, country, region, place, site, site_detail, aim, reason)
    values
      (stored, location ->> 'phone', location ->> 'country', location ->> 'region', location ->> 'place',
       location ->> 'site', location ->> 'site_detail', location ->> 'aim', location ->> 'reason');
  end if;
  return 'stored';
end
$$;

revoke execute on function submit_contact_message(uuid, text, text, text, text, text, text, jsonb) from public;
grant execute on function submit_contact_message(uuid, text, text, text, text, text, text, jsonb) to web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- Whom a route or an assignment may name (decision 4): the people with an active assignment of a role
-- that holds inbox.manage in any way. The owner reads `person` and `role_assignment` through its own
-- policies (0009, 0016).
-- ---------------------------------------------------------------------------------------------------------

create function contact_inbox_people()
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
   where public.ctx_has('inbox.manage', array['addressed_to_actor'])
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function contact_inbox_people() from public;
grant execute on function contact_inbox_people() to app_rw;
