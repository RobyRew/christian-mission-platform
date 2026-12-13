-- docs/slices/P2-15.md: the joins between parts built side by side. No new table.
--
-- What the database holds here, whoever wrote the statements: a Team Leader reads the travel details of the
-- members of the teams their context names, once the season's assignments are published (03 §5, row 5: "own
-- team once assignments are published"), and nothing else of travel; a season's clone copies the categories
-- its source hides, into a draft season it has recorded as a clone, in a context made for seasons.manage held
-- for the organisation, as the shells of its teams are written (0041).

-- ---------------------------------------------------------------------------------------------------------
-- Travel of a team's members (the slice's choices 3 and 4). `travel_details` is class C2 (0035).
-- ---------------------------------------------------------------------------------------------------------

-- Whether the context opens the travel of `person` in `season` as a team's leader: made for applications.read,
-- held plainly or under `assignments_published`, which is found true here; the person is a member of a team
-- of that season the context names. A definer function: the context made for applications.read reads no
-- `team_member` row by its own policies, and gives nothing but this answer.
create function travel_team_opens(season uuid, person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_for('applications.read', '{assignments_published}'), false)
     and public.team_published(travel_team_opens.season)
     and exists (
       select from public.team_member m
        where m.season_id = travel_team_opens.season
          and m.person_id = travel_team_opens.person
          and m.team_id = any (public.ctx_teams('{assignments_published}'))
     )
$$;

revoke execute on function travel_team_opens(uuid, uuid) from public;
grant execute on function travel_team_opens(uuid, uuid) to app_rw;

create policy travel_details_team on travel_details
  for select to app_rw
  using (travel_team_opens(season_id, person_id));

-- ---------------------------------------------------------------------------------------------------------
-- The categories a cloned season hides (the slice's choice 12). `expense_category_hidden` is class C1 (0048).
-- ---------------------------------------------------------------------------------------------------------

-- The guard below runs as the owner, whom forced row security holds to a policy of its own (P-134): it reads
-- whether a season is a clone, and nothing else of the table.
create policy season_clone_owner on season_clone
  for select to migrator
  using (true);

-- As 0048 wrote it, and one way more: an insert into a draft season recorded as a clone, in a context that
-- holds seasons.manage for the organisation, which alone makes a season and copies its parts.
create or replace function expense_category_hidden_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  season uuid;
begin
  if tg_op = 'DELETE' then
    season := old.season_id;
  else
    season := new.season_id;
  end if;
  if not exists (
       select from pg_catalog.pg_roles
        where rolname = session_user and (rolsuper or rolbypassrls)
     ) and not public.money_in_reach('budgets.set', season, null)
     and not (
       tg_op = 'INSERT'
       and coalesce(public.ctx_has('seasons.manage'), false)
       and exists (select from public.season_clone c where c.season_id = season)
       and exists (select from public.season s where s.id = season and s.state = 'draft')
     ) then
    raise exception 'A season hides a category under budgets.set for the season'
      using errcode = '42501';
  end if;
  perform public.money_season_open(season);
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

revoke execute on function expense_category_hidden_guard() from public;
