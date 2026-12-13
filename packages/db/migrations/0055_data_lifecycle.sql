-- docs/slices/P4-02.md: the data lifecycle (ADM-04; 04 §4.6 and §4.7; A-25, D-20).
--
-- What the database holds here, whoever wrote the statements: the periods of the retention job are settings
-- bounded above by the plan's values and changed only under `seasons.delete_data` for the organisation; an
-- export of one person's data is made and read under `exports.people` for the organisation, never of one's
-- own data, and read by its person when it answers their request; an erasure of one person is decided under
-- `seasons.delete_data` for the organisation, never of oneself, and carried out under the system context
-- `retention` alone, which every guard since 0018 already names as the one that removes a record. The
-- owner's functions read and remove a person's rows through policies of the owner that hold only in those
-- contexts.

-- ---------------------------------------------------------------------------------------------------------
-- The contexts of the lifecycle.
-- ---------------------------------------------------------------------------------------------------------

-- Staff who export people's data for the organisation.
create function lifecycle_exports() returns boolean
language sql stable
as $$ select public.ctx_for('exports.people') and public.ctx_has('exports.people') $$;

-- Staff who delete personal data for the organisation (03 §5 row 27: Director and System Admin).
create function lifecycle_deletes() returns boolean
language sql stable
as $$ select public.ctx_for('seasons.delete_data') and public.ctx_has('seasons.delete_data') $$;

-- Where the owner's functions of this file read a person's rows: the two staff contexts and the job.
create function lifecycle_reads() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.lifecycle_exports() or public.lifecycle_deletes()
      or coalesce(public.ctx_system() = 'retention', false)
$$;

-- Where they remove rows: the job alone.
create function lifecycle_removes() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select coalesce(public.ctx_system() = 'retention', false) $$;

grant execute on function lifecycle_exports(), lifecycle_deletes() to app_rw;
-- The owner's policies below name the two functions above, and a policy's function is run by whoever
-- reads, also through a view of the owner's (the public site's testimonials): every service may ask them.
-- They read the context and nothing else, as the owner, so that a service which may not run the context's
-- own functions still gets its answer.
grant execute on function lifecycle_reads(), lifecycle_removes() to app_rw, worker_rw, web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- The periods (choice 7). Class C1: rules and numbers, no person. Each is bounded above by the plan's value
-- (A-25, 04 §4.7) and below by one day; who changed one is in the audit trail.
-- ---------------------------------------------------------------------------------------------------------

create table retention_period (
  rule text primary key check (rule in ('unsent_draft', 'sensitive_not_taken', 'export_file')),
  days integer not null,
  updated_at timestamptz not null default now(),
  constraint retention_period_bounds check (
    days >= 1
    and days <= case rule when 'export_file' then 7 else 90 end
  )
);

insert into retention_period (rule, days) values
  ('unsent_draft', 90),
  ('sensitive_not_taken', 90),
  ('export_file', 7);

grant select on retention_period to app_rw, worker_rw;

-- Changes one period, under `seasons.delete_data` for the organisation; anything else changes nothing. A
-- value out of the bounds is refused by the table's check.
create function retention_period_set(of_rule text, to_days integer)
returns table (rule text, days integer, updated_at timestamptz)
language sql
security definer
set search_path = pg_catalog, public
as $$
  update public.retention_period p
     set days = to_days, updated_at = now()
   where p.rule = of_rule
     and public.lifecycle_deletes()
  returning p.rule, p.days, p.updated_at
$$;

revoke execute on function retention_period_set(text, integer) from public;
grant execute on function retention_period_set(text, integer) to app_rw;

-- What each run removed, by rule. Class C1: counts, no person.
create table retention_run (
  id bigint generated always as identity primary key,
  rule text not null check (
    rule in ('unsent_draft', 'sensitive_not_taken', 'sensitive_participant', 'export_file', 'erasure')
  ),
  removed integer not null check (removed >= 0),
  ran_at timestamptz not null default now()
);

create index retention_run_recent on retention_run (ran_at desc, id desc);
-- One count of a rule an instant: a run writes each of its rules once.
create unique index retention_run_once on retention_run (rule, ran_at);

grant select on retention_run to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The export of one person's data (choice 6). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table data_export (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  -- The person's request it answers, if any: then the person downloads it too.
  request_id uuid references data_request (id),
  made_by uuid not null default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- The ZIP: 22 bytes is an empty one; 50 MB is the most a file of this table holds.
  file bytea not null check (octet_length(file) between 22 and 52428800),
  entries integer not null check (entries between 1 and 100000),
  constraint data_export_not_own check (made_by <> person_id)
);

