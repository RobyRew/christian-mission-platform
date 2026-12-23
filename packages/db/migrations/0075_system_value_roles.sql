-- The hardening review H6 (docs/hardening.md, "Hardening review H6"), findings X-system.1 to .4: a system
-- value is honoured only in a session of a role that runs that context.
--
-- What was at fault: `ctx_system()` (0002) gave back whatever the setting `platform.system` read, in any
-- session, and the setting is one any role may write by hand with `set_config`. An opening made for a system
-- context therefore held for every role that could reach the table or function, not only for the service
-- that runs the job. The review showed four places where `app_rw`, writing a worker's value by hand, was let
-- through:
--
-- - X-system.1: `season_guard` (0016) moved a season one state forward under `season-advance`; `season` has no
--   row security and `app_rw` holds the column grant on `state`.
-- - X-system.2: the report figures of 0044 (`report_reach`, `system_reach`, `visit_figures`,
--   `donate_figures` and the functions over them) opened every season's figures under `digest`.
-- - X-system.3: `campaign_contacts` (0069) gave the region contacts of any season under `campaign-delivery`.
-- - X-system.4: the policy `email_outbox_queue` (0010) let `app_rw` queue a message recorded as queued by a
--   worker job (`queued_by_system` = `digest`, `contact-alert`, ...).
--
-- What changes, in one place: `ctx_system()` gives the value only when the session's role, `session_user`
-- (which neither a security definer function nor a failed `set role` changes), is one that runs the context,
-- by the table `system_context_roles()` below. The owner of the database (migrator: the migrations, the seed,
-- the tools) and a superuser get every value. Every function, policy and trigger that reads the value goes
-- through `ctx_system()`: no other place in the migrations reads the setting `platform.system`. The openings
-- named above are left as they were and are tied by this alone, and so is every later one.
--
-- `retention_runs` (0071) and `fx_rates_runs` (0073) keep their own checks of the role.
--
-- The table, taken from the code (every `withContext` with `system:` in apps/app, apps/web, apps/worker,
-- apps/ops, apps/content-load, tools and packages/*/src, and the job kinds of packages/db/src/queue.ts, which
-- the worker alone runs), with the pool each call goes out on: `app_rw` serves apps/app, `web_ro` serves
-- apps/web (which runs no system context), `worker_rw` runs apps/worker; the tools run as the owner.

-- The roles that run each named system context. A new context gets a row here, in a migration that
-- re-creates this function, and a name in SYSTEM_CONTEXTS (packages/db/src/context.ts); a context with no
-- row is given to the owner and a superuser alone. `import-link` is run by no service yet.
create function system_context_roles()
returns table (context text, roles text[])
language sql immutable
as $$
  select v.context, v.roles
    from (values
      ('digest',             array['worker_rw']),
      ('campaign-delivery',  array['worker_rw']),
      ('reminders',          array['worker_rw']),
      ('season-advance',     array['worker_rw']),
      ('retention',          array['worker_rw']),
      ('import-link',        array[]::text[]),
      ('guardian-consent',   array['app_rw']),
      ('idp-webhook',        array['app_rw']),
      ('mail-webhook',       array['worker_rw']),
      ('social-sync',        array['worker_rw']),
      ('media-processing',   array['worker_rw']),
      ('mail-delivery',      array['worker_rw']),
      ('contact-alert',      array['worker_rw']),
      ('mail-unsubscribe',   array['app_rw']),
      ('push-delivery',      array['worker_rw']),
      ('page-schedule',      array['worker_rw']),
      ('newsletter-confirm', array['app_rw', 'worker_rw']),
      ('chat-service',       array['app_rw', 'worker_rw']),
      ('fx-rates',           array['worker_rw']),
      ('calendar-feed',      array['app_rw'])
    ) as v (context, roles)
$$;

revoke execute on function system_context_roles() from public;
grant execute on function system_context_roles() to app_rw, worker_rw;

-- 0002, with the value given only to a session of a role that runs it, the owner of the database or a
-- superuser.
create or replace function ctx_system() returns text
language sql stable
as $$
  select case when public.ctx_live()
      and (
        session_user::text = any (coalesce(
          (select r.roles
             from public.system_context_roles() r
            where r.context = pg_catalog.current_setting('platform.system', true)),
          array[]::text[]))
        or exists (
          select
            from pg_catalog.pg_roles a
           where a.rolname = session_user
             and (a.rolsuper
                  or a.oid = (
                    select d.datdba from pg_catalog.pg_database d where d.datname = pg_catalog.current_database()
                  ))
        )
      )
    then nullif(pg_catalog.current_setting('platform.system', true), '')
  end
$$;
