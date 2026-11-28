-- docs/slices/P0-08.md: the outbox of the platform's email and the list of addresses that get none.
--
-- A message is written into the outbox as it will be sent, by the code that causes it, inside a context; a
-- lane of the worker sends it under the system context `mail-delivery`. Both tables hold addresses and are
-- class C2: row security is enabled and forced, and every policy reads the context of the transaction.

-- An address as the outbox keeps one, 3 to 254 characters: before the one `@`, lower-case letters, digits
-- and the signs an address holds without quotes; after it, a host of lower-case letters, digits, hyphens
-- and dots. The form is a list of what an address may hold, not of what it may not: a mail client reads
-- brackets, quotes, colons and semicolons in an address as comments, names and groups, so two spellings
-- could name one mailbox, and the suppression list and the limit per address compare spellings.
-- False, never null, for anything else: a check that is null passes.
create function is_mail_address(value text) returns boolean
language sql immutable
as $$
  select coalesce(
    length(value) between 3 and 254
      and value ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*$',
    false
  )
$$;

grant execute on function is_mail_address(text) to app_rw, worker_rw;

create table email_outbox (
  -- Made by the code that queues the message: `app_rw` reads nothing back.
  id uuid primary key,
  -- 0 transactional, 1 digest, 2 bulk (campaigns and newsletters). The lane takes the lowest first.
  priority smallint not null check (priority in (0, 1, 2)),
  kind text not null check (kind ~ '^[a-z][a-z0-9._-]{0,99}$'),
  state text not null default 'queued' check (
    state in ('queued', 'sending', 'sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained')
  ),
  recipient text not null check (is_mail_address(recipient)),
  locale text not null check (locale in ('en', 'ro', 'es')),
  reply_to text check (reply_to is null or is_mail_address(reply_to)),
  -- The message as rendered. Emptied when the row reaches a final state (email_outbox_clear).
  subject text check (length(subject) between 1 and 200 and subject !~ '[\x01-\x1f\x7f]'),
  body_text text check (octet_length(body_text) <= 100000),
  body_html text check (octet_length(body_html) <= 100000),
  list_unsubscribe text check (
    list_unsubscribe ~ '^https://[^\s<>]+$' and length(list_unsubscribe) <= 2000
  ),
  -- Who caused the message: the context of the transaction that queued it. No service can name either.
  queued_by_person uuid default ctx_person() references person (id) on delete set null,
  queued_by_system text default ctx_system() check (
    queued_by_system <> '' and length(queued_by_system) <= 60
  ),
  -- Counted when the row is claimed, so that a message that stops the worker each time still reaches an end.
  attempts smallint not null default 0 check (attempts between 0 and 6),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  provider_id text check (length(provider_id) between 1 and 200),
  -- A short form, never a server's answer in full: an answer often repeats the recipient's address.
  last_error text check (length(last_error) between 1 and 100),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint email_outbox_content check (
    state not in ('queued', 'sending')
    or (subject is not null and body_text is not null and body_html is not null)
  ),
  constraint email_outbox_bulk check (priority <> 2 or list_unsubscribe is not null),
  -- After a person's row is deleted a row may hold neither; the insert policy asks for exactly one.
  constraint email_outbox_one_queuer check (queued_by_person is null or queued_by_system is null),
  constraint email_outbox_lease check ((state = 'sending') = (locked_until is not null)),
  -- A row refused at the recipient's server is `bounced` without having been sent; one a provider reports
  -- later was sent first.
  constraint email_outbox_sent check (
    case
      when state in ('sent', 'complained') then sent_at is not null
      when state in ('queued', 'sending', 'failed', 'suppressed', 'limited') then sent_at is null
      else true
    end
  ),
  constraint email_outbox_provider check (sent_at is null or provider_id is not null)
);

-- The rows that are due, in the order the lane takes them.
create index email_outbox_due on email_outbox (priority, next_attempt_at, created_at)
  where state = 'queued';
