-- The hardening review H4 (docs/hardening.md, "Hardening review H4"): the consents of the testimonials of
-- 0040, the ticks and the done tasks of 0045, and the exemptions the guards since 0055 give the system
-- context `retention`; findings P2-09.1, P2-09.2, P2-09.3, P3-05.1 and P3-05.3.
--
-- What was at fault, and what changes:
--
-- - P2-09.1: `testimonial_guard` (0040) ran its checks of a consent (a guardian's needs
--   `applications.record_consent`; an author gives their own, online) and rewrote its recorder only when
--   `consent_recorded_at` changed. `app_rw` may write `consent_given_by` and `consent_means` on their own: an
--   update that turned an author's own consent into a guardian's, with the time left as it was, passed with
--   no check and kept the recorder of the consent before. A change of any of the consent's four columns
--   (giver, means, moment, recorder) is now a consent recorded, and meets the checks; a consent removed names
--   no recorder.
-- - P2-09.3: the moment of a consent was the statement's: an edit of the name or the words that came with any
--   other `consent_recorded_at`, a time years back included, kept the consent with that time. The guard now
--   writes the moment itself (`clock_timestamp()`, as the app's functions did), in every context; a write
--   outside every context (the seed's, a superuser's) keeps what it was given, as before.
-- - P2-09.2: a participant's own send and portrait wrote a consent `self`, `online`, and a testimonial with a
--   consent and English words could be published, whatever the author's age. The testimonial of an author
--   under 18, by the birth date of their record on the day of the consent (else by their application's mark
--   of the season, as `chat_minor` of 0047 reads it), now takes a guardian's consent: another consent is
--   refused when it is recorded (`testimonial_minor_consent`), and the publication of such a testimonial
--   without a guardian's consent recorded by staff is refused (`testimonial_publishable`, the refusal of a
--   testimonial without a consent). A guardian's consent is recorded only under
--   `applications.record_consent` (0040, 0062), so the author's own send never stands for it.
--   `testimonial_minor` is new: it answers for the context's own person and for a testimonial of the
--   moderation's reach, and nothing (null) otherwise, which the guard reads as a minor.
-- - P3-05.1: `task_check_item_guard` (0064) wrote who ticked an item and when only as it went from not done to
--   done, and `task_guard` (0045) wrote when a task was done only as it went to done. While they stayed done,
--   an update of `done_by` and `done_at` (both granted to `app_rw`) passed: an assignee in their own context
--   named another member as the one who ticked, and moved the times back. Once set, they are now kept until
--   the item or the task is no longer done (`task_check_item_ticked`, `task_done_moment`), for every role;
--   the erasure's clearing of who ticked an item is as 0064 and 0065 left it.
-- - P3-05.3: guards that let the system context `retention` through asked only the setting
--   `platform.system`, which `app_rw` may write by hand: a context made for `tasks.manage` set it and removed
--   an assignee of an archived season's task. `retention_owner_runs` is new: the setting reads `retention`
--   and the statement is run by the owner of the table, that is by one of the owner's functions (the
--   erasure's, the season's deletion, the daily run), as 0065 did for `person_experience_guard`. It is not a
--   definer function, so that it reads the user who runs the statement. Each guard below now asks it:
--   - `task_assignee_guard`, `task_check_item_guard` (0064) and `team_guard` (0066) are definer functions,
--     inside which the user is always their owner: their triggers ask it in their WHEN, one trigger for the
--     owner's statements, which hands the function the argument `retention`, and one for every other;
--   - the triggers `survey_response_guard_remove`, `testimonial_guard_remove`, `contact_reply_guard_remove`
--     and `location_proposal_guard_remove` (0055) ask it in their WHEN, in place of the setting alone;
--   - `sync_write_guard` (0054), which runs as the user of the statement, asks it in its body.
--   Left as they were: `data_export_guard`, `erasure_guard` (0055), `season_export_guard` and
--   `season_erasure_guard` (0057), whose rows no role but the owner may remove or change (the grants of
--   `app_rw` are select and insert, the policies that open a removal or a change are the owner's); the
--   `money_export_pack` guard and policies (0060), under which the job removes the packs past their day as
--   `worker_rw` itself (packages/season/src/finance/packs.ts), and which `app_rw` may not remove;
--   `role_assignment_guard` (0065, 0066), `person_experience_guard` (0065) and `survey_guard` (0069), which
--   ask the owner already; `team_roles_sync` (0064, 0065), no guard but the sync of the team roles, reached
--   only from definer triggers; `lifecycle_reads` and `lifecycle_removes` (0055), which open only policies
--   of the owner and the owner's functions.
--
-- Each function below is the one of its last migration (0040, 0045, 0054, 0064 or 0066), every clause kept,
-- with the change named above.

-- ---------------------------------------------------------------------------------------------------------
-- P3-05.3. The owner's statement under `retention`.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the statement running now is the owner's under `retention`: the setting reads `retention` and the
-- user is the owner of `tbl`. Not a definer function, and not inlined (it sets its path), so that
-- `current_user` is the user of the statement, or of the owner's function that runs it.
create function retention_owner_runs(tbl regclass) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_system() = 'retention', false)
     and current_user = (
       select pg_catalog.pg_get_userbyid(c.relowner) from pg_catalog.pg_class c where c.oid = tbl
     )
