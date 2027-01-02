-- What is wrong in somebody's data, and the names the words of an email may give away (docs/slices/P1-22.md, 3.9;
-- docs/slices/P1-23.md, sections 5 and 11, step F; docs/slices/P1-24.md, rule 6).
--
-- 1. A request for a correction says what is wrong. 0105 let it be asked for and gave the words no place.
-- 2. The names a text may hold are also read by whoever writes the emails of a season.

-- ---------------------------------------------------------------------------------------------------------
-- 1. What is wrong, in the person's own words.
-- ---------------------------------------------------------------------------------------------------------

-- Class C2, as the request is. Only a correction has words, and only while it is open: they say what is to be done, and
-- once it is done or withdrawn nobody needs them.
alter table data_request add column words text;
alter table data_request add constraint data_request_words check (
  words is null
  or (kind = 'correction' and state = 'open' and char_length(btrim(words)) between 1 and 1000)
);

grant select (words), insert (words) on data_request to app_rw;

-- 0034. A person's own correction is asked for with its words: without them nobody knows what to correct.
drop policy data_request_own_insert on data_request;
create policy data_request_own_insert on data_request
  for insert to app_rw
  with check (
    person_id = ctx_person() and ctx_purpose() is null and state = 'open'
    and (kind = 'correction') = (words is not null)
  );

-- 0034. The words are never written over. They go as the request is closed, whoever closes it: its person, the office,
-- or the erasure of its person (0105, `erasure_answers`).
create or replace function data_request_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'A request about personal data is kept'
      using errcode = '23514', constraint = 'data_request_guard';
  end if;
  if old.state <> 'open'
     or new.state = 'open'
     or new.id <> old.id
     or new.person_id <> old.person_id
     or new.kind <> old.kind
     or new.created_at <> old.created_at
     or new.words is distinct from old.words then
    raise exception 'A request about personal data is closed once and not changed'
      using errcode = '23514', constraint = 'data_request_guard';
  end if;
  new.words := null;
  new.closed_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The names an email may give away.
-- ---------------------------------------------------------------------------------------------------------

-- 0090, with `seasons.manage`: the words of the automatic emails are written under it, and whoever gets one may not
-- know their team yet.
create or replace function secret_names(season uuid) returns table (kind text, name text, written text[])
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with secret as (
    select t.id, t.name, l.name as place
      from public.team t
      join public.season s on s.id = t.season_id
      join public.location l on l.id = t.location_id
     where s.state <> 'archived'
       and (secret_names.season is null or t.season_id = secret_names.season)
       and coalesce(public.ctx_purpose() in
             ('events.manage', 'announcements.write', 'campaigns.send', 'surveys.manage', 'content.manage',
              'seasons.manage'), false)
       and (public.ctx_has(public.ctx_purpose())
            or t.season_id = any (public.ctx_seasons())
            or cardinality(public.ctx_regions()) > 0)
       and not public.team_is_out(t.id)
  )
  select 'place', s.place, array[s.place] from secret s
  union
  select 'team', s.name, array[s.name] from secret s
  union
  select 'leader', p.given_name || ' ' || p.family_name,
         array[p.given_name || ' ' || p.family_name, p.family_name || ' ' || p.given_name,
               split_part(p.given_name, ' ', 1) || ' ' || p.family_name]
    from secret s
    join public.team_member m on m.team_id = s.id and m.function in ('leader', 'assistant_leader')
    join public.person p on p.id = m.person_id
   where public.team_secret_read(s.id)
$$;
