-- docs/slices/P1-22.md, "What the database has to learn", items 10 and 11: an announcement for some teams, and what
-- became of the emails of a message.
--
-- - An announcement was for a whole season (0039). `announcement.teams` holds the teams one is for, and stands empty for
--   the season. It is a list and no table of its own: with a table, the last team taken away would leave an announcement
--   without teams, which is one for everybody.
-- - One for teams follows docs/slices/P1-24.md: it is refused while one of its teams is a secret, as a message and a
--   survey are (0090); its people read it once their own team is open to them; and they are told of it then, never
--   while an evening on the big screen lasts.
-- - Nobody could say which addresses an email came back from: the outbox knows it, and no service reads the outbox for a
--   person. `campaign_results` says of each reader of one message what became of it, to whoever sends messages there.
-- - A message to people of whom one has no confirmed address could not be sent to anybody: the schedule writes that
--   person as `skipped` for `no_address` with no email, and the column's check (0039) refused every row without one,
--   since `is_mail_address` answers false for null. The check now asks the form of an email that is there;
--   `campaign_recipient_address` keeps one for every row that is not skipped, as before.
-- - The page that writes a message could count its readers only once a draft was kept. `campaign_groups` counts the
--   groups of a season to choose from, `campaign_choices` names its people, and `message_sender` says who sent one.
--
-- The deletion of a person or a season takes nothing more: neither column names a person, and the function reads what
-- `campaign_recipient` and `email_outbox` hold.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The teams of an announcement.
-- ---------------------------------------------------------------------------------------------------------

alter table announcement
  add column teams uuid[] not null default '{}'
    constraint announcement_teams_list check (cardinality(teams) <= 100 and array_position(teams, null) is null),
  -- Written during an evening on the big screen, or before one in which somebody of its teams opened theirs: they were
  -- not told, and the job tells them when it is over.
  add column waits boolean not null default false;
grant insert (teams) on announcement to app_rw;

-- Whether the teams of an announcement are teams of its season that are out. A write that is out of reach is left to
-- the policy, so that a refusal here says nothing of a season to somebody who does not announce in it. A write outside
-- every context is the seed's or a superuser's.
create function announcement_teams_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  new.waits := false;
  if cardinality(new.teams) = 0
     or (public.ctx_live() and not public.season_in_reach('announcements.write', new.season_id)) then
    return new;
  end if;
  if exists (
    select from unnest(new.teams) as named (team)
     where not exists (select from public.team t where t.id = named.team and t.season_id = new.season_id)
  ) then
    raise exception 'An announcement is for teams of its own season'
      using errcode = '23514', constraint = 'announcement_teams_season';
  end if;
  if public.ctx_live() and exists (
    select from unnest(new.teams) as named (team) where not public.team_is_out(named.team)
  ) then
    raise exception 'What is for a team that is still a secret is sent once the team is out'
      using errcode = '23514', constraint = 'team_audience_secret';
  end if;
  new.teams := array(select distinct named.team from unnest(new.teams) as named (team) order by 1);
  new.waits := public.team_evening_lasts(new.season_id);
  return new;
end
$$;
revoke execute on function announcement_teams_guard() from public;

create trigger announcement_teams_guard
  before insert on announcement
  for each row execute function announcement_teams_guard();
alter table announcement enable always trigger announcement_teams_guard;

-- Whether one of these teams is out and open to the context's own person.
create function own_team_among(teams uuid[]) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from unnest(own_team_among.teams) as named (team)
     where public.team_is_out(named.team) and public.own_team_open(named.team)
  )
$$;
revoke execute on function own_team_among(uuid[]) from public;
grant execute on function own_team_among(uuid[]) to app_rw;

-- 0039, with the teams: one for teams is read by their people alone, once the team is open to them. Whoever writes the
-- season's announcements reads all of them in that context (`announcement_write`).
drop policy announcement_member on announcement;
create policy announcement_member on announcement
  for select to app_rw
  using (
    ctx_purpose() is null
    and season_member(season_id)
    and (cardinality(teams) = 0 or own_team_among(teams))
  );

