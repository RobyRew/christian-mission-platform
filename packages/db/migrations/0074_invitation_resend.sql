-- The resend of an invitation to a role (the owner's "Send again" on the roles screen). The screen keeps no
-- address, so a resend asks for it again and must be refused for any other address; `address_hash` (0061)
-- cannot be compared without the old link's token, which nothing keeps. Two columns are added:
--
-- 1. `address_mark`: HMAC-SHA256 of the address in lower case, keyed by a key `app` derives from its session
--    secret and never writes here. A row alone, or a copy of the database, still lets nobody try addresses,
--    as 0061 asks of `address_hash`. An invitation made before this migration, or under another key, has
--    none that matches, and is not resent: it is cancelled and granted again.
-- 2. `resent_from`: the invitation a resend ended, so that a second press of the button, which finds the
--    first one ended, is told it came too soon rather than that the invitation is closed. No foreign key:
--    the daily run removes an ended invitation after 30 days while the one that replaced it may stay
--    (0065, rule `role_invitation`).
--
-- The rule of five minutes between a resend and the invitation's making is held in
-- packages/db/src/invitations.ts (`resendInvitation`), under the row's lock: a resend is the end of one
-- invitation and the making of another, which `app_rw` may already do through the grant form, so a rule
-- here would hold nothing a granter cannot do the other way.
--
-- `lifecycle_rows` is the one of 0065, every clause kept, with `address_mark` left out of an exported
-- invitation as `token_hash` and `address_hash` are.

alter table role_invitation
  add column address_mark bytea check (address_mark is null or octet_length(address_mark) = 32),
  add column resent_from uuid;

-- The grant of 0061 (`select, insert` on the table) covers the new columns; neither is ever updated.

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
  select 'role_invitation', to_jsonb(i) - 'token_hash' - 'address_hash' - 'address_mark'
    from public.role_invitation i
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
