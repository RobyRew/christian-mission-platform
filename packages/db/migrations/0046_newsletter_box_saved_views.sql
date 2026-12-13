-- docs/slices/P1-S3.md: the newsletter box of the public site and the confirmation of its addresses (PUB-11).
-- docs/slices/P1-S4.md: the saved views of the staff table of applications (APL-15).
--
-- What the database holds here, whoever wrote the statements: the public site only inserts a request through
-- one function, which reads nothing back; the job `newsletter-confirm` turns each request into a pending
-- subscription and queues at most three confirmations to one address in a UTC day; a confirmation link is
-- kept as its SHA-256 and confirms a pending subscription once, within its expiry, through one function under
-- the same context; a saved view is its owner's to write, and is read by its owner or, when shared, by anyone
-- in a context made for the permission of its screen.

-- ---------------------------------------------------------------------------------------------------------
-- The newsletter's subscriptions (0039_campaigns.sql) take what the confirmation needs.
-- ---------------------------------------------------------------------------------------------------------

alter table newsletter_subscription
  -- The moment of the latest request of the box, and its submission id (a form posted twice is one).
  add column requested_at timestamptz,
  add column submission_id uuid,
  -- The SHA-256 of the latest confirmation link's token, and when it stops being accepted.
  add column confirm_hash bytea check (octet_length(confirm_hash) = 32),
  add column confirm_expires_at timestamptz,
  -- When the latest confirmation was queued, and how many were queued on that UTC day.
  add column confirm_sent_at timestamptz,
  add column confirm_day date,
  add column confirm_count smallint not null default 0 check (confirm_count between 0 and 3),
  add constraint newsletter_subscription_confirm
    check ((confirm_hash is null) = (confirm_expires_at is null));

create unique index newsletter_subscription_confirm_hash on newsletter_subscription (confirm_hash)
  where confirm_hash is not null;

-- A subscription that has left never changes again; a confirmed one changes only by leaving or by losing its
-- spent link; a pending one may also take a newer request and link, and its confirmation, once.
create or replace function newsletter_subscription_guard() returns trigger
language plpgsql
as $$
begin
  if old.unsubscribed_at is not null
     or new.id <> old.id
     or new.email <> old.email
     or new.source <> old.source
     or new.person_id is distinct from old.person_id
     or new.created_at <> old.created_at
     or (old.confirmed_at is not null and (
           new.confirmed_at is distinct from old.confirmed_at
           or new.locale <> old.locale
           or new.consent_ref is distinct from old.consent_ref
           or new.requested_at is distinct from old.requested_at
           or new.submission_id is distinct from old.submission_id
           or new.confirm_hash is not null
           or new.confirm_sent_at is distinct from old.confirm_sent_at
           or new.confirm_day is distinct from old.confirm_day
           or new.confirm_count <> old.confirm_count)) then
    raise exception 'A subscription changes only by leaving, once'
      using errcode = '23514', constraint = 'newsletter_subscription_guard';
  end if;
  return new;
end
$$;

grant insert (
  email, locale, source, consent_ref, requested_at, submission_id, confirm_hash, confirm_expires_at,
  confirm_sent_at, confirm_day, confirm_count
) on newsletter_subscription to worker_rw;
grant update (
  locale, consent_ref, requested_at, submission_id, confirm_hash, confirm_expires_at, confirm_sent_at,
  confirm_day, confirm_count
) on newsletter_subscription to worker_rw;

-- The job of the confirmations reads every subscription (an address's live one, and its sendings of the day
-- across those that left), makes a pending one from the box, and changes only a pending one.
create policy newsletter_subscription_confirm_read on newsletter_subscription
  for select to worker_rw
  using (ctx_system() = 'newsletter-confirm');
create policy newsletter_subscription_confirm_make on newsletter_subscription
  for insert to worker_rw
  with check (
    ctx_system() = 'newsletter-confirm' and source = 'box' and person_id is null
    and confirmed_at is null and unsubscribed_at is null
  );
create policy newsletter_subscription_confirm_change on newsletter_subscription
  for update to worker_rw
  using (ctx_system() = 'newsletter-confirm' and confirmed_at is null and unsubscribed_at is null)
  with check (ctx_system() = 'newsletter-confirm' and confirmed_at is null and unsubscribed_at is null);

