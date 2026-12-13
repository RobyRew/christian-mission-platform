-- docs/slices/P1-13.md, part 1: what staff may read of an application, who decides one, the internal notes,
-- the reason a System Admin gives before sensitive data, and the role that follows an acceptance.

-- The answers to the questions an author marked sensitive have a permission of their own (decision 14): under
-- `applications.read_medical` they would reach the Team Leaders, whatever the question was about.
insert into permission (key) values ('applications.read_sensitive');
insert into role_permission (role, permission, conditions, reach) values
  ('system_admin', 'applications.read_sensitive', '{reason}', 'scope'),
  ('director', 'applications.read_sensitive', '{}', 'scope'),
  ('coordinator', 'applications.read_sensitive', '{}', 'scope');

-- ---------------------------------------------------------------------------------------------------------
-- Text as it is compared (decisions 7 and 8): the same word whatever its case, its accents or its spacing.
-- ---------------------------------------------------------------------------------------------------------

create function fold_text(value text) returns text
language sql immutable parallel safe
set search_path = pg_catalog, public
as $$
  select btrim(regexp_replace(
    regexp_replace(normalize(lower(value), NFD), '[̀-ͯ]', '', 'g'),
    '\s+', ' ', 'g'))
$$;

-- What names a church in an address, until the list of churches (P2-01) gives it an id.
create function church_key(value text) returns text
language sql immutable parallel safe
set search_path = pg_catalog, public
as $$
  select left(encode(sha256(convert_to(public.fold_text(value), 'UTF8')), 'hex'), 16)
$$;

grant execute on function fold_text(text), church_key(text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The history and the files (decisions 11, 17 and 19).
-- ---------------------------------------------------------------------------------------------------------

alter table application_event drop constraint application_event_kind_check;
alter table application_event
  add constraint application_event_kind_check check (
    kind in (
      'created', 'submitted', 'edited', 'withdrawn',
      'guardian_requested', 'guardian_consented', 'guardian_declined', 'guardian_recorded',
      'status', 'document_added', 'document_removed'
    )
  ),
  -- The message a change of status queued: no key, as the outbox's rows are emptied and later removed.
  add column outbox_id uuid,
  -- That its sender held the message back.
  add column mail_held boolean not null default false,
  add constraint application_event_mail check (
    case when kind = 'status' then (outbox_id is not null) <> mail_held
         else outbox_id is null and not mail_held end
  );

grant insert (outbox_id, mail_held) on application_event to app_rw;

-- A file staff add answers no question and has a name; one the applicant answered with has its question.
alter table document alter column question_key drop not null;
alter table document add constraint document_named check (question_key is not null or name is not null);

-- ---------------------------------------------------------------------------------------------------------
-- The reason a System Admin gives (decision 15; A-20). Class C2. Written once and never changed.
-- ---------------------------------------------------------------------------------------------------------

create table c3_access_reason (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null default ctx_person() references person (id),
  application_id uuid not null references application (id),
  reason text not null check (
    char_length(reason) between 10 and 500 and reason !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  constraint c3_access_reason_length check (expires_at = created_at + interval '30 minutes')
);

create index c3_access_reason_live on c3_access_reason (person_id, application_id, expires_at);
create index c3_access_reason_created on c3_access_reason (created_at desc, id);

alter table c3_access_reason enable row level security;
alter table c3_access_reason force row level security;

create trigger c3_access_reason_guard
  before update or delete on c3_access_reason
  for each row execute function application_record_guard();
create trigger c3_access_reason_guard_truncate
  before truncate on c3_access_reason
  for each statement execute function application_record_guard();
alter table c3_access_reason enable always trigger c3_access_reason_guard;
alter table c3_access_reason enable always trigger c3_access_reason_guard_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- Reach (decision 2): which applications a context opens, written once.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the context reaches an application of that season and region under that permission: held for the
-- organisation, or the context was made for it and names the season or the region.
create function application_in_reach(
  permission text, season uuid, region uuid, held text[] default '{}'
) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has(permission, held), false)
      or (coalesce(public.ctx_for(permission, held), false)
          and (coalesce(season = any (public.ctx_seasons(held)), false)
               or coalesce(region = any (public.ctx_regions(held)), false)))
$$;

-- The same for an application by its id: one that was sent. A draft is nobody's but its person's.
create function application_opens(
  application uuid, permission text, held text[] default '{}'
) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.id = application_opens.application
       and a.submitted_at is not null
       and public.application_in_reach(
             application_opens.permission, a.season_id, a.region_id, application_opens.held)
  )
