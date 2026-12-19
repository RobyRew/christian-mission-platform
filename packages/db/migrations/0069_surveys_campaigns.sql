-- The hardening review H4 (docs/hardening.md, "Hardening review H4"): the surveys of 0049 and the campaigns
-- and announcements of 0039, findings P3-07.1, P3-07.2, P3-07.3, P2-08.1, P2-08.2, P2-08.3 and P2-08.4.
--
-- What was at fault, and what changes:
--
-- - P3-07.1: `survey_response_guard` (0049) asked whether the survey was open and its closing day had not
--   passed, never the state of its season, and nothing closes a survey when its season is archived. A survey
--   still open at archiving took new responses, drafts and sends in the archived season until its closing
--   day. The guard now reads the season's state with the survey and refuses a response written in an
--   archived season (`survey_response_closed`, the refusal of a survey that takes no answers).
-- - P3-07.2: on a delete, `survey_guard` (0049) asked only whether the survey was a draft and returned before
--   its check of an archived season, so the database removed a draft survey of an archived season. The
--   delete now meets that check too (`survey_archived`). The system context `retention`, under which a
--   season's deletion is carried out, passes it only when the statement is run by the owner of `survey`,
--   that is by one of the owner's functions, as 0065 did for `person_experience_guard`: `app_rw` may write
--   that setting by hand.
-- - P3-07.3: `survey_assignment_guard` (0049) let any assignment be written while its survey was open, of any
--   person; a person with no tie to the season, added by hand after the opening, then read the survey and
--   was asked to answer it. An assignment written now names a person of the survey's audience as
--   `survey_audience` (0062) gives it in the writing context (`survey_assignment_audience`); its season is
--   the survey's by the foreign key of 0049.
-- - P2-08.1: the delivery (packages/email/src/campaigns/delivery.ts) read who had stopped campaigns once, when
--   the campaign was scheduled, and the job's context `campaign-delivery` reads neither `notification_pref`
--   nor `email_suppression`. `campaign_recipient_stop` is new: for a waiting recipient, to the job alone, it
--   gives why no message goes to them now (`opted_out`, `left`, or `refused` for an address on the
--   suppression list) or null; the delivery asks it before each message.
-- - P2-08.2: `app_rw` holds the insert right on `campaign_recipient`, and the policy `campaign_recipient_fix`
--   (0039) asked only for a person and a draft campaign the context reads, so a hand-written statement could
--   fix anyone, at any address, as a waiting recipient. The scheduling's statement
--   (packages/email/src/campaigns/campaigns.ts `scheduleCampaign`) writes every row of `campaign_audience` in
--   one insert; the trigger `campaign_recipient_scheduled` is new: after each insert in a context, the person
--   rows the statement wrote for a campaign are exactly the rows the scheduling writes for it, the audience
--   with its addresses, languages, regions, names and states, or the statement is refused
--   (`campaign_recipient_scheduled`). A second statement for the same campaign meets the unique index of
--   0039.
-- - P2-08.3: `campaign_contacts` (0039) gave the names of every region's contacts of any season to any
--   context made for campaigns.send. It now answers a context that holds campaigns.send for the organisation,
--   or for that season, and gives a context that holds it for a region the contacts of its regions alone;
--   the job's context is as before.
-- - P2-08.4: the check of an archived season sat in the WITH CHECK of `announcement_write` (0039) alone, which
--   a delete does not meet. The restrictive policy `announcement_archived_kept` keeps every announcement of an
--   archived season from removal by `app_rw`.
--
-- Each function below is the one of its last migration (0049 or 0039), every clause kept, with the change
-- named above.

-- ---------------------------------------------------------------------------------------------------------
-- P3-07.2. 0049. A draft survey of an archived season is not removed.
-- ---------------------------------------------------------------------------------------------------------

create or replace function survey_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := public.survey_bypass();
  season_state text;
