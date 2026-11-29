-- docs/slices/P1-14.md, part 1: the overrides of the email templates, a staff member's choice of the
-- notices they receive, the address a notice goes to, and the state of the contact alerts. The defaults of
-- the templates are code (packages/email/src/templates); a row here is an override of one of them.

-- A list of texts in the languages of the platform: an array of 1 to `most` texts, each one that
-- `is_translation` takes with `longest`. False, never null, for anything else: a check that is null passes.
create function is_translation_list(value jsonb, most integer, longest integer) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'array' then
      jsonb_array_length(value) between 1 and most
      and not exists (
        select from jsonb_array_elements(value) as item (text)
         where not public.is_translation(item.text, longest)
      )
    else false
  end
$$;

grant execute on function is_translation_list(jsonb, integer, integer) to app_rw, worker_rw;

-- The staff application writes texts of this kind for the first time here: `is_translation` (0004) is
-- called by the checks of `email_template`, and by `is_translation_list` above, as the role that writes.
grant execute on function is_translation(jsonb, integer) to app_rw, worker_rw;

-- An override of a template: the organisation's (no season) or a season's. Class C1: the words of messages,
-- no person's data; the column of who changed it names staff, as `form_definition` does (P-87).
create table email_template (
  id uuid primary key default gen_random_uuid(),
  -- Which keys exist is a list in code; the table holds their form.
  key text not null check (length(key) <= 100 and key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  season_id uuid references season (id),
  -- Null where the code's subject always applies: the status emails share theirs (docs/slices/P1-14.md,
  -- the review's ruling 3).
  subject jsonb check (subject is null or is_translation(subject, 200)),
  preheader jsonb check (preheader is null or is_translation(preheader, 150)),
  heading jsonb not null check (is_translation(heading, 120)),
  paragraphs jsonb not null check (is_translation_list(paragraphs, 8, 1000)),
  action jsonb check (action is null or is_translation(action, 40)),
  updated_by uuid not null references person (id),
  updated_at timestamptz not null default now(),
  constraint email_template_level unique nulls not distinct (key, season_id)
);

-- By column: the staff application names an override by its key and season and writes its words; the id
-- and the time of a new row are not its to give.
grant select, delete on email_template to app_rw;
grant insert (key, season_id, subject, preheader, heading, paragraphs, action, updated_by)
  on email_template to app_rw;
grant update (subject, preheader, heading, paragraphs, action, updated_by, updated_at)
  on email_template to app_rw;
grant select on email_template to worker_rw;

-- The notices a person switched off (COM-06). No row means on. Class C2: a person's own choice.
create table notification_pref (
  person_id uuid not null references person (id) on delete cascade,
  kind text not null check (kind in ('application_digest', 'contact_alert')),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (person_id, kind)
);

alter table notification_pref enable row level security;
alter table notification_pref force row level security;

-- A person reads and changes their own choices, under their own context.
create policy notification_pref_self on notification_pref
  for all to app_rw
  using (person_id = ctx_person())
  with check (person_id = ctx_person());

-- The two jobs that send notices read every choice.
create policy notification_pref_notice on notification_pref
  for select to worker_rw
  using (ctx_system() in ('digest', 'contact-alert'));

grant select, insert (person_id, kind, enabled), update (enabled, updated_at) on notification_pref to app_rw;
grant select on notification_pref to worker_rw;

-- A person's address (03 §2), with only what the notices read: the address and when it was verified.
-- Class C2. The slice that links an account writes it (P1-12, part 2 of P0-02c), and adds the phone.
create table person_contact (
  person_id uuid primary key references person (id) on delete cascade,
  email text not null check (is_mail_address(email)),
  verified_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Unique among verified addresses: two people may type one address, one of them proves it.
create unique index person_contact_verified_email on person_contact (email) where verified_at is not null;

alter table person_contact enable row level security;
alter table person_contact force row level security;

create policy person_contact_self on person_contact
  for select to app_rw, worker_rw
  using (person_id = ctx_person());

create policy person_contact_notice on person_contact
  for select to worker_rw
  using (ctx_system() in ('digest', 'contact-alert'));

grant select on person_contact to app_rw, worker_rw;

-- When each person was last alerted to contact messages, so that alerts are gathered and bounded (decision
-- 20). Class C2. Written by the job that sends them, and by nothing else.
create table notification_state (
  person_id uuid not null references person (id) on delete cascade,
  kind text not null check (kind = 'contact_alert'),
  -- The newest message the last alert counted.
  alerted_until timestamptz,
  last_sent_at timestamptz,
  -- The day, in UTC, that `sent_on_day` counts.
  day date,
  sent_on_day smallint not null default 0 check (sent_on_day between 0 and 10),
  primary key (person_id, kind)
);

alter table notification_state enable row level security;
alter table notification_state force row level security;

create policy notification_state_alert on notification_state
  for all to worker_rw
  using (ctx_system() = 'contact-alert')
  with check (ctx_system() = 'contact-alert');

grant select, insert, update on notification_state to worker_rw;

-- What the two jobs read to choose recipients: every assignment, and the person row of whoever holds one
-- (`readActor` reads both on the connection it is given).
create policy role_assignment_notice on role_assignment
  for select to worker_rw
  using (ctx_system() in ('digest', 'contact-alert'));

create policy person_notice on person
  for select to worker_rw
  using (
    ctx_system() in ('digest', 'contact-alert')
    and exists (select from public.role_assignment a where a.person_id = person.id)
  );
