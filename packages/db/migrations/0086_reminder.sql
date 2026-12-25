-- A reminder of what a person still has to do for a season they applied to (docs/slices/P1-22.md, section 6,
-- "What the database has to learn", 2): to whom, for what, on which day, and once a day at most.
--
-- 1. `reminder`: one row for each reminder. The key `reminder_once` holds a person, and the parent of a minor, to one
--    a day: two presses at the same moment write one row and send one email.
-- 2. What is missing, by the rules of the pages where a person gives it: the contribution, the travel details, the
--    rules, the parent's agreement. A sender who may not read contributions never hears that one is missing.
-- 3. Four functions of the owner, the only way to the table: who would be reminded and who is left out and why, the
--    taking of a reminder, its return when a parent's email could not go, and the last reminder for the screens.
-- 4. `trip_reminder` among the kinds a person can switch off (docs/slices/P2-12.md, choice 2): nothing is written or
--    sent for a kind that is off.
-- 5. The export and the deletions of a person and of a season know the table.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The table. Class C2: what a named person still owes a season.
-- ---------------------------------------------------------------------------------------------------------

create table reminder (
  id uuid primary key default gen_random_uuid(),
  -- It goes with its application, whichever deletion removes that.
  application_id uuid not null references application (id) on delete cascade,
  season_id uuid not null references season (id),
  -- Whose application it is, also when the parent was written to: the parent is named nowhere here.
  person_id uuid not null references person (id),
  recipient text not null check (recipient in ('person', 'guardian')),
  -- What the email named.
  things text[] not null,
  -- The day it was sent on, in the season's time zone.
  day date not null,
  sent_by uuid references person (id),
  created_at timestamptz not null default now(),
  constraint reminder_things check (
    cardinality(things) between 1 and 4
    and things <@ array['contribution', 'travel', 'rules', 'guardian']
  ),
  constraint reminder_of_guardian check (recipient = 'person' or things = array['guardian']),
  constraint reminder_once unique (person_id, recipient, day)
);

create index reminder_application on reminder (application_id, created_at desc);
create index reminder_season on reminder (season_id);
create index reminder_sent_by on reminder (sent_by);

alter table reminder enable row level security;
alter table reminder force row level security;

-- No service reads or writes it: the functions below do.
create policy reminder_owner on reminder
  for all to migrator
  using (true)
  with check (true);

-- What the functions read of the person, in the two contexts that remind alone.
create policy travel_details_reminder on travel_details
  for select to migrator
  using (ctx_for('campaigns.send') or ctx_for('contributions.set'));
create policy rules_ack_reminder on rules_ack
  for select to migrator
  using (ctx_for('campaigns.send') or ctx_for('contributions.set'));

-- ---------------------------------------------------------------------------------------------------------
-- 2. A person's switch, from 0058's definition.
-- ---------------------------------------------------------------------------------------------------------

alter table notification_pref drop constraint notification_pref_kind_check;
alter table notification_pref add constraint notification_pref_kind_check check (
  kind in (
    'application_digest',
    'contact_alert',
    'campaigns',
    'announcement',
    'application_status',
    'team_published',
    'chat_message',
    'task_assigned',
    'task_due',
    'event_reminder',
    'survey_open',
    'survey_reminder',
    'trip_reminder'
  )
);

-- ---------------------------------------------------------------------------------------------------------
-- 3. What is missing, and what became of asking for it.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the acting person may know what is owed by an application of `season` and `region`: they hold
-- `applications.read_contribution` for the organisation or for either of the two by a live assignment, as
-- `application_opens_sensitive` (0062) reads one. A context carries the one permission it was made for, and a
-- reminder is sent under `campaigns.send`, which a Regional Coordinator holds without the other. A role of the role
-- editor may hold both for a region (docs/slices/P2-11.md, choice 6).
create function reminder_tells_contribution(season uuid, region uuid) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment s
      join public.role_permission p on p.role = s.role
     where s.person_id = public.ctx_person()
       and p.permission = 'applications.read_contribution'
       and (s.permission is null or s.permission = p.permission)
       and p.conditions = '{}'
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       and (s.scope_type = 'org'
            or (s.scope_type = 'season' and s.season_id = reminder_tells_contribution.season)
            or (s.scope_type = 'region' and s.region_id = reminder_tells_contribution.region))
  )
