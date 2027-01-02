-- docs/slices/P1-23.md, step E4; docs/slices/P1-22.md, 3.8 "Pictures": the pictures of the site and of the seasons.
--
-- They were one library already: the seasons choose among the published uploads of `gallery_item` (0084). What it
-- did not hold:
--
-- 1. That whoever can be recognised in a picture agreed to it. It was a sentence over a button, and nothing was kept.
--    It is now a moment and who recorded it, and a picture is not published without it. One that was on the site
--    before this migration stays there, with no consent recorded, until it is taken off and published again.
-- 2. Where a picture is used, which whoever takes it away is told first. A season's choice is read under
--    `seasons.manage` alone, so the question is a function of the owner.
--
-- And for the testimonials:
--
-- 3. That a testimonial names a region at most, never a village or a team (P-300). The field for a place went with
--    P-299; a name inside the words themselves, or typed behind the person's, was read by nobody. It is asked when the
--    testimonial is shown.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The consent of who is seen. Class C2, as the picture is: it names whoever recorded it.
-- ---------------------------------------------------------------------------------------------------------

alter table gallery_item
  add column consent_recorded_at timestamptz,
  add column consent_recorded_by uuid references person (id),
  add constraint gallery_item_consent_by check (
    consent_recorded_by is null or consent_recorded_at is not null
  );

-- Who recorded it comes from the context and is never written by a statement.
grant select (consent_recorded_at, consent_recorded_by) on gallery_item to app_rw;
grant update (consent_recorded_at) on gallery_item to app_rw;

-- 0040, with the consent: the moment is the database's and the person the context's; a picture passes to the site
-- with a consent, and keeps it while it is there. As `testimonial_guard` does, a superuser outside any context (the
-- seed, a restore) is left alone.
create or replace function gallery_item_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  );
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
  if not bypass then
    if new.consent_recorded_at is null then
      new.consent_recorded_by := null;
      if tg_op = 'UPDATE' and old.consent_recorded_at is not null
         and old.published_at is not null and new.published_at is not null then
        raise exception 'The consent of a picture stays while the picture is shown'
          using errcode = '23514', constraint = 'gallery_item_shown';
      end if;
    elsif tg_op = 'INSERT' or new.consent_recorded_at is distinct from old.consent_recorded_at then
      new.consent_recorded_at := pg_catalog.clock_timestamp();
      new.consent_recorded_by := public.ctx_person();
    end if;
    if new.published_at is not null and new.consent_recorded_at is null
       and (tg_op = 'INSERT' or old.published_at is null) then
      raise exception 'A picture is published with the consent of who is seen on it'
        using errcode = '23514', constraint = 'gallery_item_consent';
    end if;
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

-- ---------------------------------------------------------------------------------------------------------
-- 2. Where pictures are used: a page (what is published, and the draft), the picture of a season's page, and the
--    pictures a season gives people to share. For whoever keeps the library; anybody else gets no row.
-- ---------------------------------------------------------------------------------------------------------

create function picture_uses(assets uuid[])
returns table (asset_id uuid, kind text, page text, season uuid, name jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select u.asset_id, u.kind, u.page, u.season, u.name
    from (
      select distinct m.asset_id, 'page' as kind, p.key as page, null::uuid as season, null::jsonb as name
        from public.page_revision_media m
        join public.page_revision r on r.id = m.revision_id
        join public.page p on p.id = r.page_id
       where m.asset_id = any (picture_uses.assets)
         and (r.status = 'draft'
              or r.number = (select max(latest.number) from public.page_revision latest
                              where latest.page_id = r.page_id and latest.status = 'published'))
      union all
      select s.hero_asset_id, 'hero', null, s.id, s.name
        from public.season s
       where s.hero_asset_id = any (picture_uses.assets)
      union all
      select c.asset_id, 'season', null, s.id, s.name
        from public.season_photo c
        join public.season s on s.id = c.season_id
       where c.asset_id = any (picture_uses.assets)
    ) u
   where coalesce(public.ctx_has('content.manage'), false)
   order by u.asset_id, u.kind, u.page, u.season
$$;

revoke execute on function picture_uses(uuid[]) from public;
grant execute on function picture_uses(uuid[]) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The words and the name of a testimonial name no village and no team, of any season, open or secret.
-- ---------------------------------------------------------------------------------------------------------

-- Whether one of the texts names a place of the list, as `names_a_village` (0090) compares them, or a team by its name
-- with its capitals: a team may be called Hope, and hope is a word. A team that is only a number is not a name. It says
-- yes or no for all of them together, never which, and only to whoever moderates the testimonials.
create function testimonial_names_place(said text[]) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with asked as (
    select ' ' || btrim(regexp_replace(public.fold_text(t), '[^[:alnum:]]+', ' ', 'g')) || ' ' as folded,
           ' ' || btrim(regexp_replace(t, '[^[:alnum:]]+', ' ', 'g')) || ' ' as written
      from unnest(said) as one (t)
     where t is not null
  ), village as (
    select btrim(regexp_replace(public.fold_text(n), '[^[:alnum:]]+', ' ', 'g')) as words
      from public.location l
     cross join lateral (values (l.name), (case when l.place like '%,%' then split_part(l.place, ',', 1) end)) as w (n)
     where n is not null
  ), crew as (
    select distinct btrim(regexp_replace(name, '[^[:alnum:]]+', ' ', 'g')) as words
      from public.team
     where name ~ '[[:alpha:]]'
  )
  select coalesce(public.ctx_for('testimonials.moderate'), false)
     and exists (
       select from asked a
        where exists (select from village v
                       where v.words <> '' and position(' ' || v.words || ' ' in a.folded) > 0)
           or exists (select from crew c
                       where c.words <> '' and position(' ' || c.words || ' ' in a.written) > 0)
     )
$$;

revoke execute on function testimonial_names_place(text[]) from public;
grant execute on function testimonial_names_place(text[]) to app_rw;

-- What is asked of a testimonial: its words in each language, and what stands behind the first word of its name, where
-- "Ana, Example Hollow" would put a village beside a person. The first word alone is never asked: it is what somebody is
-- called, and a village or a team may be called the same.
create function testimonial_texts(name text, quote jsonb) returns text[]
language sql immutable
set search_path = pg_catalog
as $$
  select array(select value from pg_catalog.jsonb_each_text(quote))
      || array[pg_catalog.regexp_replace(pg_catalog.btrim(name), '^[^[:space:],;:./(–—]+', '')]
$$;

revoke execute on function testimonial_texts(text, jsonb) from public;
grant execute on function testimonial_texts(text, jsonb) to app_rw;

-- Asked when a testimonial passes to the site, and when the words of one that is there change: a translation may. Its
-- name does not change while it is shown (0040).
create function testimonial_words_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  );
begin
  if not bypass
     and new.status = 'published'
     and (tg_op = 'INSERT' or old.status <> 'published' or new.quote is distinct from old.quote)
     and public.testimonial_names_place(public.testimonial_texts(new.name, new.quote)) then
    raise exception 'A testimonial names a region at most'
      using errcode = '23514', constraint = 'testimonial_names_place';
  end if;
  return new;
end
$$;

create trigger testimonial_words_guard
  before insert or update on testimonial
  for each row execute function testimonial_words_guard();
alter table testimonial enable always trigger testimonial_words_guard;
