-- Public resources (docs/slices/P1-08.md): lessons, songs, planning documents and games, each with one PDF
-- or link per language and any number of season tags. A resource is published only while it is visible,
-- and its PDFs are public exactly while it is published; the public site reads three views.

-- ---------------------------------------------------------------------------------------------------------
-- The tables (decisions 2 to 6, 11, 16 and 17). Class C1, without row security: the organisation's
-- material, which names no person.
-- ---------------------------------------------------------------------------------------------------------

create table resource (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('lesson', 'song', 'planning', 'game')),
  title jsonb not null check (is_translation(title, 120)),
  description jsonb check (description is null or is_translation(description, 600)),
  position integer not null check (position >= 1),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  -- Deferred, so that two rows swap their places in one transaction (decision 11).
  constraint resource_kind_position unique (kind, position) deferrable initially deferred
);

create table resource_season (
  resource_id uuid not null references resource (id) on delete cascade,
  season_id uuid not null references season (id),
  primary key (resource_id, season_id)
);

create index resource_season_season on resource_season (season_id);

create table resource_item (
  resource_id uuid not null references resource (id) on delete cascade,
  locale text not null check (locale in ('en', 'ro', 'es')),
  -- No cascade: deleting an asset that an item names is refused, which `deleteAsset` reads as `in_use`.
  asset_id uuid references media_asset (id),
  -- The code's `safeHref` is the rule (P-177); this check is its second layer.
  url text check (url is null or (url ~ '^(https://|/)' and length(url) <= 2000 and url !~ '\s')),
  constraint resource_item_one_target check ((asset_id is null) <> (url is null)),
  primary key (resource_id, locale)
);

create index resource_item_asset on resource_item (asset_id);

-- ---------------------------------------------------------------------------------------------------------
-- The rules the tables hold for every role (decisions 5, 7 and 16).
-- ---------------------------------------------------------------------------------------------------------

-- An item's file is a PDF of the media library.
create function resource_item_guard() returns trigger
language plpgsql
as $$
begin
  if new.asset_id is not null
     and not exists (select from public.media_asset a where a.id = new.asset_id and a.kind = 'pdf') then
    raise exception 'The file of a resource is a PDF'
      using errcode = '23514', constraint = 'resource_item_guard';
  end if;
  return new;
end
$$;

create trigger resource_item_guard
  before insert or update on resource_item
  for each row execute function resource_item_guard();
alter table resource_item enable always trigger resource_item_guard;

-- A published resource is visible: it has an item, and either no tag or a tag of a season out of draft.
-- Checked at the end of the transaction, so that a resource is published, tagged and given its items in
-- any order inside one. A season never goes back to draft (P-193), so no change of a season breaks it.
create function resource_visible() returns trigger
language plpgsql
as $$
declare
  resource uuid;
begin
  if tg_table_name = 'resource' then
    if tg_op = 'DELETE' then
      return null;
    end if;
    resource := new.id;
  elsif tg_op = 'DELETE' then
    resource := old.resource_id;
  else
    resource := new.resource_id;
  end if;

  if not exists (select from public.resource r where r.id = resource and r.published_at is not null) then
    return null;
  end if;
  if not exists (select from public.resource_item i where i.resource_id = resource) then
    raise exception 'A published resource has a file or a link'
      using errcode = '23514', constraint = 'resource_visible';
  end if;
  if exists (select from public.resource_season t where t.resource_id = resource)
     and not exists (
       select from public.resource_season t
         join public.season s on s.id = t.season_id
        where t.resource_id = resource and s.state <> 'draft'
     ) then
    raise exception 'A published resource is tagged with no season or with one out of draft'
      using errcode = '23514', constraint = 'resource_visible';
  end if;
  return null;
end
$$;

create constraint trigger resource_visible
  after insert or update or delete on resource
  deferrable initially deferred
  for each row execute function resource_visible();
create constraint trigger resource_season_visible
  after insert or update or delete on resource_season
  deferrable initially deferred
  for each row execute function resource_visible();
create constraint trigger resource_item_visible
  after insert or update or delete on resource_item
  deferrable initially deferred
  for each row execute function resource_visible();
alter table resource enable always trigger resource_visible;
alter table resource_season enable always trigger resource_season_visible;
alter table resource_item enable always trigger resource_item_visible;

-- A published resource is withdrawn before it is deleted, which withdraws its files; nothing truncates.
create function resource_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The resources are not truncated'
      using errcode = '23514', constraint = 'resource_guard';
  end if;
  if old.published_at is not null then
    raise exception 'A published resource is withdrawn before it is deleted'
      using errcode = '23514', constraint = 'resource_guard';
  end if;
  return old;
end
$$;

create trigger resource_guard
  before delete on resource
  for each row execute function resource_guard();
create trigger resource_guard_truncate
  before truncate on resource
  for each statement execute function resource_guard();
alter table resource enable always trigger resource_guard;
alter table resource enable always trigger resource_guard_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- Public use (decision 10): a current page revision's picture, a public season's hero, or the PDF of a
-- published resource. Every withdrawal asks this one question under the lock of public use.
-- ---------------------------------------------------------------------------------------------------------

create or replace function asset_in_public_use(asset uuid) returns boolean
language sql stable
as $$
  select exists (
           select from public.page_revision_media m
             join public.page_revision r on r.id = m.revision_id
            where m.asset_id = asset
              and r.status = 'published'
              and r.number = (
                select max(latest.number) from public.page_revision latest
                 where latest.page_id = r.page_id and latest.status = 'published'
              )
         )
      or exists (
           select from public.season s
            where s.hero_asset_id = asset
              and s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
         )
      or exists (
           select from public.resource_item i
             join public.resource r on r.id = i.resource_id
            where i.asset_id = asset
              and r.published_at is not null
         )
$$;

-- ---------------------------------------------------------------------------------------------------------
-- What the public site reads (decision 12): published resources, their tags of seasons out of draft, and
-- their items whose file is public and ready. Never the tables, an unpublished resource or a draft season.
-- ---------------------------------------------------------------------------------------------------------

create view resource_public with (security_barrier) as
  select r.id, r.kind, r.title, r.description, r.position
    from resource r
   where r.published_at is not null;

create view resource_season_public with (security_barrier) as
  select t.resource_id, s.slug, s.name, s.starts_on, s.state = 'archived' as archived
    from resource_season t
    join resource r on r.id = t.resource_id and r.published_at is not null
    join season s on s.id = t.season_id
   where s.state <> 'draft';

create view resource_item_public with (security_barrier) as
  select i.resource_id, i.locale, i.url, a.public_name, a.byte_size
    from resource_item i
    join resource r on r.id = i.resource_id and r.published_at is not null
    left join media_asset a on a.id = i.asset_id
   where i.url is not null
      or (a.visibility = 'public' and a.state = 'ready');

grant select on resource_public, resource_season_public, resource_item_public to web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- Rights, by column (decision 16). The worker reads nothing of the resources.
-- ---------------------------------------------------------------------------------------------------------

grant select, delete on resource to app_rw;
grant insert (kind, title, description, position) on resource to app_rw;
grant update (kind, title, description, position, version, updated_at, published_at) on resource to app_rw;
grant select, insert, delete on resource_season to app_rw;
grant select, insert, delete on resource_item to app_rw;
grant update (asset_id, url) on resource_item to app_rw;
