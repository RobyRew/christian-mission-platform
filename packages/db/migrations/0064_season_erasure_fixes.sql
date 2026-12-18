-- The deletion of one season's personal data (0057), as the hardening review H1 found it (docs/hardening.md,
-- "Hardening review H1": P4-06.1 to P4-06.4, and the season-scoped tables of 0058 to 0061).
--
-- What was at fault, and what changes:
--
-- - P4-06.1: a season's deletion opens 24 months after its last day, so its season is archived by then.
--   Removing its team members fires `team_member_task_leave`, whose delete of `task_assignee` met
--   `task_assignee_guard` ("The tasks of an archived season do not change", 23514 `task_archived`), as did
--   the carry-out's own delete of `task_assignee`: the transaction rolled back and the deletion stayed
--   scheduled for ever. `task_assignee_guard` now lets the system context `retention` remove an assignee of
--   an archived season, and `task_check_item_guard` lets it clear who ticked an item (P4-06.4); nothing else
--   of an archived season's tasks changes under it. (The worker now runs the people's erasures and the
--   seasons' deletions in two transactions: apps/worker/src/lifecycle/retention.ts.)
-- - P4-06.2: each campaign message writes a `mail_unsubscribe` row naming its recipient and its campaign
--   (0039). The carry-out removed the season's campaign recipients and left these rows, which still said who
--   received which campaign of the erased season; neither the counts nor the export held them. They are now
--   in `season_rows` (without the token's digest, as `lifecycle_rows` gives them) and removed.
-- - P4-06.3: removing the season's team members fired `team_member_roles`, whose `team_roles_sync` revoked
--   every still-open Team Leader and Assistant Leader role of the season's teams (revoked_by null), which
--   rewrote the roles the slice keeps "as they were" (choice 3). `team_roles_sync` now changes nothing under
--   `retention`: the job keeps role history whole, as the person's erasure keeps the group `roles`.
-- - P4-06.4: `task_check_item.done_by` names the assignee who ticked an item of the season's tasks, which the
--   deletion keeps as the season's own content. It is now counted in `season_rows` (the items ticked by a
--   person), exported, and cleared by the carry-out; whether and when an item was done stays.
-- - The season-scoped tables of 0058 to 0061, against `season_rows`: `delegation_notice` and
--   `role_activation_notice` (0058, 0059) name an assignment, and are roles; `money_export_pack` (0060) is
--   money; `role_invitation` of a season (0061) is how a role was given, and is roles; `event.reminded_for`
--   and `campaign.event_id` (0058) name nobody. All are kept by the slice's choice 3; none is added.
--
-- Each function below is the one of its last migration (0045, 0033, 0057 or 0063), every clause kept, with
-- the change its comment names.

-- ---------------------------------------------------------------------------------------------------------
-- The task guards let the deletion of an archived season's personal data through (P4-06.1, P4-06.4).
-- ---------------------------------------------------------------------------------------------------------

-- 0045. Under `retention`, an assignee of an archived season's task is removed: the carry-out of a season's
-- deletion (and the person's erasure) removes them; the job writes no assignee.
create or replace function task_assignee_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if tg_op = 'DELETE' and public.ctx_system() is not distinct from 'retention' then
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
    raise exception 'A task is given to a member of its team'
      using errcode = '23514', constraint = 'task_assignee_member';
  end if;
  return new;
end
$$;

-- 0045. Under `retention`, an update that only clears who ticked an item passes, archived season or not;
-- the item stays done, with its time.
create or replace function task_check_item_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if tg_op = 'UPDATE' and public.ctx_system() is not distinct from 'retention'
     and new.done_by is null
     and row(new.id, new.task_id, new.team_id, new.label, new.done, new.done_at, new.created_at)
         is not distinct from row(old.id, old.task_id, old.team_id, old.label, old.done, old.done_at,
                                  old.created_at) then
    return new;
  end if;
  if public.task_season_archived(public.team_season(team)) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.task_id is distinct from old.task_id or new.team_id is distinct from old.team_id then
      raise exception 'An item stays the item of its task'
        using errcode = '23514', constraint = 'task_guard';
    end if;
    if public.ctx_live() and public.ctx_purpose() is distinct from 'tasks.manage'
       and new.label is distinct from old.label then
      raise exception 'An assignee ticks an item and changes nothing else'
        using errcode = '23514', constraint = 'task_assignee_only';
    end if;
  end if;
  -- Who ticked an item and when are the database's.
  if new.done and (tg_op = 'INSERT' or not old.done) then
    if public.ctx_live() then
      new.done_by := public.ctx_person();
      new.done_at := now();
    else
      new.done_at := coalesce(new.done_at, now());
    end if;
  elsif not new.done then
    new.done_by := null;
    new.done_at := null;
  end if;
  return new;
end
$$;

-- The carry-out clears who ticked the items of the season's tasks. 0045 gave the owner reads alone.
create policy task_check_item_lifecycle_clear on task_check_item
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

-- ---------------------------------------------------------------------------------------------------------
-- Roles stay as they were (P4-06.3).
-- ---------------------------------------------------------------------------------------------------------

-- 0033. Under `retention` it changes nothing: a team member removed by the job leaves their role rows, its
-- revocation and its end as they were.
create or replace function team_roles_sync(person uuid, season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if public.ctx_system() is not distinct from 'retention' then
    return;
  end if;

  for changed in
    update public.role_assignment s
       set revoked_at = now(), revoked_by = public.ctx_person()
     where s.person_id = team_roles_sync.person
       and s.scope_type = 'team'
       and s.role in ('team_leader', 'assistant_leader')
       and s.revoked_at is null
       and (s.ends_at is null or s.ends_at > now())
       and exists (
         select from public.team t where t.id = s.team_id and t.season_id = team_roles_sync.season
       )
       and not public.team_role_wanted(s.person_id, s.team_id, s.role)
    returning s.id
  loop
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id)
      values ('role_assignment.revoke', 'role_assignment', changed::text);
    end if;
  end loop;

  if not public.team_published(team_roles_sync.season) then
    return;
  end if;
  for changed in
    insert into public.role_assignment (person_id, role, scope_type, team_id, active)
    select m.person_id, public.team_role_of(m.function), 'team', m.team_id,
           -- Team Leader waits for a second factor (03 §4); Assistant Leader is no staff role.
           m.function = 'assistant_leader'
      from public.team_member m
     where m.person_id = team_roles_sync.person
       and m.season_id = team_roles_sync.season
       and public.team_role_of(m.function) is not null
       and not exists (
         select from public.role_assignment s
          where s.person_id = m.person_id
            and s.team_id = m.team_id
            and s.role = public.team_role_of(m.function)
            and s.revoked_at is null
            and (s.ends_at is null or s.ends_at > now())
       )
    returning id
  loop
    if public.ctx_live() then
      insert into public.audit_event (action, entity, entity_id)
      values ('role_assignment.grant', 'role_assignment', changed::text);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- What one season holds of people (P4-06.2, P4-06.4).
-- ---------------------------------------------------------------------------------------------------------

-- 0057, with the unsubscribe rows of the season's campaigns (their token's digest left out) and the items of
-- the season's tasks a person ticked.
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

