-- Page content (docs/slices/P1-04.md, docs/plan/03-data-and-permissions.md §2 "Content", PUB-03): pages made
-- of blocks, kept as rows. A page has at most one draft and a history of published revisions; the current
-- revision is the published one with the highest number. Drafts are internal (class C1); what is published
-- is public, and the public site reads it through a view and nothing else. No row here is personal data, so
-- the tables have no row security.

-- One row per page. Which keys exist is a list in code; the table holds their form.
create table page (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z][a-z0-9-]{0,39}$'),
  created_at timestamptz not null default now()
);

create table page_revision (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references page (id),
  number integer not null check (number >= 1),
  status text not null default 'draft' check (status in ('draft', 'published')),
  -- The blocks, as the block library describes them; the library checks their shape, the table their size.
  blocks jsonb not null,
  created_by uuid not null references person (id),
  -- Raised by one by every write of the row: an editor saves against the number it read, so that two
  -- people editing one page lose no work silently. A number, because a time read by the application no
  -- longer equals the one stored (microseconds against milliseconds).
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references person (id),
  -- The `case` keeps the length of an array from being asked of a value that is none.
  constraint page_revision_blocks check (
    case when jsonb_typeof(blocks) = 'array' then jsonb_array_length(blocks) <= 30 else false end
    and octet_length(blocks::text) <= 262144
  ),
  constraint page_revision_published check (
    (status = 'published') = (published_at is not null)
    and (status = 'published') = (published_by is not null)
  ),
  constraint page_revision_number unique (page_id, number)
);

-- One draft at a time for a page.
create unique index page_revision_one_draft on page_revision (page_id) where status = 'draft';

-- Which pictures a revision uses. A file that a revision uses cannot be deleted: the key refuses it. The
-- rows of a draft are rewritten with every save; the rows of a published revision stay as they were.
create table page_revision_media (
  revision_id uuid not null references page_revision (id) on delete cascade,
  asset_id uuid not null references media_asset (id),
  primary key (revision_id, asset_id)
);

create index page_revision_media_asset on page_revision_media (asset_id);

-- The rules of what is published are held here and not only in the application: no role, the owner and a
-- superuser included, changes or removes a published revision or the pictures it names, renames or removes
-- a page, or empties one of the three tables, for as long as the triggers stand.
create function page_guard() returns trigger
language plpgsql
as $$
begin
  raise exception 'a page is never renamed or removed'
    using errcode = '23514', constraint = 'page_guard';
end
$$;

create function page_revision_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'page_revision holds published revisions: it is never emptied'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if old.status = 'published' then
    raise exception 'a published revision is never changed or removed: a later edit is a new revision'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.id is distinct from old.id
    or new.page_id is distinct from old.page_id
    or new.number is distinct from old.number
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
  then
    raise exception 'the id, page, number and author of a revision never change'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'every write of a draft raises its version by one'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  return new;
end
$$;

create function page_revision_media_guard() returns trigger
language plpgsql
as $$
declare
  revision uuid;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'page_revision_media names the pictures of published revisions: it is never emptied'
      using errcode = '23514', constraint = 'page_revision_media_guard';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'a row of page_revision_media is written and removed, never changed'
      using errcode = '23514', constraint = 'page_revision_media_guard';
  end if;
  revision := case when tg_op = 'DELETE' then old.revision_id else new.revision_id end;
  -- When a draft is deleted its rows go with it, and the draft is no longer there to be found.
  if exists (select 1 from public.page_revision r where r.id = revision and r.status = 'published') then
    raise exception 'the pictures of a published revision are as they were when it was published'
      using errcode = '23514', constraint = 'page_revision_media_guard';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

create trigger page_guard_row
  before update or delete on page
  for each row execute function page_guard();
create trigger page_guard_truncate
  before truncate on page
  for each statement execute function page_guard();

create trigger page_revision_guard_row
  before update or delete on page_revision
  for each row execute function page_revision_guard();
create trigger page_revision_guard_truncate
  before truncate on page_revision
  for each statement execute function page_revision_guard();

create trigger page_revision_media_guard_row
  before insert or update or delete on page_revision_media
  for each row execute function page_revision_media_guard();
create trigger page_revision_media_guard_truncate
  before truncate on page_revision_media
  for each statement execute function page_revision_media_guard();

-- "Always": the triggers also fire in a session that says it replays changes from elsewhere.
alter table page enable always trigger page_guard_row;
alter table page enable always trigger page_guard_truncate;
alter table page_revision enable always trigger page_revision_guard_row;
alter table page_revision enable always trigger page_revision_guard_truncate;
alter table page_revision_media enable always trigger page_revision_media_guard_row;
alter table page_revision_media enable always trigger page_revision_media_guard_truncate;

-- By column: the staff application names a new page by its key, and a new revision by its page, its number,
-- its blocks and its author; later it changes the blocks of a draft and publishes it. The id, the status of
-- a new row and the times are not its to give. The worker gets nothing until scheduling asks for it.
grant select on page to app_rw;
grant insert (key) on page to app_rw;
grant select, delete on page_revision to app_rw;
grant insert (page_id, number, blocks, created_by) on page_revision to app_rw;
grant update (status, blocks, version, updated_at, published_at, published_by) on page_revision to app_rw;
grant select, insert, delete on page_revision_media to app_rw;

-- What the public site may know of a page: the blocks of its current published revision and when it was
-- published; no id, number, author or draft.
create view page_public with (security_barrier) as
  select p.key, r.blocks, r.published_at
    from page p
    join page_revision r on r.page_id = p.id
   where r.status = 'published'
     and r.number = (
       select max(latest.number)
         from page_revision latest
        where latest.page_id = p.id and latest.status = 'published'
     );

grant select on page_public to web_ro;
