-- A season's forms as data (docs/slices/P1-11.md, docs/plan/03-data-and-permissions.md §2,
-- docs/plan/01-product.md APL-05): the questions of an application, a survey, a testimonial or a travel
-- form, in versions. A draft may change and be discarded. A published version never changes, and every
-- response records the version it answered; "current" is the published row with the highest version. The
-- table holds questions, not answers, so it has no row security.

create table form_definition (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  kind text not null check (kind in ('application', 'survey', 'testimonial', 'travel')),
  version integer not null check (version >= 1),
  status text not null default 'draft' check (status in ('draft', 'published')),
  -- The questions, as the form engine describes them; the engine checks their shape, the table their size.
  schema jsonb not null,
  created_by uuid not null references person (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references person (id),
  -- The `case` keeps the length of an array from being asked of a value that is none.
  constraint form_definition_schema check (
    case
      when jsonb_typeof(schema) = 'object' and jsonb_typeof(schema -> 'questions') = 'array' then
        jsonb_array_length(schema -> 'questions') <= 40
      else false
    end
    and octet_length(schema::text) <= 262144
  ),
  constraint form_definition_published check (
    (status = 'published') = (published_at is not null)
    and (status = 'published') = (published_by is not null)
  ),
  constraint form_definition_version unique (season_id, kind, version)
);

-- One draft at a time for a season and a kind.
create unique index form_definition_one_draft on form_definition (season_id, kind) where status = 'draft';

-- The rule of a published version is held here and not only in the application: no role, the owner and a
-- superuser included, changes or removes a published row, changes what a row is the definition of, or
-- empties the table, for as long as the triggers stand. Taking a trigger away is a change of the schema,
-- which only a migration makes.
create function form_definition_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'form_definition holds published versions: it is never emptied';
  end if;
  if old.status = 'published' then
    raise exception 'a published form_definition is never changed or removed: a later edit is a new version';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.id is distinct from old.id
    or new.season_id is distinct from old.season_id
    or new.kind is distinct from old.kind
    or new.version is distinct from old.version
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
  then
    raise exception 'the id, season, kind, version and author of a form_definition never change';
  end if;
  return new;
end
$$;

create trigger form_definition_guard_row
  before update or delete on form_definition
  for each row execute function form_definition_guard();

create trigger form_definition_guard_truncate
  before truncate on form_definition
  for each statement execute function form_definition_guard();

-- "Always": the triggers also fire in a session that says it replays changes from elsewhere.
alter table form_definition enable always trigger form_definition_guard_row;
alter table form_definition enable always trigger form_definition_guard_truncate;

-- By column: the staff application names what a new row is the definition of and who wrote it, and later
-- changes its questions and publishes it. The id, the status of a new row and the times of a publication it
-- has not made are not its to give.
grant select, delete on form_definition to app_rw;
grant insert (season_id, kind, version, schema, created_by) on form_definition to app_rw;
grant update (status, schema, updated_at, published_at, published_by) on form_definition to app_rw;
grant select on form_definition to worker_rw;
