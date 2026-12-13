-- docs/slices/P2-09.md: testimonials and their moderation (PUB-07, POR-08), the gallery and the cache of the
-- organisation's own social posts (PUB-08).
--
-- What the database holds here, whoever wrote the statements: a testimonial is read and written by a context
-- made for `testimonials.moderate` within its reach, and by its author in a context made for
-- `testimonials.submit`, who adds one for a season in reach, changes it while it waits and withdraws it; a
-- published testimonial carries a consent and an English text, and what the consent covers cannot change
-- while it is shown; the gallery and the social posts are written by a context holding `content.manage` for
-- the organisation and by the job `social-sync`; the public site reads published rows through two views.

-- ---------------------------------------------------------------------------------------------------------
-- Words a person typed for a testimonial: a JSON object of one to three of the languages, each a text of 1 to
-- `longest` code points without control characters. Unlike `is_translation`, English may be missing: a
-- participant writes in their own language, and staff add the English before it is published.
-- ---------------------------------------------------------------------------------------------------------

create function testimonial_words(value jsonb, longest integer) returns boolean
language sql immutable
set search_path = pg_catalog, public
as $$
  select case
    when jsonb_typeof(value) = 'object' then
      exists (select from jsonb_object_keys(value))
      and not exists (
        select
          from jsonb_each(value) as entry (language, words)
         where entry.language not in ('en', 'ro', 'es')
            or jsonb_typeof(entry.words) <> 'string'
            or entry.words #>> '{}' = ''
            or char_length(entry.words #>> '{}') > longest
            or entry.words #>> '{}' ~ '[\u0001-\u001F\u007F-\u009F]'
      )
    else false
  end
$$;

grant execute on function testimonial_words(jsonb, integer) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Testimonials (03 §2 `testimonial`). Class C2: a first name, a portrait, a person's words and a consent, of
-- the ones that wait, were declined or withdrawn too.
-- ---------------------------------------------------------------------------------------------------------

create table testimonial (
  id uuid primary key default gen_random_uuid(),
  -- The participant who sent it; none when staff added it.
  author_id uuid references person (id),
  season_id uuid references season (id),
  name text not null check (char_length(name) between 1 and 40 and name !~ '[\u0001-\u001F\u007F-\u009F]'),
  quote jsonb not null check (testimonial_words(quote, 220)),
  original_locale text not null check (original_locale in ('en', 'ro', 'es')),
  place jsonb check (place is null or testimonial_words(place, 40)),
  photo_asset_id uuid unique references media_asset (id),
  status text not null default 'pending' check (status in ('pending', 'published', 'declined', 'withdrawn')),
  consent_given_by text check (consent_given_by in ('self', 'guardian')),
  consent_means text check (consent_means in ('online', 'in_writing', 'spoken')),
  consent_recorded_by uuid references person (id),
  consent_recorded_at timestamptz,
  published_at timestamptz,
  published_by uuid references person (id),
  version integer not null default 1 check (version >= 1),
  created_by uuid default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint testimonial_original check (quote ? original_locale),
  constraint testimonial_consent check (
    (consent_given_by is null) = (consent_means is null)
    and (consent_means is null) = (consent_recorded_at is null)
  ),
  constraint testimonial_published check ((status = 'published') = (published_at is not null)),
  -- What is shown carries a consent and the English text (I18N-01).
  constraint testimonial_publishable check (
    status <> 'published' or (consent_recorded_at is not null and quote ? 'en')
  )
);

-- One testimonial a person and season (the slice's choice 1).
create unique index testimonial_author_season on testimonial (author_id, season_id)
  where author_id is not null;
create index testimonial_status on testimonial (status, created_at desc);
create index testimonial_published_order on testimonial (published_at desc, id) where status = 'published';


alter table testimonial enable row level security;
alter table testimonial force row level security;

-- Whether the context's person holds `applications.record_consent` for the organisation, plainly, by a live
-- assignment: recording a guardian's consent asks it beside `testimonials.moderate` (03 §5 "Guardian consent:
-- record"), and a context carries the one permission it was made for.
create function testimonial_guardian_recorder() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
      join public.role_permission p on p.role = a.role
     where a.person_id = public.ctx_person()
       and p.permission = 'applications.record_consent'
       and p.conditions = '{}'
       and (a.scope_type = 'org' or p.reach = 'org')
       and a.active
       and a.revoked_at is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
  )
$$;

revoke execute on function testimonial_guardian_recorder() from public;
grant execute on function testimonial_guardian_recorder() to app_rw;

-- What the database holds for every role (the seed's writes, a superuser's with no context, excepted where
-- named): who recorded a consent and who published, from the context; an edit of what the consent covers
-- (the name, the portrait, the original language and its words) clears the consent, and is refused while the
-- testimonial is shown; a guardian's consent needs `applications.record_consent`; an author only sends,
-- changes what waits and withdraws; a withdrawn testimonial stays withdrawn; nothing of a draft season is
-- shown; a published testimonial is not deleted.
create function testimonial_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  );
  author boolean := coalesce(public.ctx_purpose() = 'testimonials.submit', false);
  consented boolean;
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'A published testimonial is withdrawn before it is deleted'
        using errcode = '23514', constraint = 'testimonial_deleted';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    consented := new.consent_recorded_at is not null;
  else
    consented := new.consent_recorded_at is not null
      and new.consent_recorded_at is distinct from old.consent_recorded_at;
    if old.status = 'withdrawn' and new.status <> 'withdrawn' then
      raise exception 'A withdrawn testimonial is not shown again'
        using errcode = '23514', constraint = 'testimonial_withdrawn';
    end if;
    if new.name is distinct from old.name
       or new.photo_asset_id is distinct from old.photo_asset_id
       or new.original_locale is distinct from old.original_locale
       or (new.quote ->> new.original_locale) is distinct from (old.quote ->> old.original_locale) then
      if old.status = 'published' and new.status = 'published' then
        raise exception 'What a consent covers does not change while the testimonial is shown'
          using errcode = '23514', constraint = 'testimonial_shown';
      end if;
      if not consented then
        new.consent_given_by := null;
        new.consent_means := null;
        new.consent_recorded_by := null;
        new.consent_recorded_at := null;
      end if;
    end if;
    new.updated_at := now();
  end if;

  if not bypass then
    if consented then
      new.consent_recorded_by := public.ctx_person();
      if new.consent_given_by = 'guardian'
         and not public.testimonial_guardian_recorder() then
        raise exception 'A guardian''s consent is recorded under applications.record_consent'
          using errcode = '42501', constraint = 'testimonial_guardian_consent';
      end if;
    end if;
    if author then
      if tg_op = 'INSERT' then
        if new.status <> 'pending' or new.author_id is distinct from public.ctx_person() then
          raise exception 'An author sends a testimonial to wait for moderation'
            using errcode = '42501', constraint = 'testimonial_author';
        end if;
      elsif not ((old.status = 'pending' and new.status in ('pending', 'withdrawn'))
                 or (old.status = 'published' and new.status = 'withdrawn'))
            or new.season_id is distinct from old.season_id then
        raise exception 'An author changes what waits and withdraws what they sent'
          using errcode = '42501', constraint = 'testimonial_author';
      end if;
      if consented and (new.consent_given_by <> 'self' or new.consent_means <> 'online') then
        raise exception 'An author gives their own consent online'
          using errcode = '42501', constraint = 'testimonial_author';
      end if;
    end if;
    if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
      new.published_at := now();
      new.published_by := public.ctx_person();
    end if;
  end if;

  if new.status <> 'published' then
    new.published_at := null;
  end if;
  if new.status = 'published' and new.season_id is not null
     and exists (select from public.season s where s.id = new.season_id and s.state = 'draft') then
    raise exception 'A testimonial of a season in draft is not shown'
      using errcode = '23514', constraint = 'testimonial_visible';
  end if;
  return new;
