-- The second round of the hardening review H6 (docs/hardening.md, "Hardening review H6"): an address verified
-- by an invitation's link, and a grant to a suspended person on the roles screen.
--
-- What was at fault:
--
-- - Since 0077, accepting an invitation by typing the invited address (`claim_person` with `by_link`)
--   recorded that address as verified for the accepting account's own person, exactly as an address the
--   provider verified is recorded. When a forwarded link was accepted by someone else, the address's real
--   owner, signing in later with a provider that holds the address verified, was refused (`email-held`): the
--   link's verification held the address against her, so she was locked out of her address and of the
--   imported record that carries it.
-- - The roles screen (apps/app/src/components/roles/actions.ts) asks `person_of_account` (0032), which gives
--   nothing for a suspended person's account, and then invited the address as if nobody used it: the
--   suspended person was mailed an invitation, and accepting it would give them the role. A granter for a
--   season reads only the people who hold an assignment in it (`person_granter_read`, 0016), so no read of
--   the granter's context tells a suspended person's account from an account without a person.
--
-- What changes:
--
-- 1. `person_contact.verified_by` says where a verification came from: `provider` (the identity provider's
--    verified claim) or `link` (an address typed on an invitation's page and compared with the invitation's).
--    Every existing row is the provider's, and the column is read only where `verified_at` is set; a row
--    that is not verified carries the default.
-- 2. `claim_person` is the one of 0077, every clause kept, with two changes:
--    - A claim WITHOUT `by_link` (the provider verified the address) finds the address held verified BY A
--      LINK by another person: that other contact is set back to unverified (the row stays), an audit entry
--      `person_contact.unverify` names the claimant as the actor and the other person as the entity, and no
--      address; the claim then goes on as if the address were free. The release comes once the claimant's
--      person is known, after the imported branch has linked one, and never for a claim that ends with no
--      person. An address the provider verified for another person is refused as before.
--    - The person_contact upsert records `verified_by`: `link` for a claim by a link, `provider` otherwise. A
--      provider's claim of the address the person already holds by a link turns it into the provider's; a
--      link's claim never turns the provider's verification into a link's. A claim by a link still takes no
--      address another person holds verified, by either means: the unique index of 0015 refuses it.
-- 3. `account_person_suspended(sub)` answers, under a context made for `roles.assign` alone, whether the
--    account's person is suspended, and nothing else. The roles screen asks it when `person_of_account`
--    gives nothing, and refuses the grant by name instead of inviting the address.
-- 4. `lifecycle_own_addresses` (0063) no longer counts an address verified by a link among a person's own.
--    What is kept by address alone (contact messages, newsletter subscriptions) is exported to, and erased
--    with, whoever the address belongs to: a stranger who had accepted a forwarded link was given the
--    owner's messages in their export, and their erasure removed them. Such an address counts from the day
--    the provider verifies it; until then the rows kept by address are handled by staff, by hand.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Where a verification came from.
-- ---------------------------------------------------------------------------------------------------------

alter table person_contact
  add column verified_by text not null default 'provider' check (verified_by in ('provider', 'link'));

-- ---------------------------------------------------------------------------------------------------------
-- 2. An address verified by a link gives way to the provider.
-- ---------------------------------------------------------------------------------------------------------

-- 0077, with the release of an address held by a link and `verified_by` recorded.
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
    raise exception 'The account is suspended' using errcode = '42501';
  end if;

  if found is null then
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
      found := imported[1];
      update public.person set account_sub = sub, updated_at = now() where id = found;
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

-- ---------------------------------------------------------------------------------------------------------
-- 3. Whether an account's person is suspended, for the roles screen alone.
-- ---------------------------------------------------------------------------------------------------------

-- True when the person of the account `sub` is suspended, asked under a context made for `roles.assign`
-- (for the organisation, or for a season or a region); false otherwise, and false under any other context.
-- It answers nothing but that one fact, so that the roles screen refuses a grant to a suspended person by
-- name instead of inviting their address.
create function account_person_suspended(sub text) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select (public.ctx_has('roles.assign') or public.ctx_for('roles.assign'))
     and exists (
       select from public.person p
        where p.account_sub = account_person_suspended.sub and p.suspended_at is not null
     )
$$;

revoke execute on function account_person_suspended(text) from public;
grant execute on function account_person_suspended(text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. What an address verified by a link does not open.
-- ---------------------------------------------------------------------------------------------------------

-- The one of 0063, with the last condition on the person's own row.
create or replace function lifecycle_own_addresses(subject uuid) returns text[]
language sql stable
set search_path = pg_catalog, public
as $$
  with own as (select unnest(public.lifecycle_own_people(lifecycle_own_addresses.subject)) as id)
  select coalesce(array_agg(distinct lower(c.email)), '{}')
    from public.person_contact c
   where c.person_id in (select id from own)
     and c.verified_at is not null
     and c.verified_by <> 'link'
     and not exists (
       select from public.person_contact o
        where o.person_id not in (select id from own)
          and o.verified_at is not null
          and lower(o.email) = lower(c.email)
     )
$$;
