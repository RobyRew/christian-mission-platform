-- How a policy reads for whom a transaction acts (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md
-- §3). The application writes the context into settings that last as long as its transaction:
-- set_config(name, value, true). Outside such a transaction every setting is empty, and an empty context
-- matches no row. A value that cannot be read, a person that is not a UUID, is an error.
--
-- A list is its items joined by commas.

create function ctx_person() returns uuid
language sql stable
as $$ select nullif(current_setting('platform.person', true), '')::uuid $$;

create function ctx_system() returns text
language sql stable
as $$ select nullif(current_setting('platform.system', true), '') $$;

create function ctx_permissions() returns text[]
language sql stable
as $$
  select coalesce(
    string_to_array(nullif(current_setting('platform.permissions', true), ''), ','),
    '{}'
  )
$$;

create function ctx_has(permission text) returns boolean
language sql stable
as $$ select permission = any (ctx_permissions()) $$;

create function ctx_regions() returns uuid[]
language sql stable
as $$
  select coalesce(
    string_to_array(nullif(current_setting('platform.regions', true), ''), ',')::uuid[],
    '{}'
  )
$$;

create function ctx_seasons() returns uuid[]
language sql stable
as $$
  select coalesce(
    string_to_array(nullif(current_setting('platform.seasons', true), ''), ',')::uuid[],
    '{}'
  )
$$;

create function ctx_teams() returns uuid[]
language sql stable
as $$
  select coalesce(
    string_to_array(nullif(current_setting('platform.teams', true), ''), ',')::uuid[],
    '{}'
  )
$$;

create function ctx_reason() returns uuid
language sql stable
as $$ select nullif(current_setting('platform.reason', true), '')::uuid $$;

grant execute on function
  ctx_person(),
  ctx_system(),
  ctx_permissions(),
  ctx_has(text),
  ctx_regions(),
  ctx_seasons(),
  ctx_teams(),
  ctx_reason()
to app_rw, worker_rw;
