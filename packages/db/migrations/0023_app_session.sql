-- docs/slices/P0-02c.md, part 2 (decision 18): the sessions of the application, kept by the session
-- helper's PostgreSQL store. The columns and the two indexes are the ones the helper's own statement
-- gives; the table carries the platform's name for it. The store reads and writes outside any context.
--
-- Class C1, without row security: a row holds a blob sealed under the session secret and two keyed
-- digests (of the cookie's value and of the account's id). Nothing in it opens without that secret, which
-- the database never holds.
create table app_session (
  -- An HMAC of the cookie's value.
  id text primary key,
  -- The sealed session.
  data text not null,
  -- Milliseconds since the epoch, as the helper writes them.
  created_at bigint not null,
  expires_at bigint not null,
  -- An HMAC of the account's id; null while a sign-in is in progress.
  user_key text
);

-- Every session of an account, for dropping them at once.
create index app_session_user_key on app_session (user_key);
-- The sessions that are over, for the helper's pruning.
create index app_session_expires_at on app_session (expires_at);

-- The application alone keeps sessions. The public site and the worker have no right here.
grant select, insert, update, delete on app_session to app_rw;