$$;

revoke execute on function retention_owner_runs(regclass) from public;
grant execute on function retention_owner_runs(regclass) to app_rw, worker_rw;

-- 0064. The exemption of a removal under `retention` is now the trigger's argument, which only the trigger of
-- the owner's statements gives.
create or replace function task_assignee_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if tg_op = 'DELETE' and tg_argv[0] is not distinct from 'retention' then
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

drop trigger task_assignee_guard on task_assignee;
create trigger task_assignee_guard
  before insert or delete on task_assignee
  for each row when (not public.retention_owner_runs('public.task_assignee'))
  execute function task_assignee_guard();
create trigger task_assignee_guard_retention
  before insert or delete on task_assignee
  for each row when (public.retention_owner_runs('public.task_assignee'))
  execute function task_assignee_guard('retention');
alter table task_assignee enable always trigger task_assignee_guard;
alter table task_assignee enable always trigger task_assignee_guard_retention;

-- 0064. The exemption of the clearing of who ticked an item is the trigger's argument (P3-05.3); who ticked
-- an item and when stay as they were while it is done (P3-05.1).
create or replace function task_check_item_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  team uuid := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
begin
  if tg_op = 'UPDATE' and tg_argv[0] is not distinct from 'retention'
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
    -- 0070: set once, until the item is no longer done.
    if old.done and new.done
       and (new.done_by is distinct from old.done_by or new.done_at is distinct from old.done_at) then
      raise exception 'Who ticked an item and when stay as they were while it is done'
        using errcode = '23514', constraint = 'task_check_item_ticked';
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

drop trigger task_check_item_guard on task_check_item;
create trigger task_check_item_guard
  before insert or update or delete on task_check_item
  for each row when (not public.retention_owner_runs('public.task_check_item'))
  execute function task_check_item_guard();
create trigger task_check_item_guard_retention
  before insert or update or delete on task_check_item
  for each row when (public.retention_owner_runs('public.task_check_item'))
  execute function task_check_item_guard('retention');
alter table task_check_item enable always trigger task_check_item_guard;
alter table task_check_item enable always trigger task_check_item_guard_retention;

-- 0066. The exemption of a removal under `retention` is the trigger's argument.
create or replace function team_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' and tg_argv[0] is not distinct from 'retention' then
    return old;
  end if;
  if exists (
    select from public.season s
     where s.id in (
             case when tg_op in ('INSERT', 'UPDATE') then new.season_id end,
             case when tg_op in ('UPDATE', 'DELETE') then old.season_id end
           )
       and s.state = 'archived'
  ) then
    raise exception 'The teams of an archived season do not change'
      using errcode = '23514', constraint = 'team_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

drop trigger team_guard on team;
create trigger team_guard
  before insert or update or delete on team
  for each row when (not public.retention_owner_runs('public.team'))
  execute function team_guard();
create trigger team_guard_retention
  before insert or update or delete on team
  for each row when (public.retention_owner_runs('public.team'))
  execute function team_guard('retention');
alter table team enable always trigger team_guard;
alter table team enable always trigger team_guard_retention;

-- 0055. The four removals the job alone passes: the owner's statement under `retention`.
drop trigger survey_response_guard_remove on survey_response;
create trigger survey_response_guard_remove
  before delete on survey_response
  for each row when (not public.retention_owner_runs('public.survey_response'))
  execute function survey_response_guard();
