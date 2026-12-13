-- docs/slices/P2-06.md: the checklists of a season and the acknowledgement of the rules (POR-04, PUB-05).
--
-- What the database holds here, whoever wrote the statements: the rules are the published page `rules`, and
-- the current rules are its published revision of the highest number; a person ticks and clears only their
-- own items, in a season their context reaches for `checklists.use`, and only items of a preparation (`note`)
-- or packing (`bring`) card of the current rules; the ticks of an archived season do not change; a person
-- acknowledges only the current rules, once a revision, and an acknowledgement is never changed; staff read
-- the ticks and acknowledgements of the people whose sent applications their context opens for reading.

-- ---------------------------------------------------------------------------------------------------------
-- The current rules (choice 1): the published revision of `rules` with the highest number, as `page_public`
-- (0014_page_content.sql) chooses the revision the public site shows.
-- ---------------------------------------------------------------------------------------------------------

create function rules_revision() returns uuid
language sql stable
set search_path = pg_catalog, public
as $$
  select r.id
    from public.page_revision r
    join public.page p on p.id = r.page_id
   where p.key = 'rules' and r.status = 'published'
   order by r.number desc
   limit 1
$$;

-- Whether `item` is the key of an item of a `note` or `bring` card of the current rules (choice 2). A value
-- out of the shape the block library writes is no item.
create function rules_checklist_item(item text) returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select exists (
    select
      from public.page_revision r,
           jsonb_array_elements(
             case when jsonb_typeof(r.blocks) = 'array' then r.blocks else '[]'::jsonb end
           ) b,
           jsonb_array_elements(
             case when jsonb_typeof(b -> 'cards') = 'array' then b -> 'cards' else '[]'::jsonb end
           ) c,
           jsonb_array_elements(
             case when jsonb_typeof(c -> 'items') = 'array' then c -> 'items' else '[]'::jsonb end
           ) i
     where r.id = public.rules_revision()
       and b ->> 'type' = 'rule_cards'
       and c ->> 'tone' in ('note', 'bring')
       and i ->> 'key' = rules_checklist_item.item
  )
$$;

-- Whether the context was made for `checklists.use` and holds it somewhere: for the organisation, or in a
-- season, a region or a team.
create function checklists_held() returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has('checklists.use'), false)
      or (coalesce(public.ctx_for('checklists.use'), false)
          and (cardinality(public.ctx_seasons()) > 0
               or cardinality(public.ctx_regions()) > 0
               or cardinality(public.ctx_teams()) > 0))
$$;

-- Whether a person has a sent application of that season that the context opens for reading (choice 7).
create function checklist_person_open(person uuid, season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.application a
     where a.person_id = checklist_person_open.person
       and a.season_id = checklist_person_open.season
       and a.submitted_at is not null
       and public.application_in_reach('applications.read', a.season_id, a.region_id)
  )
$$;

revoke execute on function
  rules_revision(),
  rules_checklist_item(text),
  checklists_held(),
  checklist_person_open(uuid, uuid)
  from public;
grant execute on function
  rules_revision(),
  rules_checklist_item(text),
  checklists_held(),
  checklist_person_open(uuid, uuid)
  to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- A tick (03 §2 `checklist_state`; choice 5). Class C2. A row is an item ticked by a person in a season;
-- clearing it removes the row.
-- ---------------------------------------------------------------------------------------------------------

create table checklist_state (
  person_id uuid not null default ctx_person() references person (id),
  season_id uuid not null references season (id),
  -- The item's key as the block library makes it (`ITEM_KEY` of packages/content/src/blocks.ts).
  item_key text not null check (item_key ~ '^i[a-z0-9]{10}$'),
  checked_at timestamptz not null default now(),
  primary key (person_id, season_id, item_key)
);

-- The staff view counts a season's ticks.
create index checklist_state_season on checklist_state (season_id, person_id);

alter table checklist_state enable row level security;
alter table checklist_state force row level security;