begin
  if tg_op = 'DELETE' then
    if old.state <> 'draft' then
      raise exception 'Only a draft survey is removed'
        using errcode = '23514', constraint = 'survey_not_draft';
    end if;
    -- The check of an archived season, which the delete returned before (0069). The tests are nested so that
    -- the owner is read only for a statement under `retention`.
    select s.state into season_state from public.season s where s.id = old.season_id;
    if season_state = 'archived' and not bypass then
      if public.ctx_system() is distinct from 'retention' or current_user <> (
           select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tg_relid
         ) then
        raise exception 'A survey of an archived season does not change'
          using errcode = '23514', constraint = 'survey_archived';
      end if;
    end if;
    return old;
  end if;

  select s.state into season_state from public.season s where s.id = new.season_id;
  if season_state = 'archived' and not bypass then
    raise exception 'A survey of an archived season does not change'
      using errcode = '23514', constraint = 'survey_archived';
  end if;

  if tg_op = 'INSERT' then
    if new.state <> 'draft' and not bypass then
      raise exception 'A survey starts as a draft'
        using errcode = '23514', constraint = 'survey_state';
    end if;
  else
    if new.id is distinct from old.id
       or new.season_id is distinct from old.season_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'The id, season and author of a survey never change'
        using errcode = '23514', constraint = 'survey_fixed';
    end if;
    if old.state <> 'draft'
       and (new.title is distinct from old.title
            or new.intro is distinct from old.intro
            or new.audience is distinct from old.audience
            or new.daily_notes is distinct from old.daily_notes
            or new.form_definition_id is distinct from old.form_definition_id) then
      raise exception 'A survey that was sent keeps its words, its audience and its questions'
        using errcode = '23514', constraint = 'survey_fixed';
    end if;
    if not (
      (old.state = 'draft' and new.state in ('draft', 'open'))
      or (old.state = 'open' and new.state in ('open', 'closed'))
      or (old.state = 'closed' and new.state = 'closed')
    ) then
      raise exception 'A survey moves from draft to open to closed'
        using errcode = '23514', constraint = 'survey_state';
    end if;
    if not bypass then
      if old.state = 'draft' and new.state = 'open' then
        new.opened_at := now();
        new.opened_by := public.ctx_person();
      end if;
      if old.state = 'open' and new.state = 'closed' then
        new.closed_at := now();
      end if;
      if old.state = 'closed' and new.closes_on is distinct from old.closes_on then
        raise exception 'A closed survey keeps its closing day'
          using errcode = '23514', constraint = 'survey_fixed';
      end if;
    end if;
    new.updated_at := now();
  end if;

  if new.form_definition_id is not null and not exists (
    select from public.form_definition f
     where f.id = new.form_definition_id
       and f.season_id = new.season_id
       and f.kind = 'survey'
       and f.status = 'published'
  ) then
    raise exception 'A survey asks a published version of its season''s survey questions'
      using errcode = '23514', constraint = 'survey_questions';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P3-07.3. 0049. An assignment names a person of the survey's audience.
-- ---------------------------------------------------------------------------------------------------------

create or replace function survey_assignment_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    if not public.survey_bypass() and not exists (
      select from public.survey s where s.id = new.survey_id and s.state = 'open'
    ) then
      raise exception 'People are added to a survey when it opens'
        using errcode = '23514', constraint = 'survey_assignment_open';
    end if;
    -- The audience as the opening reads it (0069): the people of the survey's season its lists reach, in the
    -- writing context, which reaches the season for surveys.manage (or the function gives nobody).
    if not public.survey_bypass() and not exists (
      select from public.survey_audience(new.survey_id) a where a.person = new.person_id
    ) then
      raise exception 'A survey is sent to the people of its audience'
        using errcode = '23514', constraint = 'survey_assignment_audience';
    end if;
    return new;
  end if;
  if new.survey_id is distinct from old.survey_id
     or new.season_id is distinct from old.season_id
     or new.person_id is distinct from old.person_id
     or (new.team_id is distinct from old.team_id and new.team_id is not null)
     or new.created_at is distinct from old.created_at then
    raise exception 'An assignment keeps its survey, its person and its team'
      using errcode = '23514', constraint = 'survey_assignment_fixed';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P3-07.1. 0049. No response is written in an archived season.
-- ---------------------------------------------------------------------------------------------------------

create or replace function survey_response_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := public.survey_bypass();
  target record;
begin
  if tg_op = 'DELETE' then
    raise exception 'A response is never removed'
      using errcode = '23514', constraint = 'survey_response_kept';
  end if;
  if tg_op = 'UPDATE' then
    if old.state = 'sent' then
      raise exception 'A sent response does not change'
        using errcode = '23514', constraint = 'survey_response_sent';
    end if;
    if new.survey_id is distinct from old.survey_id
       or new.season_id is distinct from old.season_id
       or new.assignment_id is distinct from old.assignment_id
       or new.person_id is distinct from old.person_id
       or new.form_definition_id is distinct from old.form_definition_id
       or new.created_at is distinct from old.created_at then
      raise exception 'A response keeps its survey, its person and its version'
        using errcode = '23514', constraint = 'survey_response_fixed';
    end if;
  end if;

  if not bypass then
    select s.state, s.closes_on, s.form_definition_id, s.daily_notes, se.time_zone, se.starts_on,
           se.ends_on, se.state as season_state
      into target
      from public.survey s
      join public.season se on se.id = s.season_id
      join public.survey_assignment a on a.survey_id = s.id
     where s.id = new.survey_id
       and a.id = new.assignment_id
       and a.person_id = new.person_id;
    if not found then
      raise exception 'A response answers the person''s own assignment'
        using errcode = '23514', constraint = 'survey_response_assignment';
    end if;
    -- The season's state (0069): a survey still open when its season was archived takes no answers.
    if target.season_state = 'archived' then
      raise exception 'A survey of an archived season takes no answers'
        using errcode = '23514', constraint = 'survey_response_closed';
    end if;
    if target.state <> 'open' or (now() at time zone target.time_zone)::date > target.closes_on then
      raise exception 'The survey takes no answers now'
        using errcode = '23514', constraint = 'survey_response_closed';
    end if;
    if new.form_definition_id is distinct from target.form_definition_id then
      raise exception 'A response answers the version its survey asks'
        using errcode = '23514', constraint = 'survey_response_version';
    end if;
    if new.days <> '{}'::jsonb and (
      not target.daily_notes
      or target.starts_on is null
      or target.ends_on is null
      or exists (
        select from jsonb_object_keys(new.days) as entry (day)
         where public.survey_day(entry.day) is null
            or public.survey_day(entry.day) not between target.starts_on and target.ends_on
      )
    ) then
      raise exception 'A note is for a mission day of a survey that takes them'
        using errcode = '23514', constraint = 'survey_response_days';
    end if;
    if new.state = 'sent' then
      new.sent_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-08.1. Why a waiting recipient gets no message now, asked by the delivery before each message.