$$;

-- Whether a sensitive group of it opens (decisions 5, 14 and 15): never to the person it is about; with a
-- reason in the context, only while that reason is this person's, for this application, and live; without one,
-- only when the person holds the permission by a live assignment that asks for none.
create function application_opens_sensitive(
  application uuid, permission text, held text[] default '{}'
) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.id = application_opens_sensitive.application
       and a.submitted_at is not null
       and a.person_id is distinct from public.ctx_person()
       and public.application_in_reach(
             application_opens_sensitive.permission, a.season_id, a.region_id,
             application_opens_sensitive.held)
       and case
             when public.ctx_reason() is not null then exists (
               select from public.c3_access_reason r
                where r.id = public.ctx_reason()
                  and r.person_id = public.ctx_person()
                  and r.application_id = a.id
                  and r.expires_at > now()
             )
             else exists (
               select from public.role_assignment s
                 join public.role_permission p on p.role = s.role
                where s.person_id = public.ctx_person()
                  and p.permission = application_opens_sensitive.permission
                  and not ('reason' = any (p.conditions))
                  and s.active
                  and s.revoked_at is null
                  and s.starts_at <= now()
                  and (s.ends_at is null or s.ends_at > now())
             )
           end
  )
$$;

-- Whether a person has an application the context opens for reading, deciding or exporting: their names and
-- their verified address are then open too.
create function person_application_open(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.person_id = person_application_open.person
       and a.submitted_at is not null
       and (public.application_in_reach('applications.read', a.season_id, a.region_id)
            or public.application_in_reach('applications.decide', a.season_id, a.region_id)
            or public.application_in_reach('exports.people', a.season_id, a.region_id))
  )
$$;

-- The people an application's history names, by id. The authors of its notes are not among them, so that the
-- history says nothing of a note.
create function application_people(application uuid)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.application_event e
    join public.person p on p.id = e.actor_person
   where e.application_id = application_people.application
     and public.application_opens(application_people.application, 'applications.read')
$$;