$$;

revoke execute on function reminder_tells_contribution(uuid, uuid) from public;

-- One application as a reminder sees it: who would get the email, what it would name, and why it does not go
-- (`left_out`, null when it does). No row for one the context does not reach. In a context made for
-- `contributions.set` it speaks of the contribution alone.
--
-- - An accepted person is reminded of their own things. A minor who waits for an answer has one, the agreement of
--   their parent, and the parent gets the link again.
-- - `contribution`: pending, and an amount is expected. A voluntary one is not missing.
-- - `travel`: none given, while the person can give it (until the mission starts).
-- - `rules`: the published rules not read, until the season is over.
-- - `today`: the person was reminded on this day, or the parent was sent the link, by staff or by the applicant.
-- - `declined`: the parent said no and was not asked again. A reminder does not ask someone who has answered.
-- - `accepted_now`: they were accepted so lately that the answer can be taken back (0085). Its email waits for those
--   30 seconds, and a reminder leaves at once: it would tell of the acceptance first, and of one that may not stand.
--   Five seconds more cover an undoing that began in time and is still being written.
-- - `limit`: the parent's links of 0030 are used up, three in 24 hours and ten in all.
-- - `muted`: the person switched these reminders off. A parent's link is no notice of theirs.
create function reminder_state(of_application uuid)
returns table (
  application uuid,
  season uuid,
  person uuid,
  given_name text,
  family_name text,
  locale text,
  email text,
  season_name jsonb,
  slug text,
  today date,
  recipient text,
  things text[],
  left_out text,
  reminded_at timestamptz,
  amount_minor bigint,
  currency text,
  contribution_due date,
  travel_due date
)
language sql stable
set search_path = pg_catalog, public
as $$
  select a.id, a.season_id, a.person_id,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         p.locale, c.email, s.name, s.slug, own.today, own.recipient, missing.things,
         case
           when s.state = 'archived' then 'archived'
           when cardinality(missing.things) = 0 then 'nothing'
           when p.suspended_at is not null then 'suspended'
           when own.recipient = 'guardian' and asked.declined then 'declined'
           when sent.at is not null then 'today'
           when a.status = 'accepted' and exists (
             select from public.application_undo u
              where u.application_id = a.id
                and clock_timestamp() < u.decided_at + public.undo_time() + interval '5 seconds'
           ) then 'accepted_now'
           when own.recipient = 'guardian' and (asked.recent >= 3 or asked.total >= 10) then 'limit'
           when own.recipient = 'person' and exists (
             select from public.notification_pref n
              where n.person_id = p.id and n.kind = 'trip_reminder' and not n.enabled
           ) then 'muted'
           when own.recipient = 'person' and c.email is null then 'address'
         end,
         sent.at,
         case when 'contribution' = any (missing.things) then owed.amount_minor end,
         case when 'contribution' = any (missing.things) then owed.currency end,
         -- The season's days by their names: their columns are another migration's, and a season without them promises
         -- none. A day that has gone by is left out, as in the message of the acceptance.
         case when 'contribution' = any (missing.things) and to_jsonb(s) ->> 'contribution_due_on' >= own.today::text
           then (to_jsonb(s) ->> 'contribution_due_on')::date end,
         case when 'travel' = any (missing.things) and to_jsonb(s) ->> 'travel_due_on' >= own.today::text
           then (to_jsonb(s) ->> 'travel_due_on')::date end
    from public.application a
    join public.person p on p.id = a.person_id
    join public.season s on s.id = a.season_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
    left join public.contribution g on g.application_id = a.id
    cross join lateral (
      select (now() at time zone s.time_zone)::date as today,
             case when a.status in ('submitted', 'in_review', 'waitlisted') then 'guardian' else 'person' end
               as recipient,
             coalesce(public.application_in_reach('campaigns.send', a.season_id, a.region_id), false) as all_things,
             coalesce(public.application_in_reach('contributions.set', a.season_id, a.region_id), false)
               as contribution
    ) own
    cross join lateral (
      select coalesce(g.amount_minor, k.amount_minor) as amount_minor,
             case when g.amount_minor is null then k.currency else g.currency end as currency
    ) owed
    cross join lateral (
      select count(*) as total,
             count(*) filter (where r.created_at > now() - interval '24 hours') as recent,
             -- The link that left on this day, whoever asked for it.
             max(r.created_at) filter (
               where r.outbox_id is not null
                 and (r.created_at at time zone s.time_zone)::date = own.today
             ) as today_at,
             exists (
               select from public.consent o
                where o.application_id = a.id
                  and o.kind in ('guardian_processing', 'guardian_rules')
                  and not exists (
                    select from public.guardian_consent_request later
                     where later.application_id = a.id and later.created_at > o.created_at
                  )
             ) as declined
        from public.guardian_consent_request r
       where r.application_id = a.id
    ) asked
    cross join lateral (
      select array_remove(array[
        case when a.status = 'accepted'
                  and coalesce(g.state, 'pending') = 'pending'
                  and owed.amount_minor > 0
                  and (own.contribution or public.reminder_tells_contribution(a.season_id, a.region_id))
          then 'contribution' end,
        case when own.all_things
                  and a.status = 'accepted'
                  and s.state not in ('in_mission', 'thanks', 'archived')
                  and not exists (select from public.travel_details t where t.application_id = a.id)
          then 'travel' end,
        case when own.all_things
                  and a.status = 'accepted'
                  and s.state not in ('thanks', 'archived')
                  and public.rules_revision() is not null
                  and not exists (
                    select from public.rules_ack r
                     where r.person_id = a.person_id and r.revision_id = public.rules_revision()
                  )
          then 'rules' end,
        case when own.all_things
                  and a.minor
                  and a.status in ('submitted', 'in_review', 'waitlisted', 'accepted')
                  and not public.application_guardian_consent(a.id)
                  -- Whoever is in is not told to ask a parent who has answered no: that is staff's to talk about.
                  and not (a.status = 'accepted' and asked.declined)
          then 'guardian' end
      ], null) as things
    ) missing
    cross join lateral (
      select greatest(
               (select max(r.created_at) from public.reminder r
                 where r.person_id = a.person_id and r.recipient = own.recipient and r.day = own.today),
               case when own.recipient = 'guardian' then asked.today_at end
             ) as at
    ) sent
   where a.id = of_application
     and a.submitted_at is not null
     and (own.all_things or own.contribution)
