-- The second round of the hardening review H4 (docs/hardening.md, "Hardening review H4"): one rule for every
-- exemption the guards give the system context `retention` (P3-05.3), and `testimonial_minor` (P2-09.2).
--
-- What was at fault, and what changes:
--
-- - P3-05.3. The guards since 0018 let a statement through when the setting `platform.system` read
--   `retention`, a setting any session may write. 0065 and 0070 added "the statement is the owner's"
--   (`current_user` is the owner of the table, `retention_owner_runs`), which a definer function of the owner
--   meets whoever called it: an `app_rw` statement that fires one of the owner's definer triggers (for one,
--   `team_member_task_leave` of 0045, when a member whose application is not accepted is removed) had that
--   trigger's own statements counted as the owner's. Several guards (0018, 0021, 0030, 0031, 0037, 0048,
--   0053, 0055, 0057, 0060) still read the setting alone; `checklist_state_guard` (0037) among them, on a
--   table `app_rw` may remove from (its own ticks): a person who set the value by hand removed their ticks of
--   an archived season, and added ticks past the check of the rules' items. And no guard let a superuser
--   through, which stopped a removal by hand under `retention` that 0066 had kept (the control of h2-teams).
--
--   `retention_runs` is new and is the one rule: the setting reads `retention`, and the session belongs to
--   the worker's role (`worker_rw`, which runs the daily job, the erasures and the expiry of the packs), to
--   the owner of the tables (`migrator`) or to a superuser. The session's role is the role it set (`set
--   role`), else `session_user`; a definer function changes neither, so a definer function of the owner
--   called from an `app_rw` session is still `app_rw`'s. `retention_owner_runs` (0070) is removed.
--
--   Re-created to ask `retention_runs` in place of the setting (each from its last migration, every clause
--   kept, the test of the setting, or of the setting and the owner, replaced and nothing else):
--   - the functions `contact_message_guard` (0018), `application_record_guard` and
--     `application_guardian_guard` (0021), `guardian_consent_request_guard` (0030), `application_guard`
--     (0031), `checklist_state_guard` and `rules_ack_guard` (0037), `expense_record_guard` (0048),
--     `season_money_close_guard` (0053), `lifecycle_reads`, `lifecycle_removes`, `data_export_guard` and
--     `erasure_guard` (0055), `season_export_guard` and `season_erasure_guard` (0057),
--     `money_export_pack_guard` (0060), `person_experience_guard` and `team_roles_sync` (0065),
--     `role_assignment_guard` (0066), `survey_guard` (0069) and `sync_write_guard` (0070);
--   - the policies `money_export_pack_expired_read` and `money_export_pack_expired_remove` (0060);
--   - the triggers `task_assignee_guard`, `task_assignee_guard_retention`, `task_check_item_guard`,
--     `task_check_item_guard_retention`, `team_guard`, `team_guard_retention` (0070) and
--     `survey_response_guard_remove`, `testimonial_guard_remove`, `contact_reply_guard_remove` and
--     `location_proposal_guard_remove` (0055, 0070), in their WHEN.
--   Through `lifecycle_reads` and `lifecycle_removes` the rule also holds for every policy of the owner that
--   names them (0055, 0057, 0063, 0064, 0065) and for the owner's functions that test them first (the
--   erasures, the season's deletion, `retention_apply`, `erasure_record_run`).
--
--   Left as they were: the functions `task_assignee_guard`, `task_check_item_guard` and `team_guard` (0070),
--   which read the trigger's argument, which only the triggers above give; `survey_response_guard`,
--   `testimonial_guard`, `contact_reply_guard` and `location_proposal_guard`, which hold no exemption of
--   their own (their removal triggers do); the test `ctx_system() is not null` of `role_assignment_guard`, a
--   refusal for every system context and no exemption; the other system contexts (`idp-webhook`,
--   `reminders`, `campaign-delivery` and the rest), which are not `retention`.
--
-- - P2-09.2. `testimonial_minor` (0070), a definer function `app_rw` may call, answered for any author once
--   the season given was in the caller's reach of `testimonials.moderate`: a moderator learnt whether anyone
--   was under 18, and by a search on `day` their birth date, of a person with no testimonial and whose record
--   they do not read. It now answers for the context's own person, and for an author who has a testimonial of
--   that season in the moderation's reach; null otherwise, which the guard reads as a minor. The owner read
--   only the published testimonials (`testimonial_owner`, 0040): `testimonial_owner_reach` lets it read those
--   of the moderation's reach too, the rows `testimonial_moderate_read` gives the caller already. The owner's
--   other readers of `testimonial` (`showcase_asset_published`, the view `testimonial_public`) keep to the
--   published ones in their own conditions. The policy asks the new definer function
--   `testimonial_owner_reach`, which every service may run: a policy's function is run by whoever reads, also
--   through the owner's view, and a policy naming `testimonial_in_reach` (which `web_ro` may not run) refused
--   the public site's every read of `testimonial_public` (42501, the third round of H4).

-- ---------------------------------------------------------------------------------------------------------
-- P3-05.3. The one rule.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the statement running now may use an exemption of `retention`: the setting reads `retention` and
-- the session's role (the one it set, else `session_user`, neither of which a definer function changes) is
-- `worker_rw`, the owner of the tables or a superuser.
create function retention_runs() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_system() = 'retention', false)
     and exists (
       select
         from pg_catalog.pg_roles r
        where r.rolname = coalesce(nullif(pg_catalog.current_setting('role'), 'none'), session_user)
          and (r.rolsuper
               or r.rolname = 'worker_rw'
               or r.oid = (
                 select c.relowner from pg_catalog.pg_class c where c.oid = 'public.season'::regclass
               ))
     )
$$;

revoke execute on function retention_runs() from public;
grant execute on function retention_runs() to app_rw, worker_rw, web_ro;

-- 0018 (contact_message_guard). A message is removed under the rule alone.
create or replace function contact_message_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The messages are not truncated'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'A message is removed by the retention job alone'
        using errcode = '23514', constraint = 'contact_message_guard';
    end if;
    return old;
  end if;
  if row(new.id, new.submission_id, new.kind, new.route, new.addressed_person, new.addressed_role,
         new.locale, new.name, new.email, new.body, new.created_at)
     is distinct from
     row(old.id, old.submission_id, old.kind, old.route, old.addressed_person, old.addressed_role,
         old.locale, old.name, old.email, old.body, old.created_at) then
    raise exception 'What a visitor sent is kept as it was sent'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if new.status is distinct from old.status
     and not (
       (old.status = 'new' and new.status in ('open', 'closed'))
       or (old.status = 'open' and new.status = 'closed')
       or (old.status = 'closed' and new.status = 'open')
     ) then
    raise exception 'A message moves new to open or closed, open to closed, closed to open'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Every write of a message raises its version by one'
      using errcode = '23514', constraint = 'contact_message_guard';
  end if;
  return new;
end
$$;

-- 0021 (application_record_guard). A record of an application is removed under the rule alone.
create or replace function application_record_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.retention_runs() then
    return old;
  end if;
  raise exception 'A record of an application is kept as it was written'
    using errcode = '23514', constraint = tg_table_name || '_guard';
end
$$;

-- 0021 (application_guardian_guard). A guardian's row is removed with the application's details, or under the
-- rule.
create or replace function application_guardian_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The guardians'' rows are not truncated'
      using errcode = '23514', constraint = 'application_guardian_guard';
  end if;
  if tg_op = 'DELETE' and (old.part = 'details' or public.retention_runs()) then
    return old;
  end if;
  raise exception 'A guardian''s row is replaced or kept, never changed'
    using errcode = '23514', constraint = 'application_guardian_guard';
end
$$;

-- 0030 (guardian_consent_request_guard). A request is removed under the rule alone.
create or replace function guardian_consent_request_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The requests are not truncated'
      using errcode = '23514', constraint = 'guardian_consent_request_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'A request is removed by the retention job alone'
        using errcode = '23514', constraint = 'guardian_consent_request_guard';
    end if;
    return old;
  end if;
  if old.outbox_id is null and new.outbox_id is not null
     and old.used_at is null and old.superseded_at is null
     and (to_jsonb(new) - 'outbox_id') = (to_jsonb(old) - 'outbox_id') then
    return new;
  end if;
  if (to_jsonb(new) - array['used_at', 'outcome', 'superseded_at'])
       <> (to_jsonb(old) - array['used_at', 'outcome', 'superseded_at'])
     or old.used_at is not null
     or old.superseded_at is not null
     or (new.used_at is not null) = (new.superseded_at is not null) then
    raise exception 'A request is superseded once, used once with its outcome, or given its message once'
      using errcode = '23514', constraint = 'guardian_consent_request_guard';
  end if;
  return new;
end
$$;

-- 0031 (application_guard). An application is removed under the rule alone.
create or replace function application_guard() returns trigger
language plpgsql
as $$
declare
  person uuid := public.ctx_person();
  system text := public.ctx_system();
  purpose text := public.ctx_purpose();
  own boolean;
  definition record;
  before_version integer;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The applications are not truncated'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'An application is removed by the retention job alone'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return old;
  end if;

  -- The version of the questions: published, of this season, an application's.
  if tg_op = 'INSERT' or new.form_definition_id is distinct from old.form_definition_id then
    select d.season_id, d.kind, d.status, d.version into definition
      from public.form_definition d where d.id = new.form_definition_id;
    if definition.season_id is distinct from new.season_id
       or definition.kind is distinct from 'application'
       or definition.status is distinct from 'published' then
      raise exception 'An application answers a published version of its own season''s questions'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- With no context at all only a role that passes row security writes: the seed.
    if person is null and system is null then
      return new;
    end if;
    if system is not null or person is distinct from new.person_id or purpose is not null then
      raise exception 'An application is begun by its own person, in a context of their own'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status <> 'draft' then
      raise exception 'An application begins as a draft'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if not public.season_accepts_applications(new.season_id) then
      raise exception 'The season takes no applications now'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.season_id is distinct from old.season_id
     or new.person_id is distinct from old.person_id
     or new.created_at is distinct from old.created_at then
    raise exception 'What an application is does not change: its person and its season'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Every write of an application raises its version by one'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if system is not null then
    raise exception 'No job changes an application'
      using errcode = '23514', constraint = 'application_guard';
  end if;

  if new.form_definition_id is distinct from old.form_definition_id then
    select d.version into before_version from public.form_definition d where d.id = old.form_definition_id;
    if old.status <> 'draft' or definition.version <= before_version then
      raise exception 'A draft moves to a later version of the questions; a sent application keeps its version'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  own := person is not null and person = old.person_id and purpose is null;

  if new.status is distinct from old.status then
    if not (
         (old.status = 'draft' and new.status = 'submitted')
      or (old.status in ('submitted', 'in_review', 'waitlisted', 'accepted') and new.status = 'withdrawn')
      or (old.status = 'submitted' and new.status in ('in_review', 'accepted', 'waitlisted', 'declined'))
      or (old.status = 'in_review' and new.status in ('accepted', 'waitlisted', 'declined'))
      or (old.status = 'waitlisted' and new.status in ('accepted', 'declined'))
      -- Back to review: a press by mistake, or a person who comes back.
      or (old.status in ('waitlisted', 'accepted', 'declined', 'withdrawn') and new.status = 'in_review')
    ) then
      raise exception 'An application does not move that way'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status = 'submitted' then
      if person is not null and not own then
        raise exception 'An application is sent by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
      if person is not null and not public.season_accepts_applications(new.season_id) then
        raise exception 'The season takes no applications now'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    elsif new.status = 'withdrawn' then
      if person is not null and not own
         and (purpose is distinct from 'applications.decide' or person = old.person_id) then
        raise exception 'An application is withdrawn by its own person, or by other staff who decide applications'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    else
      -- Review, acceptance, the waiting list and a refusal are staff's, and never on one's own application.
      if person is not null and (purpose is distinct from 'applications.decide' or person = old.person_id) then
        raise exception 'An application is decided by staff, in a context made for it, and never by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    end if;
    if person is not null and not own and exists (
         select from public.season s where s.id = old.season_id and s.state = 'archived'
       ) then
      raise exception 'Staff change no application of an archived season'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status = 'accepted' and new.minor
       and not public.application_guardian_consent(new.id) then
      raise exception 'A minor is not accepted without a guardian''s consent'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  -- The answers are the applicant's, in a context of their own, until review starts.
  if new.core is distinct from old.core
     or new.extra is distinct from old.extra
     or new.step is distinct from old.step
     or new.form_definition_id is distinct from old.form_definition_id then
    if person is not null and not own then
      raise exception 'The answers of an application are changed by its own person'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if old.status not in ('draft', 'submitted') then
      raise exception 'The answers of an application change until review starts'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;
  return new;
end
$$;

-- 0037 (checklist_state_guard). The checks of an archived season and of the rules' items are skipped outside
-- every context and under the rule (0037 skipped them for the setting alone).
create or replace function checklist_state_guard() returns trigger
language plpgsql
as $$
declare
  of_season uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'A tick is added or removed, not changed'
      using errcode = '23514', constraint = 'checklist_state_guard';
  end if;
  if not public.ctx_live() or public.retention_runs() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  of_season := case when tg_op = 'DELETE' then old.season_id else new.season_id end;
  if exists (select from public.season s where s.id = of_season and s.state = 'archived') then
    raise exception 'The checklists of an archived season do not change'
      using errcode = '23514', constraint = 'checklist_state_archived';
  end if;
  if tg_op = 'INSERT' and not public.rules_checklist_item(new.item_key) then
    raise exception 'The item is not on the checklists of the current rules'
      using errcode = '23514', constraint = 'checklist_state_item';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

-- 0037 (rules_ack_guard). An acknowledgement is removed under the rule alone.
create or replace function rules_ack_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if public.ctx_live() and new.revision_id is distinct from public.rules_revision() then
      raise exception 'Only the current rules are acknowledged'
        using errcode = '23514', constraint = 'rules_ack_current';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' and public.retention_runs() then
    return old;
  end if;
  raise exception 'An acknowledgement of the rules is kept as it was written'
    using errcode = '23514', constraint = 'rules_ack_guard';
end
$$;

-- 0048 (expense_record_guard). A record of an expense is removed under the rule alone.
create or replace function expense_record_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.retention_runs() then
    return old;
  end if;
  raise exception 'A record of an expense is kept as it was written'
    using errcode = '23514', constraint = tg_table_name || '_guard';
end
$$;

-- 0053 (season_money_close_guard). The close of a season's money is removed under the rule alone.
create or replace function season_money_close_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
begin
  if tg_op <> 'INSERT' then
    if tg_op = 'DELETE' and public.retention_runs() then
      return old;
    end if;
    raise exception 'The close of a season''s money is kept as it was written'
      using errcode = '23514', constraint = 'season_money_close_guard';
  end if;
  perform public.money_season_open(new.season_id);
  if not public.ctx_live() then
    return new;
  end if;
  if person is null then
    raise exception 'A season''s money is closed by a person'
      using errcode = '23514', constraint = 'season_money_close_guard';
  end if;
  if public.season_money_pending(new.season_id) > 0 then
    raise exception 'Teams or expenses of the season are still open'
      using errcode = '23514', constraint = 'money_close_pending';
  end if;
  new.closed_by := person;
  new.closed_at := now();
  return new;
end
$$;

-- 0070 (sync_write_guard). A remembered key is removed outside every context, or under the rule (0070 asked
-- the owner).
create or replace function sync_write_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A remembered key is not changed'
      using errcode = '23514', constraint = 'sync_write_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_live() and not public.retention_runs() then
      raise exception 'A remembered key is not removed'
        using errcode = '23514', constraint = 'sync_write_guard';
    end if;
    return old;
  end if;
  return new;
end
$$;

-- 0055 (lifecycle_reads). The owner's functions and policies of the lifecycle read a person's rows in the two
-- staff contexts and under the rule.
create or replace function lifecycle_reads() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.lifecycle_exports() or public.lifecycle_deletes()
      or public.retention_runs()
$$;

-- 0055 (lifecycle_removes). They remove rows under the rule alone.
create or replace function lifecycle_removes() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select public.retention_runs() $$;

-- 0055 (data_export_guard). An export is removed under the rule alone.
create or replace function data_export_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The exports are not truncated'
      using errcode = '23514', constraint = 'data_export_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'An export is removed by the retention job alone'
        using errcode = '23514', constraint = 'data_export_guard';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'An export is kept as it was made'
      using errcode = '23514', constraint = 'data_export_guard';
  end if;
  -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
  if not public.ctx_live() then
    return new;
  end if;
  new.made_by := public.ctx_person();
  new.created_at := now();
  new.expires_at := now() + make_interval(
    days => (select p.days from public.retention_period p where p.rule = 'export_file')
  );
  if new.request_id is not null and not exists (
    select from public.data_request r
     where r.id = new.request_id and r.person_id = new.person_id and r.kind = 'export'
  ) then
    raise exception 'An export answers a request of its own person to export'
      using errcode = '23514', constraint = 'data_export_request';
  end if;
  return new;
end
$$;

-- 0055 (erasure_guard). An erasure is carried out under the rule alone.
create or replace function erasure_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'An erasure is kept'
      using errcode = '23514', constraint = 'erasure_guard';
  end if;
  if tg_op = 'INSERT' then
    -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
    if not public.ctx_live() then
      return new;
    end if;
    new.decided_by := public.ctx_person();
    new.decided_at := now();
    if new.state <> 'scheduled' or new.done_at is not null or new.removed <> '{}'::jsonb then
      raise exception 'An erasure is decided before it is carried out'
        using errcode = '23514', constraint = 'erasure_guard';
    end if;
    if new.request_id is not null and not exists (
      select from public.data_request r
       where r.id = new.request_id and r.person_id = new.person_id and r.kind = 'erasure'
    ) then
      raise exception 'An erasure answers a request of its own person to erase'
        using errcode = '23514', constraint = 'erasure_request';
    end if;
    return new;
  end if;
  if not public.retention_runs()
     or old.state <> 'scheduled'
     or new.state <> 'done'
     or row(new.id, new.person_id, new.request_id, new.decided_by, new.decided_at)
        is distinct from row(old.id, old.person_id, old.request_id, old.decided_by, old.decided_at) then
    raise exception 'An erasure is carried out once, by the retention job'
      using errcode = '23514', constraint = 'erasure_guard';
  end if;
  return new;
end
$$;

-- 0057 (season_export_guard). A season export is removed under the rule alone.
create or replace function season_export_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  opens date;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The season exports are not truncated'
      using errcode = '23514', constraint = 'season_export_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'A season export is removed by the retention job alone'
        using errcode = '23514', constraint = 'season_export_guard';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'A season export is kept as it was made'
      using errcode = '23514', constraint = 'season_export_guard';
  end if;
  -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
  if not public.ctx_live() then
    return new;
  end if;
  new.made_by := public.ctx_person();
  new.created_at := now();
  new.expires_at := now() + make_interval(
    days => (select p.days from public.retention_period p where p.rule = 'export_file')
  );
  opens := public.season_erase_opens(new.season_id);
  if opens is null or current_date < opens then
    raise exception 'A season is exported for its deletion, once 24 months have passed since it ended'
      using errcode = '23514', constraint = 'season_export_early';
  end if;
  if exists (
    select from public.season_erasure e where e.season_id = new.season_id and e.state = 'done'
  ) then
    raise exception 'The personal data of the season is deleted already'
      using errcode = '23514', constraint = 'season_export_erased';
  end if;
  return new;
end
$$;

-- 0057 (season_erasure_guard). A season's deletion is carried out under the rule alone.
create or replace function season_erasure_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  opens date;
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'A season''s deletion is kept'
      using errcode = '23514', constraint = 'season_erasure_guard';
  end if;
  if tg_op = 'INSERT' then
    -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
    if not public.ctx_live() then
      return new;
    end if;
    new.decided_by := public.ctx_person();
    new.decided_at := now();
    if new.state <> 'scheduled' or new.done_at is not null or new.removed <> '{}'::jsonb then
      raise exception 'A season''s deletion is decided before it is carried out'
        using errcode = '23514', constraint = 'season_erasure_guard';
    end if;
    opens := public.season_erase_opens(new.season_id);
    if opens is null or current_date < opens then
      raise exception 'A season''s personal data is deleted once 24 months have passed since it ended'
        using errcode = '23514', constraint = 'season_erasure_early';
    end if;
    new.exported_at := (
      select max(x.created_at) from public.season_export x
       where x.season_id = new.season_id and x.expires_at > now()
    );
    if new.exported_at is null then
      raise exception 'A season''s personal data is exported before it is deleted'
        using errcode = '23514', constraint = 'season_erasure_export';
    end if;
    return new;
  end if;
  if not public.retention_runs()
     or old.state <> 'scheduled'
     or new.state <> 'done'
     or row(new.id, new.season_id, new.decided_by, new.decided_at, new.exported_at)
        is distinct from row(old.id, old.season_id, old.decided_by, old.decided_at, old.exported_at) then
    raise exception 'A season''s deletion is carried out once, by the retention job'
      using errcode = '23514', constraint = 'season_erasure_guard';
  end if;
  return new;
end
$$;

-- 0060 (money_export_pack_guard). A pack of money is removed under the rule alone.
create or replace function money_export_pack_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The packs of money are not truncated'
      using errcode = '23514', constraint = 'money_pack_guard';
  end if;
  if tg_op = 'DELETE' then
    if not public.retention_runs() then
      raise exception 'A pack of money is removed by the retention job alone'
        using errcode = '23514', constraint = 'money_pack_guard';
    end if;
    return old;
  end if;
  -- A write outside every context is the seed's or a superuser's, and keeps what it was given.
  if not public.ctx_live() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if person is null then
      raise exception 'A pack of money is asked by a person'
        using errcode = '23514', constraint = 'money_pack_guard';
    end if;
    if exists (
      select from public.money_export_pack p
       where p.season_id = new.season_id and p.asked_by = person and p.state in ('asked', 'making')
    ) then
      raise exception 'A pack of this season asked by this person is still waiting'
        using errcode = '23514', constraint = 'money_pack_waiting';
    end if;
    new.asked_by := person;
    new.asked_at := now();
    new.expires_at := now() + make_interval(
      days => (select p.days from public.retention_period p where p.rule = 'export_file')
    );
    new.state := 'asked';
    new.started_at := null;
    new.made_at := null;
    new.file := null;
    new.size := null;
    new.missing := null;
    return new;
  end if;
  -- An update.
  if row(new.id, new.season_id, new.asked_by, new.asked_at, new.expires_at, new.filter, new.name,
         new.manifest, new.photos)
     is distinct from
     row(old.id, old.season_id, old.asked_by, old.asked_at, old.expires_at, old.filter, old.name,
         old.manifest, old.photos) then
    raise exception 'What a pack of money holds is kept as it was asked'
      using errcode = '23514', constraint = 'money_pack_guard';
  end if;
  if person is distinct from old.asked_by
     or not (
       (old.state = 'asked' and new.state in ('making', 'failed'))
       or (old.state = 'making' and new.state in ('making', 'ready', 'failed'))
     ) then
    raise exception 'A pack of money moves from asked to being made to ready or failed, by its own job'
      using errcode = '23514', constraint = 'money_pack_state';
  end if;
  if new.state = 'making' then
    new.started_at := now();
    new.made_at := null;
    new.file := null;
    new.size := null;
    new.missing := null;
  else
    new.started_at := coalesce(old.started_at, now());
    new.made_at := now();
  end if;
  if new.state = 'failed' then
    new.file := null;
    new.size := null;
  end if;
  return new;
end
$$;

-- 0065 (person_experience_guard). The erasure clears the experience level under the rule (0065 asked the
-- setting and the owner).
create or replace function person_experience_guard() returns trigger
language plpgsql
as $$
begin
  if new.experience_level is distinct from old.experience_level
     and public.ctx_live()
     and not public.retention_runs()
     and (public.ctx_purpose() is distinct from 'teams.manage' or new.id = public.ctx_person()) then
    raise exception 'The experience level is set by staff who place people, and never on oneself'
      using errcode = '23514', constraint = 'person_experience_guard';
  end if;
  return new;
end
$$;

-- 0065 (team_roles_sync). The sync stands aside for a season whose deletion is scheduled under the rule
-- alone.
create or replace function team_roles_sync(person uuid, season uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  changed uuid;
begin
  if public.retention_runs()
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

-- 0066 (role_assignment_guard). The erasure's revocation passes under the rule (0065, 0066 asked the setting
-- and the owner).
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
  -- 0066: a team role is given and taken by the sync of its team (03 §4: an automatic role is never revoked
  -- or given an end by hand). A context made for roles.assign changes neither its end nor its revocation,
  -- also when its function no longer wants it.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and public.ctx_purpose() is not distinct from 'roles.assign'
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'A team role changes only with its function in the team'
      using errcode = '23514', constraint = 'role_assignment_team';
  end if;
  -- The erasure of its person revokes it (0065): a statement `retention_runs` lets through (0071), of a
  -- person (or a record merged into one) whose erasure is decided and not yet carried out, setting
  -- `revoked_at` alone. The tests are nested so that the erasure is read only for such a statement.
  if new.revoked_at is not null
     and new.revoked_by is null
     and new.ends_at is not distinct from old.ends_at
     and new.active is not distinct from old.active
     and public.retention_runs() then
    if exists (
      select
        from public.person p
        join public.erasure e on e.person_id = p.id or e.person_id = p.merged_into
       where p.id = old.person_id and e.state = 'scheduled'
    ) then
      return new;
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
  -- 0066: no other change of a team role's end or revocation, but its delegator's revoking a delegation of
  -- it, in their own context.
  if old.role in ('team_leader', 'assistant_leader')
     and old.scope_type = 'team'
     and (new.ends_at is distinct from old.ends_at
          or new.revoked_at is distinct from old.revoked_at
          or new.revoked_by is distinct from old.revoked_by)
     and not coalesce(
       old.delegated_from is not null
       and old.granted_by = public.ctx_person()
       and public.ctx_purpose() is null
       and new.revoked_at is not null
       and new.ends_at is not distinct from old.ends_at,
       false
     ) then
    raise exception 'A team role changes only with its function in the team'
      using errcode = '23514', constraint = 'role_assignment_team';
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

-- 0069 (survey_guard). A draft survey of an archived season is removed under the rule alone (0069 asked the
-- setting and the owner).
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
    -- The check of an archived season, which the delete returned before (0069); a statement
    -- `retention_runs` lets through passes it (0071).
    select s.state into season_state from public.season s where s.id = old.season_id;
    if season_state = 'archived' and not bypass then
      if not public.retention_runs() then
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

-- 0060. The job reads and removes the packs past their day under the rule.
alter policy money_export_pack_expired_read on money_export_pack
  using (retention_runs() and expires_at <= now());
alter policy money_export_pack_expired_remove on money_export_pack
  using (retention_runs() and expires_at <= now());

-- 0070. The triggers of the owner's statements under `retention` ask the rule.
drop trigger task_assignee_guard on task_assignee;
drop trigger task_assignee_guard_retention on task_assignee;
create trigger task_assignee_guard
  before insert or delete on task_assignee
  for each row when (not public.retention_runs())
  execute function task_assignee_guard();
create trigger task_assignee_guard_retention
  before insert or delete on task_assignee
  for each row when (public.retention_runs())
  execute function task_assignee_guard('retention');
alter table task_assignee enable always trigger task_assignee_guard;
alter table task_assignee enable always trigger task_assignee_guard_retention;

drop trigger task_check_item_guard on task_check_item;
drop trigger task_check_item_guard_retention on task_check_item;
create trigger task_check_item_guard
  before insert or update or delete on task_check_item
  for each row when (not public.retention_runs())
  execute function task_check_item_guard();
create trigger task_check_item_guard_retention
  before insert or update or delete on task_check_item
  for each row when (public.retention_runs())
  execute function task_check_item_guard('retention');
alter table task_check_item enable always trigger task_check_item_guard;
alter table task_check_item enable always trigger task_check_item_guard_retention;

drop trigger team_guard on team;
drop trigger team_guard_retention on team;
create trigger team_guard
  before insert or update or delete on team
  for each row when (not public.retention_runs())
  execute function team_guard();
create trigger team_guard_retention
  before insert or update or delete on team
  for each row when (public.retention_runs())
  execute function team_guard('retention');
alter table team enable always trigger team_guard;
alter table team enable always trigger team_guard_retention;

-- 0055, 0070. The four removals the job alone passes.
drop trigger survey_response_guard_remove on survey_response;
create trigger survey_response_guard_remove
  before delete on survey_response
  for each row when (not public.retention_runs())
  execute function survey_response_guard();
alter table survey_response enable always trigger survey_response_guard_remove;

drop trigger testimonial_guard_remove on testimonial;
create trigger testimonial_guard_remove
  before delete on testimonial
  for each row when (not public.retention_runs())
  execute function testimonial_guard();
alter table testimonial enable always trigger testimonial_guard_remove;

drop trigger contact_reply_guard_remove on contact_reply;
create trigger contact_reply_guard_remove
  before delete on contact_reply
  for each row when (not public.retention_runs())
  execute function contact_reply_guard();
alter table contact_reply enable always trigger contact_reply_guard_remove;

drop trigger location_proposal_guard_remove on location_proposal;
create trigger location_proposal_guard_remove
  before delete on location_proposal
  for each row when (not public.retention_runs())
  execute function location_proposal_guard();
alter table location_proposal enable always trigger location_proposal_guard_remove;

-- Nothing names the test of 0070 any more.
drop function retention_owner_runs(regclass);

-- ---------------------------------------------------------------------------------------------------------
-- P2-09.2. Whose age `testimonial_minor` tells.
-- ---------------------------------------------------------------------------------------------------------

-- The reach of `testimonial_in_reach`, asked by the owner's policy below. A policy's function is run by
-- whoever reads, also through a view of the owner's: the public site (`web_ro`) reads `testimonial_public`,
-- which this policy is evaluated for, and `web_ro` may run neither `testimonial_in_reach` (0040 grants it to
-- `app_rw`) nor the context's functions it calls. The policy first named `testimonial_in_reach` itself, and
-- every read of the view as `web_ro` was refused (42501). This one reads the context and nothing else, as
-- the owner, and every service may ask it, as `lifecycle_reads` (0055). Outside a context made for
-- `testimonials.moderate` it answers false; the view keeps to the published rows by its own condition.
create function testimonial_owner_reach(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select coalesce(public.testimonial_in_reach(testimonial_owner_reach.season), false) $$;

revoke execute on function testimonial_owner_reach(uuid) from public;
grant execute on function testimonial_owner_reach(uuid) to app_rw, worker_rw, web_ro;

-- The owner reads the testimonials of the moderation's reach, for the question below.
create policy testimonial_owner_reach on testimonial
  for select to migrator
  using (testimonial_owner_reach(season_id));

-- 0070. It answers for the context's own person, and for an author with a testimonial of that season in the
-- moderation's reach (0070 asked the season's reach alone); null to any other question.
create or replace function testimonial_minor(author uuid, season uuid, day date) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when not (coalesce(testimonial_minor.author = public.ctx_person(), false)
              or exists (
                   select from public.testimonial t
                    where t.author_id = testimonial_minor.author
                      and t.season_id is not distinct from testimonial_minor.season
                      and public.testimonial_in_reach(t.season_id)
                 )) then null
    else coalesce((
      select case
        when p.birth_date is not null then extract(year from age(testimonial_minor.day, p.birth_date)) < 18
        else coalesce((
          select a.minor from public.application a
           where a.person_id = p.id and a.season_id = testimonial_minor.season
        ), false)
      end
        from public.person p
       where p.id = testimonial_minor.author
    ), false)
  end
$$;
