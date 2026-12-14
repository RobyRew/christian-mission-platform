-- docs/slices/P4-08.md: the notices other slices owed. The granter of a staff role, or the delegator of a
-- delegation, is told when it becomes active (`role.activated`, P1-02 ruling 26); an imported record merged
-- into a person with an account gives that person the Alumni role of its archived seasons (APL-21, POR-07).
-- The task notifications that a person can mute need no change here: 0043's `notification_add` already writes
-- nothing for a muted kind, and 0058's check of `notification_pref` takes `task_assigned` and `task_due`.

-- ---------------------------------------------------------------------------------------------------------
-- An assignment that became active, for the mail to the person who granted it (choice 1). Class C2: it names
-- an assignment, and so two people. Only the migrator's definer functions read or write it.
-- ---------------------------------------------------------------------------------------------------------

create table role_activation_notice (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: an assignment is never removed (0013's guard), as for `delegation_notice` (0058).
  assignment_id uuid not null,
  created_at timestamptz not null default now(),
  -- When the job handled it, whether or not the granter had an address to email.
  sent_at timestamptz,
  constraint role_activation_notice_once unique (assignment_id),
  constraint role_activation_notice_sent check (sent_at is null or sent_at >= created_at)
);

create index role_activation_notice_unsent on role_activation_notice (created_at) where sent_at is null;

alter table role_activation_notice enable row level security;
alter table role_activation_notice force row level security;

create policy role_activation_notice_owner on role_activation_notice
  for all to migrator
  using (true)
  with check (true);

-- An assignment that turns active (`activateWaiting`, under the person's own context or `idp-webhook`), not
-- revoked, with a granter other than its person: noted once, in the activation's transaction. The insert is
-- the owner's, so the context that activates reads nothing of the granter.
create function role_activation_notify() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.active and not old.active
     and new.revoked_at is null
     and new.granted_by is not null
     and new.granted_by <> new.person_id
     and public.ctx_live() then
    insert into public.role_activation_notice (assignment_id)
    values (new.id)
    on conflict on constraint role_activation_notice_once do nothing;
  end if;
  return null;
end
$$;

revoke execute on function role_activation_notify() from public;

create trigger role_activation_notify
  after update of active on role_assignment
  for each row execute function role_activation_notify();

-- The activations of the job `delegation-notices` (system context `reminders`, choice 1): each notice not yet
-- sent, once, with the granter's given name, language and verified address, when the granter is not
-- suspended; the person's names; the role, the permission of a one-permission delegation and the scope's
-- names. Each notice is marked sent, whether or not it gave a row.
create function role_activation_notices_due()
returns table (
  notice uuid,
  given_name text,
  locale text,
  email text,
  person_given_name text,
  person_family_name text,
  role text,
  permission text,
  scope_type text,
  season_name jsonb,
  region_name jsonb,
  team_name text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  due record;
begin
  if public.ctx_system() is distinct from 'reminders' then
    raise exception 'Activations are told by the reminders job'
      using errcode = 'insufficient_privilege';
  end if;
  for due in
    select n.id, a.person_id, a.granted_by, a.role, a.permission, a.scope_type, a.season_id, a.region_id,
           a.team_id
      from public.role_activation_notice n
      join public.role_assignment a on a.id = n.assignment_id
     where n.sent_at is null
     order by n.created_at, n.id
     limit 200
       for update of n skip locked
  loop
    return query
      select due.id, g.given_name, g.locale, c.email, p.given_name, p.family_name, due.role,
             due.permission, due.scope_type, s.name, r.name, m.name
        from public.person g
        join public.person_contact c on c.person_id = g.id and c.verified_at is not null
        join public.person p on p.id = due.person_id
        left join public.season s on s.id = due.season_id
        left join public.region r on r.id = due.region_id
        left join public.team m on m.id = due.team_id
       where g.id = due.granted_by and g.suspended_at is null;
    update public.role_activation_notice n set sent_at = now() where n.id = due.id;
  end loop;
end
$$;

revoke execute on function role_activation_notices_due() from public;
grant execute on function role_activation_notices_due() to worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The Alumni role at a merge (choices 5 to 7). `mergePerson` calls it after the record is marked merged and
-- before its participations move: those rows name the seasons that came with the record.
-- ---------------------------------------------------------------------------------------------------------

-- In a context with `applications.decide` for the organisation: for an imported record merged into a person
-- with an account, grants that person the Alumni role of each archived season the record took part in and
-- that they do not hold, from nobody as 0050's policy writes the automatic role, writes one audit entry each
-- (whose actor is the staff member who merged), and gives how many.
create function merge_alumni(record uuid) returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  holder uuid;
  changed uuid;
  granted integer := 0;
begin
  if not coalesce(public.ctx_has('applications.decide'), false) then
    raise exception 'The Alumni role of a merge is given under applications.decide for the organisation'
      using errcode = '42501';
  end if;
  select t.id into holder
    from public.person r
    join public.person t on t.id = r.merged_into
   where r.id = merge_alumni.record
     and r.source = 'imported'
     and r.account_sub is null
     and t.account_sub is not null;
  if holder is null then
    return 0;
  end if;
  for changed in
    insert into public.role_assignment (person_id, role, scope_type, season_id)
    select distinct holder, 'alumni', 'season', t.season_id
      from public.participation t
      join public.season s on s.id = t.season_id and s.state = 'archived'
     where t.person_id = merge_alumni.record
       and not exists (
         select from public.role_assignment h
          where h.person_id = holder
            and h.role = 'alumni'
            and h.scope_type = 'season'
            and h.season_id = t.season_id
            and h.active
            and h.revoked_at is null
            and (h.ends_at is null or h.ends_at > now())
       )
    returning id
  loop
    insert into public.audit_event (action, entity, entity_id)
    values ('role_assignment.grant', 'role_assignment', changed::text);
    granted := granted + 1;
  end loop;
  return granted;
end
$$;

revoke execute on function merge_alumni(uuid) from public;
grant execute on function merge_alumni(uuid) to app_rw;
