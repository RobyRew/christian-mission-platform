-- The files the platform keeps (docs/slices/P1-03.md, docs/plan/03-data-and-permissions.md §2,
-- docs/plan/02-architecture.md §5). A row holds facts about one file: what it is, how large, whether the
-- variants of an image were made, whether it is published. The bytes are in the file stores. Who may open a
-- file is decided by the row that refers to it and by the route that serves it, so the table has no row
-- security; the public site reads published files through the view at the end and nothing of the table.

-- The variants of an image: a list of at most 12 objects, each with a format (avif or webp), a width, a
-- height and a size in bytes, whole numbers above zero, and, once published, the name of its public copy.
-- No key but those five, no width above the source's when that is known, no two variants of one format and
-- width. Anything else is false, never null: a check that is null passes. A `case` stands wherever a later
-- test would raise an error on a value an earlier one has not yet turned away, since the order of the
-- parts of an `and` is not promised.
create function is_media_variants(variants jsonb, source_width integer) returns boolean
language sql immutable
as $$
  select case
    when variants is null or jsonb_typeof(variants) <> 'array' then false
    when jsonb_array_length(variants) > 12 then false
    else
      not exists (
        select
          from jsonb_array_elements(variants) as item (variant)
         where not coalesce(
           case
             when jsonb_typeof(item.variant) <> 'object' then false
             else
               item.variant - array['format', 'width', 'height', 'bytes', 'public_name'] = '{}'::jsonb
               and jsonb_typeof(item.variant -> 'format') = 'string'
               and item.variant ->> 'format' in ('avif', 'webp')
               and jsonb_typeof(item.variant -> 'width') = 'number'
               and jsonb_typeof(item.variant -> 'height') = 'number'
               and item.variant ->> 'height' ~ '^[1-9][0-9]{0,5}$'
               and jsonb_typeof(item.variant -> 'bytes') = 'number'
               and item.variant ->> 'bytes' ~ '^[1-9][0-9]{0,11}$'
               and case
                 when item.variant ->> 'width' ~ '^[1-9][0-9]{0,5}$' then
                   source_width is null or (item.variant ->> 'width')::integer <= source_width
                 else false
               end
               and (
                 not item.variant ? 'public_name'
                 or (
                   jsonb_typeof(item.variant -> 'public_name') = 'string'
                   and item.variant ->> 'public_name' ~ '^[0-9a-f]{32}\.(avif|webp)$'
                   and split_part(item.variant ->> 'public_name', '.', 2) = item.variant ->> 'format'
                 )
               )
           end,
           false
         )
      )
      and (
        select count(*) = count(distinct (item.variant ->> 'format') || '/' || (item.variant ->> 'width'))
          from jsonb_array_elements(variants) as item (variant)
      )
  end
$$;

-- A check calls the function as the role that writes the row.
grant execute on function is_media_variants(jsonb, integer) to app_rw, worker_rw;

create table media_asset (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('image', 'pdf')),
  -- Decided from the file's first bytes, never from what an upload says of itself.
  content_type text not null,
  -- The SHA-256 of the file as it was uploaded. Two uploads of one file are two rows.
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size > 0),
  -- The name a download is offered under: one line, without a path. A file that belongs to one person
  -- keeps its name in the row that refers to it, under that row's security, and has none here.
  name text check (length(name) between 1 and 200 and name !~ '[\u0001-\u001F\u007F-\u009F/\\]'),
  -- Of the image turned upright; known once its variants are made.
  width integer check (width > 0),
  height integer check (height > 0),
  -- The work list of the image pipeline: an accepted image waits as pending.
  state text not null default 'pending' check (state in ('pending', 'ready', 'failed')),
  -- Why an image has no variants: it does not decode, it declares more pixels than are taken, or its
  -- original is not in the store.
  failure text check (failure in ('decode', 'pixels', 'missing')),
  variants jsonb not null default '[]',
  -- The name of a published PDF's copy in the public store; an image's copies are named in its variants.
  public_name text check (public_name ~ '^[0-9a-f]{32}\.pdf$'),
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  -- Kept for the storage figures by user. The file outlives the row of who uploaded it.
  uploaded_by uuid references person (id) on delete set null,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  published_at timestamptz,
  constraint media_asset_type check (
    (kind = 'image' and content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif'))
    or (kind = 'pdf' and content_type = 'application/pdf')
  ),
  constraint media_asset_dimensions check ((width is null) = (height is null)),
  constraint media_asset_variants check (is_media_variants(variants, width)),
  -- A PDF has nothing to make: it is ready from the moment it is accepted, with no variant and no size.
  constraint media_asset_pdf check (
    kind = 'image' or (state = 'ready' and variants = '[]' and width is null)
  ),
  constraint media_asset_failure check ((state = 'failed') = (failure is not null)),
  -- An image has its dimensions and its variants exactly when it is ready.
  constraint media_asset_image check (
    kind = 'pdf'
    or case
      when state = 'ready' then width is not null and variants <> '[]'
      else width is null and variants = '[]'
    end
  ),
  constraint media_asset_public_ready check (visibility = 'private' or state = 'ready'),
  constraint media_asset_published check ((visibility = 'public') = (published_at is not null)),
  constraint media_asset_public_name_pdf check (public_name is null or kind = 'pdf'),
  -- Private: nothing of the file is named in the public store. Public: a PDF's copy is named, and every
  -- variant of an image is.
  constraint media_asset_names check (
    case
      when visibility = 'private' then
        public_name is null and not jsonb_path_exists(variants, '$[*].public_name')
      when kind = 'pdf' then public_name is not null
      else not jsonb_path_exists(variants, '$[*] ? (!exists(@.public_name))')
    end
  )
);

create index media_asset_pending on media_asset (created_at) where state = 'pending';
create index media_asset_uploaded_by on media_asset (uploaded_by);
create index media_asset_public_name on media_asset (public_name) where public_name is not null;
-- For the question "does another public file name this copy", asked before a copy is removed.
create index media_asset_variants_names on media_asset using gin (variants jsonb_path_ops);

-- The staff application keeps the rows; the worker reads them and writes what processing an image gives.
grant select, insert, update, delete on media_asset to app_rw;
grant select on media_asset to worker_rw;
grant update (width, height, variants, state, failure, processed_at) on media_asset to worker_rw;

-- What the public site may know of a file: published ones, and of those no hash, name, uploader or time.
create view media_public with (security_barrier) as
  select id, kind, content_type, width, height, variants, public_name
    from media_asset
   where visibility = 'public' and state = 'ready';

grant select on media_public to web_ro;