create index data_export_person on data_export (person_id, created_at desc);
create index data_export_expires on data_export (expires_at);

alter table data_export enable row level security;
alter table data_export force row level security;

-- Who made it and until when are the database's; a request it answers is the person's request to export;
-- nothing of an export changes; the retention job alone removes one.
create function data_export_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The exports are not truncated'
      using errcode = '23514', constraint = 'data_export_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_system() is distinct from 'retention' then
      raise exception 'An export is removed by the retention job alone'
        using errcode = '23514', constraint = 'data_export_guard';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'An export is kept as it was made'
      using errcode = '23514', constraint = 'data_export_guard';
  end if;
  -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
  if not public.ctx_live() then
    return new;
  end if;
  new.made_by := public.ctx_person();
  new.created_at := now();
  new.expires_at := now() + make_interval(
    days => (select p.days from public.retention_period p where p.rule = 'export_file')
  );
  if new.request_id is not null and not exists (
    select from public.data_request r
     where r.id = new.request_id and r.person_id = new.person_id and r.kind = 'export'
  ) then
    raise exception 'An export answers a request of its own person to export'
      using errcode = '23514', constraint = 'data_export_request';
  end if;
  return new;
end
$$;

create trigger data_export_guard
  before insert or update or delete on data_export
  for each row execute function data_export_guard();
create trigger data_export_guard_truncate
  before truncate on data_export
  for each statement execute function data_export_guard();
alter table data_export enable always trigger data_export_guard;
alter table data_export enable always trigger data_export_guard_truncate;

-- Staff, in a context made for `exports.people` held for the organisation: make and read an export of
-- someone else's data.
create policy data_export_staff_read on data_export
  for select to app_rw
  using (lifecycle_exports() and person_id <> ctx_person());

create policy data_export_staff_make on data_export
  for insert to app_rw
  with check (lifecycle_exports() and person_id <> ctx_person() and made_by = ctx_person());

-- The person, in their own context, reads an export that answers their request, while it is kept.
create policy data_export_own_read on data_export
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null and request_id is not null);

grant select (id, person_id, request_id, made_by, created_at, expires_at, file, entries)
  on data_export to app_rw;
grant insert (person_id, request_id, file, entries) on data_export to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The erasure of one person (choices 1 to 4). Class C2: who was erased and who decided it.
-- ---------------------------------------------------------------------------------------------------------

create table erasure (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  -- The person's request it answers, if any.
  request_id uuid references data_request (id),
  decided_by uuid not null default ctx_person() references person (id),
  decided_at timestamptz not null default now(),
  state text not null default 'scheduled' check (state in ('scheduled', 'done')),
  done_at timestamptz,
  -- How many rows went, by table: names and numbers.
  removed jsonb not null default '{}' check (
    jsonb_typeof(removed) = 'object' and octet_length(removed::text) <= 4000
  ),
  constraint erasure_done check ((state = 'done') = (done_at is not null)),
  constraint erasure_not_own check (decided_by <> person_id)
);

-- A person is erased once.
create unique index erasure_one on erasure (person_id);
create index erasure_listed on erasure (decided_at desc, id);

alter table erasure enable row level security;
alter table erasure force row level security;

-- Decided in a context of its decider, scheduled; carried out by the retention job alone, once; never
-- removed.
create function erasure_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'An erasure is kept'
      using errcode = '23514', constraint = 'erasure_guard';
  end if;
  if tg_op = 'INSERT' then
    -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
    if not public.ctx_live() then
      return new;
    end if;
    new.decided_by := public.ctx_person();
    new.decided_at := now();
    if new.state <> 'scheduled' or new.done_at is not null or new.removed <> '{}'::jsonb then
      raise exception 'An erasure is decided before it is carried out'
        using errcode = '23514', constraint = 'erasure_guard';
    end if;
    if new.request_id is not null and not exists (
      select from public.data_request r
       where r.id = new.request_id and r.person_id = new.person_id and r.kind = 'erasure'
    ) then
      raise exception 'An erasure answers a request of its own person to erase'
        using errcode = '23514', constraint = 'erasure_request';
    end if;
    return new;
  end if;
  if public.ctx_system() is distinct from 'retention'
     or old.state <> 'scheduled'
     or new.state <> 'done'
     or row(new.id, new.person_id, new.request_id, new.decided_by, new.decided_at)
        is distinct from row(old.id, old.person_id, old.request_id, old.decided_by, old.decided_at) then
    raise exception 'An erasure is carried out once, by the retention job'
      using errcode = '23514', constraint = 'erasure_guard';
  end if;
  return new;
end
$$;