end
$$;

create trigger testimonial_guard
  before insert or update or delete on testimonial
  for each row execute function testimonial_guard();
alter table testimonial enable always trigger testimonial_guard;

-- The reach of a context made for `testimonials.moderate`: held for the organisation, every testimonial; held
-- for a season, that season's.
create function testimonial_in_reach(season uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_for('testimonials.moderate'), false)
     and (coalesce(public.ctx_has('testimonials.moderate'), false)
          or coalesce(season = any (public.ctx_seasons()), false))
$$;

revoke execute on function testimonial_in_reach(uuid) from public;
grant execute on function testimonial_in_reach(uuid) to app_rw;

create policy testimonial_moderate_read on testimonial
  for select to app_rw
  using (testimonial_in_reach(season_id));

-- Staff add a testimonial of no author: one a participant sends is theirs.
create policy testimonial_moderate_add on testimonial
  for insert to app_rw
  with check (testimonial_in_reach(season_id) and author_id is null);

create policy testimonial_moderate_change on testimonial
  for update to app_rw
  using (testimonial_in_reach(season_id))
  with check (testimonial_in_reach(season_id));

create policy testimonial_moderate_delete on testimonial
  for delete to app_rw
  using (testimonial_in_reach(season_id));

-- The author, in a context made for `testimonials.submit`: their own rows, one for a season in reach.
create policy testimonial_own_read on testimonial
  for select to app_rw
  using (author_id = ctx_person() and ctx_for('testimonials.submit'));

