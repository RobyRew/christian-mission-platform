-- docs/slices/P2-05.md: resources by access level, songs with their lyrics, audio and set lists, and the flag
-- of what a device keeps for reading offline (POR-02, POR-03, OFF-02).
--
-- What the database holds here, whoever wrote the statements: a resource below the public level never reaches
-- the public site's views or counts as a file in public use; a song is a resource of the kind song, and a
-- resource with a song's rows stays one; a song's file is audio, and audio is never public; a published song
-- is visible with a file, a link or its lyrics; a set list holds songs, each once, in places unique in their
-- season. Who reads what in the portal is one function, `resource_readable`, which every read of the portal
-- asks under the reader's context.
--
-- The new tables are class C1 without row security, as the resource tables they extend (P-215): they hold the
-- organisation's material and name no person.

-- ---------------------------------------------------------------------------------------------------------
-- Audio, a kind of upload of its own (choice 5): an MP3 or AAC in an MP4 container, ready at its acceptance
-- as a PDF is, and private always: the portal serves it after its guard.
-- ---------------------------------------------------------------------------------------------------------

alter table media_asset drop constraint media_asset_kind_check;
alter table media_asset
  add constraint media_asset_kind_check check (kind in ('image', 'pdf', 'audio'));

alter table media_asset drop constraint media_asset_type;
alter table media_asset
  add constraint media_asset_type check (
    (kind = 'image' and content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif'))
    or (kind = 'pdf' and content_type = 'application/pdf')
    or (kind = 'audio' and content_type in ('audio/mpeg', 'audio/mp4'))
  );

-- An image has its dimensions and its variants exactly when it is ready; a PDF and an audio file have none.
alter table media_asset drop constraint media_asset_image;
alter table media_asset
  add constraint media_asset_image check (
    kind <> 'image'
    or case
      when state = 'ready' then width is not null and variants <> '[]'
      else width is null and variants = '[]'
    end
  );

alter table media_asset
  add constraint media_asset_audio_private check (
    kind <> 'audio' or (visibility = 'private' and public_name is null)
  );

-- ---------------------------------------------------------------------------------------------------------
-- The level and the offline flag of a resource (POR-02, OFF-02; choices 1 and 8).
-- ---------------------------------------------------------------------------------------------------------

alter table resource
  add column access_level text not null default 'public'
    check (access_level in ('public', 'missionaries', 'leaders')),
  add column offline boolean not null default false;

grant insert (access_level, offline) on resource to app_rw;
grant update (access_level, offline) on resource to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Songs (POR-03): a resource of the kind song, its audio file and video link, and its lyrics per language
-- with the chords optional.
-- ---------------------------------------------------------------------------------------------------------

create table song (
  resource_id uuid primary key references resource (id) on delete cascade,
  -- No cascade: deleting an asset a song names is refused, which `deleteAsset` reads as `in_use`.
  audio_asset_id uuid references media_asset (id),
  -- An `https:` address without a space; the code's `safeHref` is the rule, this check its second layer.
  video_url text check (
    video_url is null
    or (video_url ~ '^https://' and length(video_url) <= 2000 and video_url !~ '\s')
  )
);

create index song_audio on song (audio_asset_id);

create table song_lyrics (
  resource_id uuid not null references song (resource_id) on delete cascade,
  locale text not null check (locale in ('en', 'ro', 'es')),
  -- Lines kept as written: a line feed is the only control character.
  lyrics text not null check (
    char_length(lyrics) between 1 and 20000
    and lyrics !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  chords text check (
    chords is null
    or (char_length(chords) between 1 and 20000 and chords !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]')
  ),
  primary key (resource_id, locale)
);

-- A season's set list: its songs in order. A song's place is unique in its season, checked at the end of the
-- transaction so that two songs swap their places in one.
create table season_setlist (
  season_id uuid not null references season (id),
  resource_id uuid not null references song (resource_id) on delete cascade,
  position integer not null check (position between 1 and 100),
  primary key (season_id, resource_id),
  constraint season_setlist_position unique (season_id, position) deferrable initially deferred
);

create index season_setlist_resource on season_setlist (resource_id);

-- A song is a resource of the kind song, and its file is audio.
create function song_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not exists (select from public.resource r where r.id = new.resource_id and r.kind = 'song') then
    raise exception 'A song is a resource of the kind song'
      using errcode = '23514', constraint = 'song_guard';
  end if;
  if new.audio_asset_id is not null
     and not exists (
       select from public.media_asset a where a.id = new.audio_asset_id and a.kind = 'audio'
     ) then
    raise exception 'The file of a song is audio'
      using errcode = '23514', constraint = 'song_audio';
  end if;
  return new;
end
$$;

create trigger song_guard
  before insert or update on song
  for each row execute function song_guard();
alter table song enable always trigger song_guard;

-- A resource that holds a song's rows stays a song: its lyrics, its audio and its places in set lists are
-- not dropped by a change of kind.
create function resource_song_kind() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.kind = 'song' and new.kind <> 'song'
     and exists (select from public.song s where s.resource_id = new.id) then
    raise exception 'A resource with the rows of a song stays a song'
      using errcode = '23514', constraint = 'resource_song_kind';
  end if;
  return new;
end
$$;

create trigger resource_song_kind
  before update of kind on resource
  for each row execute function resource_song_kind();
alter table resource enable always trigger resource_song_kind;

-- Emptying a song's rows at once passes every row trigger: it is refused, as it is for the resources.
create function song_truncate() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'The songs and their lyrics are not truncated'
    using errcode = '23514', constraint = 'resource_visible';
end
$$;

create trigger song_truncate
  before truncate on song
  for each statement execute function song_truncate();
create trigger song_lyrics_truncate
  before truncate on song_lyrics
  for each statement execute function song_truncate();
alter table song enable always trigger song_truncate;
alter table song_lyrics enable always trigger song_lyrics_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- Published means visible (P1-08, decision 7), with a song's lyrics (choice 4): a published resource has a
-- file or a link, or is a song with lyrics in one language; and either no tag or a tag out of draft.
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
    -- A tag, an item or lyrics: the resource it belonged to, and the one it belongs to now.
    targets := array[old.resource_id, new.resource_id];
  end if;

  foreach target in array targets loop
    if not exists (select from public.resource r where r.id = target and r.published_at is not null) then
      continue;
    end if;
    if not exists (select from public.resource_item i where i.resource_id = target)
       and not exists (select from public.song_lyrics l where l.resource_id = target) then
      raise exception 'A published resource has a file, a link or the lyrics of a song'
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

create constraint trigger song_lyrics_visible
  after insert or update or delete on song_lyrics
  deferrable initially deferred
  for each row execute function resource_visible();
alter table song_lyrics enable always trigger song_lyrics_visible;

-- ---------------------------------------------------------------------------------------------------------
-- The public site reads the public level alone (choice 3); a PDF is in public use only for a published
-- resource at that level. Same columns as 0017, so each view is replaced in place.
-- ---------------------------------------------------------------------------------------------------------

create or replace function asset_in_public_use(asset uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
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
              and r.access_level = 'public'
         )
$$;

-- A public song with lyrics and no file or link has nothing the public site shows: it is left out there.
create or replace view resource_public with (security_barrier) as
  select r.id, r.kind, r.title, r.description, r.position
    from resource r
   where r.published_at is not null
     and r.access_level = 'public'
     and exists (select from resource_item i where i.resource_id = r.id);

create or replace view resource_season_public with (security_barrier) as
  select t.resource_id, s.slug, s.name, s.starts_on, s.state = 'archived' as archived
    from resource_season t
    join resource r on r.id = t.resource_id and r.published_at is not null and r.access_level = 'public'
    join season s on s.id = t.season_id
   where s.state <> 'draft';

create or replace view resource_item_public with (security_barrier) as
  select i.resource_id, i.locale, i.url, a.public_name, a.byte_size
    from resource_item i
    join resource r on r.id = i.resource_id and r.published_at is not null and r.access_level = 'public'
    left join media_asset a on a.id = i.asset_id
   where i.url is not null
      or (a.visibility = 'public' and a.state = 'ready');

-- ---------------------------------------------------------------------------------------------------------
-- Who reads what in the portal (choices 1 and 2).
-- ---------------------------------------------------------------------------------------------------------

-- The context was made for `permission` and reaches the season: held for the organisation, for the season,
-- or in a team of the season (a Team Leader's `teams.read`).
create function portal_reach(permission text, season uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_for(permission), false)
     and (
       coalesce(public.ctx_has(permission), false)
       or coalesce(portal_reach.season = any (public.ctx_seasons()), false)
       or exists (
         select from unnest(public.ctx_teams()) as held (team)
          where public.team_season(held.team) = portal_reach.season
       )
     )
$$;

-- A resource the context opens in the portal of a season: published; the season out of draft; tagged with
-- that season or with none; its level's permission in reach there (`leaders`: `teams.read`; the others:
-- `portal.read`).
create function resource_readable(resource uuid, season uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.resource r
      join public.season s on s.id = resource_readable.season
     where r.id = resource_readable.resource
       and r.published_at is not null
       and s.state <> 'draft'
       and (
         not exists (select from public.resource_season t where t.resource_id = r.id)
         or exists (
           select from public.resource_season t where t.resource_id = r.id and t.season_id = s.id
         )
       )
       and public.portal_reach(
         case r.access_level when 'leaders' then 'teams.read' else 'portal.read' end,
         s.id
       )
  )
$$;

-- The same in the portal of any season.
create function resource_open(resource uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.season s
     where s.state <> 'draft' and public.resource_readable(resource_open.resource, s.id)
  )
$$;

revoke execute on function portal_reach(text, uuid) from public;
revoke execute on function resource_readable(uuid, uuid) from public;
revoke execute on function resource_open(uuid) from public;
grant execute on function portal_reach(text, uuid) to app_rw;
grant execute on function resource_readable(uuid, uuid) to app_rw;
grant execute on function resource_open(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Rights, by column. The worker and the public site read nothing of the songs.
-- ---------------------------------------------------------------------------------------------------------

grant select, delete on song to app_rw;
grant insert (resource_id, audio_asset_id, video_url) on song to app_rw;
grant update (audio_asset_id, video_url) on song to app_rw;

grant select, delete on song_lyrics to app_rw;
grant insert (resource_id, locale, lyrics, chords) on song_lyrics to app_rw;
grant update (lyrics, chords) on song_lyrics to app_rw;

grant select, delete on season_setlist to app_rw;
grant insert (season_id, resource_id, position) on season_setlist to app_rw;
grant update (position) on season_setlist to app_rw;
