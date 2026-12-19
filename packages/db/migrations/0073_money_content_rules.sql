-- The hardening review H5 (docs/hardening.md, "Hardening review H5"): the photographs of receipts (0051), the
-- daily rates (0052), the export packs (0060), the newsletter box and the saved views (0046), and the
-- worker's rights on the pages (0014, 0041); findings P3-02.2, P3-03.1, P3-03.2, P4-09.1, P1-S3.1, P1-S3.2,
-- P2-10.1 and P2-10.2.
--
-- What was at fault, and what changes:
--
-- - P3-02.2: `receipt_file_guard` (0051) asked only that the file was an image or a PDF its uploader gave. A
--   file the same person had already given to another record (a document a staff member added to an
--   application, say) could become a receipt's photograph, and every reader of the expense then read it.
--   The guard now refuses a file another row names, told as `deleteAsset` of packages/media and
--   `lifecycle_free_assets` (0055) tell it: the foreign key of the other row refuses the file's deletion
--   (`media_asset_named`, which tries the deletion and always undoes it).
-- - P3-03.1: a new rate re-rated only the expenses spent on its own day or later (`expense_rate_refresh`,
--   0052). An expense spent on a day with no rate of its own took an earlier day's and was marked
--   provisional; the rate of a later day did not reach it, so the stored mark stayed while `fx_convert`
--   already said the rate was final, until the expense was decided and the mark was kept for good. The
--   refresh now takes also the undecided expenses of earlier days whose stored rate is provisional; decided
--   expenses are left as they are.
-- - P3-03.2: `fx_rate_guard` (0052) gave the source `bnm` to any session that set the system value
--   `fx-rates`, `app_rw` with no person included. The bank's source now asks for that value and a session of
--   the worker, the owner or a superuser (`fx_rates_runs`, as `retention_runs` of 0071 asks for
--   `retention`); a person's rate stays entered, with its note; any other write is refused.
-- - P4-09.1: the packs of a season (`money_export_pack_read`) and their askers (`money_export_pack_askers`)
--   asked for `exports.money` alone, while asking a pack and the file export also ask to view the season's
--   money. A delegate given `exports.money` alone saw every pack of the season, with its receipts. They now
--   ask also that the context's person holds `money.view` plainly for the whole season (`money_view_season`,
--   read from the person's live assignments, as `event_portal_reader` of 0042 reads `portal.read`), or, for
--   a pack the person asked, for a team of it: their own pack holds what their own reach read.
-- - P1-S3.1: `submit_newsletter_request` (0046) knew a submission id only while its request waited in the
--   queue; the job removes each request it takes, so the same form token was then stored again, for another
--   address too. The ids seen now stay in `newsletter_submission_seen`, without the address, with their
--   moment; the job `newsletter-confirm` forgets the ones older than two days (a form token lives 24 hours,
--   apps/web/src/forms/token.ts) through `newsletter_submissions_forget`.
-- - P1-S3.2: `saved_view_read` and `saved_view_make` (0046) asked what the context was made for and not that
--   it holds the permission: a context made for `applications.read` that holds it nowhere read every shared
--   view and wrote views. They now ask both: the permission held for the organisation, or a season, a region
--   or a team the context holds it in.
-- - P2-10.1: `worker_rw` could mark any draft published, under any context and naming anyone as the
--   publisher (0041 grants the columns, the page tables have no row security). `page_revision_guard` now
--   lets a session of `worker_rw` change a revision only under `page-schedule`, from a draft to published,
--   at the transaction's moment, when a schedule of `page_schedule` names that draft at its version, its
--   moment has come, and the publisher is the person who made it. The job took a schedule by deleting it
--   before it marked the draft, so the guard had no row to read; a first version of this file kept what was
--   deleted in a table of its own, which named the person with no foreign key, kept a row when a schedule was
--   dropped and was missed by a person's erasure. That table is not made: the job now takes a due schedule
--   by locking its row (`for update skip locked`, so two runs never take one schedule; the policy
--   `page_schedule_job_lock` lets the worker lock and change nothing, as `newsletter_request_lock` of 0046
--   does), marks the draft while the row is there, and deletes the row at the end of the same transaction,
--   published or dropped (packages/content/src/schedule.ts). The app's own publishing is not touched.
-- - P2-10.2: the worker's select on `page_revision_media` (0041), which no job reads, is revoked.
--
-- Each function and policy below is the one of its last migration, every clause kept, with only the change
-- named above.

-- ---------------------------------------------------------------------------------------------------------
-- P3-02.2. A receipt's photograph is a file no other row names.
-- ---------------------------------------------------------------------------------------------------------

