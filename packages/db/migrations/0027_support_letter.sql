-- The template of a support letter as a kind of resource (docs/slices/P1-07.md, part 3): tagged with a season
-- and with a file for each language, as every other resource is, and drawn on Get involved besides the list
-- of the resources.
alter table resource drop constraint resource_kind_check;
alter table resource add constraint resource_kind_check
  check (kind in ('lesson', 'song', 'planning', 'game', 'support_letter'));
