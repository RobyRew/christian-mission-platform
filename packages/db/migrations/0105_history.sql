-- Personal data and History in Settings (docs/slices/P1-22.md, 3.9; docs/slices/P1-23.md, sections 4 and 5).
--
-- 1. A request may ask for a correction, which somebody makes in the person's record and then marks done.
-- 2. An erasure that is carried out closes what its person had asked for. Until now somebody came back the next day to
--    say that the job had run.
-- 3. The history is one list: the changes and the reads, the newest first, narrowed by who, by day, by thing, and by
--    whom it is about. Two functions gave them apart (0044), and neither could be asked about a person.

-- ---------------------------------------------------------------------------------------------------------
-- 1. A correction.
-- ---------------------------------------------------------------------------------------------------------

alter table data_request drop constraint data_request_kind_check;
alter table data_request add constraint data_request_kind_check
  check (kind in ('export', 'erasure', 'correction'));

-- ---------------------------------------------------------------------------------------------------------
-- 2. The erasure answers the requests of its person.
-- ---------------------------------------------------------------------------------------------------------

create policy data_request_lifecycle_close on data_request
  for update to migrator
  using (lifecycle_removes() and state = 'open')
  with check (lifecycle_removes() and state = 'done');

-- Whatever they had asked for: of a person erased there is nothing left to copy or to correct. Whoever decided the
-- erasure is written as who closed it, as when they pressed the button.
create function erasure_answers() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  with closed as (
    update public.data_request r
       set state = 'done', closed_by = new.decided_by
     where r.state = 'open'
       and r.person_id = any (public.lifecycle_own_people(new.person_id))
       and r.person_id <> new.decided_by
    returning r.id
  )
  insert into public.audit_event (action, entity, entity_id, fields)
  select 'data_request.close', 'data_request', c.id::text, array['state', 'closed_at', 'closed_by']
    from closed c;
  return null;
end
$$;

revoke execute on function erasure_answers() from public;

create trigger erasure_answers
  after update of state on erasure
  for each row
  when (old.state = 'scheduled' and new.state = 'done')
  execute function erasure_answers();

-- ---------------------------------------------------------------------------------------------------------
-- 3. The history as one list.
-- ---------------------------------------------------------------------------------------------------------

-- The identifiers the filter of a read holds, one or a list under any name: what the read was of.
create function access_things(filter jsonb) returns text[]
language sql immutable
set search_path = pg_catalog
as $$
  select coalesce(array_agg(distinct v.thing), '{}')
    from (
      select jsonb_array_elements_text(
               case jsonb_typeof(f.value) when 'array' then f.value else jsonb_build_array(f.value) end
             ) as thing
        from jsonb_each(access_things.filter) f
    ) v
   where v.thing ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
$$;

-- An index's expression runs as whoever writes the row: every service that records a read.
revoke execute on function access_things(jsonb) from public;
grant execute on function access_things(jsonb) to app_rw, worker_rw;

create index audit_event_thing on audit_event (entity_id, occurred_at desc) where entity_id is not null;
create index data_access_event_things on data_access_event using gin (access_things(filter));

-- One piece of the history, the newest first, for `audit.read`.
--
-- - `shows`: `everything`, `changes`, `opened`, `exported`, or `reasons`: a reason given for private answers, what was
--   opened while one stood, and, for whoever gives roles, a role given with a reason.
-- - `starts` and `subjects`: how the actions begin, and the subjects of the reads, that a thing is recorded by. The caller
--   names them, since what they are called is the page's.
-- - `things`: the identifiers it is about, as text. The caller finds them, each kind under the permission that opens it:
--   what the reader may not open is not among them, and no row says that it was opened. `about` is the person: what they
--   read of their own is no opening by somebody else.
-- - `without`: subjects left out of the reads.
-- - `sealed`: the subjects of the private answers.
-- - `before`: the last row of the piece before, `c` or `r` and its number. Two rows of one moment stand in the order of
--   their list and their number, so that a piece begins where the one before ended.
create function history_trail(
  shows text, by_person uuid, starts text[], subjects text[], about uuid, things text[], without text[],
  sealed text[], since timestamptz, until timestamptz, before text, most integer
)
returns table (
  source text, id bigint, occurred_at timestamptz, actor_person uuid, actor_system text, given_name text,
  family_name text, act text, thing text, entity_id text, fields text[], filter jsonb, row_count integer
)
language plpgsql stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  last_source text := case left(before, 1) when 'c' then 'change' when 'r' then 'read' end;
  last_id bigint := nullif(substr(before, 2), '')::bigint;
  last_at timestamptz;
  rows_given integer := least(greatest(coalesce(most, 50), 1), 200);
  gives_roles boolean := false;
  of_things bigint[];
