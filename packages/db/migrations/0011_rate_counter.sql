-- docs/slices/P0-10.md, part B: the counters of the limits that must outlive a process
-- (docs/plan/02-architecture.md §3). A row counts the hits of one subject under one limit in one window.
--
-- Class C1, without row security: a row holds no address and no id. What is counted is kept as its
-- HMAC-SHA256 under a secret of the services (docs/plan/04-security-privacy.md §4.5).
create table rate_counter (
  -- The limit's name, as a key: `application.submit`.
  name text not null check (name ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$' and length(name) <= 60),
  subject bytea not null check (octet_length(subject) = 32),
  window_start timestamptz not null check (isfinite(window_start)),
  hits integer not null check (hits >= 0),
  primary key (name, subject, window_start)
);

-- The windows that are over, for the purge.
create index rate_counter_window on rate_counter (window_start);

-- The public site's role has no right here: a limit of the public site that must outlive a restart lives
-- inside the insert function of its form.
grant select, insert, update, delete on rate_counter to app_rw, worker_rw;
