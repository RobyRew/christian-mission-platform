-- What a person sees of a team that is opened (docs/slices/P1-24.md, section 3): the colour of a team that is open to
-- them, the village for a parent who agreed, and what the public site may say of the day. Each asks the functions of
-- 0089, which decide; nothing here opens anything.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The place of one's own team among the teams of its season.
-- ---------------------------------------------------------------------------------------------------------

-- A team has the colour of its place in the order the teams of a season were made, the same on the office's pages
-- and on the big screen. The person's own context reads no row of `team`, so the place of a team that is open to them
-- is counted here, and of no other.
create function own_team_places() returns table (team uuid, place integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select o.team,
         (select count(*)::integer
            from public.team t
            join public.team mine on mine.id = o.team
           where t.season_id = mine.season_id and (t.created_at, t.id) < (mine.created_at, mine.id))
    from public.own_teams() o
$$;

revoke execute on function own_team_places() from public;
grant execute on function own_team_places() to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The village, for a parent who agreed.
-- ---------------------------------------------------------------------------------------------------------

-- The link a parent agreed with stays theirs until the season's last day. It says who it was given for and, once the
-- office has opened the team, the village and whether the child has opened it; the hour is the office's and never waits
-- for the child. The team, its people, who leads it and whether the child was accepted are no column of it. Nothing comes
-- back for a link that was not used to agree, for a consent that was taken back, for somebody who does not go, and
-- outside the parent's context.
create function guardian_village(token_hash bytea)
returns table (
  request uuid, given_name text, season_name jsonb, locale text, village text, opened boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.id, p.given_name, s.name, r.locale, told.village, coalesce(told.opened, false)
    from public.guardian_consent_request r
    join public.application a on a.id = r.application_id
    join public.person p on p.id = a.person_id
    join public.season s on s.id = a.season_id
    left join lateral (
      select l.name as village, public.team_open_to(m.person_id, m.team_id) as opened
        from public.team_member m
        join public.team t on t.id = m.team_id
        join public.location l on l.id = t.location_id
       where m.season_id = a.season_id
         and m.person_id = a.person_id
         and a.status = 'accepted'
         and public.team_is_out(m.team_id)
    ) told on true
   where public.ctx_system() = 'guardian-consent'
     and r.token_hash = guardian_village.token_hash
     and r.outcome = 'given'
     and a.minor
     and a.status in ('submitted', 'in_review', 'waitlisted', 'accepted')
     and public.application_guardian_consent(a.id)
     and s.state not in ('draft', 'thanks', 'archived')
     and (s.ends_on is null or s.ends_on >= (now() at time zone s.time_zone)::date)
$$;

revoke execute on function guardian_village(bytea) from public;
grant execute on function guardian_village(bytea) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. What the public site says of the day.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the teams of a season are a secret, and the day they open where the office shows the hour. A season nobody
-- has chosen anything for keeps them a secret, as `own_team_doors` answers. An hour that is not shown is not here
-- either, and nothing says how many teams there are.
create view season_team_day with (security_barrier) as
  select s.id as season_id,
         coalesce(o.participants, 'secret') = 'secret' as secret,
         case when coalesce(o.participants, 'secret') = 'secret' and o.way = 'hour' and o.countdown
           then (o.opens_at at time zone s.time_zone)::date
         end as opens_on
    from season_public s
    left join team_opening o on o.season_id = s.id;

grant select on season_team_day to web_ro;
