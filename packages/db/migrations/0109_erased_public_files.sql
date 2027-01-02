-- docs/hardening.md, "Hardening review H7", erasure of public copies: the public copies of a photograph that an
-- erasure deletes.
--
-- What was at fault: the erasure of a person and the deletion of a season delete the row of a testimonial's
-- photograph (`lifecycle_free_assets`, 0055) and gave the worker the keys of its private files alone. The names of its
-- public copies stand in that same row and went with it, so the copies of a published photograph stayed in the public
-- store, where `/files/<name>` answers them to anyone, and nothing knew their names any more.
--
-- What changes: the names are kept in `erased_public_file`, in the transaction that deletes the row. The worker asks
-- for them every minute, deletes each file that no published asset names, and only then deletes the row here: a file
-- the store did not delete, or a run that ended half way, is tried again in the next one. The functions that carry out
-- the erasures give what they gave before.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The copies still to be deleted.
-- ---------------------------------------------------------------------------------------------------------

-- A row for each copy of each deleted asset, and not one for each name: two assets of one file share their copies, and
-- the row of an erasure that commits while another's copies are being deleted must not go with theirs.
--
-- Class C2: a name is the address of somebody's photograph for as long as the file stands. It names no person and no
-- asset. Row security is forced and no service holds a grant on the table: `worker_rw` reads and deletes through the
-- two functions below, under `retention`.
create table erased_public_file (
  id uuid primary key default gen_random_uuid(),
  -- The name of a copy in the public store, as `media_asset` holds it (0005).
  name text not null check (name ~ '^[0-9a-f]{32}\.(avif|webp|pdf)$'),
  erased_at timestamptz not null default now()
);

alter table erased_public_file enable row level security;
alter table erased_public_file force row level security;

-- The functions are the owner's, and forced row security holds for the owner. A name is kept wherever the owner's
-- function deletes an asset; it is read and deleted under `retention` alone.
create policy erased_public_file_lifecycle on erased_public_file
  for all to migrator
  using (lifecycle_removes())
  with check (true);

-- ---------------------------------------------------------------------------------------------------------
-- 2. The names kept when a row goes.
-- ---------------------------------------------------------------------------------------------------------

-- 0055, which also keeps the names of the public copies of each asset it deletes: those of an image stand in its
-- variants, that of a PDF in `public_name`. An asset that is not published has none.
create or replace function lifecycle_free_assets(assets uuid[]) returns text[]
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  asset uuid;
  keys text[] := '{}';
  held jsonb;
  pdf_copy text;
begin
  foreach asset in array coalesce(assets, '{}') loop
    continue when asset is null;
    begin
      delete from public.media_asset m where m.id = asset returning m.variants, m.public_name into held, pdf_copy;
      if found then
        keys := keys || (asset::text || '/original');
        keys := keys || coalesce((
          select array_agg(asset::text || '/' || (v ->> 'width') || '.' || (v ->> 'format'))
            from jsonb_array_elements(coalesce(held, '[]'::jsonb)) v
        ), '{}');
        insert into public.erased_public_file (name)
        select v ->> 'public_name'
          from jsonb_array_elements(coalesce(held, '[]'::jsonb)) v
         where v ->> 'public_name' is not null
        union
        select pdf_copy where pdf_copy is not null;
      end if;
    exception when foreign_key_violation then
      -- Another row names it: it stays.
      null;
    end;
  end loop;
  return keys;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. What the worker asks, under `retention` alone.
-- ---------------------------------------------------------------------------------------------------------

-- The copies still to be deleted, the oldest first, and whether a published asset names the same file, which then
-- stays. Asked under the lock of the public store (packages/media/src/assets.ts), so that the answer holds until the
-- transaction that deletes the files ends. Nothing in any other context.
create function erased_public_files()
returns table (id uuid, name text, used boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select f.id, f.name,
         exists (
           select from public.media_asset m
            where m.visibility = 'public'
              and (m.public_name = f.name
                   or m.variants @> jsonb_build_array(jsonb_build_object('public_name', f.name)))
         )
    from public.erased_public_file f
   where public.lifecycle_removes()
   order by f.erased_at, f.id
$$;

-- Forgets the copies whose files were deleted or stay for another asset, and gives how many.
create function erased_public_files_done(done uuid[]) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  forgotten integer;
begin
  if not public.lifecycle_removes() then
    return 0;
  end if;
  delete from public.erased_public_file f where f.id = any (erased_public_files_done.done);
  get diagnostics forgotten = row_count;
  return forgotten;
end
$$;

revoke execute on function erased_public_files(), erased_public_files_done(uuid[]) from public;
grant execute on function erased_public_files(), erased_public_files_done(uuid[]) to worker_rw;
