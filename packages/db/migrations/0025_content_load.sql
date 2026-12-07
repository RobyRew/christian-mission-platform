-- docs/slices/P1-15.md, part 1: the writes of regions by a person (decision 7), the map of old addresses
-- (decision 12) and the ledger of the content tool (decision 9).

-- ---------------------------------------------------------------------------------------------------------
-- Regions (decision 7, Conflicts found 8): `saveRegion` of packages/season writes them under a context made
-- for seasons.manage for the organisation (P-194). 0016 granted the services `select` only.
-- ---------------------------------------------------------------------------------------------------------

grant insert (key, name, position), update (name, position) on region to app_rw;
grant insert, delete, update (region_id) on country_region to app_rw;

-- Both tables are C1 without row security (0016). The rule of who writes them is held here for every role
-- but one that passes row security (the seed, P-55): a write needs seasons.manage held for the
-- organisation, not for a season or a region. The refusal is a lack of privilege, which the season
-- store reads as `not_allowed`.
create function region_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, public
as $$
begin
  if not public.ctx_has('seasons.manage')
     and not exists (
       select from pg_catalog.pg_roles
        where rolname = current_user and (rolsuper or rolbypassrls)
     ) then
    raise exception 'Regions are written under seasons.manage for the organisation'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger region_guard
  before insert or update on region
  for each row execute function region_guard();
alter table region enable always trigger region_guard;

create trigger country_region_guard
  before insert or update or delete on country_region
  for each row execute function region_guard();
alter table country_region enable always trigger country_region_guard;

-- ---------------------------------------------------------------------------------------------------------
-- Old addresses (decision 12): instance data, written by the content tool from the bundle and read whole by
-- the public site's middleware through the view. Class C1, no row security: an address names no person.
-- ---------------------------------------------------------------------------------------------------------

create table redirect (
  -- An old address as `redirectSource` of packages/core reduces it: the path decoded, in NFC, in lower
  -- case, without its trailing slash (`/` stays `/`), at most 500 code points; and for `/` only, one query
  -- parameter `p` or `page_id` with digits written without a leading zero. A row in any other form could
  -- never match a request.
  source text primary key
    constraint redirect_source check (
      length(source) between 1 and 500
      and source ~ '^/'
      and source = lower(source)
      and source is nfc normalized
      and (source = '/' or source !~ '/$')
      and source !~ '[[:cntrl:]]'
      and (strpos(source, '?') = 0 or source ~ '^/\?(p|page_id)=[1-9][0-9]{0,11}$')
    ),
  -- A path of the site with an optional query of the names `lang`, `season` and `kind`; never `//`. The
  -- tool and the middleware check the target again (each name once, the path a page of the site).
  target text not null
    constraint redirect_target check (
      target ~ '^/[a-z0-9/-]*(\?(lang|season|kind)=[a-z0-9_-]+(&(lang|season|kind)=[a-z0-9_-]+)*)?$'
      and target !~ '^//'
    ),
  created_at timestamptz not null default now()
);

grant select, insert, delete, update (target) on redirect to app_rw;

-- What the public site reads: the map and nothing else of the table.
create view redirect_public with (security_barrier) as
  select r.source, r.target
    from redirect r;

grant select on redirect_public to web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- The content tool's ledger (decision 9): for each item of a bundle, the row it made and a digest of the
-- item and of the bytes of every file it names, so that a second run leaves an unchanged item alone.
-- Class C1, no row security.
-- ---------------------------------------------------------------------------------------------------------

create table content_load (
  item text primary key
    constraint content_load_item check (
      item ~ '^(regions|seasons|pages|resources|contactRoutes|redirects):[a-z0-9][a-z0-9-]{0,59}$'
    ),
  entity text not null
    constraint content_load_entity check (
      entity in ('region', 'season', 'page', 'resource', 'contact_route', 'redirect')
    ),
  -- A UUID, a page key or a redirect's source.
  entity_id text not null
    constraint content_load_entity_id check (length(entity_id) between 1 and 500),
  digest text not null
    constraint content_load_digest check (digest ~ '^[0-9a-f]{64}$'),
  loaded_at timestamptz not null default now()
);

grant select, insert, update (entity_id, digest, loaded_at) on content_load to app_rw;
