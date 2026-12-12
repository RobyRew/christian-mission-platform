-- What the two staff notices read and keep (docs/slices/P1-14.md, parts 2a and 2b, decisions 17 to 23).

-- One row for each digest that ran: the slot of its schedule and the window it counted. A slot's row and the
-- messages it queued are written together, so a slot that ran again finds its row and sends nothing.
create table digest_run (
  slot timestamptz primary key,
  window_start timestamptz not null,
  window_end timestamptz not null,
  created_at timestamptz not null default now(),
  constraint digest_run_window check (window_end > window_start)
);

grant select, insert (slot, window_start, window_end) on digest_run to worker_rw;

-- The digest counts applications by their season, status and time of sending, and reads nothing else of one.
grant select (season_id, status, submitted_at) on application to worker_rw;

create policy application_digest on application
  for select to worker_rw
  using (ctx_system() = 'digest');

-- The alert counts messages by their addressee and time, and reads nothing else of one. A message marked as
-- spam before the alert runs is not counted.
grant select (id, addressed_person, addressed_role, created_at, spam_at) on contact_message to worker_rw;

create policy contact_message_alert on contact_message
  for select to worker_rw
  using (ctx_system() = 'contact-alert');
