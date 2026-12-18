-- The hardening review H1, second round (docs/hardening.md, "Hardening review H1"): what the verifiers of
-- 0062, 0063 and 0064 found.
--
-- What was at fault, and what changes:
--
-- 1. `team_roles_sync` (0064) returned early for every statement under `retention`, so a person's erasure,
--    which removes their team memberships, left their Team Leader and Assistant Leader roles of a live
--    season open on a team they were no longer in. The early return now holds only while the season of the
--    membership is being deleted (a `season_erasure` of it decided and not yet carried out); in any other
--    season the roles are revoked as 0033 did.
-- 2. `erasure_carry_out` (0063) kept the person's role assignments as they were: an erased Coordinator stayed
--    a live Coordinator in every staff view, under the pseudonym. The erasure now revokes every assignment
--    of the person and of the records merged into them that is not revoked or ended (the row stays, as the
--    record it is; `revoked_by` stays empty, as the job's), with an audit event for each. Their delegations
--    follow their source (0042). `role_assignment_guard` (0062) refused every revocation in a system
--    context; it now lets this one through: run by the owner's function under `retention`, of a person whose
--    erasure is decided and not yet carried out, changing nothing but `revoked_at`.
-- 3. `task_check_item.done_by` (0045) names the person who ticked an item. `lifecycle_rows` did not list it,
--    so the person's export and counts missed it and the erasure left it naming them. It is now listed
--    (entity `task_check_item`, group `teams` since 0064), counted, and cleared by the erasure; whether and
--    when the item was done stays.
-- 4. The erasure (0063) removed every invitation to a role the person made, also one another person
--    accepted, whose grant is a record of a staff act as `role_assignment.granted_by` is. An invitation the
--    person made that someone accepted now stays; those nobody accepted go, and those the person accepted go
--    as before. The count the erasure records for `role_invitation` is the number it removed.
-- 5. The daily run's removal of the invitations that expired or were revoked more than 30 days before (0063)
--    wrote no `retention_run` row and gave no row. It is now the rule `role_invitation`, recorded and given
--    as every other rule is.
-- 6. `season_contact_candidates` (0016) offered as a region's contact anyone with a live staff assignment,
--    a delegation of one permission included. Such a delegation now makes nobody a candidate.
-- 7. `person_experience_guard` (0063) let any statement through when the setting `platform.system` read
--    `retention`, and `app_rw` may write that setting by hand: a person, as `app_rw` with their own id and the
--    system value set, changed their own experience level. The exemption now holds only when the statement
--    is run by the owner of `person`, that is by one of the owner's functions (the erasure's).
--
-- Each function below is the one of its last migration (0016, 0062, 0063 or 0064), every clause kept, with
-- the change named above.

-- ---------------------------------------------------------------------------------------------------------
-- 1. 0064. The team roles stay as they were only while their season is being deleted.
-- ---------------------------------------------------------------------------------------------------------

