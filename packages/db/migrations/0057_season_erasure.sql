-- docs/slices/P4-06.md: the gaps the builders named (ADM-04, the deletion of one season's personal data;
-- SUR-02, the reminders; the retention of P3-02's captures and P3-06's keys).
--
-- What the database holds here, whoever wrote the statements: the personal data of one season is exported
-- and deleted under `seasons.delete_data` for the organisation, once 24 months have passed since the season
-- ended, an export first; the deletion is carried out by the system context `retention` alone and touches no
-- other season. The retention job also removes the keys of offline writes and the receipt captures never
-- joined to an expense, past their time. The system context `reminders` reminds the people of an open survey
-- who have not sent, as staff do with their press.

-- ---------------------------------------------------------------------------------------------------------
-- When a season's deletion opens: 24 months after its last day (ADM-04, 04 §4.7, D-20). None for a season
-- without a last day. One place for the page, the export and the decision.
-- ---------------------------------------------------------------------------------------------------------

create function season_erase_opens(season uuid) returns date
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select (s.ends_on + interval '24 months')::date from public.season s where s.id = season_erase_opens.season
$$;

revoke execute on function season_erase_opens(uuid) from public;
grant execute on function season_erase_opens(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The export of one season's personal data (the slice's choices 4 and 5). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table season_export (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  made_by uuid not null default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- The ZIP: 22 bytes is an empty one; 50 MB is the most a file of this table holds.
  file bytea not null check (octet_length(file) between 22 and 52428800),
  entries integer not null check (entries between 1 and 100000)
);

create index season_export_season on season_export (season_id, created_at desc);
create index season_export_expires on season_export (expires_at);

alter table season_export enable row level security;
alter table season_export force row level security;

-- Who made it and until when are the database's; it is made once the season's deletion is open and before
-- it is done; nothing of it changes; the retention job alone removes one.
create function season_export_guard() returns trigger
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
    if public.ctx_system() is distinct from 'retention' then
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

-- ---------------------------------------------------------------------------------------------------------
-- The deletion of one season's personal data (the slice's choices 2 to 4). Class C2: who decided, when, and
-- how many rows went, by table.
-- ---------------------------------------------------------------------------------------------------------

create table season_erasure (
  id uuid primary key default gen_random_uuid(),
  -- A season's personal data is deleted once.
  season_id uuid not null unique references season (id),
  decided_by uuid not null default ctx_person() references person (id),
  decided_at timestamptz not null default now(),
  -- When the export it followed was made: the database's, from the season's newest export still kept.
  exported_at timestamptz not null default now(),
  state text not null default 'scheduled' check (state in ('scheduled', 'done')),
  done_at timestamptz,
  removed jsonb not null default '{}' check (
    jsonb_typeof(removed) = 'object' and octet_length(removed::text) <= 4000
  ),
  constraint season_erasure_done check ((state = 'done') = (done_at is not null))
);

create index season_erasure_listed on season_erasure (decided_at desc, id);

alter table season_erasure enable row level security;
alter table season_erasure force row level security;

create trigger season_export_guard
  before insert or update or delete on season_export
  for each row execute function season_export_guard();
create trigger season_export_guard_truncate
  before truncate on season_export
  for each statement execute function season_export_guard();
alter table season_export enable always trigger season_export_guard;
alter table season_export enable always trigger season_export_guard_truncate;

-- Decided in a context of its decider, once the deletion is open and an export of the season is kept;
-- carried out by the retention job alone, once; never removed.
create function season_erasure_guard() returns trigger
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
  if public.ctx_system() is distinct from 'retention'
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

create trigger season_erasure_guard
  before insert or update or delete on season_erasure
  for each row execute function season_erasure_guard();
create trigger season_erasure_guard_truncate
  before truncate on season_erasure
  for each statement execute function season_erasure_guard();
alter table season_erasure enable always trigger season_erasure_guard;
alter table season_erasure enable always trigger season_erasure_guard_truncate;

-- Staff, in a context made for `seasons.delete_data` held for the organisation: make and read a season's
-- export, decide and read a season's deletion.
create policy season_export_read on season_export
  for select to app_rw
  using (lifecycle_deletes());
create policy season_export_make on season_export
  for insert to app_rw
  with check (lifecycle_deletes() and made_by = ctx_person());

create policy season_erasure_read on season_erasure
  for select to app_rw
  using (lifecycle_deletes());
create policy season_erasure_decide on season_erasure
  for insert to app_rw
  with check (lifecycle_deletes() and decided_by = ctx_person());

