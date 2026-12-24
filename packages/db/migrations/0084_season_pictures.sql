-- The pictures of a season that people share (docs/slices/P1-21.md, "The tables").
--
-- 1. `season.place`: the town or region of a season, as visitors read it. Until now a season had no public place.
-- 2. `season_photo`: the photographs staff chose for a season's pictures, three at most.
-- 3. `season_picture`: one row for each JPEG the worker drew into the public store.
-- 4. Two views decide what may be used and what may be seen at this moment. Nothing is withdrawn by a trigger: a
--    photograph unpublished, made private or replaced as hero leaves both views in the same transaction.
-- 5. The named context `season-pictures`, which `worker_rw` alone runs.
-- 6. `media_asset_named` (0073) asks for a season's choice too, whose key does not refuse a file's deletion.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The season's place. Class C1, as the season is.
-- ---------------------------------------------------------------------------------------------------------

alter table season add column place jsonb
  constraint season_place check (place is null or is_translation(place, 60));

grant insert (place), update (place) on season to app_rw;

-- 0016, with `place` last: a view that is replaced keeps its columns in their order.
create or replace view season_public with (security_barrier) as
  select s.id, s.slug, s.name, s.kind, s.state, s.featured, s.time_zone,
         s.registration_opens_on, s.registration_closes_on, s.training_day, s.starts_on, s.ends_on,
         s.evaluation_day, s.training_venue, s.training_address, s.training_hour, s.start_hour,
         case when s.starts_on is not null
           then season_start_instant(s.starts_on, s.start_hour, s.time_zone)
         end as starts_at,
         s.hero_asset_id, s.hero_alt,
         w.headline, w.sentence,
         s.place
    from season s
    left join season_state_text w on w.season_id = s.id and w.state = s.state
   where s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks');

-- ---------------------------------------------------------------------------------------------------------
-- 2. The named context. 0081, with the row of `season-pictures`.
-- ---------------------------------------------------------------------------------------------------------

create or replace function system_context_roles()
returns table (context text, roles text[])
language sql immutable
as $$
  select v.context, v.roles
    from (values
      ('digest',             array['worker_rw']),
      ('campaign-delivery',  array['worker_rw']),
      ('reminders',          array['worker_rw']),
      ('season-advance',     array['worker_rw']),
      ('retention',          array['worker_rw']),
      ('import-link',        array[]::text[]),
      ('guardian-consent',   array['app_rw']),
      ('idp-webhook',        array['app_rw']),
      ('mail-webhook',       array['worker_rw']),
      ('social-sync',        array['worker_rw']),
      ('media-processing',   array['worker_rw']),
      ('mail-delivery',      array['worker_rw']),
      ('contact-alert',      array['worker_rw']),
      ('mail-unsubscribe',   array['app_rw']),
      ('push-delivery',      array['worker_rw']),
      ('page-schedule',      array['worker_rw']),
      ('newsletter-confirm', array['app_rw', 'worker_rw']),
      ('chat-service',       array['app_rw', 'worker_rw']),
      ('fx-rates',           array['worker_rw']),
      ('calendar-feed',      array['app_rw']),
      ('role-invitation',    array['app_rw']),
      ('applicant-code',     array['app_rw']),
      ('season-pictures',    array['worker_rw'])
    ) as v (context, roles)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The photographs chosen and the pictures drawn. Class C2, as `gallery_item` is: their rows name pictures
--    that show people.
-- ---------------------------------------------------------------------------------------------------------

