-- docs/slices/P2-12.md: in-app notifications (COM-09) and the devices that receive them by web push (OFF-04).
--
-- A notification is written by the database itself when something happens to a person: an announcement of a
-- season they are in, a decision on their application, their team told after the publication of the teams.
-- The function that writes one (`notification_add`) skips a kind the person muted, and is the migrator's: no
-- role of the application inserts a notification. A person reads their own and marks them read in their own
-- context; the worker, under `push-delivery`, reads those not yet pushed and the devices to push them to.

-- ---------------------------------------------------------------------------------------------------------
-- The kinds a person may mute: COM-06's two, the campaigns of 0039 and COM-09's seven (choice 2). No row
-- means on. The migrator reads the choices through the policy `notification_pref_owner` of 0039.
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
    'event_reminder'
  )
);

-- ---------------------------------------------------------------------------------------------------------
-- A person's notifications. Class C2: what happened to a person, and when they read it.
-- ---------------------------------------------------------------------------------------------------------

create table notification (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id) on delete cascade,
  kind text not null check (
    kind in (
      'announcement',
      'application_status',
      'team_published',
      'chat_message',
      'task_assigned',
      'task_due',
      'event_reminder'
    )
  ),
  season_id uuid references season (id),
  -- The id of what it is about: an announcement, an application, a team. No foreign key: the kinds name
  -- different tables, and a notification outlives an announcement that was removed.
  subject_id uuid,
  -- A word, never free text (choice 4): the new status of an application, the function in a team.
  detail text check (detail ~ '^[a-z][a-z_]{0,39}$'),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  -- When the worker handled its push, whether or not a device received it (choice 8).
  pushed_at timestamptz,
  constraint notification_read check (read_at is null or read_at >= created_at)
);

create index notification_person on notification (person_id, created_at desc);
create index notification_unpushed on notification (created_at) where pushed_at is null;

alter table notification enable row level security;
alter table notification force row level security;

-- A person reads their own, in their own context, and marks them read; a mark is never taken back.
create policy notification_self on notification
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

create policy notification_self_read on notification
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null)
  with check (person_id = ctx_person() and ctx_purpose() is null and read_at is not null);

grant select on notification to app_rw;
grant update (read_at) on notification to app_rw;

-- The push job reads what is not pushed yet and marks it pushed.
create policy notification_push on notification
  for select to worker_rw
  using (ctx_system() = 'push-delivery');

create policy notification_pushed on notification
  for update to worker_rw
  using (ctx_system() = 'push-delivery')
  with check (ctx_system() = 'push-delivery');

grant select (id, person_id, kind, created_at, pushed_at) on notification to worker_rw;
grant update (pushed_at) on notification to worker_rw;

-- The definer functions below insert, as the migrator.
create policy notification_owner on notification
  for insert to migrator
  with check (true);

-- ---------------------------------------------------------------------------------------------------------
-- The devices a person receives push on. Class C2: an address of a person's browser and its keys.
-- ---------------------------------------------------------------------------------------------------------

create table push_subscription (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id) on delete cascade,
  -- The push service's address for the device (RFC 8030): https on a host of the browsers' push services,
  -- which code checks against its list (choice 7).
  endpoint text not null unique check (char_length(endpoint) <= 1000 and endpoint ~ '^https://[!-~]+$'),
  -- The device's public key (65 bytes) and its secret (16 bytes), as base64url without padding (RFC 8291).
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  -- The language of the page the device was added in: the payload's few words are written in it.
  locale text not null check (locale in ('en', 'ro', 'es')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  -- Failures in a row; the worker removes the device at five (choice 8).
  failures smallint not null default 0 check (failures between 0 and 100)
);

create index push_subscription_person on push_subscription (person_id);

alter table push_subscription enable row level security;
alter table push_subscription force row level security;

-- A person reads and removes their own devices, in their own context. A device is added by
-- `push_subscribe`, which takes an endpoint another person of the same browser held.
create policy push_subscription_self on push_subscription
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

create policy push_subscription_self_remove on push_subscription
  for delete to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

grant select, delete on push_subscription to app_rw;

-- The push job reads every device, writes when it last sent and its failures, and removes a dead one.
create policy push_subscription_push on push_subscription
  for all to worker_rw
  using (ctx_system() = 'push-delivery')
  with check (ctx_system() = 'push-delivery');

grant select, delete on push_subscription to worker_rw;
grant update (sent_at, failures) on push_subscription to worker_rw;

create policy push_subscription_owner on push_subscription
  for all to migrator
  using (true)
  with check (true);

-- Adds the context's person's device, in their own context, and gives its id. The endpoint names one
-- browser: a row of it held by anyone is replaced, so that the browser receives the last person's
-- notifications who turned push on in it, never two people's.
create function push_subscribe(endpoint text, p256dh text, auth text, locale text) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  added uuid;
begin
  if public.ctx_person() is null or public.ctx_purpose() is not null then
    raise exception 'A device is added by its person, in their own context'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.push_subscription s where s.endpoint = push_subscribe.endpoint;
  insert into public.push_subscription (person_id, endpoint, p256dh, auth, locale)
  values (public.ctx_person(), push_subscribe.endpoint, push_subscribe.p256dh, push_subscribe.auth,
          push_subscribe.locale)
  returning id into added;
  return added;
end
$$;

revoke execute on function push_subscribe(text, text, text, text) from public;
grant execute on function push_subscribe(text, text, text, text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- What writes a notification.
-- ---------------------------------------------------------------------------------------------------------

-- Writes one notification for a person, unless they muted its kind (choice 2). The slices of chat, tasks and
-- reminders call it from their own triggers and jobs.
create function notification_add(person uuid, kind text, season uuid, subject uuid, detail text)
returns void
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$
  insert into public.notification (person_id, kind, season_id, subject_id, detail)
  select notification_add.person, notification_add.kind, notification_add.season, notification_add.subject,
         notification_add.detail
   where not exists (
     select from public.notification_pref p
      where p.person_id = notification_add.person
        and p.kind = notification_add.kind
        and not p.enabled
   )
$$;

revoke execute on function notification_add(uuid, text, uuid, uuid, text) from public;

-- An announcement tells everyone in its season but its author (choice 3). The writer's context is made for
-- announcements.write and reaches the season, which `announcement_recipients` asks.
create function announcement_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.notification_add(r.person, 'announcement', new.season_id, new.id, null)
     from public.announcement_recipients(new.season_id) as r
    where r.person is distinct from public.ctx_person();
  return null;
end
$$;

create trigger announcement_notify
  after insert on announcement
  for each row execute function announcement_notify();

-- A decision on an application tells its person, unless they made the change themselves (choice 3): a send
-- or a withdrawal is the person's own act.
create function application_status_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('in_review', 'accepted', 'waitlisted', 'declined')
     and new.person_id is distinct from public.ctx_person() then
    perform public.notification_add(new.person_id, 'application_status', new.season_id, new.id, new.status);
  end if;
  return null;
end
$$;

create trigger application_status_notify
  after update of status on application
  for each row execute function application_status_notify();

-- A member told of their team and function (TEA-03), at the publication or after a change, is notified too:
-- the moment `notified_at` is written.
create function team_member_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.notified_at is null and new.notified_at is not null then
    perform public.notification_add(new.person_id, 'team_published', new.season_id, new.team_id,
                                     new.function);
  end if;
  return null;
end
$$;

create trigger team_member_notify
  after update of notified_at on team_member
  for each row execute function team_member_notify();
