-- docs/slices/P4-07.md: more gaps the builders named (COM-09 and POR-05, the reminder of an event; SUR-02, a
-- survey's notification; ADM-01, the emails of a delegation; COM-04, an event told to the newsletter; POR-07,
-- the Alumni role of an imported person who claims their record).
--
-- What the database holds here, whoever wrote the statements: the system context `reminders` tells the people
-- an event is for, once, on the day before it starts, and finds the delegation notices to email; a survey that
-- opens or is reminded tells its people through `notification_add`; a delegation made, waiting or ended is
-- noted for both its people; a public event is told to the newsletter's subscribers under `events.manage`;
-- `claim_person` gives the Alumni role of the archived seasons an imported record took part in.

-- ---------------------------------------------------------------------------------------------------------
-- The kinds of notification, widened with the two of surveys (choice 5), from 0043's definitions.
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
    'survey_reminder'
  )
);

alter table notification drop constraint notification_kind_check;
alter table notification add constraint notification_kind_check check (
  kind in (
    'announcement',
    'application_status',
    'team_published',
    'chat_message',
    'task_assigned',
    'task_due',
    'event_reminder',
    'survey_open',
    'survey_reminder'
  )
);

-- ---------------------------------------------------------------------------------------------------------
-- The reminder of an event (COM-09, POR-05; choices 1 to 3). `reminded_for` is the start the reminder was
-- written for: an event moved to another start is told again. No service role reads or writes it.
-- ---------------------------------------------------------------------------------------------------------

alter table event add column reminded_for timestamptz;

create policy event_reminders_mark on event
  for update to migrator
  using (ctx_system() = 'reminders')
  with check (ctx_system() = 'reminders');

-- The job `event-reminders` (system context `reminders`): each event that is not cancelled, of a season that is
-- neither a draft nor archived, from 08:00 in its zone on the day before its first day until it starts, not
-- yet told for this start, tells everyone whose portal calendar shows it, and gives how many events were told.
create function event_reminder_notices() returns integer
language plpgsql
volatile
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
        and public.event_portal_reader(p.person_id, e.season_id)
        and public.event_visible_to(e, p.person_id);
    update public.event e set reminded_for = due.starts_at where e.id = due.id;
    told := told + 1;
  end loop;
  return told;
end
$$;

revoke execute on function event_reminder_notices() from public;
grant execute on function event_reminder_notices() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- A survey's notifications (SUR-02; choice 4): its opening tells each of its people, a reminder tells those
-- who have not sent. Outside every context (the seed, a restore) nothing is told; nobody is told of their own
-- act.
-- ---------------------------------------------------------------------------------------------------------

create function survey_open_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_live() and new.person_id is distinct from public.ctx_person() then
    perform public.notification_add(new.person_id, 'survey_open', new.season_id, new.survey_id, null);
  end if;
  return null;
end
$$;

create trigger survey_open_notify
  after insert on survey_assignment
  for each row execute function survey_open_notify();

create function survey_reminder_notify() returns trigger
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
        and not exists (
          select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
        );
  end if;
  return null;
end
$$;

create trigger survey_reminder_notify
  after update of reminders on survey
  for each row execute function survey_reminder_notify();

-- ---------------------------------------------------------------------------------------------------------
-- What happened to a delegation, for the emails to its two people (ADM-01; choice 7). Class C2: it names an
-- assignment, and so two people. Only the migrator's definer functions read or write it.
-- ---------------------------------------------------------------------------------------------------------