create or replace function team_roles_sync(person uuid, season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if public.ctx_system() is not distinct from 'retention'
     and exists (
       select from public.season_erasure e
        where e.season_id = team_roles_sync.season and e.state = 'scheduled'
     ) then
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
-- 2. 0062. The erasure's revocation passes the guard of the assignments.
-- ---------------------------------------------------------------------------------------------------------

-- The owner revokes the assignments of a person being erased. 0016 gave the owner reads; 0033 and 0042 gave
-- it updates of team roles and delegations alone.
create policy role_assignment_lifecycle_revoke on role_assignment
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

create or replace function role_assignment_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'An assignment is never removed: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.id is distinct from old.id
     or new.person_id is distinct from old.person_id
     or new.role is distinct from old.role
     or new.scope_type is distinct from old.scope_type
     or new.season_id is distinct from old.season_id
     or new.region_id is distinct from old.region_id
     or new.team_id is distinct from old.team_id
     or new.starts_at is distinct from old.starts_at
     or new.granted_by is distinct from old.granted_by
     or new.delegated_from is distinct from old.delegated_from
     or new.permission is distinct from old.permission
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'What an assignment is does not change: its person, role, scope, start, granter, source and reason'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.revoked_at is not null then
    raise exception 'A revoked assignment does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.ends_at is not null and old.ends_at <= now() then
    raise exception 'An assignment that has ended does not change'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if old.active and not new.active then
    raise exception 'An active assignment is not made inactive: it is revoked'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if new.active and not old.active
     and not coalesce(old.person_id = public.ctx_person() or public.ctx_system() = 'idp-webhook', false) then
    raise exception 'A waiting assignment is made active by its own person, or by the event of the identity provider'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  -- The erasure of its person revokes it (0065): the owner's function under `retention`, of a person (or a
  -- record merged into one) whose erasure is decided and not yet carried out, setting `revoked_at` alone.
  -- The tests are nested so that the erasure is read only for the owner's statement.
  if new.revoked_at is not null
     and new.revoked_by is null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and public.ctx_system() is not distinct from 'retention' then
    if current_user = (
         select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid
       ) then
      if exists (
        select
          from public.person p
          join public.erasure e on e.person_id = p.id or e.person_id = p.merged_into
         where p.id = old.person_id and e.state = 'scheduled'
      ) then
        return new;
      end if;
    end if;
  end if;
  -- The role that came with an acceptance ends with it, also when the person withdraws themselves
  -- (docs/slices/P1-13.md, decision 12): the one revocation a person may cause on their own assignment.
  if old.role = 'missionary'
     and old.scope_type = 'season'
     and new.revoked_at is not null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and not exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id and a.status = 'accepted'
     )
     and exists (
       select from public.application a
        where a.person_id = old.person_id and a.season_id = old.season_id
     ) then
    return new;
  end if;
  -- A team role ends with the function that gave it (docs/slices/P2-03.md), also when its person withdraws.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and new.revoked_at is not null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and not public.team_role_wanted(old.person_id, old.team_id, old.role) then
    return new;
  end if;
  -- A delegation follows its source (docs/slices/P2-11.md, choice 3): revoked with it, or brought to its end.
  if old.delegated_from is not null
     and new.active is not distinct from old.active
     and exists (
       select from public.role_assignment s
        where s.id = old.delegated_from
          and (
            (s.revoked_at is not null and new.revoked_at is not null
             and new.ends_at is not distinct from old.ends_at)
            or (s.ends_at is not null and new.revoked_at is null and new.ends_at = s.ends_at
                and (old.ends_at is null or new.ends_at < old.ends_at))
            or (s.ends_at is not null and new.revoked_at is not null and old.starts_at >= s.ends_at
                and new.ends_at is not distinct from old.ends_at)
          )
     ) then
    return new;
  end if;
  -- Nobody else changes a delegation's end (choice 5): a different period is a new delegation.
  if old.delegated_from is not null and new.ends_at is distinct from old.ends_at then
    raise exception 'A delegation''s end changes only with its source''s'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  if (old.person_id = public.ctx_person() or public.ctx_system() is not null)
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'Nobody changes or revokes their own assignment, and a system context only activates one'
      using errcode = '23514', constraint = 'role_assignment_guard';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. 0063. The items a person ticked are theirs to export, count and erase.
-- ---------------------------------------------------------------------------------------------------------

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
  select 'role_invitation', to_jsonb(i) - 'token_hash' - 'address_hash' from public.role_invitation i
   where i.invited_by in (select id from own_person) or i.accepted_by in (select id from own_person)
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

-- ---------------------------------------------------------------------------------------------------------
-- 2, 3 and 4. 0063. The erasure revokes the person's roles, clears the items they ticked, and keeps an
-- invitation of theirs that someone accepted.
-- ---------------------------------------------------------------------------------------------------------