$$;

revoke execute on function reminder_state(uuid) from public;

-- Who of `applications` would be reminded, of what, and who is left out and why, for the question before it is sent.
-- It gives names, never an address.
create function reminder_people(applications uuid[])
returns table (
  application uuid,
  given_name text,
  family_name text,
  locale text,
  season_name jsonb,
  slug text,
  recipient text,
  things text[],
  left_out text,
  reminded_at timestamptz,
  amount_minor bigint,
  currency text,
  contribution_due date,
  travel_due date
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.application, r.given_name, r.family_name, r.locale, r.season_name, r.slug, r.recipient, r.things,
         r.left_out, r.reminded_at, r.amount_minor, r.currency, r.contribution_due, r.travel_due
    from (select distinct unnest(applications) as id) named
    cross join lateral public.reminder_state(named.id) r
$$;

revoke execute on function reminder_people(uuid[]) from public;
grant execute on function reminder_people(uuid[]) to app_rw;

-- Takes the reminder of one application: what is missing is read again, the row of this day is written, and what the
-- email needs is given. A row with `left_out` was not taken: nothing is sent for it. Two at once wait for each other
-- on the key, and the second finds the first's row. One at the moment the applicant asks their parent waits for that
-- request on its own lock (0021), and finds the parent asked.
create function reminder_take(of_application uuid)
returns table (
  reminder uuid,
  left_out text,
  reminded_at timestamptz,
  person uuid,
  given_name text,
  locale text,
  email text,
  season uuid,
  season_name jsonb,
  slug text,
  recipient text,
  things text[],
  amount_minor bigint,
  currency text,
  contribution_due date,
  travel_due date
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  found_state record;
  taken uuid;
  before timestamptz;
begin
  if not coalesce(public.ctx_for('campaigns.send') or public.ctx_for('contributions.set'), false) then
    raise exception 'A reminder is sent under campaigns.send or contributions.set' using errcode = '42501';
  end if;
  perform public.guardian_request_lock(of_application);
  select r.* into found_state from public.reminder_state(of_application) r;
  if not found then
    return;
  end if;
  if found_state.left_out is null then
    insert into public.reminder (application_id, season_id, person_id, recipient, things, day, sent_by)
    values (found_state.application, found_state.season, found_state.person, found_state.recipient,
            found_state.things, found_state.today, public.ctx_person())
    on conflict on constraint reminder_once do nothing
    returning id into taken;
    if taken is null then
      select r.created_at into before from public.reminder r
       where r.person_id = found_state.person and r.recipient = found_state.recipient and r.day = found_state.today;
    end if;
  end if;
  return query
    select taken,
           case when taken is null then coalesce(found_state.left_out, 'today') end,
           coalesce(found_state.reminded_at, before),
           found_state.person, found_state.given_name, found_state.locale,
           case when taken is not null and found_state.recipient = 'person' then found_state.email end,
           found_state.season, found_state.season_name, found_state.slug, found_state.recipient, found_state.things,
           found_state.amount_minor, found_state.currency, found_state.contribution_due, found_state.travel_due;
end
$$;

revoke execute on function reminder_take(uuid) from public;
grant execute on function reminder_take(uuid) to app_rw;

-- Gives back the reminder of a parent whose email could not go, in the transaction that tried, so that the day is not
-- spent on nothing. Under the context that opens the parent's address, and for a parent's reminder alone.
create function reminder_give_back(of_reminder uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    raise exception 'The reminder of a parent is given back under guardian-consent' using errcode = '42501';
  end if;
  delete from public.reminder r where r.id = of_reminder and r.recipient = 'guardian';
  return found;
end
$$;

revoke execute on function reminder_give_back(uuid) from public;
grant execute on function reminder_give_back(uuid) to app_rw;

-- The last reminder of each of `applications` the context reaches, to the person and to the parent, for the screens. A
-- context for contributions hears of the contribution alone; the others hear of it only where the person may know what
-- is owed. For whoever may not, a reminder that named nothing else is not there: an empty list would say what it hides.
create function reminder_last(applications uuid[])
returns table (application uuid, recipient text, things text[], reminded_at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct on (r.application_id, r.recipient)
         r.application_id, r.recipient,
         sees.things, r.created_at
    from public.reminder r
    join public.application a on a.id = r.application_id
    cross join lateral (
      select coalesce(public.application_in_reach('applications.read', a.season_id, a.region_id)
                      or public.application_in_reach('campaigns.send', a.season_id, a.region_id), false)
               as all_things,
             coalesce(public.application_in_reach('contributions.set', a.season_id, a.region_id)
                      or public.application_in_reach('applications.read_contribution', a.season_id, a.region_id), false)
               as contribution
    ) may
    cross join lateral (
      select case
               when may.all_things and public.reminder_tells_contribution(a.season_id, a.region_id) then r.things
               when may.all_things then array_remove(r.things, 'contribution')
               when may.contribution and 'contribution' = any (r.things) then array['contribution']
               else '{}'
             end as things
    ) sees
   where r.application_id = any (applications)
     and cardinality(sees.things) > 0
   order by r.application_id, r.recipient, r.created_at desc
$$;

revoke execute on function reminder_last(uuid[]) from public;
grant execute on function reminder_last(uuid[]) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. The export and the deletions.
-- ---------------------------------------------------------------------------------------------------------

-- 0081, with the reminders of the person.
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

-- 0064, with the reminders of the season.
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

-- 0064, with `reminder` in the group `applications`.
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
    when entity in ('team_member', 'participation', 'task_assignee', 'task_check_item',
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
