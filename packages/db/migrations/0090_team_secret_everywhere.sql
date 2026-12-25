-- Everything else that names a team (docs/slices/P1-24.md, sections 2 and 4; P-299).
--
-- 0089 made the one gate (`team_open_to`) and closed the team's page, the roles, the calendar, the chat and travel.
-- What is left named a team, or paired a person with one, by a question of its own:
--
-- 1. Messages and surveys are aimed at teams. Nobody is counted through a team that is still a secret, for whoever
--    may read the teams as well (rule 5 of 2.3); one aimed at such a team is not sent; and once the team is out,
--    what is for it waits for each person until they have opened theirs.
-- 2. Tasks: who is in a team is read by its people, and by the office once the team is out.
-- 3. What waited for a person is told when their team opens to them, as one notice.
-- 4. Money: no leader stands beside a team that is a secret, and nobody is handed cash for one.
-- 5. The copy of one's own data leaves out what is still a secret; the office is told that something waits.
-- 6. `secret_names`: the villages, teams and leaders a text may name by mistake.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Audiences that name teams.
-- ---------------------------------------------------------------------------------------------------------

-- Whether an audience, a campaign's or a survey's, names a team that is a secret.
create function team_audience_secret(audience jsonb) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from unnest(public.campaign_ids(team_audience_secret.audience, 'teams')) as named (team)
     where not coalesce(public.team_is_out(named.team), false)
  )
$$;

-- Whether what an audience was sent is kept from this person: it is for teams, they were not picked by name, and no
-- team it names is out and open to them. `rings` asks for what makes a telephone ring, which also waits for the end of
-- an evening on the big screen.
create function team_audience_waits(audience jsonb, person uuid, rings boolean) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select cardinality(public.campaign_ids(team_audience_waits.audience, 'teams')) > 0
     and not coalesce(
           team_audience_waits.person = any (public.campaign_ids(team_audience_waits.audience, 'people')), false)
     and not exists (
       select from public.team t
        where t.id = any (public.campaign_ids(team_audience_waits.audience, 'teams'))
          and public.team_is_out(t.id)
          and public.team_open_to(team_audience_waits.person, t.id)
          and not (team_audience_waits.rings and public.team_evening_lasts(t.season_id))
     )
$$;

revoke execute on function team_audience_secret(jsonb), team_audience_waits(jsonb, uuid, boolean) from public;