-- The confirmation email carries a link to leave, made by the same job (one token, as a campaign's message).
create policy mail_unsubscribe_confirm on mail_unsubscribe
  for insert to worker_rw
  with check (
    ctx_system() = 'newsletter-confirm' and used_at is null and subscription_id is not null
    and person_id is null and campaign_id is null
  );

-- ---------------------------------------------------------------------------------------------------------
-- The requests of the box. Class C2: addresses. A queue the public site writes and the job empties.
-- ---------------------------------------------------------------------------------------------------------

create table newsletter_request (
  id uuid primary key,
  -- The submission id of the form token: a second post of one drawing is a duplicate.
  submission_id uuid not null,
  email text not null check (char_length(email) <= 254 and is_mail_address(email)),
  locale text not null check (locale in ('en', 'ro', 'es')),
  -- The version of the consent sentence shown beside the button.
  consent_version text not null check (consent_version ~ '^[0-9]{1,4}$'),
  created_at timestamptz not null default now(),
  constraint newsletter_request_submission_id_key unique (submission_id)
);

create index newsletter_request_created on newsletter_request (created_at, id);

alter table newsletter_request enable row level security;
alter table newsletter_request force row level security;

grant select, delete on newsletter_request to worker_rw;

create policy newsletter_request_job on newsletter_request
  for select to worker_rw
  using (ctx_system() = 'newsletter-confirm');
create policy newsletter_request_done on newsletter_request
  for delete to worker_rw
  using (ctx_system() = 'newsletter-confirm');
-- The job locks the rows it takes (`for update skip locked`, so that two runs never take one request), and
-- PostgreSQL locks a row only for a role that may update a column of it and that an update policy lets
-- reach it. The grant names one column and the policy's check refuses every change: a lock, never a write.
grant update (created_at) on newsletter_request to worker_rw;
create policy newsletter_request_lock on newsletter_request
  for update to worker_rw
  using (ctx_system() = 'newsletter-confirm')
  with check (false);

-- The owner inserts for the function below and reads nothing.
create policy newsletter_request_owner on newsletter_request
  for insert to migrator
  with check (true);

-- The one function of the box (03 §3): it stores a request and looks nothing up, so neither its answer nor
-- its time says whether the address is subscribed. `duplicate` for a submission seen before.
create function submit_newsletter_request(
  submission uuid, email text, locale text, consent_version text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  broken text;
begin
  if submission is null then
    raise exception 'The argument submission is missing' using errcode = '22023';
  end if;
  if email is null or char_length(email) > 254 or not public.is_mail_address(email) then
    raise exception 'The argument email is out of form' using errcode = '22023';
  end if;
  if locale is null or locale not in ('en', 'ro', 'es') then
    raise exception 'The argument locale is not one the function takes' using errcode = '22023';
  end if;
  if consent_version is null or consent_version !~ '^[0-9]{1,4}$' then
    raise exception 'The argument consent_version is out of form' using errcode = '22023';
  end if;
  begin
    insert into public.newsletter_request (id, submission_id, email, locale, consent_version)
    values (gen_random_uuid(), submission, email, locale, consent_version);
  exception when unique_violation then
    get stacked diagnostics broken = constraint_name;
    if broken = 'newsletter_request_submission_id_key' then
      return 'duplicate';
    end if;
    raise;
  end;
  return 'stored';
end
$$;

revoke execute on function submit_newsletter_request(uuid, text, text, text) from public;
grant execute on function submit_newsletter_request(uuid, text, text, text) to web_ro;

-- The confirmation link pressed on the page of `app`, under the context `newsletter-confirm`: `confirmed`
-- (the subscription counts from now, its link spent), `expired` (nothing changes) or `unknown` (no pending
-- subscription holds the link: used, replaced, left or never made), with the subscription's id when found.
create function confirm_newsletter(token_hash bytea)
returns table (outcome text, subscription uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  found_id uuid;
  expires timestamptz;
begin
  if public.ctx_system() is distinct from 'newsletter-confirm' then
    raise exception 'A link is used under its own context' using errcode = '42501';
  end if;
  if token_hash is null or octet_length(token_hash) <> 32 then
    return query select 'unknown'::text, null::uuid;
    return;
  end if;
  select s.id, s.confirm_expires_at into found_id, expires
    from public.newsletter_subscription s
   where s.confirm_hash = token_hash and s.confirmed_at is null and s.unsubscribed_at is null
     for update;
  if found_id is null then
    return query select 'unknown'::text, null::uuid;
    return;
  end if;
  if expires <= now() then
    return query select 'expired'::text, found_id;
    return;
  end if;
  update public.newsletter_subscription s
     set confirmed_at = now(), confirm_hash = null, confirm_expires_at = null
   where s.id = found_id;
  return query select 'confirmed'::text, found_id;
end
$$;

revoke execute on function confirm_newsletter(bytea) from public;
grant execute on function confirm_newsletter(bytea) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Saved views (APL-15; 03 §2 `saved_view`). Class C2: it names its owner, and its address may name filters.
-- ---------------------------------------------------------------------------------------------------------

create table saved_view (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references person (id) on delete cascade,
  -- The screen the view is of; its permission is the screen's (`applications.read` for `applications`).
  screen text not null check (screen in ('applications')),
  -- The view's state as the screen's address writes it, without `?`.
  query text not null check (char_length(query) <= 2000 and query !~ '[[:cntrl:]\s#?]'),
  name text not null check (char_length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
  -- Shared with everyone who holds the screen's permission, or the owner's alone.
  shared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index saved_view_name on saved_view (owner_id, screen, lower(name));
create index saved_view_shared on saved_view (screen, name) where shared;

alter table saved_view enable row level security;
alter table saved_view force row level security;

grant select, delete on saved_view to app_rw;
grant insert (owner_id, screen, query, name, shared) on saved_view to app_rw;
grant update (name, shared, updated_at) on saved_view to app_rw;

-- Read in a context made for the screen's permission: one's own, and the shared ones.
create policy saved_view_read on saved_view
  for select to app_rw
  using (screen = 'applications' and ctx_for('applications.read')
         and (owner_id = ctx_person() or shared));
-- Written by its owner alone, in the same context.
create policy saved_view_make on saved_view
  for insert to app_rw
  with check (screen = 'applications' and ctx_for('applications.read') and owner_id = ctx_person());
create policy saved_view_change on saved_view
  for update to app_rw
  using (screen = 'applications' and ctx_for('applications.read') and owner_id = ctx_person())
  with check (screen = 'applications' and ctx_for('applications.read') and owner_id = ctx_person());
create policy saved_view_remove on saved_view
  for delete to app_rw
  using (screen = 'applications' and ctx_for('applications.read') and owner_id = ctx_person());
