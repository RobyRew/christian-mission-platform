-- What the leader of a team has on the days of the mission (docs/slices/P1-22.md, sections 3.11 and 3.13, and "What the
-- database has to learn", 8; docs/slices/P1-23.md, section 10).
--
-- 1. `team_day_note`: "How was today?", one note for a team and a day. A leader of the team writes it from eight in the
--    evening, in the season's time zone, and changes it until six the next morning. The leaders of the team read it,
--    and whoever reads the season's teams for the season or the organisation. Nobody else of the team does.
-- 2. `team_phones`: the numbers of the team, for its own leader alone, from the opening of the team to the last day of
--    the mission. Until now a leader had the number of whoever leads with them and of nobody they lead.
-- 3. The health answers of the people of the team, for its own leader alone, while the season is in preparation or in
--    mission. The matrix gives a Team Leader `applications.read_medical` for the own team (docs/plan/
--    03-data-and-permissions.md, note 1; 0007), and the policy of 0031 opens nothing to it: it asks for a reach over a
--    season or a region, which that role does not have. That policy stays as it is, and a second one stands beside it.
-- 4. The export and the deletions of a person and of a season know the note.
--
-- A leader is somebody whose own place in the team is a leader's, with the team open to them and out for everybody
-- (docs/slices/P1-24.md, section 2), and whose role of Team Leader stands. An assistant leader is none here.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The note of a day. Class C2: its words are a person's, about a team.
-- ---------------------------------------------------------------------------------------------------------

-- Whether this context is of a leader of the team whose role stands. The place alone is not asked: a role that waits for
-- its second step, or that the office has taken back, gives nothing of the note, as it gives no number and no health.
create function team_day_leads(team uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.own_team_open(team_day_leads.team)
     and public.team_led_by_ctx(team_day_leads.team)
     and exists (
       select from public.role_assignment r
        where r.person_id = public.ctx_person()
          and r.role = 'team_leader'
          and r.scope_type = 'team'
          and r.team_id = team_day_leads.team
          and r.active
          and r.revoked_at is null
          and r.starts_at <= now()
          and (r.ends_at is null or r.ends_at > now())
     )
$$;

revoke execute on function team_day_leads(uuid) from public;
grant execute on function team_day_leads(uuid) to app_rw;

-- The day whose note may be written at this moment, in the context of a leader of the team; null for everybody else,
-- and outside of the hours. The note of the last day may be written until the morning after it.
create function team_day_open(team uuid) returns date
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select d.day
    from public.team t
    join public.season s on s.id = t.season_id
    cross join lateral (select now() at time zone s.time_zone as at) local
    cross join lateral (
      select case when local.at::time >= time '20:00' then local.at::date
                  when local.at::time < time '06:00' then local.at::date - 1
             end as day
    ) d
   where t.id = team_day_open.team
     and public.own_team_open(t.id)
     and public.team_day_leads(t.id)
     and s.state in ('preparation', 'in_mission', 'thanks')
     and d.day between s.starts_on and s.ends_on
$$;

revoke execute on function team_day_open(uuid) from public;
grant execute on function team_day_open(uuid) to app_rw;

create table team_day_note (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  season_id uuid not null references season (id),
  -- The day it tells of, in the season's time zone.
  day date not null,
  mood text not null check (mood in ('good', 'mixed', 'hard')),
  words text check (
    char_length(words) between 1 and 500 and words !~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
  ),
  -- Whoever wrote it last, and the application they are in the season by: it goes with that, whichever deletion
  -- removes it.
  author_id uuid not null references person (id),
  application_id uuid not null references application (id) on delete cascade,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_day_note_team foreign key (team_id, season_id) references team (id, season_id),
  constraint team_day_note_once unique (team_id, day)
);

create index team_day_note_season on team_day_note (season_id, day);
create index team_day_note_author on team_day_note (author_id);
create index team_day_note_application on team_day_note (application_id);

alter table team_day_note enable row level security;
alter table team_day_note force row level security;

grant select on team_day_note to app_rw;
grant insert (team_id, day, mood, words) on team_day_note to app_rw;
grant update (mood, words) on team_day_note to app_rw;

-- Who writes, in which season and by which application is filled in here, and never taken from the statement; and a
-- note is of the day that is open, or refused. A write outside every context is the seed's or a superuser's.
create function team_day_note_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.ctx_live() then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.team_id is distinct from old.team_id
       or new.season_id is distinct from old.season_id or new.day is distinct from old.day
       or new.created_at is distinct from old.created_at then
      raise exception 'What a note of a day belongs to does not change'
        using errcode = '23514', constraint = 'team_day_note_guard';
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
  else
    new.version := 1;
    select t.season_id into new.season_id from public.team t where t.id = new.team_id;
  end if;
  if new.day is distinct from public.team_day_open(new.team_id) then
    raise exception 'The note of that day is not open'
      using errcode = '23514', constraint = 'team_day_closed';
  end if;
  new.author_id := public.ctx_person();
  select a.id into new.application_id
    from public.application a
   where a.person_id = new.author_id and a.season_id = new.season_id and a.status = 'accepted';
  return new;
end
$$;

revoke execute on function team_day_note_guard() from public;

create trigger team_day_note_guard
  before insert or update on team_day_note
  for each row execute function team_day_note_guard();
alter table team_day_note enable always trigger team_day_note_guard;

create policy team_day_note_owner on team_day_note
  for all to migrator
  using (true)
  with check (true);

create policy team_day_note_leader on team_day_note
  for select to app_rw
  using (team_day_leads(team_id));
create policy team_day_note_write on team_day_note
  for insert to app_rw
  with check (team_day_leads(team_id) and author_id = ctx_person());
create policy team_day_note_change on team_day_note
  for update to app_rw
  using (team_day_leads(team_id))
  with check (team_day_leads(team_id) and author_id = ctx_person());

-- A role held in a team reads teams too (`teams.read`), and has no season in its reach: neither an assistant leader nor
-- the leader of another team comes here.
create policy team_day_note_office on team_day_note
  for select to app_rw
  using (season_in_reach('teams.read', season_id));

-- ---------------------------------------------------------------------------------------------------------
-- 2. The numbers of a team, for its leader.
-- ---------------------------------------------------------------------------------------------------------

-- The numbers the people of a team gave in their applications, but for the reader's own and for whoever is suspended.
-- Asked in the context a Team Leader reads the applications of their team in, as `travel_team_opens` (0089) is. The days
-- of the season end it and not its state: the office may move the season to its thanks while the last day still runs.
create function team_phones(team uuid) returns table (person uuid, phone text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select m.person_id, c.phone
    from public.team_member m
    join public.season s on s.id = m.season_id
    join public.person p on p.id = m.person_id and p.suspended_at is null
    join public.person_contact c on c.person_id = m.person_id and c.phone is not null
   where m.team_id = team_phones.team
     and coalesce(public.ctx_for('applications.read', '{assignments_published}'), false)
     and m.team_id = any (public.ctx_teams('{assignments_published}'))
     and public.team_led_by_ctx(m.team_id)
     and public.team_open_to(public.ctx_person(), m.team_id)
     and m.person_id is distinct from public.ctx_person()
     and s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')
     and coalesce(s.ends_on >= (now() at time zone s.time_zone)::date, true)
   order by 1
$$;

revoke execute on function team_phones(uuid) from public;
grant execute on function team_phones(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The health answers of a team, for its leader.
-- ---------------------------------------------------------------------------------------------------------

-- The people of a team whose health answers this context opens, each with their application: nobody but for a context
-- made for `applications.read_medical` that holds it for this team while the season is in preparation or in mission, of
-- a person who leads the team by their own place in it and by a role that stands for it. A role that waits for its
-- second step is not active and gives nothing. The reader is left out, and whoever is suspended.
create function team_health_people(team uuid) returns table (application uuid, person uuid)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, m.person_id
    from public.team_member m
    join public.season s on s.id = m.season_id
    join public.person p on p.id = m.person_id and p.suspended_at is null
    join public.application a
      on a.season_id = m.season_id and a.person_id = m.person_id
         and a.status = 'accepted' and a.submitted_at is not null
   where m.team_id = team_health_people.team
     and coalesce(
           public.ctx_for('applications.read_medical', '{season_in_preparation_or_mission}'), false)
     and m.team_id = any (public.ctx_teams('{season_in_preparation_or_mission}'))
     and public.team_led_by_ctx(m.team_id)
     and public.team_open_to(public.ctx_person(), m.team_id)
     and s.state in ('preparation', 'in_mission')
     and m.person_id is distinct from public.ctx_person()
     and exists (
       select from public.role_assignment r
         join public.role_permission h on h.role = r.role and h.permission = 'applications.read_medical'
        where r.person_id = public.ctx_person()
          and r.scope_type = 'team'
          and r.team_id = m.team_id
          and (r.permission is null or r.permission = h.permission)
          and not ('reason' = any (h.conditions))
          and r.active
          and r.revoked_at is null
          and r.starts_at <= now()
          and (r.ends_at is null or r.ends_at > now())
     )
   order by 2
$$;

revoke execute on function team_health_people(uuid) from public;
grant execute on function team_health_people(uuid) to app_rw;

-- The same for one application, which the policy asks.
create function team_health_opens(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
      join public.team_member m on m.season_id = a.season_id and m.person_id = a.person_id
     where a.id = team_health_opens.application
       and public.team_open_to(public.ctx_person(), m.team_id)
       and exists (
         select from public.team_health_people(m.team_id) h where h.application = a.id
       )
  )
$$;

revoke execute on function team_health_opens(uuid) from public;
grant execute on function team_health_opens(uuid) to app_rw;

create policy application_medical_leader on application_medical
  for select to app_rw
  using (
    ctx_for('applications.read_medical', '{season_in_preparation_or_mission}')
    and team_health_opens(application_id)
  );

-- ---------------------------------------------------------------------------------------------------------
-- 4. The export and the deletions.
-- ---------------------------------------------------------------------------------------------------------

-- 0086, with the notes the person wrote last.
create or replace function lifecycle_rows(subject uuid)
returns table (entity text, item jsonb)
language sql stable
set search_path = pg_catalog, public
as $$
  with own_person as (
    select unnest(public.lifecycle_own_people(subject)) as id
  ),
  own_application as (
    select a.id from public.application a where a.person_id in (select id from own_person)
  ),
  own_address as (
    select unnest(public.lifecycle_own_addresses(subject)) as email
  ),
  own_message as (
    select m.id from public.contact_message m where lower(m.email) in (select email from own_address)
  )
  -- The person first, then the records merged into them: the export reads the person's language from the
  -- row of the person's own id.
  select 'person', to_jsonb(p) - 'account_sub' from public.person p
   where p.id in (select id from own_person)
  union all
  select 'person_contact', to_jsonb(c) from public.person_contact c
   where c.person_id in (select id from own_person)
  union all
  select 'application', to_jsonb(a) - 'idempotency_key' from public.application a
   where a.person_id in (select id from own_person)
  union all
  select 'consent', to_jsonb(c) from public.consent c
   where c.person_id in (select id from own_person) or c.application_id in (select id from own_application)
  union all
  select 'application_event', to_jsonb(e) from public.application_event e
   where e.application_id in (select id from own_application)
  union all
  select 'dependent', to_jsonb(d) from public.dependent d where d.application_id in (select id from own_application)
  union all
  select 'document', to_jsonb(d) from public.document d where d.application_id in (select id from own_application)
  union all
  select 'application_medical', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_medical m where m.application_id in (select id from own_application)
  union all
  select 'application_pastor', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_pastor m where m.application_id in (select id from own_application)
  union all
  select 'application_guardian', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_guardian m where m.application_id in (select id from own_application)
  union all
  select 'application_sensitive_answer', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_sensitive_answer m where m.application_id in (select id from own_application)
  union all
  select 'application_note', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_note m where m.application_id in (select id from own_application)
  union all
  select 'guardian_consent_request', to_jsonb(g) - 'token_hash'
    from public.guardian_consent_request g where g.application_id in (select id from own_application)
  union all
  select 'c3_access_reason', to_jsonb(r) - 'person_id'
    from public.c3_access_reason r where r.application_id in (select id from own_application)
  union all
  select 'travel_details', to_jsonb(t) from public.travel_details t
   where t.person_id in (select id from own_person)
  union all
  select 'contribution', to_jsonb(c) from public.contribution c
   where c.application_id in (select id from own_application)
  union all
  select 'reminder', to_jsonb(r) from public.reminder r where r.person_id in (select id from own_person)
  union all
  select 'team_member', to_jsonb(m) from public.team_member m where m.person_id in (select id from own_person)
  union all
  select 'participation', to_jsonb(p) from public.participation p
   where p.person_id in (select id from own_person)
  union all
  select 'checklist_state', to_jsonb(c) from public.checklist_state c
   where c.person_id in (select id from own_person)
  union all
  select 'rules_ack', to_jsonb(r) from public.rules_ack r where r.person_id in (select id from own_person)
  union all
  select 'survey_assignment', to_jsonb(s) from public.survey_assignment s
   where s.person_id in (select id from own_person)
  union all
  select 'survey_response', to_jsonb(s) from public.survey_response s
   where s.person_id in (select id from own_person)
  union all
  select 'team_day_note', to_jsonb(n) from public.team_day_note n where n.author_id in (select id from own_person)
  union all
  select 'task_assignee', to_jsonb(t) from public.task_assignee t where t.person_id in (select id from own_person)
  union all
  select 'task_check_item', to_jsonb(i) from public.task_check_item i
   where i.done_by in (select id from own_person)
  union all
  select 'testimonial', to_jsonb(t) from public.testimonial t where t.author_id in (select id from own_person)
  union all
  select 'notification', to_jsonb(n) from public.notification n where n.person_id in (select id from own_person)
  union all
  select 'notification_pref', to_jsonb(n) from public.notification_pref n
   where n.person_id in (select id from own_person)
  union all
  select 'notification_season_pref', to_jsonb(n) from public.notification_season_pref n
   where n.person_id in (select id from own_person)
  union all
  select 'notification_state', to_jsonb(n) from public.notification_state n
   where n.person_id in (select id from own_person)
  union all
  select 'push_subscription', to_jsonb(s) - 'p256dh' - 'auth' from public.push_subscription s
   where s.person_id in (select id from own_person)
  union all
  select 'calendar_feed_token', to_jsonb(c) - 'token_hash' from public.calendar_feed_token c
   where c.person_id in (select id from own_person)
  union all
  select 'chat_ticket', to_jsonb(c) - 'digest' from public.chat_ticket c
   where c.person_id in (select id from own_person)
  union all
  select 'chat_unread', to_jsonb(c) from public.chat_unread c where c.person_id in (select id from own_person)
  union all
  select 'chat_reset_request', to_jsonb(c) from public.chat_reset_request c
   where c.person_id in (select id from own_person)
  union all
  select 'newsletter_subscription', to_jsonb(n) - 'confirm_hash' from public.newsletter_subscription n
   where n.person_id in (select id from own_person) or lower(n.email) in (select email from own_address)
  union all
  select 'campaign_recipient', to_jsonb(c) from public.campaign_recipient c
   where c.person_id in (select id from own_person) or lower(c.email) in (select email from own_address)
  union all
  select 'mail_unsubscribe', to_jsonb(m) - 'token_hash' from public.mail_unsubscribe m
   where m.person_id in (select id from own_person)
  union all
  select 'contact_message', to_jsonb(m) from public.contact_message m where m.id in (select id from own_message)
  union all
  select 'contact_reply', to_jsonb(r) from public.contact_reply r where r.message_id in (select id from own_message)
  union all
  select 'location_proposal', to_jsonb(l) from public.location_proposal l
   where l.message_id in (select id from own_message)
  union all
  select 'email_outbox', jsonb_build_object(
           'id', o.id, 'kind', o.kind, 'state', o.state, 'recipient', o.recipient, 'locale', o.locale,
           'subject', o.subject, 'body_text', o.body_text, 'created_at', o.created_at, 'sent_at', o.sent_at)
    from public.email_outbox o where lower(o.recipient) in (select email from own_address)
  union all
  select 'sync_write', to_jsonb(w) from public.sync_write w where w.person_id in (select id from own_person)
  union all
  select 'role_invitation', to_jsonb(i) - 'token_hash' - 'address_hash' - 'address_mark'
    from public.role_invitation i
   where i.invited_by in (select id from own_person) or i.accepted_by in (select id from own_person)
  union all
  select 'applicant_pass', to_jsonb(p) - 'token_hash' from public.applicant_pass p
   where p.person_id in (select id from own_person)
  union all
  select 'role_assignment', to_jsonb(r) from public.role_assignment r
   where r.person_id in (select id from own_person)
  union all
  select 'season_region_contact', to_jsonb(s) from public.season_region_contact s
   where s.person_id in (select id from own_person)
  union all
  select 'report_pref', to_jsonb(r) from public.report_pref r where r.person_id in (select id from own_person)
  union all
  select 'saved_view', to_jsonb(s) from public.saved_view s where s.owner_id in (select id from own_person)
  union all
  select 'data_request', to_jsonb(r) from public.data_request r where r.person_id in (select id from own_person)
  union all
  select 'data_export', to_jsonb(e) - 'file' from public.data_export e
   where e.person_id in (select id from own_person)
  union all
  select 'erasure', to_jsonb(e) from public.erasure e where e.person_id in (select id from own_person)
$$;

-- 0086, with the notes of the season.
create or replace function season_rows(season uuid)
returns table (entity text, item jsonb)
language sql stable
set search_path = pg_catalog, public
as $$
  with own_application as (
    select a.id from public.application a where a.season_id = season_rows.season
  )
  select 'application', to_jsonb(a) - 'idempotency_key'
    from public.application a where a.id in (select id from own_application)
  union all
  select 'consent', to_jsonb(c) from public.consent c where c.application_id in (select id from own_application)
  union all
  select 'application_event', to_jsonb(e) from public.application_event e
   where e.application_id in (select id from own_application)
  union all
  select 'dependent', to_jsonb(d) from public.dependent d where d.application_id in (select id from own_application)
  union all
  select 'document', to_jsonb(d) from public.document d where d.application_id in (select id from own_application)
  union all
  select 'application_medical', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_medical m where m.application_id in (select id from own_application)
  union all
  select 'application_pastor', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_pastor m where m.application_id in (select id from own_application)
  union all
  select 'application_guardian', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_guardian m where m.application_id in (select id from own_application)
  union all
  select 'application_sensitive_answer', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_sensitive_answer m where m.application_id in (select id from own_application)
  union all
  select 'application_note', to_jsonb(m) - 'sealed' - 'key_id' || '{"sealed": true}'
    from public.application_note m where m.application_id in (select id from own_application)
  union all
  select 'guardian_consent_request', to_jsonb(g) - 'token_hash'
    from public.guardian_consent_request g where g.application_id in (select id from own_application)
  union all
  select 'c3_access_reason', to_jsonb(r) - 'person_id'
    from public.c3_access_reason r where r.application_id in (select id from own_application)
  union all
  select 'travel_details', to_jsonb(t) from public.travel_details t where t.season_id = season_rows.season
  union all
  select 'contribution', to_jsonb(c) from public.contribution c where c.season_id = season_rows.season
  union all
  select 'reminder', to_jsonb(r) from public.reminder r where r.season_id = season_rows.season
  union all
  select 'team_member', to_jsonb(m) from public.team_member m where m.season_id = season_rows.season
  union all
  select 'team_day_note', to_jsonb(n) from public.team_day_note n where n.season_id = season_rows.season
  union all
  select 'participation', to_jsonb(p) from public.participation p where p.season_id = season_rows.season
  union all
  select 'checklist_state', to_jsonb(c) from public.checklist_state c where c.season_id = season_rows.season
  union all
  select 'survey_assignment', to_jsonb(s) from public.survey_assignment s where s.season_id = season_rows.season
  union all
  select 'survey_response', to_jsonb(s) from public.survey_response s where s.season_id = season_rows.season
  union all
  select 'task_assignee', to_jsonb(a) from public.task_assignee a
   where a.task_id in (select t.id from public.task t where t.season_id = season_rows.season)
  union all
  select 'task_check_item', to_jsonb(i) from public.task_check_item i
   where i.done_by is not null
     and i.task_id in (select t.id from public.task t where t.season_id = season_rows.season)
  union all
  select 'testimonial', to_jsonb(t) from public.testimonial t where t.season_id = season_rows.season
  union all
  select 'notification', to_jsonb(n) from public.notification n where n.season_id = season_rows.season
  union all
  select 'notification_season_pref', to_jsonb(n) from public.notification_season_pref n
   where n.season_id = season_rows.season
  union all
  select 'season_region_contact', to_jsonb(s) from public.season_region_contact s
   where s.season_id = season_rows.season
  union all
  select 'campaign_recipient', to_jsonb(r) from public.campaign_recipient r
   where r.campaign_id in (select c.id from public.campaign c where c.season_id = season_rows.season)
  union all
  select 'mail_unsubscribe', to_jsonb(u) - 'token_hash' from public.mail_unsubscribe u
   where u.campaign_id in (select c.id from public.campaign c where c.season_id = season_rows.season)
$$;

-- 0086, with `team_day_note` in the group `teams`.
create or replace function lifecycle_group(entity text) returns text
language sql immutable
as $$
  select case
    when entity = 'person' then 'person'
    when entity = 'person_contact' then 'contact'
    when entity in ('application', 'consent', 'application_event', 'dependent', 'document',
                    'guardian_consent_request', 'travel_details', 'contribution', 'reminder') then 'applications'
    when entity in ('application_medical', 'application_pastor', 'application_guardian',
                    'application_sensitive_answer', 'application_note', 'c3_access_reason') then 'sensitive'
    when entity in ('team_member', 'team_day_note', 'participation', 'task_assignee', 'task_check_item',
                    'season_region_contact') then 'teams'
    when entity in ('survey_assignment', 'survey_response') then 'surveys'
    when entity in ('notification', 'notification_pref', 'notification_season_pref', 'notification_state',
                    'push_subscription', 'calendar_feed_token', 'report_pref', 'saved_view') then 'notices'
    when entity in ('chat_ticket', 'chat_unread', 'chat_reset_request') then 'chat'
    when entity in ('newsletter_subscription', 'campaign_recipient', 'mail_unsubscribe', 'email_outbox')
      then 'mail'
    when entity in ('contact_message', 'contact_reply', 'location_proposal') then 'messages'
    when entity = 'data_export' then 'exports'
    when entity = 'role_assignment' then 'roles'
    when entity in ('data_request', 'erasure') then 'requests'
    when entity in ('sync_write', 'role_invitation') then 'portal'
    else 'portal'
  end
$$;