-- Whether another row names `asset`: its deletion is tried and always undone; a row that names it refuses the
-- deletion by its foreign key (each key to `media_asset` is plain, none cascades or sets null). The keys are
-- checked past row security, so a row the caller cannot read counts too.
create function media_asset_named(asset uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  begin
    delete from public.media_asset m where m.id = asset;
    raise exception 'The deletion is only tried' using errcode = 'MATRY';
  exception
    when foreign_key_violation then
      return true;
    when sqlstate 'MATRY' then
      return false;
  end;
end
$$;

revoke execute on function media_asset_named(uuid) from public;

-- 0051, with the file asked to be named by no other row, whoever inserts.
create or replace function receipt_file_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  held integer;
begin
  if tg_op = 'UPDATE' then
    if old.expense_id is not null or new.id is distinct from old.id
       or new.season_id is distinct from old.season_id or new.team_id is distinct from old.team_id
       or new.asset_id is distinct from old.asset_id or new.added_by is distinct from old.added_by
       or new.created_at is distinct from old.created_at then
      raise exception 'A photograph of a receipt changes only by joining its expense'
        using errcode = '23514', constraint = 'receipt_join';
    end if;
    perform public.money_season_open(old.season_id);
  else
    new.season_id := public.receipt_place(new.season_id, new.team_id);
    if public.ctx_live() then
      if person is null then
        raise exception 'A photograph is added by a person'
          using errcode = '23514', constraint = 'expense_author';
      end if;
      new.added_by := person;
      new.created_at := now();
      if not exists (
        select from public.media_asset a
         where a.id = new.asset_id and a.uploaded_by = person and a.kind in ('image', 'pdf')
      ) then
        raise exception 'A photograph is an image or a PDF the person uploaded'
          using errcode = '23514', constraint = 'receipt_file_asset';
      end if;
    end if;
    if public.media_asset_named(new.asset_id) then
      raise exception 'A photograph is a file no other record names'
        using errcode = '23514', constraint = 'receipt_file_asset';
    end if;
  end if;
  if new.expense_id is not null then
    perform public.receipt_join_check(new.expense_id, new.season_id, new.team_id, person);
    select count(*) into held from public.receipt_file f where f.expense_id = new.expense_id;
    if held >= 6 then
      raise exception 'An expense has six photographs at most'
        using errcode = '23514', constraint = 'receipt_file_count';
    end if;
    if public.ctx_live() or new.joined_at is null then
      new.joined_at := now();
    end if;
  elsif tg_op = 'INSERT' then
    new.joined_at := null;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P3-03.2. The bank's source asks for the job's session.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the rates job is what runs: the system value `fx-rates` in a session of the worker, the owner or a
-- superuser. As `retention_runs` (0071) asks it for `retention`.
create function fx_rates_runs() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.ctx_system() = 'fx-rates', false)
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

revoke execute on function fx_rates_runs() from public;

-- 0052, with the bank's source given only when `fx_rates_runs()` says so.
create or replace function fx_rate_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  replaced record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'A rate is kept as it was written'
      using errcode = '23514', constraint = 'fx_rate_guard';
  end if;
  if public.fx_rates_runs() then
    new.source := 'bnm';
    new.note := null;
    new.replaces := null;
    new.created_at := now();
  elsif public.ctx_person() is not null and public.fx_rate_writer() then
    new.source := 'entered';
    new.created_at := now();
  elsif not exists (
          select from pg_catalog.pg_roles
           where rolname = session_user and (rolsuper or rolbypassrls)
        ) then
    raise exception 'A rate is entered under expenses.review' using errcode = '42501';
  end if;
  if new.rate_on > current_date + 1 then
    raise exception 'A rate is not kept for a day after tomorrow'
      using errcode = '23514', constraint = 'fx_rate_date';
  end if;
  if new.replaces is not null then
    select r.rate_on, r.currency into replaced
      from public.fx_rate r where r.id = new.replaces for update;
    if not found or replaced.rate_on <> new.rate_on or replaced.currency <> new.currency
       or exists (select from public.fx_rate n where n.replaces = new.replaces) then
      raise exception 'A correction replaces the current rate of its day and currency'
        using errcode = '23514', constraint = 'fx_rate_replaces';
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P3-03.1. A new rate reaches the provisional expenses of earlier days.
-- ---------------------------------------------------------------------------------------------------------

-- 0052, with the expenses spent before `from_day` taken too while their stored rate is provisional.
create or replace function expense_rate_refresh(of_season uuid, of_currency text, from_day date)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target record;
  looked integer := 0;