create policy testimonial_own_send on testimonial
  for insert to app_rw
  with check (
    author_id = ctx_person()
    and season_id is not null
    and portal_reach('testimonials.submit', season_id)
  );

create policy testimonial_own_change on testimonial
  for update to app_rw
  using (
    author_id = ctx_person() and ctx_for('testimonials.submit') and status in ('pending', 'published')
  )
  with check (
    author_id = ctx_person()
    and status in ('pending', 'withdrawn')
    and portal_reach('testimonials.submit', season_id)
  );

-- The owner reads published rows only: the view `testimonial_public` and `showcase_asset_published` run with
-- its rights and serve no context.
create policy testimonial_owner on testimonial
  for select to migrator
  using (status = 'published');

grant select (id, author_id, season_id, name, quote, original_locale, place, photo_asset_id, status,
              consent_given_by, consent_means, consent_recorded_by, consent_recorded_at, published_at,
              published_by, version, created_by, created_at, updated_at)
  on testimonial to app_rw;
grant insert (author_id, season_id, name, quote, original_locale, place, photo_asset_id, status,
              consent_given_by, consent_means, consent_recorded_at)
  on testimonial to app_rw;
grant update (season_id, name, quote, original_locale, place, photo_asset_id, status, consent_given_by,
              consent_means, consent_recorded_at, version, updated_at)
  on testimonial to app_rw;
grant delete on testimonial to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The organisation's own social posts (03 §2 `social_post` cache; A-27, I-07). Class C2: the organisation's
-- posts, their counts and a local copy of each picture, whose caption may name or tag a person. Written by
-- the job `social-sync` alone.
-- ---------------------------------------------------------------------------------------------------------

