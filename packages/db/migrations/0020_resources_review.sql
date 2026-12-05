-- Public resources (docs/slices/P1-08.md), after their review: three ways the rule "published means
-- visible" (decision 7) could be passed by a role that holds more rights than a service, and the fixed
-- search path the functions of 0017 were to carry.

-- ---------------------------------------------------------------------------------------------------------
-- A row moved from one resource to another is checked against the resource it left as well. The trigger
-- of 0017 read the new row alone, so an update of `resource_id` could leave a published resource without
-- an item, or with tags of draft seasons only.
-- ---------------------------------------------------------------------------------------------------------

create or replace function resource_visible() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  targets uuid[];
  target uuid;
begin
  if tg_table_name = 'resource' then
    if tg_op = 'DELETE' then
      return null;
    end if;
    targets := array[new.id];
  elsif tg_op = 'INSERT' then
    targets := array[new.resource_id];
  elsif tg_op = 'DELETE' then
    targets := array[old.resource_id];
  else
    -- A tag or an item: the resource it belonged to, and the one it belongs to now when that is another.
    targets := array[old.resource_id, new.resource_id];
  end if;

  foreach target in array targets loop
    if not exists (select from public.resource r where r.id = target and r.published_at is not null) then
      continue;
    end if;
    if not exists (select from public.resource_item i where i.resource_id = target) then
      raise exception 'A published resource has a file or a link'
        using errcode = '23514', constraint = 'resource_visible';
    end if;
    if exists (select from public.resource_season t where t.resource_id = target)
       and not exists (
         select from public.resource_season t
           join public.season s on s.id = t.season_id
          where t.resource_id = target and s.state <> 'draft'
       ) then
      raise exception 'A published resource is tagged with no season or with one out of draft'
        using errcode = '23514', constraint = 'resource_visible';
    end if;
  end loop;
  return null;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Emptying the items or the tags at once passes every row trigger: it is refused, as it is for `resource`.
-- ---------------------------------------------------------------------------------------------------------

create function resource_part_truncate() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'The items and the tags of resources are not truncated'
    using errcode = '23514', constraint = 'resource_visible';
end
$$;

create trigger resource_item_truncate
  before truncate on resource_item
  for each statement execute function resource_part_truncate();
create trigger resource_season_truncate
  before truncate on resource_season
  for each statement execute function resource_part_truncate();
alter table resource_item enable always trigger resource_item_truncate;
alter table resource_season enable always trigger resource_season_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- A fixed search path on the functions of 0017, as its specification asks.
-- ---------------------------------------------------------------------------------------------------------

alter function resource_item_guard() set search_path = pg_catalog, public;
alter function resource_guard() set search_path = pg_catalog, public;
alter function asset_in_public_use(uuid) set search_path = pg_catalog, public;