-- The leases that may have run out.
create index email_outbox_leases on email_outbox (locked_until) where state = 'sending';
-- How many messages went to one address in a day, and how many went out today.
create index email_outbox_recipient on email_outbox (recipient, sent_at) where sent_at is not null;
create index email_outbox_sent_at on email_outbox (sent_at) where sent_at is not null;
-- A provider's report names a message by this id.
create unique index email_outbox_provider_id on email_outbox (provider_id)
  where provider_id is not null;

-- The subject and the bodies leave the table when the message reaches a final state. The lane holds no
-- update right on those columns: content goes by this one path.
create function email_outbox_clear_content() returns trigger
language plpgsql
as $$
begin
  if new.state in ('sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained') then
    new.subject := null;
    new.body_text := null;
    new.body_html := null;
  end if;
  return new;
end;
$$;

create trigger email_outbox_clear
  before update on email_outbox
  for each row execute function email_outbox_clear_content();

alter table email_outbox enable always trigger email_outbox_clear;

alter table email_outbox enable row level security;
alter table email_outbox force row level security;

-- A new row, queued in a live context, a person's or a system's, that names that context and no other. The
-- lane and bounce handling queue nothing: they never make mail.
create policy email_outbox_queue on email_outbox
  for insert to app_rw, worker_rw
  with check (
    (ctx_person() is null) <> (ctx_system() is null)
    and queued_by_person is not distinct from ctx_person()
    and queued_by_system is not distinct from ctx_system()
    and coalesce(ctx_system() not in ('mail-delivery', 'mail-webhook'), true)
  );

-- Every row, to the lane: the claim, the count of a recipient's messages and the count of the day's.
create policy email_outbox_lane_read on email_outbox
  for select to worker_rw
  using (ctx_system() = 'mail-delivery');

create policy email_outbox_lane_update on email_outbox
  for update to worker_rw
  using (ctx_system() = 'mail-delivery')
  with check (ctx_system() = 'mail-delivery');

-- The rows a provider has an id for, so that bounce handling finds a row by that id; no row that waits.
create policy email_outbox_webhook_read on email_outbox
  for select to worker_rw
  using (ctx_system() = 'mail-webhook' and provider_id is not null);

-- A sent row turned into bounced or complained, and no other change of state.
create policy email_outbox_webhook_update on email_outbox
  for update to worker_rw
  using (ctx_system() = 'mail-webhook' and state = 'sent')
  with check (ctx_system() = 'mail-webhook' and state in ('bounced', 'complained'));

grant insert (
  id, priority, kind, recipient, locale, reply_to, subject, body_text, body_html, list_unsubscribe
) on email_outbox to app_rw, worker_rw;
grant select on email_outbox to worker_rw;
grant update (
  state, attempts, next_attempt_at, locked_until, provider_id, last_error, sent_at
) on email_outbox to worker_rw;

-- The addresses that get no mail: a server refused the recipient for good, or the recipient complained.
-- Kept in clear, trimmed and in lower case: staff will see why an address gets no mail, and lift it.
create table email_suppression (
  address text primary key check (is_mail_address(address)),
  reason text not null check (reason in ('hard_bounce', 'complaint')),
  -- `smtp`: the lane saw the refusal. `webhook`: a provider reported it.
  source text not null check (source in ('smtp', 'webhook')),
  created_at timestamptz not null default now()
);

alter table email_suppression enable row level security;
alter table email_suppression force row level security;

-- Every row, to the lane, which skips a suppressed address, and to bounce handling.
create policy email_suppression_read on email_suppression
  for select to worker_rw
  using (ctx_system() in ('mail-delivery', 'mail-webhook'));

-- A new address, written by bounce handling only; the lane writes one through it.
create policy email_suppression_write on email_suppression
  for insert to worker_rw
  with check (ctx_system() = 'mail-webhook');

grant select on email_suppression to worker_rw;
grant insert (address, reason, source) on email_suppression to worker_rw;