grant select (id, season_id, made_by, created_at, expires_at, file, entries) on season_export to app_rw;
grant insert (season_id, file, entries) on season_export to app_rw;
grant select (id, season_id, decided_by, decided_at, exported_at, state, done_at, removed)
  on season_erasure to app_rw;
grant insert (season_id) on season_erasure to app_rw;

-- The owner's guards and functions read both in the lifecycle's contexts; the job removes an export past its
-- day and marks a deletion done.
create policy season_export_lifecycle_read on season_export
  for select to migrator
  using (lifecycle_reads());
create policy season_export_lifecycle_remove on season_export
  for delete to migrator
  using (lifecycle_removes());
create policy season_erasure_lifecycle_read on season_erasure
  for select to migrator
  using (lifecycle_reads());
create policy season_erasure_lifecycle_done on season_erasure
  for update to migrator
  using (lifecycle_removes())
  with check (lifecycle_removes());

-- ---------------------------------------------------------------------------------------------------------
-- What one season holds of people: one place for the counts, the export and the deletion (choice 2). Each
-- row is named by its table; a sealed value is named and never given, and a token's digest is left out, as
-- `lifecycle_rows` of 0055 does for one person. Not granted to anyone: the functions below ask the context.
-- ---------------------------------------------------------------------------------------------------------

create function season_rows(season uuid)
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
$$;

revoke execute on function season_rows(uuid) from public;

-- The files of the season's people: the documents of its applications and the photographs of its
-- testimonials. The private store keys each by its asset's id.
create function season_files(season uuid)
returns table (asset uuid, name text, content_type text, byte_size bigint)
language sql stable
set search_path = pg_catalog, public
as $$
  select m.id, coalesce(d.name, m.name), m.content_type, m.byte_size
    from public.document d
    join public.application a on a.id = d.application_id
    join public.media_asset m on m.id = d.asset_id
   where a.season_id = season_files.season
  union
  select m.id, m.name, m.content_type, m.byte_size
    from public.testimonial t
    join public.media_asset m on m.id = t.photo_asset_id
   where t.season_id = season_files.season
$$;

revoke execute on function season_files(uuid) from public;

-- How many rows of each table the season holds of people, and the group of each, to staff who delete for
-- the organisation.
create function season_holdings(season uuid)
returns table (entity text, holding text, rows integer)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.entity, public.lifecycle_group(r.entity), count(*)::integer
    from public.season_rows(season_holdings.season) r
   where public.lifecycle_deletes()
   group by r.entity
   order by r.entity
$$;

revoke execute on function season_holdings(uuid) from public;
grant execute on function season_holdings(uuid) to app_rw;

-- Every row and file of the season, and the names of the people its rows name, so that the file reads on
-- its own; to staff who delete for the organisation, once the deletion is open.
create function season_export_rows(season uuid)
returns table (entity text, item jsonb)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with allowed as (
    select public.lifecycle_deletes()
       and current_date >= coalesce(public.season_erase_opens(season_export_rows.season), 'infinity'::date)
       as yes
  ),
  named as (
    select a.person_id as id from public.application a where a.season_id = season_export_rows.season
    union
    select m.person_id from public.team_member m where m.season_id = season_export_rows.season
    union
    select p.person_id from public.participation p where p.season_id = season_export_rows.season
    union
    select s.person_id from public.survey_assignment s where s.season_id = season_export_rows.season
  )
  select r.entity, r.item
    from public.season_rows(season_export_rows.season) r
   where (select yes from allowed)
  union all
  select 'person', jsonb_build_object(
           'id', p.id, 'given_name', p.given_name, 'family_name', p.family_name,
           'birth_date', p.birth_date, 'country', p.country)
    from public.person p
   where p.id in (select id from named) and (select yes from allowed)
  union all
  select 'file', jsonb_build_object(
           'asset', f.asset, 'name', f.name, 'content_type', f.content_type, 'byte_size', f.byte_size)
    from public.season_files(season_export_rows.season) f
   where (select yes from allowed)
$$;