create trigger erasure_guard
  before insert or update or delete on erasure
  for each row execute function erasure_guard();
create trigger erasure_guard_truncate
  before truncate on erasure
  for each statement execute function erasure_guard();
alter table erasure enable always trigger erasure_guard;
alter table erasure enable always trigger erasure_guard_truncate;

create policy erasure_decide on erasure
  for insert to app_rw
  with check (lifecycle_deletes() and person_id <> ctx_person() and decided_by = ctx_person());

-- Read by those who decide, and by staff who handle the requests (the state of an erasure that answers one).
create policy erasure_staff_read on erasure
  for select to app_rw
  using (lifecycle_deletes() or lifecycle_exports());

grant select (id, person_id, request_id, decided_by, decided_at, state, done_at, removed) on erasure to app_rw;
grant insert (person_id, request_id) on erasure to app_rw;

-- Those who decide an erasure read the requests about people's data, to answer one.
create policy data_request_deleter_read on data_request
  for select to app_rw
  using (lifecycle_deletes());

-- The names of people, for the staff of the lifecycle: the person of a request, an export or an erasure,
-- and whoever decided or made one, and a person whose page leads to an erasure.
-- Not every person: one of the directory (0032), or one a request, an export or an erasure names. A person
-- with only a draft or only an account stays closed to these contexts, as to every other of the organisation.
create function lifecycle_person_shown(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.person_in_directory(lifecycle_person_shown.person)
      or exists (select from public.data_request r where r.person_id = lifecycle_person_shown.person)
      or exists (select from public.data_export x where x.person_id = lifecycle_person_shown.person)
      or exists (select from public.erasure x where x.person_id = lifecycle_person_shown.person)
$$;

revoke execute on function lifecycle_person_shown(uuid) from public;
grant execute on function lifecycle_person_shown(uuid) to app_rw;

create policy person_lifecycle_reader on person
  for select to app_rw
  using ((lifecycle_exports() or lifecycle_deletes()) and lifecycle_person_shown(id));

-- ---------------------------------------------------------------------------------------------------------
-- The owner reads a person's rows in the three contexts, and removes them under `retention`.
-- ---------------------------------------------------------------------------------------------------------

do $$
declare
  name text;
begin
  foreach name in array array[
    'person', 'person_contact', 'application', 'consent', 'application_event', 'dependent', 'document',
    'application_medical', 'application_pastor', 'application_guardian', 'application_sensitive_answer',
    'guardian_consent_request', 'application_note', 'c3_access_reason', 'travel_details', 'contribution',
    'team_member', 'participation', 'checklist_state', 'rules_ack', 'survey_assignment', 'survey_response',
    'task_assignee', 'testimonial', 'notification', 'notification_pref', 'notification_season_pref',
    'notification_state', 'push_subscription', 'calendar_feed_token', 'chat_ticket', 'chat_unread',
    'chat_reset_request', 'newsletter_subscription', 'campaign_recipient', 'mail_unsubscribe',
    'contact_message', 'contact_reply', 'location_proposal', 'role_assignment', 'data_request',
    'data_export', 'erasure', 'report_pref', 'saved_view', 'season_region_contact', 'email_outbox'
  ] loop
    execute format(
      'create policy %I on %I for select to migrator using (public.lifecycle_reads())',
      name || '_lifecycle_read', name
    );
  end loop;
  foreach name in array array[
    'person_contact', 'application', 'consent', 'application_event', 'dependent', 'document',
    'application_medical', 'application_pastor', 'application_guardian', 'application_sensitive_answer',
    'guardian_consent_request', 'application_note', 'c3_access_reason', 'travel_details', 'contribution',
    'team_member', 'participation', 'checklist_state', 'rules_ack', 'survey_assignment', 'survey_response',
    'task_assignee', 'testimonial', 'notification', 'notification_pref', 'notification_season_pref',
    'notification_state', 'push_subscription', 'calendar_feed_token', 'chat_ticket', 'chat_unread',
    'chat_reset_request', 'newsletter_subscription', 'campaign_recipient', 'mail_unsubscribe',
    'contact_message', 'contact_reply', 'location_proposal', 'data_export', 'report_pref', 'saved_view',
    'season_region_contact', 'email_outbox'
  ] loop
    execute format(
      'create policy %I on %I for delete to migrator using (public.lifecycle_removes())',
      name || '_lifecycle_remove', name
    );
  end loop;
end
$$;

-- The person's row stays as a pseudonym (choice 2), and the erasure is marked done. Their roles stay as they
-- were (ADM-01 "full history"): with the account's link gone, none of them opens anything.
create policy person_lifecycle_erase on person
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

-- Four guards refused every removal, the job's too: a survey's response, a published testimonial, a reply to
-- a contact message and a location proposal (0049, 0040, 0018: "removed only by the retention job of
-- P4-02"). Their removal is split off into a trigger of its own that the job alone passes; what they hold
-- of an insert or an update is as it was.
drop trigger survey_response_guard on survey_response;
create trigger survey_response_guard
  before insert or update on survey_response
  for each row execute function survey_response_guard();
create trigger survey_response_guard_remove
  before delete on survey_response
  for each row when (public.ctx_system() is distinct from 'retention')
  execute function survey_response_guard();
alter table survey_response enable always trigger survey_response_guard;
alter table survey_response enable always trigger survey_response_guard_remove;

drop trigger testimonial_guard on testimonial;
create trigger testimonial_guard
  before insert or update on testimonial
  for each row execute function testimonial_guard();
create trigger testimonial_guard_remove
  before delete on testimonial
  for each row when (public.ctx_system() is distinct from 'retention')
  execute function testimonial_guard();
alter table testimonial enable always trigger testimonial_guard;
alter table testimonial enable always trigger testimonial_guard_remove;

drop trigger contact_reply_guard on contact_reply;
create trigger contact_reply_guard
  before update on contact_reply
  for each row execute function contact_reply_guard();
create trigger contact_reply_guard_remove
  before delete on contact_reply
  for each row when (public.ctx_system() is distinct from 'retention')
  execute function contact_reply_guard();
alter table contact_reply enable always trigger contact_reply_guard;
alter table contact_reply enable always trigger contact_reply_guard_remove;

drop trigger location_proposal_guard on location_proposal;
create trigger location_proposal_guard
  before update on location_proposal
  for each row execute function location_proposal_guard();
create trigger location_proposal_guard_remove
  before delete on location_proposal
  for each row when (public.ctx_system() is distinct from 'retention')
  execute function location_proposal_guard();
alter table location_proposal enable always trigger location_proposal_guard;
alter table location_proposal enable always trigger location_proposal_guard_remove;

create policy erasure_lifecycle_done on erasure
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

-- ---------------------------------------------------------------------------------------------------------
-- What the platform holds of one person: one place for the export, the counts and the erasure. Each row is
-- named by its table; a sealed value is named and never given (choice 5), and a token's digest is left out.
-- Not granted to anyone: the owner's functions below ask the context first.
-- ---------------------------------------------------------------------------------------------------------

create function lifecycle_rows(subject uuid)
returns table (entity text, item jsonb)
language sql stable
set search_path = pg_catalog, public
as $$
  with own_application as (
    select a.id from public.application a where a.person_id = subject
  ),
  own_address as (
    select lower(c.email) as email from public.person_contact c
     where c.person_id = subject and c.email is not null
  ),
  own_message as (
    select m.id from public.contact_message m where lower(m.email) in (select email from own_address)
  )
  select 'person', to_jsonb(p) - 'account_sub' from public.person p where p.id = subject
  union all
  select 'person_contact', to_jsonb(c) from public.person_contact c where c.person_id = subject
  union all
  select 'application', to_jsonb(a) - 'idempotency_key' from public.application a where a.person_id = subject
  union all
  select 'consent', to_jsonb(c) from public.consent c
   where c.person_id = subject or c.application_id in (select id from own_application)
  union all
  select 'application_event', to_jsonb(e) from public.application_event e
   where e.application_id in (select id from own_application)
  union all
  select 'dependent', to_jsonb(d) from public.dependent d where d.application_id in (select id from own_application)
  union all
  select 'document', to_jsonb(d) from public.document d where d.application_id in (select id from own_application)
  union all
  select 'application_medical', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_medical m where m.application_id in (select id from own_application)
  union all
  select 'application_pastor', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_pastor m where m.application_id in (select id from own_application)
  union all
  select 'application_guardian', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_guardian m where m.application_id in (select id from own_application)
  union all
  select 'application_sensitive_answer', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_sensitive_answer m where m.application_id in (select id from own_application)
  union all
  select 'application_note', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_note m where m.application_id in (select id from own_application)
  union all
  select 'guardian_consent_request', to_jsonb(g) - 'token_hash'
    from public.guardian_consent_request g where g.application_id in (select id from own_application)
  union all
  select 'c3_access_reason', to_jsonb(r) - 'person_id'
    from public.c3_access_reason r where r.application_id in (select id from own_application)
  union all
  select 'travel_details', to_jsonb(t) from public.travel_details t where t.person_id = subject
  union all
  select 'contribution', to_jsonb(c) from public.contribution c
   where c.application_id in (select id from own_application)
  union all
  select 'team_member', to_jsonb(m) from public.team_member m where m.person_id = subject
  union all
  select 'participation', to_jsonb(p) from public.participation p where p.person_id = subject
  union all
  select 'checklist_state', to_jsonb(c) from public.checklist_state c where c.person_id = subject
  union all
  select 'rules_ack', to_jsonb(r) from public.rules_ack r where r.person_id = subject
  union all
  select 'survey_assignment', to_jsonb(s) from public.survey_assignment s where s.person_id = subject
  union all
  select 'survey_response', to_jsonb(s) from public.survey_response s where s.person_id = subject
  union all
  select 'task_assignee', to_jsonb(t) from public.task_assignee t where t.person_id = subject
  union all
  select 'testimonial', to_jsonb(t) from public.testimonial t where t.author_id = subject
  union all
  select 'notification', to_jsonb(n) from public.notification n where n.person_id = subject
  union all
  select 'notification_pref', to_jsonb(n) from public.notification_pref n where n.person_id = subject
  union all
  select 'notification_season_pref', to_jsonb(n) from public.notification_season_pref n
   where n.person_id = subject
  union all
  select 'notification_state', to_jsonb(n) from public.notification_state n where n.person_id = subject
  union all
  select 'push_subscription', to_jsonb(s) - 'p256dh' - 'auth' from public.push_subscription s
   where s.person_id = subject
  union all
  select 'calendar_feed_token', to_jsonb(c) - 'token_hash' from public.calendar_feed_token c
   where c.person_id = subject
  union all
  select 'chat_ticket', to_jsonb(c) - 'digest' from public.chat_ticket c where c.person_id = subject
  union all
  select 'chat_unread', to_jsonb(c) from public.chat_unread c where c.person_id = subject
  union all
  select 'chat_reset_request', to_jsonb(c) from public.chat_reset_request c where c.person_id = subject
  union all
  select 'newsletter_subscription', to_jsonb(n) - 'confirm_hash' from public.newsletter_subscription n
   where n.person_id = subject or lower(n.email) in (select email from own_address)
  union all
  select 'campaign_recipient', to_jsonb(c) from public.campaign_recipient c
   where c.person_id = subject or lower(c.email) in (select email from own_address)
  union all
  select 'mail_unsubscribe', to_jsonb(m) - 'token_hash' from public.mail_unsubscribe m
   where m.person_id = subject
  union all
  select 'contact_message', to_jsonb(m) from public.contact_message m where m.id in (select id from own_message)
  union all
  select 'contact_reply', to_jsonb(r) from public.contact_reply r where r.message_id in (select id from own_message)
  union all
  select 'location_proposal', to_jsonb(l) from public.location_proposal l
   where l.message_id in (select id from own_message)
  union all
  select 'email_outbox', jsonb_build_object(
           'id', o.id, 'kind', o.kind, 'state', o.state, 'recipient', o.recipient, 'locale', o.locale,
           'subject', o.subject, 'body_text', o.body_text, 'created_at', o.created_at, 'sent_at', o.sent_at)
    from public.email_outbox o where lower(o.recipient) in (select email from own_address)
  union all
  select 'role_assignment', to_jsonb(r) from public.role_assignment r where r.person_id = subject
  union all
  select 'season_region_contact', to_jsonb(s) from public.season_region_contact s where s.person_id = subject
  union all
  select 'report_pref', to_jsonb(r) from public.report_pref r where r.person_id = subject
  union all
  select 'saved_view', to_jsonb(s) from public.saved_view s where s.owner_id = subject
  union all
  select 'data_request', to_jsonb(r) from public.data_request r where r.person_id = subject
  union all
  select 'data_export', to_jsonb(e) - 'file' from public.data_export e where e.person_id = subject
  union all
  select 'erasure', to_jsonb(e) from public.erasure e where e.person_id = subject
$$;

revoke execute on function lifecycle_rows(uuid) from public;

-- The files a person gave: the documents of their applications and the photo of their testimonials. The
-- private store keys each by its asset's id.
create function lifecycle_files(subject uuid)
returns table (asset uuid, name text, content_type text, byte_size bigint)
language sql stable
set search_path = pg_catalog, public
as $$
  select m.id, coalesce(d.name, m.name), m.content_type, m.byte_size
    from public.document d
    join public.application a on a.id = d.application_id
    join public.media_asset m on m.id = d.asset_id
   where a.person_id = subject
  union
  select m.id, m.name, m.content_type, m.byte_size
    from public.testimonial t
    join public.media_asset m on m.id = t.photo_asset_id
   where t.author_id = subject
$$;

revoke execute on function lifecycle_files(uuid) from public;

-- What stays of a person after an erasure (choice 3): their row as a pseudonym, their roles' history, their
-- requests and the erasure itself.
create function lifecycle_kept(entity text) returns boolean
language sql immutable
as $$ select entity in ('person', 'role_assignment', 'data_request', 'erasure') $$;

-- The group a page names a table by (docs/slices/P4-02.md, part 2); a table of a later slice falls in
-- `portal` until it is named here.
create function lifecycle_group(entity text) returns text
language sql immutable
as $$
  select case
    when entity = 'person' then 'person'
    when entity = 'person_contact' then 'contact'
    when entity in ('application', 'consent', 'application_event', 'dependent', 'document',
                    'guardian_consent_request', 'travel_details', 'contribution') then 'applications'
    when entity in ('application_medical', 'application_pastor', 'application_guardian',
                    'application_sensitive_answer', 'application_note', 'c3_access_reason') then 'sensitive'
    when entity in ('team_member', 'participation', 'task_assignee', 'season_region_contact') then 'teams'
    when entity in ('survey_assignment', 'survey_response') then 'surveys'
    when entity in ('notification', 'notification_pref', 'notification_season_pref', 'notification_state',
                    'push_subscription', 'calendar_feed_token', 'report_pref', 'saved_view') then 'notices'
    when entity in ('chat_ticket', 'chat_unread', 'chat_reset_request') then 'chat'
    when entity in ('newsletter_subscription', 'campaign_recipient', 'mail_unsubscribe', 'email_outbox')
      then 'mail'
    when entity in ('contact_message', 'contact_reply', 'location_proposal') then 'messages'
    when entity = 'data_export' then 'exports'
    when entity = 'role_assignment' then 'roles'
    when entity in ('data_request', 'erasure') then 'requests'
    else 'portal'
  end
$$;

-- How many rows of each table hold the person, the group the table falls in, and whether an erasure keeps
-- them: to staff who export or delete for the organisation, never of their own data.
create function lifecycle_holdings(subject uuid)
returns table (entity text, holding text, rows integer, kept boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity, public.lifecycle_group(r.entity), count(*)::integer, public.lifecycle_kept(r.entity)
    from public.lifecycle_rows(lifecycle_holdings.subject) r
   where (public.lifecycle_exports() or public.lifecycle_deletes())
     and lifecycle_holdings.subject is distinct from public.ctx_person()
   group by r.entity
   order by r.entity
$$;

revoke execute on function lifecycle_holdings(uuid) from public;
grant execute on function lifecycle_holdings(uuid) to app_rw;

-- Every row and every file of the person, to staff who export for the organisation, never of their own data.
create function lifecycle_export(subject uuid)
returns table (entity text, item jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity, r.item
    from public.lifecycle_rows(lifecycle_export.subject) r
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
  union all
  select 'file', jsonb_build_object(
           'asset', f.asset, 'name', f.name, 'content_type', f.content_type, 'byte_size', f.byte_size)
    from public.lifecycle_files(lifecycle_export.subject) f
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
$$;

revoke execute on function lifecycle_export(uuid) from public;
grant execute on function lifecycle_export(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Removing, under `retention`: the sensitive parts of an application, a whole application, a person.
-- ---------------------------------------------------------------------------------------------------------

-- The sensitive parts of one application (A-25): medical, guardian, pastor, sensitive answers, notes, and
-- the reasons given to read them. Gives how many rows went.
create function lifecycle_remove_sensitive(application uuid) returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  removed integer := 0;
  counted integer;
begin
  delete from public.c3_access_reason r where r.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  delete from public.application_note n where n.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  delete from public.application_medical m where m.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  delete from public.application_pastor m where m.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  delete from public.application_guardian m where m.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  delete from public.application_sensitive_answer m where m.application_id = application;
  get diagnostics counted = row_count; removed := removed + counted;
  return removed;
end
$$;

revoke execute on function lifecycle_remove_sensitive(uuid) from public;

-- One application with every part that hangs on it (choice 4). Gives the assets its documents named, for
-- the caller to remove from the store once nothing else names them.
create function lifecycle_remove_application(application uuid) returns uuid[]
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  assets uuid[];
begin
  select coalesce(array_agg(d.asset_id), '{}') into assets
    from public.document d where d.application_id = application;
  perform public.lifecycle_remove_sensitive(application);
  delete from public.guardian_consent_request g where g.application_id = application;
  delete from public.consent c where c.application_id = application;
  delete from public.document d where d.application_id = application;
  delete from public.dependent d where d.application_id = application;
  delete from public.application_event e where e.application_id = application;
  delete from public.travel_details t where t.application_id = application;
  delete from public.contribution c where c.application_id = application;
  delete from public.application a where a.id = application;
  return assets;
end
$$;

revoke execute on function lifecycle_remove_application(uuid) from public;

-- The assets a removal freed: each that no other row names (a foreign key says so) goes from `media_asset`,
-- and the keys of its files in the private store are given, for the worker to remove the files (an asset's
-- original and its variants, as packages/media/src/assets.ts names them).
create function lifecycle_free_assets(assets uuid[]) returns text[]
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  asset uuid;
  keys text[] := '{}';
  held jsonb;
begin
  foreach asset in array coalesce(assets, '{}') loop
    continue when asset is null;
    begin
      delete from public.media_asset m where m.id = asset returning m.variants into held;
      if found then
        keys := keys || (asset::text || '/original');
        keys := keys || coalesce((
          select array_agg(asset::text || '/' || (v ->> 'width') || '.' || (v ->> 'format'))
            from jsonb_array_elements(coalesce(held, '[]'::jsonb)) v
        ), '{}');
      end if;
    exception when foreign_key_violation then
      -- Another row names it: it stays.
      null;
    end;
  end loop;
  return keys;
end
$$;

revoke execute on function lifecycle_free_assets(uuid[]) from public;

-- Carries out every scheduled erasure, under `retention` alone: the person's rows go but what an erasure
-- keeps (choice 3), their row becomes a pseudonym, and the erasure records what went
-- by table. Each erasure is an audit event of the job, naming the tables it emptied. Gives each erasure
-- carried out with the keys of the files it freed in the private store.
create function erasure_carry_out()
returns table (erasure uuid, person uuid, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  counts jsonb;
  freed uuid[];
  application uuid;
  address text;
begin
  if not public.lifecycle_removes() then
    return;
  end if;
  for due in
    select e.id, e.person_id from public.erasure e
     where e.state = 'scheduled'
     order by e.decided_at, e.id
     for update skip locked
  loop
    select coalesce(jsonb_object_agg(h.entity, h.rows), '{}') into counts
      from (
        select r.entity, count(*)::integer as rows
          from public.lifecycle_rows(due.person_id) r
         where not public.lifecycle_kept(r.entity)
         group by r.entity
      ) h;

    select lower(c.email) into address from public.person_contact c where c.person_id = due.person_id;

    -- The photo of a testimonial is freed with it.
    select coalesce(array_agg(t.photo_asset_id), '{}') into freed
      from public.testimonial t where t.author_id = due.person_id and t.photo_asset_id is not null;
    for application in select a.id from public.application a where a.person_id = due.person_id loop
      freed := freed || public.lifecycle_remove_application(application);
    end loop;

    delete from public.consent c where c.person_id = due.person_id;
    delete from public.team_member m where m.person_id = due.person_id;
    delete from public.participation p where p.person_id = due.person_id;
    delete from public.checklist_state c where c.person_id = due.person_id;
    delete from public.rules_ack r where r.person_id = due.person_id;
    delete from public.survey_response s where s.person_id = due.person_id;
    delete from public.survey_assignment s where s.person_id = due.person_id;
    delete from public.task_assignee t where t.person_id = due.person_id;
    delete from public.testimonial t where t.author_id = due.person_id;
    delete from public.notification n where n.person_id = due.person_id;
    delete from public.notification_pref n where n.person_id = due.person_id;
    delete from public.notification_season_pref n where n.person_id = due.person_id;
    delete from public.notification_state n where n.person_id = due.person_id;
    delete from public.push_subscription s where s.person_id = due.person_id;
    delete from public.calendar_feed_token c where c.person_id = due.person_id;
    delete from public.chat_ticket c where c.person_id = due.person_id;
    delete from public.chat_unread c where c.person_id = due.person_id;
    delete from public.chat_reset_request c where c.person_id = due.person_id;
    delete from public.mail_unsubscribe m where m.person_id = due.person_id;
    delete from public.campaign_recipient c
     where c.person_id = due.person_id or (address is not null and lower(c.email) = address);
    delete from public.mail_unsubscribe m
     where m.subscription_id in (
       select n.id from public.newsletter_subscription n
        where n.person_id = due.person_id or (address is not null and lower(n.email) = address)
     );
    delete from public.newsletter_subscription n
     where n.person_id = due.person_id or (address is not null and lower(n.email) = address);
    if address is not null then
      delete from public.contact_reply r
       where r.message_id in (select m.id from public.contact_message m where lower(m.email) = address);
      delete from public.location_proposal l
       where l.message_id in (select m.id from public.contact_message m where lower(m.email) = address);
      delete from public.contact_message m where lower(m.email) = address;
      delete from public.email_outbox o where lower(o.recipient) = address;
    end if;
    delete from public.season_region_contact s where s.person_id = due.person_id;
    delete from public.report_pref r where r.person_id = due.person_id;
    delete from public.saved_view s where s.owner_id = due.person_id;
    delete from public.data_export e where e.person_id = due.person_id;
    delete from public.person_contact c where c.person_id = due.person_id;

    update public.person p
       set given_name = 'Erased', family_name = 'person', birth_date = null, country = null, city = null,
           region_id = null, tshirt_size = null, tshirt_fit = null, account_sub = null, locale = 'en',
           updated_at = now()
     where p.id = due.person_id;

    update public.erasure e set state = 'done', done_at = now(), removed = counts where e.id = due.id;

    insert into public.audit_event (action, entity, entity_id, fields)
    values (
      'erasure.carry_out', 'person', due.person_id::text,
      coalesce((select array_agg(k order by k) from jsonb_object_keys(counts) k), '{}')
    );

    erasure := due.id;
    person := due.person_id;
    files := public.lifecycle_free_assets(freed);
    return next;
  end loop;
end
$$;

revoke execute on function erasure_carry_out() from public;
grant execute on function erasure_carry_out() to worker_rw;

-- One daily run of the periods (A-25, 04 §4.7), under `retention` alone: unsent drafts after registration
-- closes; the sensitive parts of declined and withdrawn applications after the season ends, and of every
-- application of a season once it is archived; export files past their day. Each application touched is an
-- audit event of the job; each rule writes its count to `retention_run`. Gives the counts by rule and the
-- keys of the files the drafts freed in the private store.
create function retention_apply()
returns table (rule text, removed integer, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  draft_days integer := (select p.days from public.retention_period p where p.rule = 'unsent_draft');
  sensitive_days integer :=
    (select p.days from public.retention_period p where p.rule = 'sensitive_not_taken');
  application uuid;
  freed uuid[] := '{}';
  counted integer;
begin
  if not public.lifecycle_removes() then
    return;
  end if;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where a.status = 'draft'
       and s.registration_closes_on is not null
       and s.registration_closes_on + draft_days < current_date
  loop
    freed := freed || public.lifecycle_remove_application(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{unsent_draft}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('unsent_draft', counted);
  rule := 'unsent_draft'; removed := counted; files := public.lifecycle_free_assets(freed);
  return next;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where a.status in ('declined', 'withdrawn')
       and s.ends_on is not null
       and s.ends_on + sensitive_days < current_date
       and public.lifecycle_has_sensitive(a.id)
  loop
    perform public.lifecycle_remove_sensitive(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{sensitive_not_taken}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('sensitive_not_taken', counted);
  rule := 'sensitive_not_taken'; removed := counted; files := '{}';
  return next;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where s.state = 'archived'
       and public.lifecycle_has_sensitive(a.id)
  loop
    perform public.lifecycle_remove_sensitive(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{sensitive_participant}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('sensitive_participant', counted);
  rule := 'sensitive_participant'; removed := counted; files := '{}';
  return next;

  delete from public.data_export e where e.expires_at <= now();
  get diagnostics counted = row_count;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('data_export.retention', 'data_export', null, '{export_file}');
  end if;
  insert into public.retention_run (rule, removed) values ('export_file', counted);
  rule := 'export_file'; removed := counted; files := '{}';
  return next;
end
$$;

-- Whether an application still holds a sensitive part.
create function lifecycle_has_sensitive(application uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (select from public.application_medical m where m.application_id = application)
      or exists (select from public.application_pastor m where m.application_id = application)
      or exists (select from public.application_guardian m where m.application_id = application)
      or exists (select from public.application_sensitive_answer m where m.application_id = application)
      or exists (select from public.application_note m where m.application_id = application)
      or exists (select from public.c3_access_reason m where m.application_id = application)
$$;

revoke execute on function lifecycle_has_sensitive(uuid) from public;
revoke execute on function retention_apply() from public;
grant execute on function retention_apply() to worker_rw;

-- The erasure lane writes its count beside the daily rules.
create function erasure_record_run(removed integer) returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  insert into public.retention_run (rule, removed)
  select 'erasure', erasure_record_run.removed
   where public.lifecycle_removes() and erasure_record_run.removed > 0
$$;

revoke execute on function erasure_record_run(integer) from public;
grant execute on function erasure_record_run(integer) to worker_rw;