-- The teams of a season to choose from, with how many people each has. The people of a team that is a secret are not
-- counted (rule 5 of P1-24, 2.3): the row says that it is one, and nothing else.
create function announcement_teams(season uuid) returns table (team uuid, name text, is_out boolean, people integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.name, known.is_out,
         case when known.is_out then (
           select count(*)::integer
             from public.team_member m
             join public.person p on p.id = m.person_id and p.suspended_at is null
            where m.team_id = t.id
         ) end
    from public.team t
    cross join lateral (select public.team_is_out(t.id) as is_out) known
   where t.season_id = announcement_teams.season
     and public.season_in_reach('announcements.write', announcement_teams.season)
   order by t.name, t.id
$$;
revoke execute on function announcement_teams(uuid) from public;
grant execute on function announcement_teams(uuid) to app_rw;

-- 0089, with the teams. `tells`: the person may be told now. Whoever has not opened their team is told when they do, and
-- the email of an announcement goes to those who may be told. It says who has opened theirs, so no page draws it.
drop function announcement_recipients(uuid);
create function announcement_recipients(season uuid, teams uuid[] default '{}')
returns table (person uuid, given_name text, locale text, email text, tells boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with members as (
    select a.person_id as id
      from public.application a
     where cardinality(announcement_recipients.teams) = 0
       and a.season_id = announcement_recipients.season and a.status = 'accepted'
    union
    select r.person_id
      from public.role_assignment r
      left join public.team t on t.id = r.team_id
     where cardinality(announcement_recipients.teams) = 0
       and r.role <> 'applicant'
       and r.active
       and r.revoked_at is null
       and r.starts_at <= now()
       and (r.ends_at is null or r.ends_at > now())
       and (r.season_id = announcement_recipients.season or t.season_id = announcement_recipients.season)
    union
    select m.person_id
      from public.team_member m
     where m.team_id = any (announcement_recipients.teams)
       and m.season_id = announcement_recipients.season
       and public.team_is_out(m.team_id)
  )
  select p.id, p.given_name, p.locale, c.email,
         cardinality(announcement_recipients.teams) = 0
           or exists (
             select from unnest(announcement_recipients.teams) as named (team)
              where public.team_tells(p.id, named.team)
           )
    from members
    join public.person p on p.id = members.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where public.ctx_for('announcements.write')
     and public.season_in_reach('announcements.write', announcement_recipients.season)
     and p.suspended_at is null
   order by p.family_name, p.given_name, p.id
$$;
revoke execute on function announcement_recipients(uuid, uuid[]) from public;
grant execute on function announcement_recipients(uuid, uuid[]) to app_rw;

-- 0043, with the teams.
create or replace function announcement_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.notification_add(r.person, 'announcement', new.season_id, new.id, null)
     from public.announcement_recipients(new.season_id, new.teams) as r
    where r.tells and r.person is distinct from new.author_id;
  return null;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Told once the team is open.
-- ---------------------------------------------------------------------------------------------------------

-- The table is under forced row security: without this the owner saw no notice of an announcement but in the context of the
-- person it is for, and the function below told somebody twice when they opened their team after an evening and before
-- the job.
create policy notification_announcement_read on notification
  for select to migrator
  using (kind = 'announcement');

-- Tells one person of one announcement for teams, once: not its author, nobody suspended, nobody whose team is not open
-- to them, and nobody during an evening on the big screen.
create function announcement_tell(announcement uuid, person uuid) returns void
language sql volatile
security definer
set search_path = pg_catalog, public
as $$
  select public.notification_add(p.id, 'announcement', a.season_id, a.id, null)
    from public.announcement a
    join public.season s on s.id = a.season_id and s.state <> 'archived'
    join public.person p on p.id = announcement_tell.person and p.suspended_at is null
   where a.id = announcement_tell.announcement
     and p.id is distinct from a.author_id
     and exists (
       select from unnest(a.teams) as named (team) where public.team_tells(p.id, named.team)
     )
     and not exists (
       select from public.notification n
        where n.person_id = p.id and n.kind = 'announcement' and n.subject_id = a.id
     )
$$;

-- Somebody has opened their team: what was announced to it before is told now, each by its own title. During an evening
-- on the big screen nobody is told, also of what was written before it: it waits for the end of it with the others.
create function team_member_announcements() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.announcement_tell(a.id, new.person_id)
     from public.announcement a
    where a.season_id = new.season_id and new.team_id = any (a.teams) and public.team_tells(new.person_id, new.team_id)
    order by a.created_at, a.id;
  if public.team_evening_lasts(new.season_id) then
    update public.announcement a set waits = true
     where a.season_id = new.season_id and new.team_id = any (a.teams) and not a.waits;
  end if;
  return null;
end
$$;
revoke execute on function announcement_tell(uuid, uuid), team_member_announcements() from public;

create trigger team_member_announcements
  after update of opened_at on team_member
  for each row when (old.opened_at is null and new.opened_at is not null)
  execute function team_member_announcements();
alter table team_member enable always trigger team_member_announcements;

-- What was announced during an evening on the big screen, once it is over. The job that sends the messages asks it.
create policy announcement_evening_over on announcement
  for update to migrator
  using (waits and ctx_system() is not distinct from 'campaign-delivery')
  with check (not waits);
create policy announcement_evening_waits on announcement
  for update to migrator
  using (not waits and cardinality(teams) > 0 and team_evening_lasts(season_id))
  with check (waits);

create function announcement_waiting_notices() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  told integer := 0;
begin
  if public.ctx_system() is distinct from 'campaign-delivery' then
    raise exception 'What waited for an evening to end is told by the job that sends messages' using errcode = '42501';
  end if;
  for due in
    select a.id, a.teams
      from public.announcement a
     where a.waits and not public.team_evening_lasts(a.season_id)
     order by a.created_at, a.id
       for update of a skip locked
  loop
    perform public.announcement_tell(due.id, m.person_id)
       from public.team_member m
      where m.team_id = any (due.teams) and public.team_open_to(m.person_id, m.team_id)
      order by m.person_id;
    update public.announcement a set waits = false where a.id = due.id;
    told := told + 1;
  end loop;
  return told;
end
$$;
revoke execute on function announcement_waiting_notices() from public;
grant execute on function announcement_waiting_notices() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. What became of a message.
-- ---------------------------------------------------------------------------------------------------------

-- The outbox is under forced row security: the owner reads the rows of messages and notices, and only for the function
-- below, which runs in the contexts that read them.
create policy email_outbox_campaign_results on email_outbox
  for select to migrator
  using (
    kind in ('campaign', 'newsletter')
    and (ctx_for('campaigns.send') or ctx_for('newsletter.manage'))
  );

alter table campaign_recipient
  drop constraint campaign_recipient_email_check,
  add constraint campaign_recipient_email_check check (email is null or is_mail_address(email));

-- Whether the context's own person holds a permission besides the one the context is for: by a role that stands, for the
-- organisation, for this season or for this region, and without a condition. As `team_secret_read` of 0089 asks it: a
-- context is for one purpose, and what the function below says goes further than sending messages does.
create function also_holds(permission text, season uuid, region uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
      join public.role_permission p on p.role = s.role
     where s.person_id = public.ctx_person()
       and p.permission = also_holds.permission
       and (s.permission is null or s.permission = p.permission)
       and p.conditions = '{}'
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and (s.scope_type = 'org'
            or (s.scope_type = 'season' and s.season_id = also_holds.season)
            or (s.scope_type = 'region' and s.region_id = also_holds.region))
  )
$$;
revoke execute on function also_holds(text, uuid, uuid) from public;

-- Each reader of one message that the context may read (`campaign_send` and `campaign_newsletter_read` of 0039), with
-- what became of their email:
-- - `waiting`: not queued yet, or queued and not taken by a server.
-- - `sent`: a server took it, and it did not come back.
-- - `returned`: the address sent it back.
-- - `failed`: it never left: no server took it, the address had sent one back before, or too many went to it that day.
-- - `skipped`: it was never queued; `reason` is the one the list keeps.
-- Whoever marked one as unwanted counts as sent: they received it, and who did so is told to nobody.
--
-- Two things a role that only sends messages is not told, so that it reads no more here than on the pages they are of:
-- - an address is said to whoever reads the applications there; one of a subscriber to whoever keeps the subscribers.
-- - a message for teams waits for each person until they open theirs (0090), so who has it and who waits says who has
--   opened: those rows carry nobody, and are counted, but for whoever reads the teams of the season (P1-24, 2.3).
create function campaign_results(campaign uuid)
returns table (
  recipient uuid, person uuid, given_name text, family_name text, email text, locale text, outcome text, reason text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with message as (
    select c.id,
           case c.kind
             when 'newsletter' then public.also_holds('newsletter.manage', null, null)
             else public.also_holds('applications.read', c.season_id, c.region_id)
           end as addresses,
           cardinality(public.campaign_ids(c.audience, 'teams')) = 0
             or public.also_holds('teams.read', c.season_id, null) as names
      from public.campaign c
     where c.id = campaign_results.campaign
       and (
         (c.kind = 'campaign' and public.campaign_in_reach(c.season_id, c.region_id, c.audience))
         or (c.kind = 'newsletter'
             and ((public.ctx_for('campaigns.send') and public.ctx_has('campaigns.send'))
                  or (public.ctx_for('newsletter.manage') and public.ctx_has('newsletter.manage'))))
       )
  ), result as (
    select r.*, m.addresses, m.names, known.outcome
      from message m
      join public.campaign_recipient r on r.campaign_id = m.id
      left join public.email_outbox o on o.id = r.outbox_id
      cross join lateral (
        select case
                 when r.state = 'skipped' then 'skipped'
                 when r.state = 'waiting' or o.state in ('queued', 'sending') then 'waiting'
                 when o.state = 'bounced' then 'returned'
                 when o.state in ('failed', 'suppressed', 'limited') then 'failed'
                 else 'sent'
               end as outcome
      ) known
  )
  select r.id, p.id, coalesce(p.given_name, case when told.named then r.given_name end), p.family_name,
         case when told.named and r.addresses then r.email end, r.locale, r.outcome, r.skipped
    from result r
    cross join lateral (select r.names or r.outcome not in ('sent', 'waiting') as named) told
    left join public.person p on p.id = r.person_id and told.named
   order by p.family_name nulls last, p.given_name nulls last,
            case when told.named and r.addresses then r.email end, r.id
$$;
revoke execute on function campaign_results(uuid) from public;
grant execute on function campaign_results(uuid) to app_rw;

-- How many people each group of a season holds, for whoever sends messages there: by the answer to their application,
-- by the region they come from, those who lead a team, and by team. The groups are those `campaign_audience` (0090) reaches: nobody is
-- counted through a team that is a secret, and such a team has no row. Counts alone, no name.
create function campaign_groups(season uuid, region uuid) returns table (kind text, value text, people integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with here as (
    select a.person_id, a.season_id, a.status, a.region_id
      from public.application a
      join public.person p on p.id = a.person_id and p.suspended_at is null
     where public.campaign_in_reach(campaign_groups.season, campaign_groups.region, '{}')
       and a.season_id = campaign_groups.season
       and a.status <> 'draft'
       and (campaign_groups.region is null or a.region_id = campaign_groups.region)
  )
  select 'status', h.status, count(distinct h.person_id)::integer from here h group by h.status
  union all
  select 'region', h.region_id::text, count(distinct h.person_id)::integer
    from here h where h.region_id is not null group by h.region_id
  union all
  select 'team', m.team_id::text, count(distinct h.person_id)::integer
    from here h
    join public.team_member m on m.person_id = h.person_id and m.season_id = h.season_id
   where public.team_is_out(m.team_id)
   group by m.team_id
  union all
  -- Those who lead a team or help to, once each: the one group of roles that is counted.
  select 'role', 'leaders', count(distinct h.person_id)::integer
    from here h
    join public.role_assignment r on r.person_id = h.person_id
    left join public.team t on t.id = r.team_id
   where r.role in ('team_leader', 'assistant_leader')
     and r.active
     and r.revoked_at is null
     and r.starts_at <= now()
     and (r.ends_at is null or r.ends_at > now())
     and (r.season_id = h.season_id or (t.season_id = h.season_id and public.team_is_out(t.id)))
  having count(*) > 0
$$;
revoke execute on function campaign_groups(uuid, uuid) from public;
grant execute on function campaign_groups(uuid, uuid) to app_rw;

-- The people a message of a season may name one by one, before there is a draft to ask `campaign_people` (0039) of.
create function campaign_choices(season uuid, region uuid) returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.application a
    join public.person p on p.id = a.person_id
   where public.campaign_in_reach(campaign_choices.season, campaign_choices.region, '{}')
     and a.season_id = campaign_choices.season
     and a.status <> 'draft'
     and (campaign_choices.region is null or a.region_id = campaign_choices.region)
   order by p.family_name, p.given_name, p.id
$$;
revoke execute on function campaign_choices(uuid, uuid) from public;
grant execute on function campaign_choices(uuid, uuid) to app_rw;

-- Who sent a message, or wrote an announcement, to whoever reads it in the office. Null for one that sent itself.
create function message_sender(message uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.given_name || ' ' || p.family_name
    from public.person p
   where p.id = coalesce(
     (select coalesce(c.scheduled_by, c.created_by)
        from public.campaign c
       where c.id = message_sender.message
         and c.kind = 'campaign'
         and public.campaign_in_reach(c.season_id, c.region_id, c.audience)),
     (select a.author_id
        from public.announcement a
       where a.id = message_sender.message
         and public.season_in_reach('announcements.write', a.season_id))
   )
$$;
revoke execute on function message_sender(uuid) from public;
grant execute on function message_sender(uuid) to app_rw;