revoke execute on function season_export_rows(uuid) from public;
grant execute on function season_export_rows(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Carrying a season's deletion out, under `retention` alone (choice 2): the season's rows that name a person
-- go, and with an application everything that hangs on it; the deletion records what went by table, and is
-- an audit event of the job. Gives each deletion carried out with the keys of the files it freed.
-- ---------------------------------------------------------------------------------------------------------

create function season_erasure_carry_out()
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
    delete from public.testimonial t where t.season_id = due.season_id;
    delete from public.notification n where n.season_id = due.season_id;
    delete from public.notification_season_pref n where n.season_id = due.season_id;
    delete from public.season_region_contact s where s.season_id = due.season_id;
    delete from public.campaign_recipient r
     where r.campaign_id in (select c.id from public.campaign c where c.season_id = due.season_id);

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

revoke execute on function season_erasure_carry_out() from public;
grant execute on function season_erasure_carry_out() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Retention, two more rules (choice 6): the keys of offline writes 30 days after they were sent (P3-06,
-- choice 10), and the receipt captures never joined to an expense 30 days after they were made, with their
-- photographs (P3-02, choice 6). Their periods are fixed: the plan gives none to shorten from.
-- ---------------------------------------------------------------------------------------------------------

alter table retention_run drop constraint retention_run_rule_check;
alter table retention_run add constraint retention_run_rule_check check (
  rule in (
    'unsent_draft', 'sensitive_not_taken', 'sensitive_participant', 'export_file', 'erasure',
    'sync_write', 'unjoined_capture', 'season_erasure'
  )
);

-- The job reads and removes the keys of offline writes, and the captures and photographs no expense joined.
create policy sync_write_lifecycle_read on sync_write
  for select to migrator
  using (lifecycle_removes());
create policy sync_write_lifecycle_remove on sync_write
  for delete to migrator
  using (lifecycle_removes());
create policy receipt_extraction_lifecycle_remove on receipt_extraction
  for delete to migrator
  using (lifecycle_removes() and expense_id is null);
create policy receipt_file_lifecycle_remove on receipt_file
  for delete to migrator
  using (lifecycle_removes() and expense_id is null);

-- The daily run of 0055 with the two rules and the season exports past their day (counted with the person
-- exports under `export_file`). The rest is as it was.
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
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The automatic reminders of a survey (SUR-02; choice 7), under the system context `reminders` alone: an
-- open survey whose closing day has not passed is reminded seven days after it opened or was last reminded,
-- and once more when two days remain before its closing day, never within 20 hours of another reminder. The
-- function marks each survey and the assignments it reminds, audits it under the job's name, and gives the
-- people to email: those without a sent response who have a verified address. A survey with nobody left to
-- remind is not marked.
-- ---------------------------------------------------------------------------------------------------------

create policy survey_reminders_mark on survey
  for update to migrator
  using (ctx_system() = 'reminders')
  with check (ctx_system() = 'reminders');
create policy survey_assignment_reminders_mark on survey_assignment
  for update to migrator
  using (ctx_system() = 'reminders')
  with check (ctx_system() = 'reminders');

create function survey_reminders_due()
returns table (
  survey uuid,
  season uuid,
  title jsonb,
  closes_on date,
  season_name jsonb,
  season_slug text,
  given_name text,
  locale text,
  email text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Surveys are reminded automatically by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select v.id, v.season_id, v.title, v.closes_on, s.name, s.slug
      from public.survey v
      join public.season s on s.id = v.season_id
     where v.state = 'open'
       and v.closes_on is not null
       and s.state <> 'archived'
       and v.closes_on >= (now() at time zone s.time_zone)::date
       and coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '20 hours'
       and (
         coalesce(v.reminded_at, v.opened_at, v.updated_at) <= now() - interval '7 days'
         or (
           (now() at time zone s.time_zone)::date >= v.closes_on - 2
           and coalesce(v.reminded_at, v.opened_at, v.updated_at)
               < ((v.closes_on - 2)::timestamp at time zone s.time_zone)
         )
       )
       and exists (
         select from public.survey_assignment a
          where a.survey_id = v.id
            and not exists (
              select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
            )
       )
     order by v.closes_on, v.id
     for update of v skip locked
  loop
    return query
      select due.id, due.season_id, due.title, due.closes_on, due.name, due.slug,
             p.given_name, p.locale, c.email
        from public.survey_assignment a
        join public.person p on p.id = a.person_id
        join public.person_contact c on c.person_id = p.id and c.verified_at is not null
       where a.survey_id = due.id
         and not exists (
           select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
         )
       order by p.family_name, p.given_name, p.id;
    update public.survey_assignment a
       set reminded_at = now()
     where a.survey_id = due.id
       and not exists (
         select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
       )
       and exists (
         select from public.person_contact c where c.person_id = a.person_id and c.verified_at is not null
       );
    update public.survey v
       set reminded_at = now(), reminders = v.reminders + 1, version = v.version + 1
     where v.id = due.id;
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('survey.remind', 'survey', due.id::text, '{reminded_at,reminders}');
  end loop;
end
$$;

revoke execute on function survey_reminders_due() from public;
grant execute on function survey_reminders_due() to worker_rw;