begin
  for target in
    select x.expense_id, x.number
      from public.expense e
      join lateral (
        select r.expense_id, r.number, r.currency, r.spent_on
          from public.expense_revision r
         where r.expense_id = e.id
         order by r.number desc
         limit 1
      ) x on true
      left join public.expense_rate k on k.expense_id = x.expense_id and k.number = x.number
     where e.state in ('draft', 'submitted', 'queried')
       and (of_season is null or e.season_id = of_season)
       and (of_currency is null or x.currency = of_currency or k.base_currency = of_currency
            or k.base_currency is null)
       and (from_day is null or x.spent_on >= from_day or coalesce(k.provisional, false))
  loop
    perform public.expense_rate_write(target.expense_id, target.number);
    looked := looked + 1;
  end loop;
  return looked;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P4-09.1. The packs of a season ask to view the season's money too.
-- ---------------------------------------------------------------------------------------------------------

-- Whether the context's person holds `money.view` plainly, by a live assignment of a whole role or a
-- delegation of that one permission: for the organisation, for `season`, or for a team of it whose role
-- reaches the whole season; with `whole` false, a team of the season reached alone is enough.
create function money_view_season(season uuid, whole boolean) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.role_assignment a
      join public.role_permission rp on rp.role = a.role and rp.permission = 'money.view'
     where a.person_id = public.ctx_person()
       and (a.permission is null or a.permission = rp.permission)
       and rp.conditions = '{}'
       and public.event_assignment_live(a)
       and (
         rp.reach = 'org'
         or a.scope_type = 'org'
         or (a.scope_type = 'season' and a.season_id = money_view_season.season)
         or (a.scope_type = 'team'
             and public.team_season(a.team_id) = money_view_season.season
             and (rp.reach = 'season' or not coalesce(money_view_season.whole, true)))
       )
  )
$$;

revoke execute on function money_view_season(uuid, boolean) from public;
grant execute on function money_view_season(uuid, boolean) to app_rw;

-- 0060, with the season's money viewed beside `exports.money`.
alter policy money_export_pack_read on money_export_pack
  using (
    money_in_reach('exports.money', season_id, null)
    and money_view_season(season_id, asked_by is distinct from ctx_person())
  );