-- 0063, with `task_check_item` in the group `teams`, beside `task_assignee`.
create or replace function lifecycle_group(entity text) returns text
language sql immutable
as $$
  select case
    when entity = 'person' then 'person'
    when entity = 'person_contact' then 'contact'
    when entity in ('application', 'consent', 'application_event', 'dependent', 'document',
                    'guardian_consent_request', 'travel_details', 'contribution') then 'applications'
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

-- ---------------------------------------------------------------------------------------------------------
-- Carrying a season's deletion out (P4-06.2, P4-06.4).
-- ---------------------------------------------------------------------------------------------------------

-- 0057, which also removes the unsubscribe rows of the season's campaigns and clears who ticked the items of
-- its tasks; both are counted by `season_rows` above.
create or replace function season_erasure_carry_out()
returns table (erasure uuid, of_season uuid, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  counts jsonb;
  freed uuid[];
  application uuid;
  removed_total integer := 0;
begin
  if not public.lifecycle_removes() then
    return;
  end if;
  for due in
    select e.id, e.season_id from public.season_erasure e
     where e.state = 'scheduled'
     order by e.decided_at, e.id
     for update skip locked
  loop
    select coalesce(jsonb_object_agg(h.entity, h.rows), '{}') into counts
      from (
        select r.entity, count(*)::integer as rows
          from public.season_rows(due.season_id) r
         group by r.entity
      ) h;

    select coalesce(array_agg(t.photo_asset_id), '{}') into freed
      from public.testimonial t where t.season_id = due.season_id and t.photo_asset_id is not null;
    for application in select a.id from public.application a where a.season_id = due.season_id loop
      freed := freed || public.lifecycle_remove_application(application);
    end loop;

    delete from public.travel_details t where t.season_id = due.season_id;
    delete from public.contribution c where c.season_id = due.season_id;
    delete from public.team_member m where m.season_id = due.season_id;
    delete from public.participation p where p.season_id = due.season_id;
    delete from public.checklist_state c where c.season_id = due.season_id;
    delete from public.survey_response s where s.season_id = due.season_id;
    delete from public.survey_assignment s where s.season_id = due.season_id;
    delete from public.task_assignee a
     where a.task_id in (select t.id from public.task t where t.season_id = due.season_id);
    update public.task_check_item i set done_by = null
     where i.done_by is not null
       and i.task_id in (select t.id from public.task t where t.season_id = due.season_id);
    delete from public.testimonial t where t.season_id = due.season_id;
    delete from public.notification n where n.season_id = due.season_id;
    delete from public.notification_season_pref n where n.season_id = due.season_id;
    delete from public.season_region_contact s where s.season_id = due.season_id;
    delete from public.campaign_recipient r
     where r.campaign_id in (select c.id from public.campaign c where c.season_id = due.season_id);
    delete from public.mail_unsubscribe u
     where u.campaign_id in (select c.id from public.campaign c where c.season_id = due.season_id);

    update public.season_erasure e set state = 'done', done_at = now(), removed = counts
     where e.id = due.id;

    insert into public.audit_event (action, entity, entity_id, fields)
    values (
      'season_erasure.carry_out', 'season', due.season_id::text,
      coalesce((select array_agg(k order by k) from jsonb_object_keys(counts) k), '{}')
    );

    removed_total := removed_total + 1;
    erasure := due.id;
    of_season := due.season_id;
    files := public.lifecycle_free_assets(freed);
    return next;
  end loop;
  if removed_total > 0 then
    insert into public.retention_run (rule, removed) values ('season_erasure', removed_total);
  end if;
end
$$;