create table social_post (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('instagram', 'facebook')),
  external_id text not null check (external_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  permalink text check (
    char_length(permalink) <= 500 and permalink ~ '^https://[^\s]+$'
  ),
  caption text check (char_length(caption) <= 2200 and caption !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'),
  like_count integer check (like_count >= 0),
  comment_count integer check (comment_count >= 0),
  posted_at timestamptz not null,
  image_asset_id uuid unique references media_asset (id),
  fetched_at timestamptz not null default now(),
  constraint social_post_external unique (provider, external_id)
);

alter table social_post enable row level security;
alter table social_post force row level security;

-- ---------------------------------------------------------------------------------------------------------
-- The gallery (03 §2 `gallery_item`). Class C2: a picture shows people who can be recognised, though the item
-- names nobody (A-23); the public site reads the published ones through a view.
-- ---------------------------------------------------------------------------------------------------------

create table gallery_item (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'upload' check (source in ('upload', 'instagram', 'facebook')),
  social_post_id uuid unique references social_post (id),
  asset_id uuid not null unique references media_asset (id),
  alt jsonb check (alt is null or is_translation(alt, 160)),
  caption jsonb check (caption is null or is_translation(caption, 200)),
  season_id uuid references season (id),
  published_at timestamptz,
  published_by uuid references person (id),
  version integer not null default 1 check (version >= 1),
  created_by uuid default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gallery_item_source check ((source = 'upload') = (social_post_id is null)),
  -- A picture of the gallery is content: it is shown with an alternative text (05 §9).
  constraint gallery_item_publishable check (published_at is null or alt is not null)
);

create index gallery_item_published_order on gallery_item (published_at desc, id)
  where published_at is not null;
create index gallery_item_created on gallery_item (created_at desc, id);

alter table gallery_item enable row level security;
alter table gallery_item force row level security;

-- The picture and the source of an item never change; a published item is withdrawn before it is deleted;
-- nothing of a draft season is shown; who published it comes from the context.
create function gallery_item_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    if old.published_at is not null then
      raise exception 'A published picture is withdrawn before it is deleted'
        using errcode = '23514', constraint = 'gallery_item_deleted';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.asset_id <> old.asset_id or new.source <> old.source
       or new.social_post_id is distinct from old.social_post_id then
      raise exception 'The picture of a gallery item does not change'
        using errcode = '23514', constraint = 'gallery_item_fixed';
    end if;
    new.updated_at := now();
  end if;
  if new.published_at is not null
     and (tg_op = 'INSERT' or old.published_at is null)
     and public.ctx_person() is not null then
    new.published_by := public.ctx_person();
  end if;
  if new.published_at is not null and new.season_id is not null
     and exists (select from public.season s where s.id = new.season_id and s.state = 'draft') then
    raise exception 'A picture of a season in draft is not shown'
      using errcode = '23514', constraint = 'gallery_item_visible';
  end if;
  return new;
end
$$;

create trigger gallery_item_guard
  before insert or update or delete on gallery_item
  for each row execute function gallery_item_guard();
alter table gallery_item enable always trigger gallery_item_guard;

-- Staff with `content.manage` for the organisation; the job `social-sync` adds the items of its posts, never
-- published.
create policy gallery_item_manage on gallery_item
  for all to app_rw
  using (ctx_has('content.manage'))
  with check (ctx_has('content.manage'));

create policy gallery_item_sync_read on gallery_item
  for select to worker_rw
  using (ctx_system() = 'social-sync');

create policy gallery_item_sync_add on gallery_item
  for insert to worker_rw
  with check (ctx_system() = 'social-sync' and source <> 'upload' and published_at is null);

create policy gallery_item_owner on gallery_item
  for select to migrator
  using (published_at is not null);

grant select (id, source, social_post_id, asset_id, alt, caption, season_id, published_at, published_by,
              version, created_by, created_at, updated_at)
  on gallery_item to app_rw;
grant insert (asset_id, alt, caption, season_id) on gallery_item to app_rw;
grant update (alt, caption, season_id, published_at, version, updated_at) on gallery_item to app_rw;
grant delete on gallery_item to app_rw;
grant select (id, source, social_post_id, asset_id) on gallery_item to worker_rw;
grant insert (source, social_post_id, asset_id) on gallery_item to worker_rw;

create policy social_post_sync on social_post
  for all to worker_rw
  using (ctx_system() = 'social-sync')
  with check (ctx_system() = 'social-sync');

create policy social_post_read on social_post
  for select to app_rw
  using (ctx_has('content.manage'));

create policy social_post_owner on social_post
  for select to migrator
  using (exists (
    select from gallery_item g where g.social_post_id = social_post.id and g.published_at is not null
  ));

grant select (id, provider, external_id, permalink, caption, like_count, comment_count, posted_at,
              image_asset_id, fetched_at)
  on social_post to app_rw, worker_rw;
grant insert (provider, external_id, permalink, caption, like_count, comment_count, posted_at,
              image_asset_id, fetched_at)
  on social_post to worker_rw;
grant update (permalink, caption, like_count, comment_count, image_asset_id, fetched_at)
  on social_post to worker_rw;

-- The job is to keep a local copy of a post's picture (PUB-08 "from local copies of the images"), adding the
-- picture's row as an upload does. Its reader of the provider is a stand-in that returns nothing until the
-- owner's token exists (I-07), so the worker is given no right to add a row of media_asset here: the
-- migration that brings the reader grants it, for that job alone.

-- ---------------------------------------------------------------------------------------------------------
-- Public use (0016_season.sql, 0036_portal_resources.sql): the portrait of a published testimonial and the
-- picture of a published gallery item, read through the owner's policies of published rows, so that any
-- context that asks gets the same answer.
-- ---------------------------------------------------------------------------------------------------------

create function showcase_asset_published(asset uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
           select from public.testimonial t
            where t.photo_asset_id = showcase_asset_published.asset and t.status = 'published'
         )
      or exists (
           select from public.gallery_item g
            where g.asset_id = showcase_asset_published.asset and g.published_at is not null
         )
$$;

revoke execute on function showcase_asset_published(uuid) from public;
grant execute on function showcase_asset_published(uuid) to app_rw, worker_rw;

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
      or public.showcase_asset_published(asset)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- What the public site reads (C0 through views of published rows): never the consent, the author, a version
-- or a season id; a portrait or a picture only while it is public and ready; the season's name while it is
-- out of draft, marked past once archived (SEA-07).
-- ---------------------------------------------------------------------------------------------------------

create view testimonial_public with (security_barrier) as
  select t.id, t.name, t.quote, t.place,
         case when a.visibility = 'public' and a.state = 'ready' then t.photo_asset_id end as photo_asset_id,
         t.published_at, s.slug as season_slug, s.name as season_name, s.state = 'archived' as season_archived
    from testimonial t
    left join season s on s.id = t.season_id and s.state <> 'draft'
    left join media_asset a on a.id = t.photo_asset_id
   where t.status = 'published';

create view gallery_item_public with (security_barrier) as
  select g.id, g.source, g.asset_id, g.alt, g.caption, p.caption as post_caption, p.permalink,
         p.like_count, p.comment_count, g.published_at, s.slug as season_slug, s.name as season_name,
         s.state = 'archived' as season_archived
    from gallery_item g
    join media_asset a on a.id = g.asset_id and a.visibility = 'public' and a.state = 'ready'
    left join social_post p on p.id = g.social_post_id
    left join season s on s.id = g.season_id and s.state <> 'draft'
   where g.published_at is not null;

grant select on testimonial_public, gallery_item_public to web_ro;
