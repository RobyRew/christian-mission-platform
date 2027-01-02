-- docs/slices/P1-23.md, step E7; docs/slices/P1-22.md, 3.8 "Pages" and repair 40: how often each page of the site is
-- opened, so that the list of the pages can say it. `visit_day` (0044) holds the visits of the whole site and no page.
--
-- It is counted as a press of the donate action is (0028): a day, a page and a number. No row holds an address, an hour,
-- a country or anything else about a visitor, and nothing tells two visits of one person from those of two.

create table page_visit (
  day date not null,
  -- The key of a page of the site (`page.key`).
  page text not null references page (key),
  count bigint not null default 1 check (count >= 1),
  primary key (day, page)
);

-- Adds one to the counter of today, in UTC. A name that is no page of the site counts nothing, so that whoever calls
-- this cannot grow the table.
create function count_page_visit(page text) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  today date := (now() at time zone 'UTC')::date;
begin
  if page is null then
    raise exception 'An argument is missing' using errcode = '22023';
  end if;
  insert into public.page_visit as v (day, page)
  select today, p.key from public.page p where p.key = page
  on conflict on constraint page_visit_pkey do update set count = v.count + 1;
end
$$;

revoke execute on function count_page_visit(text) from public;
grant execute on function count_page_visit(text) to web_ro;

-- The visits of each page between two days, for whoever may see those of the site.
create function page_visit_figures(first date, last date)
returns table (page text, total bigint)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select v.page, sum(v.count)::bigint
    from public.page_visit v
   where v.day between page_visit_figures.first and page_visit_figures.last
     and public.ctx_has('statistics.visits')
   group by v.page
$$;

revoke execute on function page_visit_figures(date, date) from public;
grant execute on function page_visit_figures(date, date) to app_rw;

-- docs/slices/P1-22.md, 3.8 "Home's opening" and section 7, question 3: the opening of Home is written in Website by
-- whoever edits the pages. `season_guard` (0016) refused every write of a season outside `seasons.manage`, so an Editor
-- could save no word of it. Replaced with one case more; the rest is as 0016 has it.
create or replace function season_guard() returns trigger
language plpgsql
as $$
declare
  person uuid := public.ctx_person();
  system text := public.ctx_system();
  -- A change the database makes itself, from another trigger of this table (the feature's move).
  nested boolean := pg_trigger_depth() > 1;
begin
  if not exists (select from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'A season''s time zone is one the database knows'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if tg_op = 'INSERT' then
    return new;
  end if;

  if nested then
    -- The feature's move changes `featured`, and raises the version of each row it changes.
    if new.featured is distinct from old.featured
       and new.version = old.version + 1
       and (to_jsonb(new) - array['featured', 'version']) = (to_jsonb(old) - array['featured', 'version']) then
      return new;
    end if;
    raise exception 'A change made from another trigger moves the feature and nothing else'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if person is null and system is null then
    raise exception 'A season is changed inside a context'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.version <> old.version + 1 then
    raise exception 'Every write of a season raises its version by one'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.slug is distinct from old.slug and old.state <> 'draft' then
    raise exception 'The slug of a season does not change once it has left draft'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if system is not null then
    -- Only the auto-advance changes a season under a system context: one state forward, the next one
    -- its dates have reached, never out of draft nor into archived, and nothing else of the row.
    if system <> 'season-advance'
       or not old.auto_advance
       or old.state not in ('announced', 'registration_open', 'preparation', 'in_mission')
       or new.state is distinct from public.season_next_state(old.state)
       or public.season_state_order(public.season_due_state(old, now()))
          < public.season_state_order(new.state)
       or (to_jsonb(new) - array['state', 'version', 'updated_at'])
          <> (to_jsonb(old) - array['state', 'version', 'updated_at']) then
      raise exception 'Under a system context only the auto-advance moves a season, to the next state its dates have reached'
        using errcode = '23514', constraint = 'season_guard';
    end if;
    return new;
  end if;

  -- A person: a context made for seasons.manage that reaches this season (decision 18), or one that edits the pages of
  -- the site, for the opening of Home alone: the picture of a season visitors see and, by the version that a write of
  -- its words raises, those words.
  if not (
    public.ctx_has('seasons.manage')
    or (public.ctx_for('seasons.manage') and old.id = any (public.ctx_seasons()))
    or (
      public.ctx_has('content.manage')
      and old.state not in ('draft', 'archived')
      and (to_jsonb(new) - array['hero_asset_id', 'hero_alt', 'version', 'updated_at'])
          = (to_jsonb(old) - array['hero_asset_id', 'hero_alt', 'version', 'updated_at'])
    )
  ) then
    raise exception 'A season is changed under seasons.manage for it or for the organisation'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  if new.state is distinct from old.state
     and new.state is distinct from public.season_next_state(old.state)
     and not (old.state = 'draft' and new.state = 'archived') then
    raise exception 'A season moves one state forward, or from draft to archived'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  -- Featuring and unfeaturing change the home page of every season (decision 10).
  if new.featured is distinct from old.featured and not public.ctx_has('seasons.manage') then
    raise exception 'A season is featured or unfeatured under seasons.manage for the organisation'
      using errcode = '23514', constraint = 'season_guard';
  end if;

  -- Archiving clears the feature in the same statement.
  if new.state = 'archived' then
    new.featured := false;
  end if;
  return new;
end
$$;