-- The state of the email each change of status queued, by event; never an address, a subject or a word.
create function application_mail_states(application uuid)
returns table (event uuid, state text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select e.id, m.state
    from public.application_event e
    join public.email_outbox m on m.id = e.outbox_id
   where e.application_id = application_mail_states.application
     and public.application_opens(application_mail_states.application, 'applications.read')
$$;

revoke execute on function
  application_in_reach(text, uuid, uuid, text[]),
  application_opens(uuid, text, text[]),
  application_opens_sensitive(uuid, text, text[]),
  person_application_open(uuid),
  application_people(uuid),
  application_mail_states(uuid)
  from public;
grant execute on function
  application_in_reach(text, uuid, uuid, text[]),
  application_opens(uuid, text, text[]),
  application_opens_sensitive(uuid, text, text[]),
  person_application_open(uuid),
  application_people(uuid),
  application_mail_states(uuid)
  to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The reason: who writes one, who reads them, who is told (decision 16).
-- ---------------------------------------------------------------------------------------------------------

grant select on c3_access_reason to app_rw;
grant insert (application_id, reason) on c3_access_reason to app_rw;

create policy c3_access_reason_read on c3_access_reason
  for select to app_rw
  using (person_id = ctx_person() or ctx_has('audit.read'));
-- A reason is asked of someone who may read the application, is not the person it is about, and holds one of
-- the sensitive groups under the condition `reason`.
create policy c3_access_reason_give on c3_access_reason
  for insert to app_rw
  with check (
    person_id = ctx_person()
    and application_opens(application_id, 'applications.read')
    and not exists (
      select from application a where a.id = application_id and a.person_id = ctx_person()
    )
    and exists (
      select from role_assignment s
        join role_permission p on p.role = s.role
       where s.person_id = ctx_person()
         and 'reason' = any (p.conditions)
         and s.active
         and s.revoked_at is null
         and s.starts_at <= now()
         and (s.ends_at is null or s.ends_at > now())
    )
  );
create policy c3_access_reason_owner on c3_access_reason
  for select to migrator
  using (true);

-- Whom a reason is told to: every Director with a verified address but its giver; with none, the other System
-- Admins. Rows only in the transaction that gave one.
create function c3_reason_recipients()
returns table (person uuid, given_name text, email text, locale text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with given as (
    select 1 from public.c3_access_reason r
     where r.person_id = public.ctx_person() and r.created_at = now()
     limit 1
  ),
  holders as (
    select distinct s.role, s.person_id
      from public.role_assignment s
     where s.role in ('director', 'system_admin')
       and s.person_id <> public.ctx_person()
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
  ),
  reachable as (
    select h.role, p.id, p.given_name, c.email, p.locale
      from holders h
      join public.person p on p.id = h.person_id
      join public.person_contact c on c.person_id = p.id and c.verified_at is not null
  )
  select distinct r.id, r.given_name, r.email, r.locale
    from reachable r, given
   where r.role = 'director'
      or not exists (select from reachable d where d.role = 'director')
$$;

-- The names of those who gave a reason, for the page that lists them.
create function c3_reason_people()
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.c3_access_reason r
    join public.person p on p.id = r.person_id
   where public.ctx_has('audit.read')
$$;

revoke execute on function c3_reason_recipients(), c3_reason_people() from public;
grant execute on function c3_reason_recipients(), c3_reason_people() to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Internal notes (decision 18). Class C3: a key and a sealed value; the author and the moment in clear.
-- ---------------------------------------------------------------------------------------------------------

create table application_note (
  id uuid primary key,
  application_id uuid not null references application (id),
  author uuid not null default ctx_person() references person (id),
  key_id uuid not null references c3_key (id),
  sealed bytea not null,
  created_at timestamptz not null default now()
);

create index application_note_application on application_note (application_id, created_at);

create trigger c3_key_current
  before insert or update of key_id, sealed on application_note
  for each row execute function c3_key_current('note');
alter table application_note enable always trigger c3_key_current;

-- A note is never changed: a decision was made on it as it was written. It is removed by the policies below,
-- or by the retention job.
create function application_note_guard() returns trigger
language plpgsql
as $$
begin
  raise exception 'A note is kept as it was written, or removed'
    using errcode = '23514', constraint = 'application_note_guard';
end
$$;

create trigger application_note_guard
  before update on application_note
  for each row execute function application_note_guard();
create trigger application_note_guard_truncate
  before truncate on application_note
  for each statement execute function application_note_guard();
alter table application_note enable always trigger application_note_guard;
alter table application_note enable always trigger application_note_guard_truncate;

-- At most a hundred for an application, counted one writer at a time.
create function application_note_limit() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('application-note/' || new.application_id::text, 0));
  if (select count(*) from public.application_note n where n.application_id = new.application_id) > 100 then
    raise exception 'An application holds at most a hundred notes'
      using errcode = '23514', constraint = 'application_note_limit';
  end if;
  return null;
end
$$;

create trigger application_note_limit
  after insert on application_note
  for each row execute function application_note_limit();
alter table application_note enable always trigger application_note_limit;

alter table application_note enable row level security;
alter table application_note force row level security;

grant select, delete on application_note to app_rw;
grant insert (id, application_id, key_id, sealed) on application_note to app_rw;

create policy application_note_read on application_note
  for select to app_rw
  using (application_opens_sensitive(application_id, 'applications.notes'));
create policy application_note_write on application_note
  for insert to app_rw
  with check (
    author = ctx_person() and application_opens_sensitive(application_id, 'applications.notes')
  );
create policy application_note_remove on application_note
  for delete to app_rw
  using (
    application_opens_sensitive(application_id, 'applications.notes')
    and (author = ctx_person() or ctx_has('applications.notes'))
  );
create policy application_note_owner on application_note
  for select to migrator
  using (true);

-- The authors of an application's notes, by id, to whoever may read the notes.
create function application_note_authors(application uuid)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.application_note n
    join public.person p on p.id = n.author
   where n.application_id = application_note_authors.application
     and public.application_opens_sensitive(application_note_authors.application, 'applications.notes')
$$;

revoke execute on function application_note_authors(uuid), application_note_limit() from public;
grant execute on function application_note_authors(uuid) to app_rw;

-- The owner's functions above read the history, and of an email its state.
create policy application_event_owner on application_event
  for select to migrator
  using (true);
create policy email_outbox_application_state on email_outbox
  for select to migrator
  using (kind like 'application.%');

-- ---------------------------------------------------------------------------------------------------------
-- What staff read (decisions 2, 4 and 14). The contribution's permission is in none of them: a policy
-- chooses rows and not columns, and whoever holds it alone would read every answer.
-- ---------------------------------------------------------------------------------------------------------

create policy application_staff_read on application
  for select to app_rw
  using (
    submitted_at is not null
    and (application_in_reach('applications.read', season_id, region_id)
         or application_in_reach('applications.decide', season_id, region_id)
         or application_in_reach('exports.people', season_id, region_id))
  );
create policy application_decide on application
  for update to app_rw
  using (
    submitted_at is not null
    and person_id <> ctx_person()
    and application_in_reach('applications.decide', season_id, region_id)
  )
  with check (
    submitted_at is not null
    and person_id <> ctx_person()
    and application_in_reach('applications.decide', season_id, region_id)
  );

create policy application_event_staff on application_event
  for select to app_rw
  using (application_opens(application_id, 'applications.read'));
create policy application_event_decide on application_event
  for insert to app_rw
  with check (
    kind in ('status', 'document_added', 'document_removed')
    and application_opens(application_id, 'applications.decide')
    and not exists (
      select from application a where a.id = application_id and a.person_id = ctx_person()
    )
  );
create policy consent_staff on consent
  for select to app_rw
  using (
    application_opens(application_id, 'applications.read')
    or application_opens(application_id, 'exports.people')
  );
create policy dependent_staff on dependent
  for select to app_rw
  using (
    application_opens(application_id, 'applications.read')
    or application_opens(application_id, 'exports.people')
  );
create policy guardian_request_staff on guardian_consent_request
  for select to app_rw
  using (application_opens(application_id, 'applications.read'));
-- A delete finds only the rows its context may read, so whoever decides reads them too.
create policy document_staff on document
  for select to app_rw
  using (
    application_opens(application_id, 'applications.read')
    or application_opens(application_id, 'applications.decide')
  );
create policy document_staff_add on document
  for insert to app_rw
  with check (
    question_key is null
    and uploaded_by = ctx_person()
    and application_opens(application_id, 'applications.decide')
    and not exists (
      select from application a where a.id = application_id and a.person_id = ctx_person()
    )
  );
create policy document_staff_remove on document
  for delete to app_rw
  using (
    question_key is null
    and application_opens(application_id, 'applications.decide')
    and not exists (
      select from application a where a.id = application_id and a.person_id = ctx_person()
    )
  );

-- Whether the application's season is archived. A definer's function: no policy on `application` admits a
-- context made for applications.read_medical, so the same question asked inside the policy found no row and
-- health opened to nobody.
create function application_season_archived(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
      join public.season s on s.id = a.season_id
     where a.id = application_season_archived.application
       and s.state = 'archived'
  )
$$;
revoke execute on function application_season_archived(uuid) from public;
grant execute on function application_season_archived(uuid) to app_rw;

create policy application_medical_staff on application_medical
  for select to app_rw
  using (
    application_opens_sensitive(
      application_id, 'applications.read_medical', array['application_submitted', 'season_not_archived'])
    and not application_season_archived(application_id)
  );

-- The applicant's own reading of these two tables is for a context made for no permission, as the
-- applicant's rows of `application` are (0021): in a context made for a staff permission, a person whose own
-- application the staff policies show would otherwise read their own health and sensitive answers past the
-- rules of the groups.
alter policy application_medical_own on application_medical
  using (
    ctx_purpose() is null
    and exists (select from application a where a.id = application_id and a.person_id = ctx_person())
  );
alter policy application_sensitive_answer_own on application_sensitive_answer
  using (
    ctx_purpose() is null
    and exists (select from application a where a.id = application_id and a.person_id = ctx_person())
  );
create policy application_sensitive_answer_staff on application_sensitive_answer
  for select to app_rw
  using (application_opens_sensitive(application_id, 'applications.read_sensitive'));
create policy application_pastor_staff on application_pastor
  for select to app_rw
  using (application_opens_sensitive(application_id, 'applications.read_pastor'));
create policy application_guardian_staff on application_guardian
  for select to app_rw
  using (application_opens_sensitive(application_id, 'applications.read_guardian'));

create policy person_staff_application on person
  for select to app_rw
  using (person_application_open(id));
create policy person_contact_staff_application on person_contact
  for select to app_rw
  using (person_application_open(person_id));

-- ---------------------------------------------------------------------------------------------------------
-- A guardian's consent recorded by staff (decision 20): for a sent application that is not their own.
-- ---------------------------------------------------------------------------------------------------------

-- Whether staff may record one here: they reach it under that permission, it is a minor's, sent and neither
-- declined nor withdrawn, and not their own.
create function application_takes_consent(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.id = application_takes_consent.application
       and a.submitted_at is not null
       and a.minor
       and a.status in ('submitted', 'in_review', 'waitlisted', 'accepted')
       and a.person_id <> public.ctx_person()
       and public.ctx_for('applications.record_consent')
       and public.application_in_reach('applications.record_consent', a.season_id, a.region_id)
  )
$$;

revoke execute on function application_takes_consent(uuid) from public;
grant execute on function application_takes_consent(uuid) to app_rw;

drop policy application_record_consent on application;
create policy application_record_consent on application
  for select to app_rw
  using (application_takes_consent(id));

drop policy consent_record on consent;
create policy consent_record on consent
  for insert to app_rw
  with check (
    given_by = 'guardian'
    and recorded_by = ctx_person()
    and application_takes_consent(application_id)
    and exists (
      select from application a where a.id = application_id and a.person_id = consent.person_id
    )
  );

drop policy application_event_record_consent on application_event;
create policy application_event_record_consent on application_event
  for insert to app_rw
  with check (kind = 'guardian_recorded' and application_takes_consent(application_id));

drop policy application_guardian_evidence_record on application_guardian;
create policy application_guardian_evidence_record on application_guardian
  for insert to app_rw
  with check (part = 'evidence' and application_takes_consent(application_id));

-- ---------------------------------------------------------------------------------------------------------
-- Deciding (decisions 5, 8, 11 and 13): 0021's guard, with the way back to review, no change by staff in an
-- archived season, and no withdrawal of one's own application as staff.
-- ---------------------------------------------------------------------------------------------------------

create or replace function application_guard() returns trigger
language plpgsql
as $$
declare
  person uuid := public.ctx_person();
  system text := public.ctx_system();
  purpose text := public.ctx_purpose();
  own boolean;
  definition record;
  before_version integer;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The applications are not truncated'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if tg_op = 'DELETE' then
    if system is distinct from 'retention' then
      raise exception 'An application is removed by the retention job alone'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return old;
  end if;

  -- The version of the questions: published, of this season, an application's.
  if tg_op = 'INSERT' or new.form_definition_id is distinct from old.form_definition_id then
    select d.season_id, d.kind, d.status, d.version into definition
      from public.form_definition d where d.id = new.form_definition_id;
    if definition.season_id is distinct from new.season_id
       or definition.kind is distinct from 'application'
       or definition.status is distinct from 'published' then
      raise exception 'An application answers a published version of its own season''s questions'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- With no context at all only a role that passes row security writes: the seed.
    if person is null and system is null then
      return new;
    end if;
    if system is not null or person is distinct from new.person_id or purpose is not null then
      raise exception 'An application is begun by its own person, in a context of their own'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status <> 'draft' then
      raise exception 'An application begins as a draft'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if not public.season_accepts_applications(new.season_id) then
      raise exception 'The season takes no applications now'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.season_id is distinct from old.season_id
     or new.person_id is distinct from old.person_id
     or new.created_at is distinct from old.created_at then
    raise exception 'What an application is does not change: its person and its season'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Every write of an application raises its version by one'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if system is not null then
    raise exception 'No job changes an application'
      using errcode = '23514', constraint = 'application_guard';
  end if;

  if new.form_definition_id is distinct from old.form_definition_id then
    select d.version into before_version from public.form_definition d where d.id = old.form_definition_id;
    if old.status <> 'draft' or definition.version <= before_version then
      raise exception 'A draft moves to a later version of the questions; a sent application keeps its version'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  own := person is not null and person = old.person_id and purpose is null;

  if new.status is distinct from old.status then
    if not (
         (old.status = 'draft' and new.status = 'submitted')
      or (old.status in ('submitted', 'in_review', 'waitlisted', 'accepted') and new.status = 'withdrawn')
      or (old.status = 'submitted' and new.status in ('in_review', 'accepted', 'waitlisted', 'declined'))
      or (old.status = 'in_review' and new.status in ('accepted', 'waitlisted', 'declined'))
      or (old.status = 'waitlisted' and new.status in ('accepted', 'declined'))
      -- Back to review: a press by mistake, or a person who comes back.
      or (old.status in ('waitlisted', 'accepted', 'declined', 'withdrawn') and new.status = 'in_review')
    ) then
      raise exception 'An application does not move that way'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status = 'submitted' then
      if person is not null and not own then
        raise exception 'An application is sent by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
      if person is not null and not public.season_accepts_applications(new.season_id) then
        raise exception 'The season takes no applications now'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    elsif new.status = 'withdrawn' then
      if person is not null and not own
         and (purpose is distinct from 'applications.decide' or person = old.person_id) then
        raise exception 'An application is withdrawn by its own person, or by other staff who decide applications'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    else
      -- Review, acceptance, the waiting list and a refusal are staff's, and never on one's own application.
      if person is not null and (purpose is distinct from 'applications.decide' or person = old.person_id) then
        raise exception 'An application is decided by staff, in a context made for it, and never by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    end if;
    if person is not null and not own and exists (
         select from public.season s where s.id = old.season_id and s.state = 'archived'
       ) then
      raise exception 'Staff change no application of an archived season'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status = 'accepted' and new.minor
       and not public.application_guardian_consent(new.id) then
      raise exception 'A minor is not accepted without a guardian''s consent'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  -- The answers are the applicant's, in a context of their own, until review starts.
  if new.core is distinct from old.core
     or new.extra is distinct from old.extra
     or new.step is distinct from old.step
     or new.form_definition_id is distinct from old.form_definition_id then
    if person is not null and not own then
      raise exception 'The answers of an application are changed by its own person'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if old.status not in ('draft', 'submitted') then
      raise exception 'The answers of an application change until review starts'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The Missionary role (decision 12; 03 §4): it comes with an acceptance, whoever moved the status, and ends
-- when the application stops being accepted.
-- ---------------------------------------------------------------------------------------------------------

create or replace function role_assignment_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'An assignment is never removed: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.id is distinct from old.id
     or new.person_id is distinct from old.person_id
     or new.role is distinct from old.role
     or new.scope_type is distinct from old.scope_type
     or new.season_id is distinct from old.season_id
     or new.region_id is distinct from old.region_id
     or new.starts_at is distinct from old.starts_at
     or new.granted_by is distinct from old.granted_by
     or new.delegated_from is distinct from old.delegated_from
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'What an assignment is does not change: its person, role, scope, start, granter, source and reason'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.revoked_at is not null then
    raise exception 'A revoked assignment does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.ends_at is not null and old.ends_at <= now() then
    raise exception 'An assignment that has ended does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.active and not new.active then
    raise exception 'An active assignment is not made inactive: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.active and not old.active
     and not coalesce(old.person_id = public.ctx_person() or public.ctx_system() = 'idp-webhook', false) then
    raise exception 'A waiting assignment is made active by its own person, or by the event of the identity provider'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- The role that came with an acceptance ends with it, also when the person withdraws themselves
  -- (docs/slices/P1-13.md, decision 12): the one revocation a person may cause on their own assignment.
  if old.role = 'missionary'
     and old.scope_type = 'season'
     and new.revoked_at is not null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and not exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id and a.status = 'accepted'
     )
     and exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id
     ) then
    return new;
  end if;
  if (old.person_id = public.ctx_person() or public.ctx_system() is not null)
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'Nobody changes or revokes their own assignment, and a system context only activates one'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  return new;
end
$$;