-- 0060, with the same two halves for each pack whose asker it names.
create or replace function money_export_pack_askers(season uuid)
returns table (person_id uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.money_export_pack k
    join public.person p on p.id = k.asked_by
   where k.season_id = money_export_pack_askers.season
     and public.money_in_reach('exports.money', k.season_id, null)
     and public.money_view_season(k.season_id, k.asked_by is distinct from public.ctx_person())
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P1-S3.1. The submission ids of the newsletter box stay known for two days. Class C2: an id of a form's
-- drawing and its moment, no address; forced row security, and no role reads it but through the functions.
-- ---------------------------------------------------------------------------------------------------------

create table newsletter_submission_seen (
  submission_id uuid primary key,
  seen_at timestamptz not null default now()
);

create index newsletter_submission_seen_at on newsletter_submission_seen (seen_at);

alter table newsletter_submission_seen enable row level security;
alter table newsletter_submission_seen force row level security;

-- The owner writes, reads and removes for the two functions below.
create policy newsletter_submission_seen_owner on newsletter_submission_seen
  for all to migrator
  using (true)
  with check (true);

-- The ids known now: those of the requests waiting, and those the job took into a subscription in the last two
-- days.
insert into newsletter_submission_seen (submission_id, seen_at)
select r.submission_id, r.created_at from newsletter_request r
on conflict (submission_id) do nothing;
insert into newsletter_submission_seen (submission_id, seen_at)
select s.submission_id, s.requested_at from newsletter_subscription s
 where s.submission_id is not null and s.requested_at > now() - interval '2 days'
on conflict (submission_id) do nothing;

-- 0046, with the id kept apart from the request, so that it stays known once the job has taken the request.
create or replace function submit_newsletter_request(
  submission uuid, email text, locale text, consent_version text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  broken text;
begin
  if submission is null then
    raise exception 'The argument submission is missing' using errcode = '22023';
  end if;
  if email is null or char_length(email) > 254 or not public.is_mail_address(email) then
    raise exception 'The argument email is out of form' using errcode = '22023';
  end if;
  if locale is null or locale not in ('en', 'ro', 'es') then
    raise exception 'The argument locale is not one the function takes' using errcode = '22023';
  end if;
  if consent_version is null or consent_version !~ '^[0-9]{1,4}$' then
    raise exception 'The argument consent_version is out of form' using errcode = '22023';
  end if;
  insert into public.newsletter_submission_seen (submission_id) values (submission)
  on conflict (submission_id) do nothing;
  if not found then
    return 'duplicate';
  end if;
  begin
    insert into public.newsletter_request (id, submission_id, email, locale, consent_version)
    values (pg_catalog.gen_random_uuid(), submission, email, locale, consent_version);
  exception when unique_violation then
    get stacked diagnostics broken = constraint_name;
    if broken = 'newsletter_request_submission_id_key' then
      return 'duplicate';
    end if;
    raise;
  end;
  return 'stored';
end
$$;

-- The job `newsletter-confirm` forgets the ids seen more than two days ago; returns how many.
create function newsletter_submissions_forget() returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  removed integer;
begin
  if public.ctx_system() is distinct from 'newsletter-confirm' then
    raise exception 'The seen submissions are forgotten by the job newsletter-confirm'
      using errcode = '42501';
  end if;
  delete from public.newsletter_submission_seen s where s.seen_at < now() - interval '2 days';
  get diagnostics removed = row_count;
  return removed;
end
$$;

revoke execute on function newsletter_submissions_forget() from public;
grant execute on function newsletter_submissions_forget() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- P1-S3.2. A saved view is read and made in a context that holds the screen's permission.
-- ---------------------------------------------------------------------------------------------------------

-- 0046, with the permission held for the organisation or a place, beside the context made for it.
alter policy saved_view_read on saved_view
  using (screen = 'applications' and ctx_for('applications.read')
         and (ctx_has('applications.read') or cardinality(ctx_seasons()) > 0
              or cardinality(ctx_regions()) > 0 or cardinality(ctx_teams()) > 0)
         and (owner_id = ctx_person() or shared));
alter policy saved_view_make on saved_view
  with check (screen = 'applications' and ctx_for('applications.read')
              and (ctx_has('applications.read') or cardinality(ctx_seasons()) > 0
                   or cardinality(ctx_regions()) > 0 or cardinality(ctx_teams()) > 0)
              and owner_id = ctx_person());

-- ---------------------------------------------------------------------------------------------------------
-- P2-10.1. The worker publishes a draft only while a due schedule of it, made by the publisher, is there.
-- ---------------------------------------------------------------------------------------------------------

-- The job locks the due schedule it takes (`for update skip locked`, so that two runs never take one), and
-- PostgreSQL locks a row only for a role that may update a column of it and that an update policy lets
-- reach it. As `newsletter_request_lock` (0046): the grant names one column and the policy's check refuses
-- every change: a lock, never a write. The job deletes the row it took through `page_schedule_job_remove`
-- (0041) at the end of the same transaction.
grant update (created_at) on page_schedule to worker_rw;
create policy page_schedule_job_lock on page_schedule
  for update to worker_rw
  using (ctx_system() = 'page-schedule')
  with check (false);

-- 0014, with a write of `worker_rw` held to the scheduling job's marking of a draft whose schedule is due.
create or replace function page_revision_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'page_revision holds published revisions: it is never emptied'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if old.status = 'published' then
    raise exception 'a published revision is never changed or removed: a later edit is a new revision'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.id is distinct from old.id
    or new.page_id is distinct from old.page_id
    or new.number is distinct from old.number
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
  then
    raise exception 'the id, page, number and author of a revision never change'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'every write of a draft raises its version by one'
      using errcode = '23514', constraint = 'page_revision_guard';
  end if;
  if current_user = 'worker_rw' then
    if public.ctx_system() is distinct from 'page-schedule'
       or old.status <> 'draft' or new.status <> 'published'
       or new.published_at is distinct from now() or new.updated_at is distinct from now() then
      raise exception 'the worker publishes a draft only when its schedule is due, as the person who made it'
        using errcode = '23514', constraint = 'page_revision_schedule';
    end if;
    -- The schedule is read as `worker_rw`, through `page_schedule_job_read` (0041) under `page-schedule`.
    if not exists (
      select from public.page_schedule s
       where s.revision_id = old.id
         and s.version = old.version
         and s.scheduled_by = new.published_by
         and s.publish_at <= now()
    ) then
      raise exception 'the worker publishes a draft only when its schedule is due, as the person who made it'
        using errcode = '23514', constraint = 'page_revision_schedule';
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-10.2. The worker reads no picture list of a revision.
-- ---------------------------------------------------------------------------------------------------------

revoke select on page_revision_media from worker_rw;