begin
  if not public.ctx_has('audit.read') then
    return;
  end if;
  if last_source = 'change' then
    select e.occurred_at into last_at from public.audit_event e where e.id = last_id;
  elsif last_source = 'read' then
    select e.occurred_at into last_at from public.data_access_event e where e.id = last_id;
  end if;
  -- A place that is none: there is nothing before it.
  if before is not null and last_at is null then
    return;
  end if;
  if shows = 'reasons' then
    gives_roles := public.also_holds('roles.assign', null, null);
  end if;
  -- The reads of these things are found by their own index before they are put in order. Asked together with the order,
  -- the planner goes through the reads by their moment instead and takes the filter of every one of them apart.
  if history_trail.things is not null and shows <> 'changes' then
    select coalesce(array_agg(e.id), '{}') into of_things
      from public.data_access_event e
     where public.access_things(e.filter) && history_trail.things;
  end if;

  return query
  with changes as (
    select 'change'::text as source, e.id, e.occurred_at, e.actor_person, e.actor_system, e.action as act,
           e.entity as thing, e.entity_id, e.fields, null::jsonb as filter, null::integer as row_count
      from public.audit_event e
     where history_trail.shows in ('everything', 'changes', 'reasons')
       and (history_trail.by_person is null or e.actor_person = history_trail.by_person)
       and (history_trail.starts is null
            or exists (select from unnest(history_trail.starts) s where starts_with(e.action, s)))
       and (history_trail.things is null or e.entity_id = any (history_trail.things))
       and (history_trail.since is null or e.occurred_at >= history_trail.since)
       and (history_trail.until is null or e.occurred_at < history_trail.until)
       and (last_at is null
            or (e.occurred_at <= last_at and (e.occurred_at, 'change', e.id) < (last_at, last_source, last_id)))
       and (
         history_trail.shows <> 'reasons'
         or e.action = 'c3_access_reason.create'
         or (
           gives_roles
           and e.entity = 'role_assignment'
           and e.action ~ '^role_assignment\.(grant|delegate)'
           and exists (
             select from public.role_assignment s
              where s.id::text = e.entity_id and btrim(coalesce(s.reason, '')) <> ''
           )
         )
       )
     order by e.occurred_at desc, e.id desc
     limit rows_given
  ),
  reads as (
    select 'read'::text as source, e.id, e.occurred_at, e.actor_person, e.actor_system, e.kind as act,
           e.subject as thing, null::text as entity_id, '{}'::text[] as fields, e.filter, e.row_count
      from public.data_access_event e
     where (history_trail.shows in ('everything', 'reasons')
            or (history_trail.shows = 'opened' and e.kind = 'read')
            or (history_trail.shows = 'exported' and e.kind = 'export'))
       and (history_trail.by_person is null or e.actor_person = history_trail.by_person)
       and (history_trail.subjects is null or e.subject = any (history_trail.subjects))
       and (history_trail.things is null or e.id = any (of_things))
       and (history_trail.about is null or e.actor_person is distinct from history_trail.about)
       and (history_trail.without is null or e.subject <> all (history_trail.without))
       and (history_trail.since is null or e.occurred_at >= history_trail.since)
       and (history_trail.until is null or e.occurred_at < history_trail.until)
       and (last_at is null
            or (e.occurred_at <= last_at and (e.occurred_at, 'read', e.id) < (last_at, last_source, last_id)))
       and (
         history_trail.shows <> 'reasons'
         or (
           e.subject = any (history_trail.sealed)
           and exists (
             select from public.c3_access_reason r
              where r.person_id = e.actor_person
                and e.occurred_at between r.created_at and r.expires_at
           )
         )
       )
     order by e.occurred_at desc, e.id desc
     limit rows_given
  ),
  given as (
    select * from changes
    union all
    select * from reads
    order by occurred_at desc, source desc, id desc
    limit rows_given
  )
  select g.source, g.id, g.occurred_at, g.actor_person, g.actor_system, p.given_name, p.family_name, g.act,
         g.thing, g.entity_id, g.fields, g.filter, g.row_count
    from given g
    left join public.person p on p.id = g.actor_person
   order by g.occurred_at desc, g.source desc, g.id desc;
end
$$;

revoke execute on function
  history_trail(text, uuid, text[], text[], uuid, text[], text[], text[], timestamptz, timestamptz, text, integer)
  from public;
grant execute on function
  history_trail(text, uuid, text[], text[], uuid, text[], text[], text[], timestamptz, timestamptz, text, integer)
  to app_rw;

-- The changes alone are read by nothing now; `access_trail` still answers who opened one application.
drop function audit_trail(uuid, text, timestamptz, timestamptz, bigint, integer);