create policy role_assignment_missionary_grant on role_assignment
  for insert to migrator
  with check (
    role = 'missionary'
    and scope_type = 'season'
    and granted_by is null
    and delegated_from is null
    and reason is null
    and ends_at is null
    and revoked_at is null
    and revoked_by is null
    and active
  );
create policy role_assignment_missionary_end on role_assignment
  for update to migrator
  using (role = 'missionary' and scope_type = 'season')
  with check (role = 'missionary' and scope_type = 'season');

create function application_missionary_role() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    if not exists (
      select from public.role_assignment s
       where s.person_id = new.person_id
         and s.role = 'missionary'
         and s.scope_type = 'season'
         and s.season_id = new.season_id
         and s.active
         and s.revoked_at is null
         and s.starts_at <= now()
         and (s.ends_at is null or s.ends_at > now())
    ) then
      insert into public.role_assignment (person_id, role, scope_type, season_id)
      values (new.person_id, 'missionary', 'season', new.season_id)
      returning id into changed;
      -- A write outside every context is the seed's or a superuser's, and a record names who acted.
      if public.ctx_live() then
        insert into public.audit_event (action, entity, entity_id)
        values ('role_assignment.grant', 'role_assignment', changed::text);
      end if;
    end if;
  elsif old.status = 'accepted' and new.status is distinct from 'accepted' then
    for changed in
      update public.role_assignment s
         set revoked_at = now(), revoked_by = public.ctx_person()
       where s.person_id = new.person_id
         and s.role = 'missionary'
         and s.scope_type = 'season'
         and s.season_id = new.season_id
         and s.revoked_at is null
         and (s.ends_at is null or s.ends_at > now())
      returning s.id
    loop
      if public.ctx_live() then
        insert into public.audit_event (action, entity, entity_id)
        values ('role_assignment.revoke', 'role_assignment', changed::text);
      end if;
    end loop;
  end if;
  return null;
end
$$;

revoke execute on function application_missionary_role() from public;

create trigger application_missionary_role
  after update of status on application
  for each row execute function application_missionary_role();
alter table application enable always trigger application_missionary_role;