-- ---------------------------------------------------------------------------------------------------------

-- The job reads the suppression list through the function below; the owner reads it for the job's context
-- alone (the policies of 0010 and 0044 give it to the mail lane, bounce handling and the system figures).
create policy email_suppression_campaign_delivery on email_suppression
  for select to migrator
  using (ctx_system() is not distinct from 'campaign-delivery');

-- `opted_out` when the person stopped campaigns, `left` when the subscriber left, `refused` when the address
-- is on the suppression list (kept trimmed and in lower case, 0010); null when the message may go, or when
-- the recipient is not waiting or the context is not the job's.
create function campaign_recipient_stop(recipient uuid) returns text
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
         end
    from public.campaign_recipient r
   where r.id = campaign_recipient_stop.recipient
     and r.state = 'waiting'
     and public.ctx_system() is not distinct from 'campaign-delivery'
$$;

revoke execute on function campaign_recipient_stop(uuid) from public;
grant execute on function campaign_recipient_stop(uuid) to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- P2-08.2. A campaign's recipients are the rows its scheduling writes.
-- ---------------------------------------------------------------------------------------------------------

-- After each insert: for every campaign the statement wrote person rows of, those rows are the campaign's
-- audience exactly, each as `scheduleCampaign` writes it (skipped `no_address` without an address, skipped
-- `opted_out` for a person who stopped campaigns, waiting otherwise). The audience is read once per campaign,
-- in the writing context, which `campaign_audience` asks to reach the campaign. The seed's writes, by a role
-- that bypasses row security with no context, are not asked; the job writes subscribers, never people.
create function campaign_recipient_scheduled() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  target uuid;
  differs boolean;
begin
  if not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  ) then
    return null;
  end if;
  for target in select distinct f.campaign_id from fixed f where f.person_id is not null loop
    with written as (
      select f.person_id, f.email, f.locale, f.region_key, f.given_name, f.state, f.skipped
        from fixed f
       where f.campaign_id = target and f.person_id is not null
    ),
    scheduled as materialized (
      select a.person, a.email, a.locale, a.region_key, a.given_name,
             case when a.email is null or a.opted_out then 'skipped' else 'waiting' end,
             case when a.email is null then 'no_address' when a.opted_out then 'opted_out' end
        from public.campaign_audience(target) a
    )
    select exists (select * from written except select * from scheduled)
        or exists (select * from scheduled except select * from written)
      into differs;
    if differs then
      raise exception 'The recipients of a campaign are its audience, fixed by its scheduling'
        using errcode = '23514', constraint = 'campaign_recipient_scheduled';
    end if;
  end loop;
  return null;
end
$$;

create trigger campaign_recipient_scheduled
  after insert on campaign_recipient
  referencing new table as fixed
  for each statement execute function campaign_recipient_scheduled();
alter table campaign_recipient enable always trigger campaign_recipient_scheduled;

-- ---------------------------------------------------------------------------------------------------------
-- P2-08.3. 0039. The contacts of a season the context reaches.
-- ---------------------------------------------------------------------------------------------------------

create or replace function campaign_contacts(season uuid)
returns table (region_key text, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.key, p.given_name || ' ' || p.family_name
    from public.season_region_contact c
    join public.region r on r.id = c.region_id
    join public.person p on p.id = c.person_id
   where c.season_id = campaign_contacts.season
     and (public.ctx_system() = 'campaign-delivery'
          or (public.ctx_for('campaigns.send')
              and (coalesce(public.ctx_has('campaigns.send'), false)
                   or coalesce(campaign_contacts.season = any (public.ctx_seasons()), false)
                   or coalesce(c.region_id = any (public.ctx_regions()), false))))
   order by r.key
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-08.4. An announcement of an archived season is not removed.
-- ---------------------------------------------------------------------------------------------------------

-- Restrictive: `announcement_write` (0039) still decides who removes one; this policy keeps those of an
-- archived season.
create policy announcement_archived_kept on announcement
  as restrictive
  for delete to app_rw
  using (exists (select from season s where s.id = season_id and s.state <> 'archived'));