alter table survey_response enable always trigger survey_response_guard_remove;

drop trigger testimonial_guard_remove on testimonial;
create trigger testimonial_guard_remove
  before delete on testimonial
  for each row when (not public.retention_owner_runs('public.testimonial'))
  execute function testimonial_guard();
alter table testimonial enable always trigger testimonial_guard_remove;

drop trigger contact_reply_guard_remove on contact_reply;
create trigger contact_reply_guard_remove
  before delete on contact_reply
  for each row when (not public.retention_owner_runs('public.contact_reply'))
  execute function contact_reply_guard();
alter table contact_reply enable always trigger contact_reply_guard_remove;

drop trigger location_proposal_guard_remove on location_proposal;
create trigger location_proposal_guard_remove
  before delete on location_proposal
  for each row when (not public.retention_owner_runs('public.location_proposal'))
  execute function location_proposal_guard();
alter table location_proposal enable always trigger location_proposal_guard_remove;

-- 0054. A remembered key is removed outside every context, or by the owner's statement under `retention`.
create or replace function sync_write_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A remembered key is not changed'
      using errcode = '23514', constraint = 'sync_write_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_live() and not public.retention_owner_runs(tg_relid) then
      raise exception 'A remembered key is not removed'
        using errcode = '23514', constraint = 'sync_write_guard';
    end if;
    return old;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P3-05.1. When a task was done is set once, until it is no longer done (0045).
-- ---------------------------------------------------------------------------------------------------------

create or replace function task_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.task_season_archived(case when tg_op = 'DELETE' then old.season_id else new.season_id end) then
    raise exception 'The tasks of an archived season do not change'
      using errcode = '23514', constraint = 'task_archived';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.team_id is distinct from old.team_id
       or new.season_id is distinct from old.season_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'A task stays the task of its team, made by whoever made it'
        using errcode = '23514', constraint = 'task_guard';
    end if;
    -- An assignee in their own context moves the state, and nothing else (choice 4).
    if public.ctx_live() and public.ctx_purpose() is distinct from 'tasks.manage'
       and (new.title is distinct from old.title
            or new.description is distinct from old.description
            or new.due_on is distinct from old.due_on
            or new.attachment_id is distinct from old.attachment_id
            or new.attachment_name is distinct from old.attachment_name) then
      raise exception 'An assignee changes the state of a task and nothing else'
        using errcode = '23514', constraint = 'task_assignee_only';
    end if;
    -- 0070: set once, until the task is no longer done.
    if old.state = 'done' and new.state = 'done' and new.done_at is distinct from old.done_at then
      raise exception 'The moment a task was done stays as it was while it is done'
        using errcode = '23514', constraint = 'task_done_moment';
    end if;
    new.updated_at := now();
  end if;
  -- The moment a task is done is the database's.
  if new.state = 'done' then
    if tg_op = 'INSERT' or old.state is distinct from 'done' then
      new.done_at := coalesce(new.done_at, now());
      if public.ctx_live() then
        new.done_at := now();
      end if;
    end if;
  else
    new.done_at := null;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-09.1, P2-09.2, P2-09.3. The consent of a testimonial.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the author of a testimonial is under 18 on `day`: by the birth date of their record, else by the