create table delegation_notice (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: an assignment is never removed (0042's guard), and a key would let a truncate of
  -- `role_assignment` be refused before that guard says why.
  assignment_id uuid not null,
  happened text not null check (happened in ('made', 'waiting', 'ended')),
  created_at timestamptz not null default now(),
  -- When the job handled it, whether or not a person had an address to email.
  sent_at timestamptz,
  constraint delegation_notice_once unique (assignment_id, happened),
  constraint delegation_notice_sent check (sent_at is null or sent_at >= created_at)
);

create index delegation_notice_unsent on delegation_notice (created_at) where sent_at is null;

alter table delegation_notice enable row level security;
alter table delegation_notice force row level security;

create policy delegation_notice_owner on delegation_notice
  for all to migrator
  using (true)
  with check (true);

-- A delegation made (active, or waiting for the delegate's second factor) and one revoked, whoever revoked it:
-- the delegator, a granter of the role, or its source ending (0042's `role_assignment_follow_source`).
create function delegation_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.delegated_from is null or not public.ctx_live() then
    return null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.delegation_notice (assignment_id, happened)
    values (new.id, case when new.active then 'made' else 'waiting' end)
    on conflict (assignment_id, happened) do nothing;
  elsif old.revoked_at is null and new.revoked_at is not null then
    insert into public.delegation_notice (assignment_id, happened)
    values (new.id, 'ended')
    on conflict (assignment_id, happened) do nothing;
  end if;
  return null;
end
$$;

revoke execute on function delegation_notify() from public;

create trigger delegation_notify
  after insert or update of revoked_at on role_assignment
  for each row execute function delegation_notify();

-- The job `delegation-notices` (system context `reminders`): notes the delegations that reached their end day
-- in the last two days, then gives each notice not yet sent once per person of it who has a verified address
-- (the delegate and the delegator, each with the other's name), and marks it sent.
create function delegation_notices_due()
returns table (
  notice uuid,
  happened text,
  side text,
  given_name text,
  locale text,
  email text,
  other_given_name text,
  other_family_name text,
  role text,
  permission text,
  scope_type text,
  season_name jsonb,
  region_name jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  due record;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Delegations are told by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.delegation_notice (assignment_id, happened)
  select a.id, 'ended'
    from public.role_assignment a
   where a.delegated_from is not null
     and a.revoked_at is null
     and a.ends_at is not null
     and a.ends_at <= now()
     and a.ends_at > now() - interval '2 days'
  on conflict on constraint delegation_notice_once do nothing;
  for due in
    select n.id, n.happened, a.person_id, a.granted_by, a.role, a.permission, a.scope_type, a.season_id,
           a.region_id
      from public.delegation_notice n
      join public.role_assignment a on a.id = n.assignment_id
     where n.sent_at is null
     order by n.created_at, n.id
     limit 200
       for update of n skip locked
  loop
    return query
      select due.id, due.happened, side.side, p.given_name, p.locale, c.email, o.given_name, o.family_name,
             due.role, due.permission, due.scope_type, s.name, r.name
        from (values ('delegate', due.person_id, due.granted_by),
                     ('delegator', due.granted_by, due.person_id)) as side (side, who, other)
        join public.person p on p.id = side.who and p.suspended_at is null
        join public.person_contact c on c.person_id = p.id and c.verified_at is not null
        join public.person o on o.id = side.other
        left join public.season s on s.id = due.season_id
        left join public.region r on r.id = due.region_id
       order by side.side;
    update public.delegation_notice n set sent_at = now() where n.id = due.id;
  end loop;
end
$$;

revoke execute on function delegation_notices_due() from public;
grant execute on function delegation_notices_due() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- An event told to the newsletter's subscribers (COM-04, PUB-06; choice 9). The notice names its event and no
-- season; one per event. No foreign key: the record of a notice outlives an event removed later.
-- ---------------------------------------------------------------------------------------------------------

alter table campaign add column event_id uuid;

alter table campaign drop constraint campaign_notice_check;
alter table campaign add constraint campaign_notice_check
  check (notice in ('announced', 'registration_open', 'event'));

alter table campaign drop constraint campaign_kind;
alter table campaign add constraint campaign_kind check (
  case kind
    when 'newsletter' then
      notice is not null and region_id is null and audience = '{}'::jsonb
      and starter is null and subject = '{}'::jsonb and body = '{}'::jsonb
      and case
            when notice = 'event' then event_id is not null and season_id is null
            else event_id is null and season_id is not null
          end
    else notice is null and event_id is null
  end
);

create unique index campaign_event_notice_once on campaign (event_id) where event_id is not null;

-- 0039's guard, with the event among what a campaign is.
create or replace function campaign_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.state <> 'draft' then
      raise exception 'Only a draft campaign is removed'
        using errcode = '23514', constraint = 'campaign_guard';
    end if;
    return old;
  end if;
  if new.id <> old.id
     or new.kind <> old.kind
     or new.notice is distinct from old.notice
     or new.event_id is distinct from old.event_id
     or new.created_by is distinct from old.created_by
     or new.created_at <> old.created_at
     or new.starter is distinct from old.starter then
    raise exception 'What a campaign is does not change'
      using errcode = '23514', constraint = 'campaign_guard';
  end if;
  if old.state <> 'draft'
     and (new.name, new.season_id, new.region_id, new.audience, new.subject, new.body, new.fallback_locale)
         is distinct from
         (old.name, old.season_id, old.region_id, old.audience, old.subject, old.body, old.fallback_locale) then
    raise exception 'A campaign is written while it is a draft'
      using errcode = '23514', constraint = 'campaign_draft';
  end if;
  if new.state <> old.state and not (
       (old.state = 'draft' and new.state = 'scheduled')
       or (old.state = 'scheduled' and new.state in ('draft', 'sending'))
       or (old.state = 'sending' and new.state = 'sent')
     ) then
    raise exception 'A campaign moves from draft to scheduled, sending and sent'
      using errcode = '23514', constraint = 'campaign_state';
  end if;
  return new;
end
$$;

-- Whether the context is made for `events.manage` and reaches the event `target`.
create function newsletter_event_reach(target uuid) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_for('events.manage'), false)
     and exists (
       select from public.event e
        where e.id = newsletter_event_reach.target
          and public.event_in_reach(e.season_id, e.region_id, e.visibility)
     )
$$;

revoke execute on function newsletter_event_reach(uuid) from public;

-- Asks for the notice of a public event the public site shows, not cancelled and not begun, in a context made
-- for `events.manage` that reaches it; gives the campaign made, or nothing when one was asked before.
create function newsletter_event_notice_request(target uuid) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  made uuid;
begin
  if not public.newsletter_event_reach(target) then
    raise exception 'A notice of an event is asked for in a context made for the event'
      using errcode = '42501';
  end if;
  if not exists (
    select from public.event_public p
     where p.id = target and not p.cancelled and p.starts_at > now()
  ) then
    raise exception 'Only a public event that has not begun is told to the newsletter'
      using errcode = '23514', constraint = 'newsletter_event_notice';
  end if;
  insert into public.campaign as c (kind, name, notice, event_id, state, scheduled_at, scheduled_by)
  values ('newsletter', 'event', 'event', target, 'scheduled', now(), public.ctx_person())
  on conflict (event_id) where event_id is not null do nothing
  returning c.id into made;
  return made;
end
$$;

-- The notice of an event, for its page in the panel: its state, when it was asked, sent, and to how many.
create function newsletter_event_notice(target uuid)
returns table (state text, scheduled_at timestamptz, sent_at timestamptz, recipients integer)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select c.state, c.scheduled_at, c.sent_at, c.recipients
    from public.campaign c
   where c.event_id = newsletter_event_notice.target
     and public.newsletter_event_reach(newsletter_event_notice.target)
$$;

revoke execute on function
  newsletter_event_notice_request(uuid),
  newsletter_event_notice(uuid)
  from public;
grant execute on function
  newsletter_event_notice_request(uuid),
  newsletter_event_notice(uuid)
  to app_rw;

-- The delivery job writes an event's notice from the public view of it, as the public site reads it.
grant select on event_public to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The person of an account (0032's `claim_person`), and the Alumni role of each archived season an imported
-- record took part in once it is claimed (choice 10): the record has an account from then, so no merge waits
-- for it to hold no role.
-- ---------------------------------------------------------------------------------------------------------

create or replace function claim_person(sub text, email text, given_name text, family_name text, locale text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  found uuid;
  imported uuid[];
  changed uuid;
  language text := case when locale in ('en', 'ro', 'es') then locale else 'en' end;
begin
  if sub is null or sub = '' or length(sub) > 200 then
    raise exception 'The argument sub is not an account' using errcode = '22023';
  end if;
  if not public.is_mail_address(email) then
    raise exception 'The argument email is not an address' using errcode = '22023';
  end if;

  select p.id into found from public.person p where p.account_sub = sub;
  if found is not null
     and exists (select from public.person p where p.id = found and p.suspended_at is not null) then
    raise exception 'The account is suspended' using errcode = '42501';
  end if;

  if found is null then
    select array_agg(distinct coalesce(p.merged_into, p.id)) into imported
      from public.person p
      join public.person_contact c on c.person_id = p.id
     where p.source = 'imported' and p.account_sub is null and c.email = email;
    if cardinality(imported) = 1 and exists (
      select from public.person r
       where r.id = imported[1] and r.source = 'imported' and r.account_sub is null
         and r.merged_into is null
    ) then
      found := imported[1];
      update public.person set account_sub = sub, updated_at = now() where id = found;
      for changed in
        insert into public.role_assignment (person_id, role, scope_type, season_id)
        select distinct found, 'alumni', 'season', t.season_id
          from public.participation t
          join public.season s on s.id = t.season_id and s.state = 'archived'
         where t.person_id = found
           and not exists (
             select from public.role_assignment h
              where h.person_id = found
                and h.role = 'alumni'
                and h.scope_type = 'season'
                and h.season_id = t.season_id
                and h.active
                and h.revoked_at is null
                and (h.ends_at is null or h.ends_at > now())
           )
        returning id
      loop
        if public.ctx_live() then
          insert into public.audit_event (action, entity, entity_id)
          values ('role_assignment.grant', 'role_assignment', changed::text);
        end if;
      end loop;
    elsif coalesce(given_name, '') <> '' and coalesce(family_name, '') <> '' then
      found := gen_random_uuid();
      begin
        insert into public.person (id, given_name, family_name, locale, source, account_sub)
        values (found, given_name, family_name, language, 'self', sub);
      exception when unique_violation then
        -- Another request of the same account made the person first.
        select p.id into found from public.person p where p.account_sub = sub;
        if found is null then
          raise;
        end if;
      end;
    else
      return null;
    end if;
  end if;

  begin
    insert into public.person_contact (person_id, email, verified_at)
    values (found, email, now())
    on conflict (person_id) do update
      set email = excluded.email, verified_at = now(), updated_at = now()
      where person_contact.email is distinct from excluded.email
         or person_contact.verified_at is null;
  exception when unique_violation then
    raise exception 'The address is held, verified, by another person'
      using errcode = '23505', constraint = 'person_contact_verified_email';
  end;
  return found;
end
$$;