-- Which photographs the pictures of a season may use. At most three: the positions say so.
create table season_photo (
  season_id uuid not null references season (id),
  asset_id uuid not null references media_asset (id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  primary key (season_id, asset_id),
  unique (season_id, position)
);

-- Read when an asset is deleted, which takes its choice with it.
create index season_photo_asset on season_photo (asset_id);

-- One row for each file drawn. The row is there before its file, retired, and is made live once the file stands:
-- a file is never without a row.
create table season_picture (
  id uuid primary key default gen_random_uuid(),
  -- Null: the organisation's card.
  season_id uuid references season (id),
  style text not null check (style in ('photo', 'waves', 'plain', 'night')),
  -- No reference: the row outlives the photograph, so that its file can still be found and deleted.
  photo_asset_id uuid,
  language text not null check (language in ('en', 'ro', 'es')),
  format text not null check (format in ('link', 'story', 'post', 'square')),
  -- The digest of the file's bytes, as every copy of the public store is named.
  name text not null check (name ~ '^[0-9a-f]{32}\.jpg$'),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  bytes integer not null check (bytes between 1 and 600000),
  -- The SHA-256 of everything the drawing was made from.
  recipe text not null check (recipe ~ '^[0-9a-f]{64}$'),
  drawn_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint season_picture_photo check ((style = 'photo') = (photo_asset_id is not null)),
  constraint season_picture_card check (
    season_id is not null or (style = 'waves' and format = 'link' and language = 'en')
  )
);

create unique index season_picture_live
  on season_picture (season_id, style, photo_asset_id, language, format) nulls not distinct
  where retired_at is null;
create index season_picture_name on season_picture (name);

alter table season_photo enable row level security;
alter table season_photo force row level security;
alter table season_picture enable row level security;
alter table season_picture force row level security;

-- ---------------------------------------------------------------------------------------------------------
-- 4. What may be used and what may be seen, asked at each reading.
-- ---------------------------------------------------------------------------------------------------------

-- The chosen photographs that may be used at this moment: public and ready, as `gallery_item_public` asks, and
-- still the season's hero or a published upload of the gallery. Never a post synced from a network.
create view season_photo_usable with (security_barrier) as
  select p.season_id, p.asset_id, p.position
    from season_photo p
    join season s on s.id = p.season_id
    join media_asset a on a.id = p.asset_id and a.kind = 'image'
     and a.visibility = 'public' and a.state = 'ready'
   where s.hero_asset_id = p.asset_id
      or exists (select from gallery_item g
                  where g.asset_id = p.asset_id and g.source = 'upload' and g.published_at is not null);

-- What a visitor may see: the pictures of the featured season and the organisation's card.
create view season_picture_public with (security_barrier) as
  select k.season_id, k.style, k.photo_asset_id, u.position as photo, k.language, k.format,
         k.name, k.width, k.height, k.drawn_at
    from season_picture k
    left join season s on s.id = k.season_id
    left join season_photo_usable u on u.season_id = k.season_id and u.asset_id = k.photo_asset_id
   where k.retired_at is null
     and (k.season_id is null
          or (s.featured
              and s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
              and (k.photo_asset_id is null or u.asset_id is not null)));

-- ---------------------------------------------------------------------------------------------------------
-- 5. Choosing. The gallery's rows ask for `content.manage` (0040), so staff who manage a season read the
--    candidates through the owner's functions, each with the clause of the season inside: outside it no row, and
--    false.
-- ---------------------------------------------------------------------------------------------------------

-- Whether a photograph may be chosen for a season: the condition of `season_photo_usable`, before it is chosen.
create function season_photo_candidate(season uuid, asset uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
           public.ctx_has('seasons.manage')
           or (public.ctx_for('seasons.manage')
               and season_photo_candidate.season = any (public.ctx_seasons())),
           false
         )
     and exists (
           select from public.season s
             join public.media_asset a on a.id = season_photo_candidate.asset and a.kind = 'image'
              and a.visibility = 'public' and a.state = 'ready'
            where s.id = season_photo_candidate.season
              and (s.hero_asset_id = a.id
                   or exists (select from public.gallery_item g
                               where g.asset_id = a.id and g.source = 'upload'
                                 and g.published_at is not null))
         )
$$;

-- The photographs chosen for a season, by position. One that may no longer be used has neither source nor
-- alternative text: it can only be removed.
create function season_photo_list(season uuid)
returns table (asset_id uuid, "position" smallint, source text, alt jsonb, usable boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.asset_id, p.position,
         case when u.asset_id is null then null
              when s.hero_asset_id = p.asset_id then 'hero'
              else 'gallery' end,
         case when u.asset_id is null then null
              when s.hero_asset_id = p.asset_id then s.hero_alt
              else (select g.alt from public.gallery_item g where g.asset_id = p.asset_id) end,
         u.asset_id is not null
    from public.season_photo p
    join public.season s on s.id = p.season_id
    left join public.season_photo_usable u on u.season_id = p.season_id and u.asset_id = p.asset_id
   where p.season_id = season_photo_list.season
     and (public.ctx_has('seasons.manage')
          or (public.ctx_for('seasons.manage') and p.season_id = any (public.ctx_seasons())))
   order by p.position
$$;

-- What may still be chosen for a season: its hero first, then the published uploads of the gallery of any
-- season, newest first, without those chosen.
create function season_photo_candidates(season uuid, most integer, skip integer)
returns table (asset_id uuid, source text, alt jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select c.asset_id, c.source, c.alt
    from (
      select s.hero_asset_id as asset_id, 'hero' as source, s.hero_alt as alt, null::timestamptz as shown_at
        from public.season s
       where s.id = season_photo_candidates.season and s.hero_asset_id is not null
      union all
      select g.asset_id, 'gallery', g.alt, g.published_at
        from public.gallery_item g
       where g.source = 'upload' and g.published_at is not null
         and not exists (select from public.season s
                          where s.id = season_photo_candidates.season and s.hero_asset_id = g.asset_id)
    ) c
    join public.media_asset a on a.id = c.asset_id and a.kind = 'image'
     and a.visibility = 'public' and a.state = 'ready'
   where (public.ctx_has('seasons.manage')
          or (public.ctx_for('seasons.manage')
              and season_photo_candidates.season = any (public.ctx_seasons())))
     and not exists (select from public.season_photo p
                      where p.season_id = season_photo_candidates.season and p.asset_id = c.asset_id)
   order by c.source = 'hero' desc, c.shown_at desc, c.asset_id
   limit greatest(season_photo_candidates.most, 0)
  offset greatest(season_photo_candidates.skip, 0)
$$;

revoke execute on function season_photo_candidate(uuid, uuid) from public;
revoke execute on function season_photo_list(uuid) from public;
revoke execute on function season_photo_candidates(uuid, integer, integer) from public;
grant execute on function season_photo_candidate(uuid, uuid) to app_rw;
grant execute on function season_photo_list(uuid) to app_rw;
grant execute on function season_photo_candidates(uuid, integer, integer) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 6. Rights.
-- ---------------------------------------------------------------------------------------------------------

-- The views and the functions above read as the owner, whom forced row security holds too.
create policy season_photo_owner on season_photo for select to migrator using (true);
create policy season_picture_owner on season_picture for select to migrator using (true);

-- Whoever manages the season chooses for it. A photograph is added or removed, never changed.
create policy season_photo_read on season_photo
  for select to app_rw
  using (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  );
create policy season_photo_add on season_photo
  for insert to app_rw
  with check (
    (
      ctx_has('seasons.manage')
      or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
    )
    and season_photo_candidate(season_id, asset_id)
  );
create policy season_photo_remove on season_photo
  for delete to app_rw
  using (
    ctx_has('seasons.manage')
    or (ctx_for('seasons.manage') and season_id = any (ctx_seasons()))
  );
grant select, insert, delete on season_photo to app_rw;

-- The job that draws, under its own context alone.
create policy season_picture_draw on season_picture
  for all to worker_rw
  using (ctx_system() = 'season-pictures')
  with check (ctx_system() = 'season-pictures');
grant select, insert, update, delete on season_picture to worker_rw;

grant select on season_photo_usable to worker_rw;
grant select on season_picture_public to app_rw, web_ro;

-- ---------------------------------------------------------------------------------------------------------
-- 7. Which files another row names. 0073 tries the deletion, which a key to `media_asset` refuses; the key of a
--    choice takes the choice with it instead, so a photograph that a choice alone still names (a hero that was
--    replaced) was told as free. It could become the photograph of a receipt, which whoever manages the season
--    would then open as a chosen one. The choices are asked first.
-- ---------------------------------------------------------------------------------------------------------

create or replace function media_asset_named(asset uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (select from public.season_photo p where p.asset_id = asset) then
    return true;
  end if;
  begin
    delete from public.media_asset m where m.id = asset;
    raise exception 'The deletion is only tried' using errcode = 'MATRY';
  exception
    when foreign_key_violation then
      return true;
    when sqlstate 'MATRY' then
      return false;
  end;
end
$$;