-- mark of their application of the season (the season's first day), as `chat_minor` (0047) reads a person.
-- It answers for the context's own person and for a testimonial of the moderation's reach, and null to any
-- other question, so that it tells nobody else's age.
create function testimonial_minor(author uuid, season uuid, day date) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when not (coalesce(testimonial_minor.author = public.ctx_person(), false)
              or coalesce(public.testimonial_in_reach(testimonial_minor.season), false)) then null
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

revoke execute on function testimonial_minor(uuid, uuid, date) from public;
grant execute on function testimonial_minor(uuid, uuid, date) to app_rw;

-- 0040. A change of any column of the consent is a consent recorded, and its moment is the database's
-- (P2-09.1, P2-09.3); a minor's testimonial takes a guardian's consent, and is published only with one
-- recorded by staff (P2-09.2).
create or replace function testimonial_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  );
  author boolean := coalesce(public.ctx_purpose() = 'testimonials.submit', false);
  consented boolean;
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'A published testimonial is withdrawn before it is deleted'
        using errcode = '23514', constraint = 'testimonial_deleted';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    consented := new.consent_recorded_at is not null;
  else
    -- 0070: the giver, the means, the moment or the recorder changed (0040 asked the moment alone).
    consented := new.consent_recorded_at is not null
      and row(new.consent_given_by, new.consent_means, new.consent_recorded_at, new.consent_recorded_by)
          is distinct from row(old.consent_given_by, old.consent_means, old.consent_recorded_at,
                               old.consent_recorded_by);
    if old.status = 'withdrawn' and new.status <> 'withdrawn' then
      raise exception 'A withdrawn testimonial is not shown again'
        using errcode = '23514', constraint = 'testimonial_withdrawn';
    end if;
    if new.name is distinct from old.name
       or new.photo_asset_id is distinct from old.photo_asset_id
       or new.original_locale is distinct from old.original_locale
       or (new.quote ->> new.original_locale) is distinct from (old.quote ->> old.original_locale) then
      if old.status = 'published' and new.status = 'published' then
        raise exception 'What a consent covers does not change while the testimonial is shown'
          using errcode = '23514', constraint = 'testimonial_shown';
      end if;
      if not consented then
        new.consent_given_by := null;
        new.consent_means := null;
        new.consent_recorded_by := null;
        new.consent_recorded_at := null;
      end if;
    end if;
    -- 0070: a consent removed names no recorder.
    if new.consent_recorded_at is null then
      new.consent_recorded_by := null;
    end if;
    new.updated_at := now();
  end if;

  if not bypass then
    if consented then
      new.consent_recorded_by := public.ctx_person();
      -- 0070: the moment is the database's (0040 kept the statement's).
      new.consent_recorded_at := pg_catalog.clock_timestamp();
      if new.consent_given_by = 'guardian'
         and not public.testimonial_guardian_recorder() then
        raise exception 'A guardian''s consent is recorded under applications.record_consent'
          using errcode = '42501', constraint = 'testimonial_guardian_consent';
      end if;
      -- 0070: the author under 18 on the day of the consent takes a guardian's.
      if new.author_id is not null
         and new.consent_given_by is distinct from 'guardian'
         and public.testimonial_minor(new.author_id, new.season_id, new.consent_recorded_at::date)
             is not false then
        raise exception 'The testimonial of a person under 18 takes their guardian''s consent'
          using errcode = '23514', constraint = 'testimonial_minor_consent';
      end if;
    end if;
    if author then
      if tg_op = 'INSERT' then
        if new.status <> 'pending' or new.author_id is distinct from public.ctx_person() then
          raise exception 'An author sends a testimonial to wait for moderation'
            using errcode = '42501', constraint = 'testimonial_author';
        end if;
      elsif not ((old.status = 'pending' and new.status in ('pending', 'withdrawn'))
                 or (old.status = 'published' and new.status = 'withdrawn'))
            or new.season_id is distinct from old.season_id then
        raise exception 'An author changes what waits and withdraws what they sent'
          using errcode = '42501', constraint = 'testimonial_author';
      end if;
      if consented and (new.consent_given_by <> 'self' or new.consent_means <> 'online') then
        raise exception 'An author gives their own consent online'
          using errcode = '42501', constraint = 'testimonial_author';
      end if;
    end if;
    if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
      -- 0070: a minor's testimonial is shown with a guardian's consent that staff recorded, also one whose
      -- consent was recorded before this migration.
      if new.author_id is not null
         and new.consent_recorded_at is not null
         and (new.consent_given_by is distinct from 'guardian' or new.consent_recorded_by is null)
         and public.testimonial_minor(new.author_id, new.season_id, new.consent_recorded_at::date)
             is not false then
        raise exception 'The testimonial of a person under 18 is shown with their guardian''s consent'
          using errcode = '23514', constraint = 'testimonial_publishable';
      end if;
      new.published_at := now();
      new.published_by := public.ctx_person();
    end if;
  end if;

  if new.status <> 'published' then
    new.published_at := null;
  end if;
  if new.status = 'published' and new.season_id is not null
     and exists (select from public.season s where s.id = new.season_id and s.state = 'draft') then
    raise exception 'A testimonial of a season in draft is not shown'
      using errcode = '23514', constraint = 'testimonial_visible';
  end if;
  return new;
end
$$;