-- The teams a message may be for, each with whether it is out: a draft may name one that is not, and waits.
drop function campaign_teams();
create function campaign_teams() returns table (team uuid, season uuid, name text, is_out boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.season_id, t.name, public.team_is_out(t.id)
    from public.team t
    join public.season s on s.id = t.season_id
   where s.state <> 'archived'
     and public.ctx_for('campaigns.send')
     and (
       public.ctx_has('campaigns.send')
       or t.season_id = any (public.ctx_seasons())
       or cardinality(public.ctx_regions()) > 0
     )
   order by s.starts_on desc nulls last, t.name, t.id
$$;
revoke execute on function campaign_teams() from public;
grant execute on function campaign_teams() to app_rw;

-- 0076, with its two questions about teams asking the first lock.
create or replace function campaign_audience(campaign uuid)
returns table (person uuid, given_name text, family_name text, locale text, region_key text, email text, opted_out boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select c.*, public.campaign_seasons(c.audience, c.season_id) as seasons
      from public.campaign c
     where c.id = campaign_audience.campaign
       and c.kind = 'campaign'
       and public.campaign_in_reach(c.season_id, c.region_id, c.audience)
  ),
  chosen as (
    select a.person_id
      from target
      join public.application a on a.season_id = any (target.seasons)
     where a.status <> 'draft'
       and (target.region_id is null or a.region_id = target.region_id)
       and (cardinality(public.campaign_words(target.audience, 'statuses')) = 0
            or a.status = any (public.campaign_words(target.audience, 'statuses')))
       and (cardinality(public.campaign_ids(target.audience, 'regions')) = 0
            or a.region_id = any (public.campaign_ids(target.audience, 'regions')))
       and (cardinality(public.campaign_ids(target.audience, 'teams')) = 0
            or exists (
              select from public.team_member m
               where m.person_id = a.person_id
                 and m.team_id = any (public.campaign_ids(target.audience, 'teams'))
                 and public.team_is_out(m.team_id)
            ))
       and (cardinality(public.campaign_words(target.audience, 'roles')) = 0
            or exists (
              select from public.role_assignment r
                left join public.team t on t.id = r.team_id
               where r.person_id = a.person_id
                 and r.role = any (public.campaign_words(target.audience, 'roles'))
                 and r.active
                 and r.revoked_at is null
                 and r.starts_at <= now()
                 and (r.ends_at is null or r.ends_at > now())
                 and (r.season_id = a.season_id or (t.season_id = a.season_id and public.team_is_out(t.id)))
            ))
    union
    select a.person_id
      from target
      join public.application a
        on a.person_id = any (public.campaign_ids(target.audience, 'people'))
     where a.status <> 'draft'
       and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
       and (target.region_id is null or a.region_id = target.region_id)
  )
  select distinct on (p.id)
         p.id, p.given_name, p.family_name, p.locale, r.key, c.email,
         coalesce((select not n.enabled from public.notification_pref n
                    where n.person_id = p.id and n.kind = 'campaigns'), false)
    from chosen
    join public.person p on p.id = chosen.person_id
    cross join target
    left join public.application a
      on a.person_id = p.id and a.status <> 'draft'
     and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
    left join public.region r on r.id = a.region_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where p.suspended_at is null
   order by p.id, (a.season_id = target.season_id) desc nulls last, a.created_at desc nulls last
$$;

-- A message for a team that is a secret is not sent, by nobody, and neither is a survey. A write outside every context
-- is the seed's or a superuser's.
create function team_audience_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and public.team_audience_secret(new.audience) then
    raise exception 'What is for a team that is still a secret is sent once the team is out'
      using errcode = '23514', constraint = 'team_audience_secret';
  end if;
  return new;
end
$$;
revoke execute on function team_audience_guard() from public;

create trigger campaign_team_secret
  before update of state on campaign
  for each row when (old.state = 'draft' and new.state = 'scheduled')
  execute function team_audience_guard();
create trigger survey_team_secret
  before update of state on survey
  for each row when (old.state = 'draft' and new.state = 'open')
  execute function team_audience_guard();
alter table campaign enable always trigger campaign_team_secret;
alter table survey enable always trigger survey_team_secret;

-- Asked by the job for each reader it is about to write to: whoever has not opened their team yet is passed over and
-- stays in the list, so that their message leaves once they have. Whoever `campaign_recipient_stop` passes over (they
-- are in none of its teams any more, or stopped such messages) does not wait, so that the message ends.
create function campaign_recipient_waits(recipient uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce((
    select public.ctx_system() is not distinct from 'campaign-delivery'
       and r.person_id is not null
       and public.team_audience_waits(c.audience, r.person_id, true)
       and public.campaign_recipient_stop(r.id) is null
      from public.campaign_recipient r
      join public.campaign c on c.id = r.campaign_id
     where r.id = campaign_recipient_waits.recipient
  ), false)
$$;
revoke execute on function campaign_recipient_waits(uuid) from public;
grant execute on function campaign_recipient_waits(uuid) to worker_rw;

-- 0076, with whoever is in none of the teams any more: no message for a team they left waits for them for ever.
create or replace function campaign_recipient_stop(recipient uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
           when r.person_id is not null and exists (
             select from public.notification_pref n
              where n.person_id = r.person_id and n.kind = 'campaigns' and not n.enabled
           ) then 'opted_out'
           when r.subscription_id is not null and exists (
             select from public.newsletter_subscription s
              where s.id = r.subscription_id and s.unsubscribed_at is not null
           ) then 'left'
           when exists (
             select from public.email_suppression e where e.address = lower(btrim(r.email))
           ) then 'refused'
           when r.person_id is not null and exists (
             select from public.person w where w.id = r.person_id and w.suspended_at is not null
           ) then 'refused'
           when r.person_id is not null
             and cardinality(public.campaign_ids(c.audience, 'teams')) > 0
             and not r.person_id = any (public.campaign_ids(c.audience, 'people'))
             and not exists (
               select from public.team_member m
                where m.person_id = r.person_id and m.team_id = any (public.campaign_ids(c.audience, 'teams'))
             ) then 'left'
         end
    from public.campaign_recipient r
    join public.campaign c on c.id = r.campaign_id
   where r.id = campaign_recipient_stop.recipient
     and r.state = 'waiting'
     and public.ctx_system() is not distinct from 'campaign-delivery'
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Surveys.
-- ---------------------------------------------------------------------------------------------------------

drop function survey_teams(uuid);
create function survey_teams(survey uuid) returns table (team uuid, name text, is_out boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.name, public.team_is_out(t.id)
    from public.survey s
    join public.team t on t.season_id = s.season_id
   where s.id = survey_teams.survey
     and public.season_in_reach('surveys.manage', s.season_id)
   order by t.name, t.id
$$;

-- 0062, with its questions about teams asking the first lock. `placed`: they are in a team that is a secret, which is
-- all that is said of it here. `waits`: they have not opened the team the survey is for; the sender passes them over
-- and draws it nowhere.
drop function survey_audience(uuid);
create function survey_audience(survey uuid)
returns table (
  person uuid, given_name text, family_name text, locale text, email text, team uuid, team_name text,
  placed boolean, waits boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select s.id, s.season_id, s.audience,
           public.campaign_words(s.audience, 'statuses') as statuses,
           public.campaign_ids(s.audience, 'regions') as regions,
           public.campaign_ids(s.audience, 'teams') as teams,
           public.campaign_words(s.audience, 'roles') as roles,
           public.campaign_ids(s.audience, 'people') as people
      from public.survey s
     where s.id = survey_audience.survey
       and public.season_in_reach('surveys.manage', s.season_id)
  ),
  members as (
    select member.id
      from target
      cross join lateral public.survey_season_members(target.season_id) as member (id)
  ),
  chosen as (
    select members.id
      from members
      cross join target
     where (cardinality(target.people) = 0
            or cardinality(target.statuses) + cardinality(target.regions) + cardinality(target.teams)
               + cardinality(target.roles) > 0)
       and (cardinality(target.statuses) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.status = any (target.statuses)))
       and (cardinality(target.regions) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.region_id = any (target.regions)))
       and (cardinality(target.teams) = 0 or exists (
             select from public.team_member m
              where m.person_id = members.id and m.team_id = any (target.teams)
                and public.team_is_out(m.team_id)))
       and (cardinality(target.roles) = 0 or exists (
             select from public.role_assignment r
               left join public.team t on t.id = r.team_id
              where r.person_id = members.id
                and r.role = any (target.roles)
                and r.permission is null
                and r.active
                and r.revoked_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())
                and (r.season_id = target.season_id
                     or (t.season_id = target.season_id and public.team_is_out(t.id)))))
    union
    select members.id
      from members
      cross join target
     where members.id = any (target.people)
  )
  select p.id, p.given_name, p.family_name, p.locale, c.email,
         case when known.is_out then m.team_id end, case when known.is_out then t.name end,
         m.team_id is not null and not known.is_out,
         public.team_audience_waits(target.audience, p.id, true)
    from chosen
    cross join target
    join public.person p on p.id = chosen.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
    left join public.team_member m on m.person_id = p.id and m.season_id = target.season_id
    left join public.team t on t.id = m.team_id
    cross join lateral (select coalesce(public.team_is_out(m.team_id), false) as is_out) known
   order by p.family_name, p.given_name, p.id
$$;

-- The people a survey was sent to, by the team they are in once it is out: what was sent while the teams were a secret
-- was written without one.
drop function survey_respondents(uuid);
create function survey_respondents(survey uuid)
returns table (
  assignment uuid, person uuid, given_name text, family_name text, team uuid, team_name text, placed boolean,
  invited_at timestamptz, reminded_at timestamptz, response uuid, state text, sent_at timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, p.id, p.given_name, p.family_name,
         case when known.is_out then t.id end, case when known.is_out then t.name end,
         t.id is not null and not known.is_out,
         a.invited_at, a.reminded_at, r.id, r.state, r.sent_at
    from public.survey s
    join public.survey_assignment a on a.survey_id = s.id
    join public.person p on p.id = a.person_id
    left join public.team_member m on m.person_id = p.id and m.season_id = s.season_id
    left join public.team t on t.id = coalesce(a.team_id, m.team_id)
    cross join lateral (select coalesce(public.team_is_out(t.id), false) as is_out) known
    left join public.survey_response r on r.assignment_id = a.id
   where s.id = survey_respondents.survey
     and public.season_in_reach('surveys.manage', s.season_id)
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function survey_teams(uuid), survey_audience(uuid), survey_respondents(uuid) from public;
grant execute on function survey_teams(uuid), survey_audience(uuid), survey_respondents(uuid) to app_rw;

-- `waits`: the person was not told, because the survey is for a team that is not open to them yet. No service role
-- reads it: it says who has not opened theirs.
alter table survey_assignment add column waits boolean not null default false;
create index survey_assignment_waits on survey_assignment (person_id) where waits;

-- A person reads their own row in their own context, so the team on it is not theirs to read there.
revoke select on survey_assignment from app_rw;
grant select (id, survey_id, season_id, person_id, invited_at, reminded_at, created_at) on survey_assignment to app_rw;

create policy survey_assignment_owner_mark on survey_assignment
  for update to migrator using (true) with check (true);

-- Whether a survey of one's own waits: `survey_assignment_own` leaves the row out until the team it is for is open.
-- One that was answered stays.
create function own_survey_waits(survey uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.survey s
     where s.id = own_survey_waits.survey
       and public.team_audience_waits(s.audience, public.ctx_person(), false)
       and not exists (
         select from public.survey_response r
          where r.survey_id = s.id and r.person_id = public.ctx_person() and r.state = 'sent'
       )
  )
$$;
revoke execute on function own_survey_waits(uuid) from public;
grant execute on function own_survey_waits(uuid) to app_rw;

drop policy survey_assignment_own on survey_assignment;
create policy survey_assignment_own on survey_assignment
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null and not own_survey_waits(survey_id));

-- The team is the database's to write: the one they are in, once it is out, and none before.
create function survey_assignment_team() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.ctx_live() then
    return new;
  end if;
  new.team_id := (
    select m.team_id from public.team_member m
     where m.person_id = new.person_id and m.season_id = new.season_id and public.team_is_out(m.team_id)
  );
  new.waits := (
    select public.team_audience_waits(s.audience, new.person_id, true)
      from public.survey s where s.id = new.survey_id
  );
  return new;
end
$$;
revoke execute on function survey_assignment_team() from public;

create trigger survey_assignment_team
  before insert on survey_assignment
  for each row execute function survey_assignment_team();
alter table survey_assignment enable always trigger survey_assignment_team;

create or replace function survey_open_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.person_id is distinct from public.ctx_person()
     and not new.waits
     and exists (
       select from public.person w where w.id = new.person_id and w.suspended_at is null
     ) then
    perform public.notification_add(new.person_id, 'survey_open', new.season_id, new.survey_id, null);
  end if;
  return null;
end
$$;

-- 0076, without whoever has not opened the team the survey is for. Their row says "reminded" like the others: a list
-- of the answers would otherwise say who has not.
create or replace function survey_reminder_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.reminders > old.reminders then
    perform public.notification_add(a.person_id, 'survey_reminder', new.season_id, new.id, null)
       from public.survey_assignment a
      where a.survey_id = new.id
        and a.person_id is distinct from public.ctx_person()
        and not public.team_audience_waits(new.audience, a.person_id, true)
        and exists (
          select from public.person w where w.id = a.person_id and w.suspended_at is null
        )
        and not exists (
          select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
        );
    update public.survey_assignment a
       set reminded_at = now()
     where a.survey_id = new.id
       and a.invited_at is not null
       and public.team_audience_waits(new.audience, a.person_id, true)
       and not exists (
         select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
       );
  end if;
  return null;
end
$$;

create or replace function survey_reminder_recipients(survey uuid)
returns table (assignment uuid, given_name text, locale text, email text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, p.given_name, p.locale, c.email
    from public.survey s
    join public.survey_assignment a on a.survey_id = s.id
    join public.person p on p.id = a.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where s.id = survey_reminder_recipients.survey
     and s.state = 'open'
     and public.season_in_reach('surveys.manage', s.season_id)
     and p.suspended_at is null
     and not public.team_audience_waits(s.audience, a.person_id, true)
     and not exists (
       select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
     )
   order by p.family_name, p.given_name, p.id
$$;

-- 0057, without whoever has not opened the team the survey is for: they are no reason to remind, and get no email.
create or replace function survey_reminders_due()
returns table (
  survey uuid, season uuid, title jsonb, closes_on date, season_name jsonb, season_slug text, given_name text,
  locale text, email text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Surveys are reminded automatically by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select v.id, v.season_id, v.title, v.closes_on, v.audience, s.name, s.slug
      from public.survey v
      join public.season s on s.id = v.season_id
     where v.state = 'open'
       and v.closes_on is not null
       and s.state <> 'archived'
       and v.closes_on >= (now() at time zone s.time_zone)::date
       and coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '20 hours'
       and (
         coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '7 days'
         or (
           (now() at time zone s.time_zone)::date >= v.closes_on - 2
           and coalesce(v.reminded_at, v.opened_at, v.updated_at)
               < ((v.closes_on - 2)::timestamp at time zone s.time_zone)
         )
       )
       and exists (
         select from public.survey_assignment a
          where a.survey_id = v.id
            and exists (
              select from public.person w where w.id = a.person_id and w.suspended_at is null
            )
            and not public.team_audience_waits(v.audience, a.person_id, true)
            and not exists (
              select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
            )
       )
     order by v.closes_on, v.id
     for update of v skip locked
  loop
    return query
      select due.id, due.season_id, due.title, due.closes_on, due.name, due.slug,
             p.given_name, p.locale, c.email
        from public.survey_assignment a
        join public.person p on p.id = a.person_id and p.suspended_at is null
        join public.person_contact c on c.person_id = p.id and c.verified_at is not null
       where a.survey_id = due.id
         and not public.team_audience_waits(due.audience, a.person_id, true)
         and not exists (
           select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
         )
       order by p.family_name, p.given_name, p.id;
    -- Whoever waits is marked with the others: the list of the answers names each with the day of their reminder.
    update public.survey_assignment a
       set reminded_at = now()
     where a.survey_id = due.id
       and not exists (
         select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
       )
       and exists (
         select from public.person_contact c where c.person_id = a.person_id and c.verified_at is not null
       )
       and exists (
         select from public.person w where w.id = a.person_id and w.suspended_at is null
       );
    update public.survey v
       set reminded_at = now(), reminders = v.reminders + 1, version = v.version + 1
     where v.id = due.id;
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('survey.remind', 'survey', due.id::text, '{reminded_at,reminders}');
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Tasks, and what waited for a person.
-- ---------------------------------------------------------------------------------------------------------

-- Whether a context made for `tasks.manage` reads who is in a team of its reach: once it is out, for whoever reads the
-- teams too (rule 5 of P1-24, 2.3), so that a person stands beside a secret team in Teams alone.
create function task_staff_reads(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.task_in_reach(task_staff_reads.team, public.team_season(task_staff_reads.team))
     and public.team_is_out(task_staff_reads.team)
$$;
revoke execute on function task_staff_reads(uuid) from public;
grant execute on function task_staff_reads(uuid) to app_rw;

create or replace function task_people(team uuid)
returns table (person uuid, given_name text, family_name text, function text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, p.given_name, p.family_name, m.function
    from public.team_member m
    join public.person p on p.id = m.person_id
   where m.team_id = task_people.team
     and p.suspended_at is null
     and (public.task_staff_reads(m.team_id) or public.task_member(m.team_id))
   order by p.given_name, p.family_name, m.person_id
$$;

-- `names_people`: whether `task_people` answers for the team, so that a page does not say that nobody has a task.
drop function task_teams(uuid);
create function task_teams(season uuid)
returns table (
  team uuid, season uuid, name text, season_slug text, season_name jsonb, season_state text, starts_on date,
  is_out boolean, names_people boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, s.id, t.name, s.slug, s.name, s.state, s.starts_on, public.team_is_out(t.id),
         public.task_staff_reads(t.id) or public.task_member(t.id)
    from public.team t
    join public.season s on s.id = t.season_id
   where (task_teams.season is null or t.season_id = task_teams.season)
     and (public.task_in_reach(t.id, t.season_id) or public.task_member(t.id))
   order by s.starts_on desc nulls last, s.id, t.name, t.id
$$;
revoke execute on function task_teams(uuid) from public;
grant execute on function task_teams(uuid) to app_rw;

-- 0045, asking for the lock as well: the answer alone would say to a person which team they are in.
create or replace function task_assigned(task uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_person() is not null
     and exists (
       select from public.task_assignee a
        where a.task_id = task_assigned.task and a.person_id = public.ctx_person()
          and public.task_member(a.team_id)
     )
$$;

-- 0070. Whoever may not read who is in the team gets one answer for everybody they try: that a person is not of the
-- team is said to those alone who may know who is.
create or replace function task_assignee_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if tg_op = 'DELETE' and tg_argv[0] is not distinct from 'retention' then
    return old;
  end if;
  if public.task_season_archived(public.team_season(team)) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if not exists (
    select from public.team_member m where m.team_id = new.team_id and m.person_id = new.person_id
  ) then
    if public.ctx_live() and not public.task_staff_reads(new.team_id) then
      raise exception 'new row violates row-level security policy for table "task_assignee"'
        using errcode = '42501';
    end if;
    raise exception 'A task is given to a member of its team'
      using errcode = '23514', constraint = 'task_assignee_member';
  end if;
  return new;
end
$$;

-- Who has a task of a team is in the team: the same question stands before a read and a write of its rows.
drop policy task_assignee_manage on task_assignee;
create policy task_assignee_manage on task_assignee for all to app_rw
  using (task_staff_reads(team_id))
  with check (task_staff_reads(team_id));

-- `waits`: the person was not told of it, because their team is not open to them yet. No service role reads it, nor
-- the day they were told that it is due: both say who has opened theirs.
alter table task_assignee add column waits boolean not null default false;
create index task_assignee_waits on task_assignee (person_id) where waits;
revoke select on task_assignee from app_rw;
grant select (task_id, team_id, person_id, assigned_by, created_at) on task_assignee to app_rw;

-- Whether something of a team may be told to a person now: it is out for everybody and open to them, and no evening on
-- the big screen lasts, when a telephone that rings says whose village stands there.
create function team_tells(person uuid, team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.team_is_out(team_tells.team)
     and public.team_open_to(team_tells.person, team_tells.team)
     and not public.team_evening_lasts(public.team_season(team_tells.team))
$$;
revoke execute on function team_tells(uuid, uuid) from public;

create or replace function task_assignee_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_person() is null or new.person_id is not distinct from public.ctx_person() then
    return null;
  end if;
  if not public.team_tells(new.person_id, new.team_id) then
    update public.task_assignee a
       set waits = true
     where a.task_id = new.task_id and a.person_id = new.person_id;
  elsif exists (
    select from public.person w where w.id = new.person_id and w.suspended_at is null
  ) then
    perform public.notification_add(new.person_id, 'task_assigned', public.team_season(new.team_id), new.task_id,
                                     null);
  end if;
  return null;
end
$$;

create or replace function task_due_notices() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  told integer := 0;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Tasks due are told by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select a.task_id, a.person_id, t.season_id, t.due_on
      from public.task_assignee a
      join public.task t on t.id = a.task_id
      join public.season s on s.id = t.season_id
     where t.state <> 'done'
       and t.due_on is not null
       and t.due_on <= current_date + 1
       and a.due_told_on is distinct from t.due_on
       and s.state <> 'archived'
       and not a.waits
       and public.team_tells(a.person_id, a.team_id)
       and exists (
         select from public.person w where w.id = a.person_id and w.suspended_at is null
       )
     order by t.due_on, a.task_id, a.person_id
     limit 500
       for update of a skip locked
  loop
    perform public.notification_add(due.person_id, 'task_due', due.season_id, due.task_id, null);
    update public.task_assignee a
       set due_told_on = due.due_on
     where a.task_id = due.task_id and a.person_id = due.person_id;
    told := told + 1;
  end loop;
  return told;
end
$$;

-- Tells a person what waited for their team to open: their tasks in one notice, the surveys for their team in one,
-- and the reminder of an event the others were reminded of already. One task or survey is named by its id, several by
-- none, and the notice leads to their list.
create function team_waiting_tell(member uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  mine public.team_member;
  tasks uuid[];
  surveys uuid[];
begin
  select m.* into mine from public.team_member m where m.id = team_waiting_tell.member;
  if not found or not public.team_tells(mine.person_id, mine.team_id)
     or not exists (select from public.person w where w.id = mine.person_id and w.suspended_at is null)
     or exists (select from public.season s where s.id = mine.season_id and s.state = 'archived') then
    return false;
  end if;

  with told as (
    update public.task_assignee a
       set waits = false,
           -- One that is due already is told once, not again by the reminders of the same day.
           due_told_on = case when t.due_on <= current_date + 1 then t.due_on else a.due_told_on end
      from public.task t
     where t.id = a.task_id and a.person_id = mine.person_id and a.team_id = mine.team_id and a.waits
    returning t.id, t.state
  )
  select array_agg(told.id) filter (where told.state <> 'done') into tasks from told;
  if cardinality(tasks) > 0 then
    perform public.notification_add(mine.person_id, 'task_assigned', mine.season_id,
                                     case when cardinality(tasks) = 1 then tasks[1] end, null);
  end if;

  with told as (
    update public.survey_assignment a
       set waits = false
      from public.survey v
     where v.id = a.survey_id and a.person_id = mine.person_id and a.season_id = mine.season_id and a.waits
       and not public.team_audience_waits(v.audience, a.person_id, true)
    returning v.id, v.state
  )
  select array_agg(told.id) filter (where told.state = 'open') into surveys from told;
  if cardinality(surveys) > 0 then
    perform public.notification_add(mine.person_id, 'survey_open', mine.season_id,
                                     case when cardinality(surveys) = 1 then surveys[1] end, null);
  end if;

  perform public.notification_add(mine.person_id, 'event_reminder', e.season_id, e.id, null)
     from public.event e
    where e.team_id = mine.team_id
      and e.visibility = 'team'
      and e.starts_at > now()
      and e.reminded_for = e.starts_at
      and not e.cancelled
      and public.event_visible_to(e, mine.person_id)
      and not exists (
        select from public.notification n
         where n.person_id = mine.person_id and n.kind = 'event_reminder' and n.subject_id = e.id
      );
  return cardinality(tasks) > 0 or cardinality(surveys) > 0;
end
$$;

-- The press itself tells it, and so does the morning that opens a team in its place.
create function team_member_waiting() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.team_waiting_tell(new.id);
  return null;
end
$$;

revoke execute on function team_waiting_tell(uuid), team_member_waiting() from public;

create trigger team_member_waiting
  after update of opened_at on team_member
  for each row when (old.opened_at is null and new.opened_at is not null)
  execute function team_member_waiting();
alter table team_member enable always trigger team_member_waiting;

-- What no press can tell: a leader who knew before the others has no second one when the team is out for all, a season
-- without a secret has none, and one during an evening on the big screen waits for its end.
create function team_waiting_notices() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  told integer := 0;
begin
  if public.ctx_system() is distinct from 'team-opening' then
    raise exception 'What waited for a team is told by the job of the openings' using errcode = '42501';
  end if;
  for due in
    select m.id
      from public.team_member m
      join public.season s on s.id = m.season_id
     where s.state <> 'archived'
       and (exists (
              select from public.task_assignee a
               where a.person_id = m.person_id and a.team_id = m.team_id and a.waits
            )
            or exists (
              select from public.survey_assignment a
               where a.person_id = m.person_id and a.season_id = m.season_id and a.waits
            ))
       and public.team_tells(m.person_id, m.team_id)
     order by m.id
     limit 500
       for update of m skip locked
  loop
    if public.team_waiting_tell(due.id) then
      told := told + 1;
    end if;
  end loop;
  return told;
end
$$;
revoke execute on function team_waiting_notices() from public;
grant execute on function team_waiting_notices() to worker_rw;

-- 0076. An event of a team that is a secret is passed over and not marked, so its people are reminded once it is out.
create or replace function event_reminder_notices() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  told integer := 0;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Events are reminded by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select e.id, e.starts_at
      from public.event e
      left join public.season s on s.id = e.season_id
     where not e.cancelled
       and e.starts_at > now()
       and e.reminded_for is distinct from e.starts_at
       and now() >= ((((e.starts_at at time zone e.time_zone)::date - 1) + time '08:00')
                     at time zone e.time_zone)
       and (s.id is null or s.state not in ('draft', 'archived'))
       and (e.visibility <> 'team'
            or (public.team_is_out(e.team_id) and not public.team_evening_lasts(e.season_id)))
     order by e.starts_at, e.id
     limit 100
       for update of e skip locked
  loop
    perform public.notification_add(p.person_id, 'event_reminder', e.season_id, e.id, null)
       from public.event e
       cross join lateral (
         select distinct a.person_id
           from public.role_assignment a
          where public.event_assignment_live(a)
       ) p
      where e.id = due.id
        and exists (
          select from public.person w where w.id = p.person_id and w.suspended_at is null
        )
        and public.event_portal_reader(p.person_id, e.season_id)
        and public.event_visible_to(e, p.person_id);
    update public.event e set reminded_for = due.starts_at where e.id = due.id;
    told := told + 1;
  end loop;
  return told;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Money.
-- ---------------------------------------------------------------------------------------------------------

-- 0048, with a leader beside a team only once it is out. The names of the teams alone stay in `money_teams`: a budget
-- needs them, and they name nobody.
create or replace function money_names(season uuid)
returns table (person uuid, given_name text, family_name text, team uuid, leader boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with seen as (
    select e.author_id as person
      from public.expense e
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select r.written_by
      from public.expense_revision r
      join public.expense e on e.id = r.expense_id
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select v.person_id
      from public.expense_event v
      join public.expense e on e.id = v.expense_id
     where e.season_id = money_names.season
       and public.expense_visible(e.season_id, e.team_id, e.entered_by_treasurer)
    union
    select unnest(array[a.leader_id, a.handed_by, a.voided_by])
      from public.cash_advance a
     where a.season_id = money_names.season
       and public.cash_advance_visible(a.season_id, a.team_id, a.leader_id)
    union
    select b.set_by from public.budget b
     where b.season_id = money_names.season
       and (public.money_in_reach('money.view', b.season_id, null)
            or public.money_in_reach('budgets.set', b.season_id, null))
    union
    select l.set_by from public.allocation l
     where l.season_id = money_names.season
       and (public.money_in_reach('money.view', l.season_id, l.team_id)
            or public.money_in_reach('budgets.set', l.season_id, null))
  ),
  leaders as (
    select m.person_id, m.team_id
      from public.team_member m
     where m.season_id = money_names.season
       and m.function = 'leader'
       and public.team_is_out(m.team_id)
       and (public.money_in_reach('advances.record', m.season_id, null)
            or public.money_in_reach('money.view', m.season_id, m.team_id))
  )
  select p.id, p.given_name, p.family_name, l.team_id, l.team_id is not null
    from public.person p
    left join leaders l on l.person_id = p.id
   where p.id in (select s.person from seen s where s.person is not null)
      or l.team_id is not null
$$;

-- The leader reads what was handed to them for a team that is open to them.
create or replace function cash_advance_visible(season uuid, team uuid, leader uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.money_in_reach('money.view', season, team)
      or public.money_in_reach('advances.record', season, null)
      or (coalesce(leader = public.ctx_person(), false)
          and public.team_is_out(team) and public.team_open_to(leader, team))
$$;

-- 0068, with two questions of its own: a secret team takes no cash, asked before who leads it, so that the answer
-- does not say who does; and a leader takes it once they know their team.
create or replace function cash_advance_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  live boolean := public.ctx_live();
  season uuid;
begin
  if tg_op = 'INSERT' then
    select t.season_id into season from public.team t where t.id = new.team_id;
    if not found then
      raise exception 'No such team' using errcode = '23503', constraint = 'cash_advance_team';
    end if;
    new.season_id := season;
    perform public.money_season_open(new.season_id);
    if live and not public.team_is_out(new.team_id) then
      raise exception 'Cash is handed to a leader once their team is open'
        using errcode = '23514', constraint = 'cash_advance_untold';
    end if;
    if not exists (
      select from public.team_member m
       where m.team_id = new.team_id and m.person_id = new.leader_id and m.function = 'leader'
    ) then
      raise exception 'An advance goes to a leader of its team'
        using errcode = '23514', constraint = 'cash_advance_leader';
    end if;
    if live and not public.team_open_to(new.leader_id, new.team_id) then
      raise exception 'Cash is handed to a leader once their team is open'
        using errcode = '23514', constraint = 'cash_advance_untold';
    end if;
    if live then
      if person is null then
        raise exception 'An advance is recorded by a person'
          using errcode = '23514', constraint = 'cash_advance_guard';
      end if;
      new.handed_by := person;
      new.recorded_at := now();
      new.confirmed_at := null;
      new.voided_at := null;
      new.voided_by := null;
    end if;
    if new.handed_by = new.leader_id then
      raise exception 'Nobody records an advance to themselves'
        using errcode = '23514', constraint = 'cash_advance_self';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id or new.season_id is distinct from old.season_id
     or new.team_id is distinct from old.team_id or new.leader_id is distinct from old.leader_id
     or new.amount_minor is distinct from old.amount_minor or new.currency is distinct from old.currency
     or new.handed_on is distinct from old.handed_on or new.note is distinct from old.note
     or new.handed_by is distinct from old.handed_by or new.recorded_at is distinct from old.recorded_at then
    raise exception 'What an advance says does not change'
      using errcode = '23514', constraint = 'cash_advance_guard';
  end if;
  perform public.money_season_open(new.season_id);
  if old.confirmed_at is not null or old.voided_at is not null then
    if new.confirmed_at is distinct from old.confirmed_at or new.voided_at is distinct from old.voided_at
       or new.voided_by is distinct from old.voided_by then
      raise exception 'A confirmed or voided advance does not change'
        using errcode = '23514', constraint = 'cash_advance_done';
    end if;
    return new;
  end if;
  if new.confirmed_at is not null and new.voided_at is not null then
    raise exception 'An advance is confirmed or voided, not both'
      using errcode = '23514', constraint = 'cash_advance_done';
  end if;
  -- 0068 (P3-01.1): a person's update of a waiting advance is its confirmation or its void, and nothing
  -- else; the version is the guard's.
  if live then
    if new.confirmed_at is null and new.voided_at is null then
      raise exception 'An advance changes by its confirmation or its void'
        using errcode = '23514', constraint = 'cash_advance_guard';
    end if;
    new.version := old.version + 1;
  end if;
  if new.confirmed_at is not null then
    if live and person is distinct from old.leader_id then
      raise exception 'Only the leader confirms an advance'
        using errcode = '23514', constraint = 'cash_advance_confirm';
    end if;
    if live then
      new.confirmed_at := now();
    end if;
  elsif new.voided_at is not null then
    if live then
      if person is null then
        raise exception 'An advance is voided by a person'
          using errcode = '23514', constraint = 'cash_advance_guard';
      end if;
      -- 0068 (P3-01.1): the leader it was handed to does not void it, and a void asks `advances.record`
      -- for the season, whichever policy let the row through.
      if person = old.leader_id then
        raise exception 'Nobody voids an advance handed to themselves'
          using errcode = '23514', constraint = 'cash_advance_self';
      end if;
      if not public.money_in_reach('advances.record', old.season_id, null) then
        raise exception 'An advance is voided by someone who records advances in its season'
          using errcode = '23514', constraint = 'cash_advance_void_reach';
      end if;
      new.voided_by := person;
      new.voided_at := now();
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 5. The copy of one's own data.
-- ---------------------------------------------------------------------------------------------------------

-- Whether a row of `lifecycle_rows` says a team that is a secret to its person. The rows are left out, and nothing in
-- the copy says that they were: two friends would otherwise lay their files side by side.
create function lifecycle_waits(entity text, item jsonb) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case lifecycle_waits.entity
    when 'team_member' then
      not public.team_open_to((item ->> 'person_id')::uuid, (item ->> 'team_id')::uuid)
    when 'task_assignee' then
      not (public.team_is_out((item ->> 'team_id')::uuid)
           and public.team_open_to((item ->> 'person_id')::uuid, (item ->> 'team_id')::uuid))
    when 'task_check_item' then
      not (public.team_is_out((item ->> 'team_id')::uuid)
           and public.team_open_to((item ->> 'done_by')::uuid, (item ->> 'team_id')::uuid))
    -- As `role_assignment_self` reads them (0089): a role of a team is theirs once it is open to them.
    when 'role_assignment' then
      item ->> 'team_id' is not null
      and not public.team_open_to((item ->> 'person_id')::uuid, (item ->> 'team_id')::uuid)
      and (item ->> 'revoked_at' is not null or exists (
        select from public.team_member m
         where m.team_id = (item ->> 'team_id')::uuid and m.person_id = (item ->> 'person_id')::uuid
      ))
    when 'survey_assignment' then exists (
      select from public.survey s
       where s.id = (item ->> 'survey_id')::uuid
         and public.team_audience_waits(s.audience, (item ->> 'person_id')::uuid, false)
    )
    -- One that was passed over says the same as one that waits: it is there because of a team.
    when 'campaign_recipient' then item ->> 'state' <> 'queued' and exists (
      select from public.campaign c
       where c.id = (item ->> 'campaign_id')::uuid
         and public.team_audience_waits(c.audience, (item ->> 'person_id')::uuid, false)
    )
    else false
  end
$$;

-- Not `lifecycle_rows`: the erasure and its counts read that one, and take everything.
create or replace function lifecycle_export(subject uuid) returns table (entity text, item jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity,
         case
           -- Whether somebody was told is the platform's own mark. The team on the row of a survey is read once it is
           -- open; before that the key stands empty, as it does for somebody in no team.
           when r.entity = 'survey_assignment' then
             (r.item - 'waits') || jsonb_build_object('team_id', case
               when public.team_open_to((r.item ->> 'person_id')::uuid, (r.item ->> 'team_id')::uuid)
                 then r.item -> 'team_id' end)
           when r.entity = 'task_assignee' then r.item - 'waits'
           else r.item
         end
    from public.lifecycle_rows(lifecycle_export.subject) r
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_export.subject)
     and not public.lifecycle_waits(r.entity, r.item)
  union all
  select 'file', jsonb_build_object(
           'asset', f.asset, 'name', f.name, 'content_type', f.content_type, 'byte_size', f.byte_size)
    from public.lifecycle_files(lifecycle_export.subject) f
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_export.subject)
$$;

-- For the office alone, on its own screen: the copy it makes now leaves something out.
create function lifecycle_export_waits(subject uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.lifecycle_exports() and lifecycle_export_waits.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_export_waits.subject)
     and exists (
       select from public.team_member m
        where m.person_id = any (public.lifecycle_own_people(lifecycle_export_waits.subject))
          and not public.team_open_to(m.person_id, m.team_id)
     )
$$;

revoke execute on function lifecycle_waits(text, jsonb), lifecycle_export_waits(uuid) from public;
grant execute on function lifecycle_export_waits(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 6. Words typed by hand (section 4; rule 6 of 2.3).
-- ---------------------------------------------------------------------------------------------------------

-- What a text may name by mistake: the places and the teams that are a secret, of one season or of every season the
-- context reaches, and who leads them, each with the ways it is written. A leader is given to whoever may read the
-- teams alone: asked of anybody else, the question would answer who leads.
create function secret_names(season uuid) returns table (kind text, name text, written text[])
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
             ('events.manage', 'announcements.write', 'campaigns.send', 'surveys.manage', 'content.manage'), false)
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
revoke execute on function secret_names(uuid) from public;
grant execute on function secret_names(uuid) to app_rw;

-- A public page may say the region of a person and never the village: which of the texts name a place of the list, one
-- answer a text in their order. It says no more than that, and only to whoever edits the pages.
create function names_a_village(said text[]) returns boolean[]
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with asked as (
    select n, ' ' || btrim(regexp_replace(public.fold_text(coalesce(t, '')), '[^[:alnum:]]+', ' ', 'g')) || ' ' as words
      from unnest(said) with ordinality as one (t, n)
  ), village as (
    select btrim(regexp_replace(public.fold_text(written), '[^[:alnum:]]+', ' ', 'g')) as words
      from public.location l
     -- The place is the village with its district, or the district alone, which is a region.
     cross join lateral (values (l.name), (case when l.place like '%,%' then split_part(l.place, ',', 1) end)) as w (written)
     where written is not null
  )
  select coalesce(array_agg(
           exists (select 1 from village v where v.words <> '' and position(' ' || v.words || ' ' in a.words) > 0)
           order by a.n), '{}')
    from asked a
   where public.ctx_purpose() = 'content.manage' and public.ctx_has('content.manage')
$$;
revoke execute on function names_a_village(text[]) from public;
grant execute on function names_a_village(text[]) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 7. What is carried over.
-- ---------------------------------------------------------------------------------------------------------

-- The team written beside a survey while it was a secret goes: `survey_respondents` reads it again once it is out.
update survey_assignment a
   set team_id = null
 where a.team_id is not null and not team_is_out(a.team_id);

-- What was given or sent before, and not told because the season was not published, waits from now on.
update task_assignee a
   set waits = true
  from task t, season s
 where t.id = a.task_id and s.id = t.season_id
   and t.state <> 'done' and s.state <> 'archived'
   and a.assigned_by is distinct from a.person_id
   and not (team_is_out(a.team_id) and team_open_to(a.person_id, a.team_id));
update survey_assignment a
   set waits = true
  from survey v, season s
 where v.id = a.survey_id and s.id = v.season_id
   and v.state = 'open' and s.state <> 'archived'
   and team_audience_waits(v.audience, a.person_id, false);

-- An answer kept for its Undo holds the rows of the tasks as they stood, and puts them back whole.
update application_undo u
   set tasks = (select jsonb_agg(kept.item || '{"waits": false}') from jsonb_array_elements(u.tasks) as kept (item))
 where jsonb_array_length(u.tasks) > 0;