create or replace function erasure_carry_out()
returns table (erasure uuid, person uuid, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  counts jsonb;
  freed uuid[];
  application uuid;
  people uuid[];
  addresses text[];
  changed uuid;
  invitations integer;
begin
  if not public.lifecycle_removes() then
    return;
  end if;
  for due in
    select e.id, e.person_id from public.erasure e
     where e.state = 'scheduled'
     order by e.decided_at, e.id
     for update skip locked
  loop
    select coalesce(jsonb_object_agg(h.entity, h.rows), '{}') into counts
      from (
        select r.entity, count(*)::integer as rows
          from public.lifecycle_rows(due.person_id) r
         where not public.lifecycle_kept(r.entity)
         group by r.entity
      ) h;

    people := public.lifecycle_own_people(due.person_id);
    addresses := public.lifecycle_own_addresses(due.person_id);

    -- The photo of a testimonial is freed with it.
    select coalesce(array_agg(t.photo_asset_id), '{}') into freed
      from public.testimonial t where t.author_id = any (people) and t.photo_asset_id is not null;
    for application in select a.id from public.application a where a.person_id = any (people) loop
      freed := freed || public.lifecycle_remove_application(application);
    end loop;

    delete from public.consent c where c.person_id = any (people);
    delete from public.team_member m where m.person_id = any (people);
    delete from public.participation p where p.person_id = any (people);
    delete from public.checklist_state c where c.person_id = any (people);
    delete from public.rules_ack r where r.person_id = any (people);
    delete from public.survey_response s where s.person_id = any (people);
    delete from public.survey_assignment s where s.person_id = any (people);
    delete from public.task_assignee t where t.person_id = any (people);
    -- Who ticked an item is cleared; whether and when it was done stays (0064's guard and policy).
    update public.task_check_item i set done_by = null where i.done_by = any (people);
    delete from public.testimonial t where t.author_id = any (people);
    delete from public.notification n where n.person_id = any (people);
    delete from public.notification_pref n where n.person_id = any (people);
    delete from public.notification_season_pref n where n.person_id = any (people);
    delete from public.notification_state n where n.person_id = any (people);
    delete from public.push_subscription s where s.person_id = any (people);
    delete from public.calendar_feed_token c where c.person_id = any (people);
    delete from public.chat_ticket c where c.person_id = any (people);
    delete from public.chat_unread c where c.person_id = any (people);
    delete from public.chat_reset_request c where c.person_id = any (people);
    delete from public.mail_unsubscribe m where m.person_id = any (people);
    delete from public.campaign_recipient c
     where c.person_id = any (people) or lower(c.email) = any (addresses);
    delete from public.mail_unsubscribe m
     where m.subscription_id in (
       select n.id from public.newsletter_subscription n
        where n.person_id = any (people) or lower(n.email) = any (addresses)
     );
    delete from public.newsletter_subscription n
     where n.person_id = any (people) or lower(n.email) = any (addresses);
    delete from public.contact_reply r
     where r.message_id in (select m.id from public.contact_message m where lower(m.email) = any (addresses));
    delete from public.location_proposal l
     where l.message_id in (select m.id from public.contact_message m where lower(m.email) = any (addresses));
    delete from public.contact_message m where lower(m.email) = any (addresses);
    delete from public.email_outbox o where lower(o.recipient) = any (addresses);
    delete from public.sync_write w where w.person_id = any (people);
    -- An invitation the person made that someone accepted stays, beside the grant it led to; the ones nobody
    -- accepted go, and so do the ones the person accepted.
    delete from public.role_invitation i
     where (i.invited_by = any (people) and i.accepted_at is null) or i.accepted_by = any (people);
    get diagnostics invitations = row_count;
    counts := case
      when invitations > 0 then jsonb_set(counts, '{role_invitation}', to_jsonb(invitations))
      else counts - 'role_invitation'
    end;
    delete from public.season_region_contact s where s.person_id = any (people);
    delete from public.report_pref r where r.person_id = any (people);
    delete from public.saved_view s where s.owner_id = any (people);
    delete from public.data_export e where e.person_id = any (people);
    delete from public.person_contact c where c.person_id = any (people);

    -- Every role of theirs not yet revoked or ended is revoked; the row stays, as the record it is. The team
    -- roles of a live season are revoked above already, when the memberships go (`team_roles_sync`).
    for changed in
      update public.role_assignment r
         set revoked_at = now()
       where r.person_id = any (people)
         and r.revoked_at is null
         and (r.ends_at is null or r.ends_at > now())
      returning r.id
    loop
      insert into public.audit_event (action, entity, entity_id, fields)
      values ('role_assignment.revoke', 'role_assignment', changed::text, '{revoked_at}');
    end loop;

    update public.person p
       set given_name = 'Erased', family_name = 'person', birth_date = null, country = null, city = null,
           region_id = null, tshirt_size = null, tshirt_fit = null, experience_level = null,
           account_sub = null, locale = 'en', updated_at = now()
     where p.id = any (people);

    update public.erasure e set state = 'done', done_at = now(), removed = counts where e.id = due.id;

    insert into public.audit_event (action, entity, entity_id, fields)
    values (
      'erasure.carry_out', 'person', due.person_id::text,
      coalesce((select array_agg(k order by k) from jsonb_object_keys(counts) k), '{}')
    );

    erasure := due.id;
    person := due.person_id;
    files := public.lifecycle_free_assets(freed);
    return next;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 5. 0063. The removal of ended invitations is the rule `role_invitation`.
-- ---------------------------------------------------------------------------------------------------------

alter table retention_run drop constraint retention_run_rule_check;
alter table retention_run add constraint retention_run_rule_check check (
  rule in (
    'unsent_draft', 'sensitive_not_taken', 'sensitive_participant', 'export_file', 'erasure',
    'sync_write', 'unjoined_capture', 'season_erasure', 'role_invitation'
  )
);

create or replace function retention_apply()
returns table (rule text, removed integer, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  draft_days integer := (select p.days from public.retention_period p where p.rule = 'unsent_draft');
  sensitive_days integer :=
    (select p.days from public.retention_period p where p.rule = 'sensitive_not_taken');
  application uuid;
  freed uuid[] := '{}';
  counted integer;
  more integer;
begin
  if not public.lifecycle_removes() then
    return;
  end if;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where a.status = 'draft'
       and s.registration_closes_on is not null
       and s.registration_closes_on + draft_days < current_date
  loop
    freed := freed || public.lifecycle_remove_application(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{unsent_draft}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('unsent_draft', counted);
  rule := 'unsent_draft'; removed := counted; files := public.lifecycle_free_assets(freed);
  return next;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where a.status in ('declined', 'withdrawn')
       and s.ends_on is not null
       and s.ends_on + sensitive_days < current_date
       and public.lifecycle_has_sensitive(a.id)
  loop
    perform public.lifecycle_remove_sensitive(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{sensitive_not_taken}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('sensitive_not_taken', counted);
  rule := 'sensitive_not_taken'; removed := counted; files := '{}';
  return next;

  counted := 0;
  for application in
    select a.id from public.application a join public.season s on s.id = a.season_id
     where s.state = 'archived'
       and public.lifecycle_has_sensitive(a.id)
  loop
    perform public.lifecycle_remove_sensitive(application);
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('application.retention', 'application', application::text, '{sensitive_participant}');
    counted := counted + 1;
  end loop;
  insert into public.retention_run (rule, removed) values ('sensitive_participant', counted);
  rule := 'sensitive_participant'; removed := counted; files := '{}';
  return next;

  delete from public.data_export e where e.expires_at <= now();
  get diagnostics counted = row_count;
  delete from public.season_export e where e.expires_at <= now();
  get diagnostics more = row_count;
  counted := counted + more;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('data_export.retention', 'data_export', null, '{export_file}');
  end if;
  insert into public.retention_run (rule, removed) values ('export_file', counted);
  rule := 'export_file'; removed := counted; files := '{}';
  return next;

  delete from public.sync_write w where w.sent_at < now() - interval '30 days';
  get diagnostics counted = row_count;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('sync_write.retention', 'sync_write', null, '{sync_write}');
  end if;
  insert into public.retention_run (rule, removed) values ('sync_write', counted);
  rule := 'sync_write'; removed := counted; files := '{}';
  return next;

  -- A capture first, then a photograph that no capture names any more; each photograph's asset is freed.
  freed := '{}';
  delete from public.receipt_extraction x
   where x.expense_id is null and x.created_at < now() - interval '30 days';
  get diagnostics counted = row_count;
  with gone as (
    delete from public.receipt_file f
     where f.expense_id is null
       and f.created_at < now() - interval '30 days'
       and not exists (select from public.receipt_extraction x where x.file_id = f.id)
    returning f.asset_id
  )
  select coalesce(array_agg(g.asset_id), '{}'), count(*)::integer into freed, more from gone g;
  counted := counted + more;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('receipt_extraction.retention', 'receipt_extraction', null, '{unjoined_capture}');
  end if;
  insert into public.retention_run (rule, removed) values ('unjoined_capture', counted);
  rule := 'unjoined_capture'; removed := counted; files := public.lifecycle_free_assets(freed);
  return next;

  -- An invitation that ended without becoming a role: revoked, or never accepted before its time. One that
  -- was accepted stays beside the assignment it became.
  delete from public.role_invitation i
   where (i.revoked_at is not null and i.revoked_at < now() - interval '30 days')
      or (i.accepted_at is null and i.revoked_at is null and i.expires_at < now() - interval '30 days');
  get diagnostics counted = row_count;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('role_invitation.retention', 'role_invitation', null, '{role_invitation}');
  end if;
  insert into public.retention_run (rule, removed) values ('role_invitation', counted);
  rule := 'role_invitation'; removed := counted; files := '{}';
  return next;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 6. 0016. A delegation of one permission makes nobody a region's contact.
-- ---------------------------------------------------------------------------------------------------------

create or replace function season_contact_candidates(season uuid, region uuid)
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role r on r.key = a.role
   where (
           public.ctx_has('seasons.manage')
           or (public.ctx_for('seasons.manage') and season = any (public.ctx_seasons()))
         )
     and r.staff
     and a.active
     and a.revoked_at is null
     and a.permission is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
     and (
           a.scope_type = 'org'
           or (a.scope_type = 'season' and a.season_id = season)
           or (a.scope_type = 'region' and a.region_id = region)
         )
   order by p.family_name, p.given_name, p.id
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 7. 0063. The erasure's exemption holds for the owner's statement alone.
-- ---------------------------------------------------------------------------------------------------------

create or replace function person_experience_guard() returns trigger
language plpgsql
as $$
begin
  if new.experience_level is distinct from old.experience_level
     and public.ctx_live()
     and not (
       public.ctx_system() is not distinct from 'retention'
       and current_user = (
         select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid
       )
     )
     and (public.ctx_purpose() is distinct from 'teams.manage' or new.id = public.ctx_person()) then
    raise exception 'The experience level is set by staff who place people, and never on oneself'
      using errcode = '23514', constraint = 'person_experience_guard';
  end if;
  return new;
end
$$;
