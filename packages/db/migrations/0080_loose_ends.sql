-- Loose ends of the people, the roles and the copies (docs/slices/P1-20.md, docs/slices/P2-01.md,
-- docs/slices/P2-13.md).
--
-- What was at fault:
--
-- - `ops backup` runs as `backup_ro`, which may write nothing, so no copy was ever recorded: the box for copies
--   of the System page and the line of the health email said that none was.
-- - A person without an account could not be suspended: the policy `person_suspend` (0032) named only people
--   with one.
--
-- What changes:
--
-- 1. `system_probe.copy` holds the name of a copy, for the kind `backup` alone.
-- 2. `record_backup(copy, bytes, ok)`: the end of one copy, written as the owner into `system_probe`.
--    `backup_ro` alone may execute it, and it writes nothing else; the moment is the database's own. It takes
--    48 ends in a day, which no timetable of copies reaches, so that whoever holds the role cannot fill the
--    table; the job `system-probe` removes those past two years.
-- 3. `backup_figures()`: the latest copy that ended, and the last one that succeeded, where the context
--    reaches the system's figures (`system_reach`, 0044): the System page and the health email.
-- 4. `person_suspend` is the policy of 0032 without its condition on the account, for whoever the directory
--    holds (`person_in_directory`, 0032). The rest of the rule stands: `system.manage`, and never one's own.
-- 5. `person_mergeable` is the one of 0032 with one more condition: a suspended record is not folded into
--    another person, which under `applications.decide` would have left the suspension behind.
-- 6. `suspended_without_account(email)`: whether an address is the one of a suspended person who has no account,
--    or of a record merged into a suspended person. No role may execute it; the two functions below ask it.
-- 7. `address_person_suspended(email)` gives that answer to the roles screen, as `account_person_suspended`
--    (0078) gives the one of an account: a grant to such an address was invited and mailed.
-- 8. `claim_person` is the one of 0078, every clause kept, with three changes:
--    - an account without a person here that claims the address of a suspended person who has no account is
--      refused, whether the provider or a link verified the address;
--    - the two refusals of a suspended person carry the constraint `person_suspended` beside 42501;
--    - the record is linked only as it was read, neither suspended nor linked since: a suspension that
--      committed while the claim waited for the row left a suspended record with an account.

-- ---------------------------------------------------------------------------------------------------------
-- 1 to 3. The end of a copy.
-- ---------------------------------------------------------------------------------------------------------

alter table system_probe
  -- As `ops backup` names one: `20261223T031500Z`, the moment it was begun (`record_backup` reads it as one).
  add column copy text check (copy ~ '^[0-9]{8}T[0-9]{6}Z$'),
  add constraint system_probe_copy_kind check (copy is null or kind = 'backup');

-- That a copy ended: its name, its size and whether it succeeded. A copy that succeeded has a name and a
-- size of a byte or more; one that failed keeps no size, and no name when it was not begun.
create function record_backup(copy text, bytes bigint, ok boolean) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if record_backup.ok is null
     or (record_backup.ok
         and (record_backup.copy is null or coalesce(record_backup.bytes, 0) <= 0)) then
    raise exception 'A copy that succeeded has a name and a size' using errcode = '22023';
  end if;
  -- Of eight digits and six that are no moment, `to_timestamp` raises 22008; another form is the column's to
  -- refuse.
  if record_backup.copy ~ '^[0-9]{8}T[0-9]{6}Z$' then
    perform to_timestamp(record_backup.copy, 'YYYYMMDD"T"HH24MISS"Z"');
  end if;
  if (
    select count(*) from public.system_probe p
     where p.kind = 'backup' and p.target = 'platform' and p.observed_at > now() - interval '1 day'
  ) >= 48 then
    raise exception 'The ends of 48 copies were recorded within a day' using errcode = '54000';
  end if;
  insert into public.system_probe (kind, target, ok, value, copy)
  values ('backup', 'platform', record_backup.ok,
    case when record_backup.ok then record_backup.bytes end, record_backup.copy);
end
$$;

