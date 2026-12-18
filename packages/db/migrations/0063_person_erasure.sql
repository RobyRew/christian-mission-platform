-- The erasure and the export of one person (docs/hardening.md, "Hardening review H1": P4-02.1 to P4-02.6, and
-- the invitations to a role of 0061).
--
-- What was at fault, and what changes:
--
-- - P4-02.1 and .2: `lifecycle_rows` and `erasure_carry_out` of 0055 took the person's address from
--   `person_contact` whether or not it was verified. The import writes addresses unverified, and only a
--   verified address is unique, so the erasure of one person removed, and their export carried, the contact
--   messages, subscriptions, campaign rows and outbox messages of another person who holds the same address
--   verified (a family's address). The rows reached by address are now those of the person's own verified
--   addresses that no other person holds verified (`lifecycle_own_addresses`).
-- - P4-02.3: `sync_write` (0054) names a person and was neither exported, counted nor erased. It is now in
--   `lifecycle_rows` and in the group `portal`, read in the lifecycle's contexts, and removed by the erasure.
-- - P4-02.4: a record folded into the person by a merge (0032: `merged_into`) stays a person row of its own,
--   with its names, its address and its participations, which the directory counts as the person's. The
--   erasure and the export reached only `person_id = subject`. The records merged into the person are now the
--   person's own (`lifecycle_own_people`): exported, counted, and erased with them, each left as a pseudonym.
-- - P4-02.5: the erasure left `experience_level`, the staff's rating of the person (0033), and
--   `person_experience_guard` refused any change of it outside `teams.manage`. The guard now lets the
--   `retention` context through, and the erasure empties it.
-- - P4-02.6: `lifecycle_holdings`, `lifecycle_export` and the policies that decide an erasure and make an
--   export asked only for the context and "not one's own id", so they answered for a person the context
--   cannot read (one with only an account). Each now asks `lifecycle_person_shown` too.
-- - Invitations to a role (0061): the invitations a person made or accepted name them; they are now listed
--   by `lifecycle_rows` (in the group `portal`: the group `roles` is kept whole by an erasure, and these are
--   not), exported without their two digests, and removed by the erasure. The daily run removes the
--   invitations that expired unaccepted, or were revoked, more than 30 days before.
--
-- Each function below is the one of its last migration (0055, 0033, or 0057 for `retention_apply`), every
-- clause kept, with the changes named above.

-- ---------------------------------------------------------------------------------------------------------
-- Whose rows are the person's, and which addresses are theirs alone.
-- ---------------------------------------------------------------------------------------------------------

-- The person and the records merged into them (0032: a record merged into one that is merged later follows
-- it, so one step reaches every record). Not granted to anyone: the owner's functions below call it.
create function lifecycle_own_people(subject uuid) returns uuid[]
language sql stable
set search_path = pg_catalog, public
as $$
  select array_prepend(
    lifecycle_own_people.subject,
    coalesce(
      (select array_agg(p.id order by p.id) from public.person p
        where p.merged_into = lifecycle_own_people.subject),
      '{}'
    )
  )
$$;

revoke execute on function lifecycle_own_people(uuid) from public;

-- The addresses, in lower case, that reach rows of the person: an address one of the person's own rows holds
-- verified, when no other person holds it verified. An address typed but never proven, or proven by someone
-- else, reaches nothing.
create function lifecycle_own_addresses(subject uuid) returns text[]
language sql stable
set search_path = pg_catalog, public
as $$
  with own as (select unnest(public.lifecycle_own_people(lifecycle_own_addresses.subject)) as id)
  select coalesce(array_agg(distinct lower(c.email)), '{}')
    from public.person_contact c
   where c.person_id in (select id from own)
     and c.verified_at is not null
     and not exists (
       select from public.person_contact o
        where o.person_id not in (select id from own)
          and o.verified_at is not null
          and lower(o.email) = lower(c.email)
     )
$$;

revoke execute on function lifecycle_own_addresses(uuid) from public;

-- ---------------------------------------------------------------------------------------------------------
-- The tables the owner now reads and removes for the lifecycle.
-- ---------------------------------------------------------------------------------------------------------

-- 0057 let the owner read `sync_write` under `retention` alone; the export and the counts read it in the two
-- staff contexts too.
create policy sync_write_lifecycle_export on sync_write
  for select to migrator
  using (lifecycle_reads());

-- 0061 lets the owner read every invitation; the erasure and the daily run remove them under `retention`.
create policy role_invitation_lifecycle_remove on role_invitation
  for delete to migrator
  using (lifecycle_removes());

-- ---------------------------------------------------------------------------------------------------------
-- 0033. The experience level is set under `teams.manage`, never on oneself; the erasure, under `retention`,
-- empties it.
-- ---------------------------------------------------------------------------------------------------------

create or replace function person_experience_guard() returns trigger
language plpgsql
as $$
begin
  if new.experience_level is distinct from old.experience_level
     and public.ctx_live()
     and public.ctx_system() is distinct from 'retention'
     and (public.ctx_purpose() is distinct from 'teams.manage' or new.id = public.ctx_person()) then
    raise exception 'The experience level is set by staff who place people, and never on oneself'
      using errcode = '23514', constraint = 'person_experience_guard';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 0055. A staff export and an erasure are made only of a person `lifecycle_person_shown` opens.
-- ---------------------------------------------------------------------------------------------------------

drop policy data_export_staff_make on data_export;
create policy data_export_staff_make on data_export
  for insert to app_rw
  with check (
    lifecycle_exports() and person_id <> ctx_person() and made_by = ctx_person()
    and lifecycle_person_shown(person_id)
  );

drop policy erasure_decide on erasure;
create policy erasure_decide on erasure
  for insert to app_rw
  with check (
    lifecycle_deletes() and person_id <> ctx_person() and decided_by = ctx_person()
    and lifecycle_person_shown(person_id)
  );

-- ---------------------------------------------------------------------------------------------------------
-- 0055. What the platform holds of one person: their rows and those of the records merged into them, the
-- rows reached by an address of theirs alone, their offline writes and their invitations to a role.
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

-- The files a person gave, of their own rows and of the records merged into them.
create or replace function lifecycle_files(subject uuid)
returns table (asset uuid, name text, content_type text, byte_size bigint)
language sql stable
set search_path = pg_catalog, public
as $$
  select m.id, coalesce(d.name, m.name), m.content_type, m.byte_size
    from public.document d
    join public.application a on a.id = d.application_id
    join public.media_asset m on m.id = d.asset_id
   where a.person_id = any (public.lifecycle_own_people(subject))
  union
  select m.id, m.name, m.content_type, m.byte_size
    from public.testimonial t
    join public.media_asset m on m.id = t.photo_asset_id
   where t.author_id = any (public.lifecycle_own_people(subject))
$$;

-- `sync_write` is the portal's (the offline writes of /portal/sync); an invitation to a role falls in
-- `portal` too, since the group `roles` is kept whole by an erasure.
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
    when entity in ('team_member', 'participation', 'task_assignee', 'season_region_contact') then 'teams'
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

-- The counts, to staff who export or delete for the organisation, never of their own data, and only of a
-- person `lifecycle_person_shown` opens.
create or replace function lifecycle_holdings(subject uuid)
returns table (entity text, holding text, rows integer, kept boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity, public.lifecycle_group(r.entity), count(*)::integer, public.lifecycle_kept(r.entity)
    from public.lifecycle_rows(lifecycle_holdings.subject) r
   where (public.lifecycle_exports() or public.lifecycle_deletes())
     and lifecycle_holdings.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_holdings.subject)
   group by r.entity
   order by r.entity
$$;

-- Every row and every file of the person, to staff who export for the organisation, never of their own data,
-- and only of a person `lifecycle_person_shown` opens.
create or replace function lifecycle_export(subject uuid)
returns table (entity text, item jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity, r.item
    from public.lifecycle_rows(lifecycle_export.subject) r
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_export.subject)
  union all
  select 'file', jsonb_build_object(
           'asset', f.asset, 'name', f.name, 'content_type', f.content_type, 'byte_size', f.byte_size)
    from public.lifecycle_files(lifecycle_export.subject) f
   where public.lifecycle_exports() and lifecycle_export.subject is distinct from public.ctx_person()
     and public.lifecycle_person_shown(lifecycle_export.subject)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 0055. The erasure: of the person and the records merged into them, by their addresses alone, with their
-- offline writes and their invitations; every person row it reaches becomes a pseudonym.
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
    delete from public.role_invitation i where i.invited_by = any (people) or i.accepted_by = any (people);
    delete from public.season_region_contact s where s.person_id = any (people);
    delete from public.report_pref r where r.person_id = any (people);
    delete from public.saved_view s where s.owner_id = any (people);
    delete from public.data_export e where e.person_id = any (people);
    delete from public.person_contact c where c.person_id = any (people);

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
-- 0057. The daily run, with the invitations to a role that expired unaccepted or were revoked more than 30
-- days before. The removal is an audit event of the job; it writes no `retention_run` row and gives no row
-- of its own, since the page of runs names each rule it draws (RUN_RULES of packages/db) and no name is
-- given to this one yet. The rest is as it was.
-- ---------------------------------------------------------------------------------------------------------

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
end
$$;
