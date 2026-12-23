-- The hardening review H6 (docs/hardening.md, "Hardening review H6"), findings P1-S5.2 and P1-S5.4: who
-- accepts an invitation to a role, and under which context its link is read.
--
-- What was at fault:
--
-- - P1-S5.4: `open_role_invitation` (0061) is a security definer function that read `role_invitation` and the
--   inviter's given name for any caller under any context, or under none, and `readInvitation` called it with
--   no context at all. `role_invitation` is of class C2, and 04 §7.5 asks that such a table is read inside an
--   actor's or a named system context.
-- - P1-S5.2: an acceptance by a typed address went through `claim_person` (0067) as if the provider had
--   verified the address, and its imported branch then linked the account to the one imported person without
--   an account whose contact holds that address, with that person's participations and the Alumni roles they
--   give. The only proof behind a typed address is the link, and the message carrying the link names the
--   address in its To:, so whoever held a forwarded copy took over an alumnus's record.
--
-- What changes:
--
-- 1. `system_context_roles()` is the one of 0075, every row kept, with the row of the new named context
--    `role-invitation`, which `app_rw` runs: the page of an invitation's link reads the invitation under it.
-- 2. `open_role_invitation` is the one of 0061, every clause kept, and gives a row only under the context
--    `role-invitation` (`ctx_system()`, which since 0075 gives the value only in a session of a role that runs
--    the context, the owner or a superuser).
-- 3. `claim_person` is the one of 0067, every clause kept, with a sixth argument `by_link` (false when left
--    out, so every call of five arguments acts as before). With `by_link`, the address was typed on the page
--    of an invitation and compared with the invitation's: the imported branch is skipped, so the account gets
--    or keeps a person of its own, and the address is recorded for that person as verified by the link, as
--    the person_contact upsert of 0067 records any address. The five-argument function is dropped first: a
--    second function of the same name with a defaulted sixth argument would make every five-argument call
--    ambiguous. The grants of 0021 are given again to the new signature.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The named context `role-invitation`.
-- ---------------------------------------------------------------------------------------------------------

-- 0075, with the row of `role-invitation`.
create or replace function system_context_roles()
returns table (context text, roles text[])
language sql immutable
as $$
  select v.context, v.roles
    from (values
      ('digest',             array['worker_rw']),
      ('campaign-delivery',  array['worker_rw']),
      ('reminders',          array['worker_rw']),
      ('season-advance',     array['worker_rw']),
      ('retention',          array['worker_rw']),
      ('import-link',        array[]::text[]),
      ('guardian-consent',   array['app_rw']),
      ('idp-webhook',        array['app_rw']),
      ('mail-webhook',       array['worker_rw']),
      ('social-sync',        array['worker_rw']),
      ('media-processing',   array['worker_rw']),
      ('mail-delivery',      array['worker_rw']),
      ('contact-alert',      array['worker_rw']),
      ('mail-unsubscribe',   array['app_rw']),
      ('push-delivery',      array['worker_rw']),
      ('page-schedule',      array['worker_rw']),
      ('newsletter-confirm', array['app_rw', 'worker_rw']),
      ('chat-service',       array['app_rw', 'worker_rw']),
      ('fx-rates',           array['worker_rw']),
      ('calendar-feed',      array['app_rw']),
      ('role-invitation',    array['app_rw'])
    ) as v (context, roles)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The link of an invitation is read under `role-invitation` alone.
-- ---------------------------------------------------------------------------------------------------------

-- 0061, with the context asked for.
create or replace function open_role_invitation(hash bytea)
  returns table (id uuid, invited_by uuid, inviter text, role text, scope_type text, season_id uuid,
    region_id uuid, ends_at timestamptz, reason text, expires_at timestamptz, address_hash bytea,
    place jsonb)
  language sql stable security definer set search_path = ''
  as $$
    select i.id, i.invited_by, p.given_name, i.role, i.scope_type, i.season_id, i.region_id, i.ends_at,
           i.reason, i.expires_at, i.address_hash, coalesce(s.name, r.name)
      from public.role_invitation i
      join public.person p on p.id = i.invited_by
      left join public.season s on s.id = i.season_id
      left join public.region r on r.id = i.region_id
     where public.ctx_system() = 'role-invitation'
       and i.token_hash = hash
       and i.accepted_at is null
       and i.revoked_at is null
       and i.expires_at > pg_catalog.now()
  $$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. A claim by a typed address links no imported person.
-- ---------------------------------------------------------------------------------------------------------

drop function claim_person(text, text, text, text, text);

-- 0067, with `by_link`, which skips the imported branch.
create function claim_person(sub text, email text, given_name text, family_name text, locale text,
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
  language text := case when locale in ('en', 'ro', 'es') then locale else 'en' end;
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

  begin
    insert into public.person_contact (person_id, email, verified_at)
    values (found, email, now())
    on conflict (person_id) do update
      set email = excluded.email, verified_at = now(), updated_at = now()
      where person_contact.email is distinct from excluded.email
         or person_contact.verified_at is null;
  exception when unique_violation then
    raise exception 'The address is held, verified, by another person'
      using errcode = '23505', constraint = 'person_contact_verified_email';
  end;
  return found;
end
$$;

revoke execute on function claim_person(text, text, text, text, text, boolean) from public;
grant execute on function claim_person(text, text, text, text, text, boolean) to app_rw;