-- A tick is added or removed, never changed; in a transaction with a context (every one the application
-- opens), it names an item of the current rules' checklists, and the ticks of an archived season stay as they
-- are (choice 6). Without a context only the owner writes, as the seed does, whatever the rules are by then.
create function checklist_state_guard() returns trigger
language plpgsql
as $$
declare
  of_season uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'A tick is added or removed, not changed'
      using errcode = '23514', constraint = 'checklist_state_guard';
  end if;
  if not public.ctx_live() or public.ctx_system() = 'retention' then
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

create trigger checklist_state_guard
  before insert or update or delete on checklist_state
  for each row execute function checklist_state_guard();
alter table checklist_state enable always trigger checklist_state_guard;

-- The person, in a context made for `checklists.use` that reaches the season: reads, ticks and clears their
-- own items.
create policy checklist_state_own_read on checklist_state
  for select to app_rw
  using (person_id = ctx_person() and season_in_reach('checklists.use', season_id));

create policy checklist_state_own_tick on checklist_state
  for insert to app_rw
  with check (person_id = ctx_person() and season_in_reach('checklists.use', season_id));

create policy checklist_state_own_clear on checklist_state
  for delete to app_rw
  using (person_id = ctx_person() and season_in_reach('checklists.use', season_id));

-- Staff, in a context made for `applications.read`: the ticks of a person whose sent application of that
-- season is in reach.
create policy checklist_state_staff_read on checklist_state
  for select to app_rw
  using (ctx_for('applications.read') and checklist_person_open(person_id, season_id));

grant select (person_id, season_id, item_key, checked_at) on checklist_state to app_rw;
grant insert (season_id, item_key) on checklist_state to app_rw;
grant delete on checklist_state to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- An acknowledgement of the rules (03 §2 `rules_ack`; choices 1 and 3). Class C2. It names the revision it
-- was given to as a consent names a page (0021_application.sql, `consent.text_ref`): `page:rules@<id>`.
-- ---------------------------------------------------------------------------------------------------------

create table rules_ack (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null default ctx_person() references person (id),
  revision_id uuid not null references page_revision (id),
  text_ref text not null generated always as ('page:rules@' || revision_id::text) stored,
  acknowledged_at timestamptz not null default now(),
  constraint rules_ack_once unique (person_id, revision_id)
);

alter table rules_ack enable row level security;
alter table rules_ack force row level security;

-- An acknowledgement is kept as it was written; in a transaction with a context it names the current rules.
-- Without a context only the owner writes, as the seed does. The job `retention` removes rows past their time.
create function rules_ack_guard() returns trigger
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
  if tg_op = 'DELETE' and public.ctx_system() = 'retention' then
    return old;
  end if;
  raise exception 'An acknowledgement of the rules is kept as it was written'
    using errcode = '23514', constraint = 'rules_ack_guard';
end
$$;

create trigger rules_ack_guard
  before insert or update or delete on rules_ack
  for each row execute function rules_ack_guard();
create trigger rules_ack_guard_truncate
  before truncate on rules_ack
  for each statement execute function rules_ack_guard();
alter table rules_ack enable always trigger rules_ack_guard;
alter table rules_ack enable always trigger rules_ack_guard_truncate;

-- The person, in a context made for `checklists.use` that holds it somewhere: reads their own and
-- acknowledges.
create policy rules_ack_own_read on rules_ack
  for select to app_rw
  using (person_id = ctx_person() and checklists_held());

create policy rules_ack_own_insert on rules_ack
  for insert to app_rw
  with check (person_id = ctx_person() and checklists_held());

-- Staff, in a context made for `applications.read`: the acknowledgements of a person whose sent application
-- is in reach.
create policy rules_ack_staff_read on rules_ack
  for select to app_rw
  using (ctx_for('applications.read') and person_application_open(person_id));

grant select (id, person_id, revision_id, text_ref, acknowledged_at) on rules_ack to app_rw;
grant insert (revision_id) on rules_ack to app_rw;
