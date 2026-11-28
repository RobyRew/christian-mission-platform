-- How a policy reads for whom a transaction acts (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md
-- §3). The application writes the context into settings that last as long as its transaction:
-- set_config(name, value, true). Outside such a transaction every setting is empty, and an empty context
-- matches no row. A value that cannot be read, a person that is not a UUID, is an error.
--
-- A context belongs to the transaction that wrote it: with its other settings the application writes the
-- moment its transaction began (platform.at), and a context is read only while that is the moment of the
-- transaction reading it. A value left on a connection by an earlier transaction, or set for a whole
-- session, is then read by nobody.
--
-- A list is its items joined by commas. A function that calls another names it with its schema, so that
-- nothing a role might one day be able to create can stand in its place.

create function ctx_live() returns boolean
language sql stable
as $$ select coalesce(current_setting('platform.at', true) = now()::text, false) $$;

create function ctx_person() returns uuid
language sql stable
as $$
  select case when public.ctx_live()
    then nullif(current_setting('platform.person', true), '')::uuid
  end
$$;

create function ctx_system() returns text
language sql stable
as $$
  select case when public.ctx_live()
    then nullif(current_setting('platform.system', true), '')
  end
$$;

create function ctx_permissions() returns text[]
language sql stable
as $$
  select case when public.ctx_live()
    then coalesce(string_to_array(nullif(current_setting('platform.permissions', true), ''), ','), '{}')
    else '{}'
  end
$$;

create function ctx_has(permission text) returns boolean
language sql stable
as $$ select permission = any (public.ctx_permissions()) $$;

create function ctx_regions() returns uuid[]
language sql stable
as $$
  select case when public.ctx_live()
    then coalesce(string_to_array(nullif(current_setting('platform.regions', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

create function ctx_seasons() returns uuid[]
language sql stable
as $$
  select case when public.ctx_live()
    then coalesce(string_to_array(nullif(current_setting('platform.seasons', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

create function ctx_teams() returns uuid[]
language sql stable
as $$
  select case when public.ctx_live()
    then coalesce(string_to_array(nullif(current_setting('platform.teams', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

create function ctx_reason() returns uuid
language sql stable
as $$
  select case when public.ctx_live()
    then nullif(current_setting('platform.reason', true), '')::uuid
  end
$$;

grant execute on function
  ctx_live(),
  ctx_person(),
  ctx_system(),
  ctx_permissions(),
  ctx_has(text),
  ctx_regions(),
  ctx_seasons(),
  ctx_teams(),
  ctx_reason()
to app_rw, worker_rw;