revoke execute on function record_backup(text, bigint, boolean) from public;
grant execute on function record_backup(text, bigint, boolean) to backup_ro;

-- One row once a copy was recorded, none before: the latest copy, and the last that succeeded (nulls when none
-- did). Whenever it was: the last good copy's row is kept whatever its age (the job `system-probe`).
create function backup_figures()
returns table (latest_at timestamptz, latest_ok boolean, good_at timestamptz, good_bytes bigint,
               good_copy text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select l.observed_at, l.ok, g.observed_at, g.value, g.copy
    from (
      select p.observed_at, p.ok from public.system_probe p
       where p.kind = 'backup' order by p.observed_at desc, p.id limit 1
    ) l
    left join lateral (
      select p.observed_at, p.value, p.copy from public.system_probe p
       where p.kind = 'backup' and p.ok order by p.observed_at desc, p.id limit 1
    ) g on true
   where public.system_reach()
$$;

revoke execute on function backup_figures() from public;
grant execute on function backup_figures() to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4 and 5. A suspension of whoever the directory holds.
-- ---------------------------------------------------------------------------------------------------------

-- 0032, without `account_sub is not null`: a person with an account, or one the directory shows.
drop policy person_suspend on person;
create policy person_suspend on person
  for update to app_rw
  using (
    ctx_has('system.manage') and (account_sub is not null or person_in_directory(id))
    and id <> ctx_person()
  )
  with check (
    ctx_has('system.manage') and (account_sub is not null or person_in_directory(id))
    and id <> ctx_person()
  );

-- 0032, and not suspended.
create or replace function person_mergeable(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.person p
     where p.id = person_mergeable.person
       and p.account_sub is null
       and p.merged_into is null
       and p.suspended_at is null
       and not exists (select from public.application a where a.person_id = p.id)
       and not exists (select from public.role_assignment s where s.person_id = p.id)
  )
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 6 to 8. A suspended person's record is handed to no account, and their address is given no role.
-- ---------------------------------------------------------------------------------------------------------

-- Whether `email` is the address of a suspended person who has no account: the record itself is suspended, or
-- the person it was merged into is. One suspended record among several is enough.
create function suspended_without_account(email text) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select exists (
    select from public.person p
      join public.person_contact c on c.person_id = p.id
      left join public.person r on r.id = p.merged_into
     where p.account_sub is null
       and c.email = suspended_without_account.email
       and (p.suspended_at is not null or r.suspended_at is not null)
  )
$$;

revoke execute on function suspended_without_account(text) from public;

-- The same under a context made for `roles.assign`, for the organisation, a season or a region, and false under
-- any other: a granter of a season reads none of these people (`person_granter_read`, 0016).
create function address_person_suspended(email text) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select (public.ctx_has('roles.assign') or public.ctx_for('roles.assign'))
     and public.suspended_without_account(address_person_suspended.email)
$$;

revoke execute on function address_person_suspended(text) from public;
grant execute on function address_person_suspended(text) to app_rw;

-- 0078, with the refusal of a suspended person's address.
create or replace function claim_person(sub text, email text, given_name text, family_name text, locale text,
  by_link boolean default false)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  found uuid;
  imported uuid[];
  changed uuid;
  released uuid;
  language text := case when locale in ('en', 'ro', 'es') then locale else 'en' end;
  verified_source text := case when coalesce(by_link, false) then 'link' else 'provider' end;
begin
  if sub is null or sub = '' or length(sub) > 200 then
    raise exception 'The argument sub is not an account' using errcode = '22023';
  end if;
  if not public.is_mail_address(email) then
    raise exception 'The argument email is not an address' using errcode = '22023';
  end if;

  select p.id into found from public.person p where p.account_sub = sub;
  if found is not null
     and exists (select from public.person p where p.id = found and p.suspended_at is not null) then
    raise exception 'The account is suspended' using errcode = '42501', constraint = 'person_suspended';
  end if;

  if found is null then
    -- The address of a suspended person who has no account makes no person and links none, by a link or by the
    -- provider. The refusal is a suspended account's own.
    if public.suspended_without_account(email) then
      raise exception 'The account is suspended' using errcode = '42501', constraint = 'person_suspended';
    end if;
    -- An address typed on an invitation's page is not the provider's: it finds no imported person, so
    -- `imported` stays null and the branch below is not taken (the hardening review H6, P1-S5.2).
    select array_agg(distinct coalesce(p.merged_into, p.id)) into imported
      from public.person p
      join public.person_contact c on c.person_id = p.id
     where p.source = 'imported' and p.account_sub is null and c.email = email
       and not coalesce(by_link, false);
    if cardinality(imported) = 1 and exists (
      select from public.person r
       where r.id = imported[1] and r.source = 'imported' and r.account_sub is null
         and r.merged_into is null
    ) then
      -- The update waits for whoever holds the row, and takes it only as it was read above. One that changed
      -- meanwhile (suspended, merged, or linked by another claim) is read again from the beginning.
      update public.person p set account_sub = sub, updated_at = now()
       where p.id = imported[1]
         and p.suspended_at is null and p.account_sub is null and p.merged_into is null
      returning p.id into found;
      if found is null then
        return public.claim_person(sub, email, given_name, family_name, locale, by_link);
      end if;
      for changed in
        insert into public.role_assignment (person_id, role, scope_type, season_id)
        select distinct found, 'alumni', 'season', t.season_id
          from public.participation t
          join public.season s on s.id = t.season_id and s.state = 'archived'
         where t.person_id = found
           and not exists (
             select from public.role_assignment h
              where h.person_id = found
                and h.role = 'alumni'
                and h.scope_type = 'season'
                and h.season_id = t.season_id
                and h.active
                and h.revoked_at is null
                and (h.ends_at is null or h.ends_at > now())
           )
        returning id
      loop
        -- Written in every case (03 §4, invariant 5). Outside a context the claimant is the actor; in one,
        -- `record_actor` (0003) puts the context's in its place.
        insert into public.audit_event (action, entity, entity_id, actor_person)
        values ('role_assignment.grant', 'role_assignment', changed::text, found);
      end loop;
    elsif coalesce(given_name, '') <> '' and coalesce(family_name, '') <> '' then
      found := gen_random_uuid();
      begin
        insert into public.person (id, given_name, family_name, locale, source, account_sub)
        values (found, given_name, family_name, language, 'self', sub);
      exception when unique_violation then
        -- Another request of the same account made the person first.
        select p.id into found from public.person p where p.account_sub = sub;
        if found is null then
          raise;
        end if;
      end;
    else
      return null;
    end if;
  end if;

  -- The provider's verified address outranks a link's (the second round of the hardening review H6): another
  -- person who holds it verified by a link only is set back to unverified, and the audit entry names the two
  -- people and no address. A claim by a link releases nothing.
  if not coalesce(by_link, false) then
    for released in
      update public.person_contact c
         set verified_at = null, verified_by = 'provider', updated_at = now()
       where c.email = email
         and c.verified_at is not null
         and c.verified_by = 'link'
         and c.person_id <> found
      returning c.person_id
    loop
      insert into public.audit_event (action, entity, entity_id, actor_person, fields)
      values ('person_contact.unverify', 'person_contact', released::text, found,
        '{verified_at,verified_by}');
    end loop;
  end if;

  begin
    insert into public.person_contact (person_id, email, verified_at, verified_by)
    values (found, email, now(), verified_source)
    on conflict (person_id) do update
      set email = excluded.email, verified_at = now(), verified_by = excluded.verified_by,
          updated_at = now()
      where person_contact.email is distinct from excluded.email
         or person_contact.verified_at is null
         or (excluded.verified_by = 'provider' and person_contact.verified_by <> 'provider');
  exception when unique_violation then
    raise exception 'The address is held, verified, by another person'
      using errcode = '23505', constraint = 'person_contact_verified_email';
  end;
  return found;
end
$$;

revoke execute on function claim_person(text, text, text, text, text, boolean) from public;
grant execute on function claim_person(text, text, text, text, text, boolean) to app_rw;
