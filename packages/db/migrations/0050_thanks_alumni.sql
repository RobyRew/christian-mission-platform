-- docs/slices/P4-01.md: the thanks state, the archive and the Alumni's access (SEA-07, private part; POR-07).
--
-- What the database holds here, whoever wrote the statements: a season's private thank-you is written by a
-- context made for seasons.manage that reaches the season, and read in their own context by everyone in the
-- season once it is in thanks or archived; it does not change once the season is archived. When a season is
-- archived, everyone whose application to it is accepted holds the Alumni role there, and the season's
-- Applicant and Missionary roles end (choice 3), the archiver's own left as it is.

-- ---------------------------------------------------------------------------------------------------------
-- The thank-you to the participants (choice 1). Class C2, as an announcement: a season's words meant for
-- those who took part alone, read by its row security.
-- ---------------------------------------------------------------------------------------------------------

create table season_thanks (
  season_id uuid primary key references season (id),
  title jsonb not null check (is_translation(title, 120)),
  -- The bounds of an announcement's text (0039): 1 to 8 paragraphs of at most 1,000 characters.
  body jsonb not null check (announcement_body(body)),
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);

alter table season_thanks enable row level security;
alter table season_thanks force row level security;

grant select, delete on season_thanks to app_rw;
grant insert (season_id, title, body) on season_thanks to app_rw;
grant update (title, body, version, updated_at) on season_thanks to app_rw;

-- Read, written and removed by a context made for seasons.manage that reaches the season.
create policy season_thanks_manage on season_thanks
  for all to app_rw
  using (season_in_reach('seasons.manage', season_id))
  with check (season_in_reach('seasons.manage', season_id));

-- Read by everyone in the season, in their own context, once the season says thank you: a draft written
-- ahead stays the staff's.
create policy season_thanks_member on season_thanks
  for select to app_rw
  using (
    ctx_purpose() is null
    and season_member(season_id)
    and exists (
      select from season s where s.id = season_thanks.season_id and s.state in ('thanks', 'archived')
    )
  );

-- The thank-you of an archived season does not change (choice 5). A write outside every context is the
-- seed's or a superuser's.
create function season_thanks_guard() returns trigger
language plpgsql
as $$
declare
  of_season uuid := case when tg_op = 'DELETE' then old.season_id else new.season_id end;
begin
  if public.ctx_live()
     and exists (select from public.season s where s.id = of_season and s.state = 'archived') then
    raise exception 'The thank-you of an archived season does not change'
      using errcode = '23514', constraint = 'season_thanks_archived';
  end if;
  if tg_op = 'UPDATE' and new.season_id is distinct from old.season_id then
    raise exception 'A thank-you stays with its season'
      using errcode = '23514', constraint = 'season_thanks_season';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

create trigger season_thanks_guard
  before insert or update or delete on season_thanks
  for each row execute function season_thanks_guard();
alter table season_thanks enable always trigger season_thanks_guard;

-- How many took part (an accepted application) and how many hold the Alumni role there now: counts, never
-- people, and only to a context made for seasons.manage that reaches the season.
create function season_thanks_figures(season uuid)
returns table (took_part integer, alumni integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select (select count(distinct a.person_id)::integer
            from public.application a
           where a.season_id = season_thanks_figures.season and a.status = 'accepted'),
         (select count(distinct r.person_id)::integer
            from public.role_assignment r
           where r.season_id = season_thanks_figures.season
             and r.role = 'alumni'
             and r.scope_type = 'season'
             and r.active
             and r.revoked_at is null
             and r.starts_at <= now()
             and (r.ends_at is null or r.ends_at > now()))
   where public.ctx_for('seasons.manage')
     and public.season_in_reach('seasons.manage', season_thanks_figures.season)
$$;

revoke execute on function season_thanks_figures(uuid) from public;
grant execute on function season_thanks_figures(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Alumni at archiving (03 §4; choices 2 and 3).
-- ---------------------------------------------------------------------------------------------------------

-- The automatic Alumni role, from nobody, as the Missionary role is written (0031).
create policy role_assignment_alumni_grant on role_assignment
  for insert to migrator
  with check (
    role = 'alumni'
    and scope_type = 'season'
    and granted_by is null
    and delegated_from is null
    and reason is null
    and ends_at is null
    and revoked_at is null
    and revoked_by is null
    and active
  );

-- The season's Applicant roles end at archiving; the Missionary role has its own policy (0031).
create policy role_assignment_applicant_end on role_assignment
  for update to migrator
  using (role = 'applicant' and scope_type = 'season')
  with check (role = 'applicant' and scope_type = 'season');

create function season_alumni_roles() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  for changed in
    insert into public.role_assignment (person_id, role, scope_type, season_id)
    select distinct a.person_id, 'alumni', 'season', new.id
      from public.application a
     where a.season_id = new.id
       and a.status = 'accepted'
       and not exists (
         select from public.role_assignment s
          where s.person_id = a.person_id
            and s.role = 'alumni'
            and s.scope_type = 'season'
            and s.season_id = new.id
            and s.active
            and s.revoked_at is null
            and s.starts_at <= now()
            and (s.ends_at is null or s.ends_at > now())
       )
    returning id
  loop
    -- A write outside every context is the seed's or a superuser's, and a record names who acted.
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id)
      values ('role_assignment.grant', 'role_assignment', changed::text);
    end if;
  end loop;
  -- The archiver's own assignment is left as it is: role_assignment_guard refuses a change of one's own.
  for changed in
    update public.role_assignment s
       set ends_at = now()
     where s.role in ('applicant', 'missionary')
       and s.scope_type = 'season'
       and s.season_id = new.id
       and s.revoked_at is null
       and s.starts_at < now()
       and (s.ends_at is null or s.ends_at > now())
       and s.person_id is distinct from public.ctx_person()
    returning s.id
  loop
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id, fields)
      values ('role_assignment.change_end', 'role_assignment', changed::text, array['ends_at']);
    end if;
  end loop;
  return null;
end
$$;

revoke execute on function season_alumni_roles() from public;

create trigger season_alumni_roles
  after update of state on season
  for each row
  when (new.state = 'archived' and old.state is distinct from 'archived')
  execute function season_alumni_roles();
alter table season enable always trigger season_alumni_roles;
