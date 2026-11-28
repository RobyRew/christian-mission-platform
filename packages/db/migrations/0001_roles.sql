-- The rights of the roles inside this database (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md
-- §3). The roles themselves belong to the whole cluster and are created, with their passwords, by the
-- bootstrap step that runs before the migrations.

do $$
declare
  missing text;
begin
  select string_agg(wanted, ', ')
    into missing
    from unnest(array['web_ro', 'app_rw', 'worker_rw', 'backup_ro']) as wanted
   where not exists (select from pg_roles where rolname = wanted);
  if missing is not null then
    raise exception 'the roles % do not exist: run the bootstrap step before the migrations', missing;
  end if;
end
$$;

-- Nobody connects to this database or uses its schema but the roles named here. The role that owns the
-- database, migrator, keeps every right on it.
do $$
begin
  execute format('revoke all on database %I from public', current_database());
  execute format(
    'grant connect on database %I to web_ro, app_rw, worker_rw, backup_ro',
    current_database()
  );
end
$$;

revoke all on schema public from public;
grant usage on schema public to web_ro, app_rw, worker_rw, backup_ro;

-- A function is executable by the roles a migration names, not by everyone. The rule is set for the whole
-- database: a rule set for one schema can add to the rights everyone has by default and cannot take away.
alter default privileges revoke execute on functions from public;

-- backup_ro reads every table and sequence, those to come included, and the ledger the runner made before
-- this migration.
alter default privileges in schema public grant select on tables to backup_ro;
alter default privileges in schema public grant select on sequences to backup_ro;
grant select on schema_migration to backup_ro;
