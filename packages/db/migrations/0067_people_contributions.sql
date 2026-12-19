-- The hardening reviews H2 and H3 (docs/hardening.md, "Hardening review H2 and H3"): the people directory,
-- the contributions and the claim of an imported record; and what the first hardening wave left owed
-- ("H1, the fixes": the holdings of a person).
--
-- What was at fault, and what changes:
--
-- - P2-04.1: `contribution_list` (0035), a function of the owner, gave the country of each accepted
--   application to every context that reaches its contribution, also one made for
--   `applications.read_contribution` alone (a Treasurer), which may not read the application. The country is
--   now given only where the context reaches the application under `applications.read`; elsewhere it is
--   null. Every other column is as 0035 had it.
-- - P2-04.2: `contribution_guard` (0035), a BEFORE trigger, read the application and refused with
--   `contribution_self`, `contribution_accepted` or `contribution_archived` before the policy
--   `contribution_set` checked the reach, and a missing application with `contribution_application`; a
--   context made for `contributions.set` in one season told from those refusals whether an application of
--   another season exists, is accepted, is archived or is its own. In a live context the guard now asks
--   first whether the context reaches the application under `contributions.set` (`application_opens`, as
--   the policies do) and refuses every other case with one refusal, 42501, the one row security gives.
-- - P4-01.3: `claim_person` (0058) wrote the audit entry of each Alumni role it gives only in a live
--   context, and every caller claims outside one: the grant left no entry. The entry is now written every
--   time; outside a context it names the person who claims as its actor (`record_actor` of 0003 keeps the
--   actor a row is given when no context is live, and takes the context's otherwise).
-- - Owed from H1: `lifecycle_holdings` (0063) took whether rows are kept from their table alone, so an
--   invitation to a role the person made that someone accepted, which the erasure keeps since 0065, was
--   counted among the rows that go (group `portal`), and the page of an erasure said more went than the
--   erasure removes. Such an invitation is now counted as kept, in the group `roles`, beside the grant it
--   led to; an invitation nobody accepted, and one the person accepted, are counted as going, as before.
--
-- P2-01.1 (no actor for a suspended person) changes `readActor` of packages/db/src/actor.ts and nothing here.
--
-- Each function below is the one of its last migration (0035, 0058 or 0063), every clause kept, with the
-- change named above.

-- ---------------------------------------------------------------------------------------------------------
-- P2-04.1. 0035. The country goes only to a context that reads the application.
-- ---------------------------------------------------------------------------------------------------------

-- The contributions of a season as the staff page draws them: each accepted application the context reaches
-- under applications.read_contribution or contributions.set, with the person's names, the region of the
-- application, its country only where the context also reaches the application under applications.read,
-- the season's cost there, the state and amount set, and who set it. A Treasurer holds the contribution's
-- permission and not the application's, whose policies would open every answer; names cross here and
-- nothing else does.
create or replace function contribution_list(season uuid)
returns table (
  application uuid,
  person uuid,
  given_name text,
  family_name text,
  region uuid,
  country text,
  cost_minor bigint,
  cost_currency text,
  state text,
  amount_minor bigint,
  currency text,
  set_by_given text,
  set_by_family text,
  set_at timestamptz,
  version integer
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, a.person_id,
         coalesce(nullif(a.core ->> 'givenName', ''), p.given_name),
         coalesce(nullif(a.core ->> 'familyName', ''), p.family_name),
         a.region_id,
         case when public.application_in_reach('applications.read', a.season_id, a.region_id)
           then a.country
         end,
         k.amount_minor, k.currency,
         coalesce(c.state, 'pending'), c.amount_minor, c.currency,
         b.given_name, b.family_name, c.set_at, c.version
    from public.application a
    join public.person p on p.id = a.person_id
    left join public.season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
    left join public.contribution c on c.application_id = a.id
    left join public.person b on b.id = c.set_by
   where a.season_id = contribution_list.season
     and a.status = 'accepted'
     and (public.application_in_reach('applications.read_contribution', a.season_id, a.region_id)
          or public.application_in_reach('contributions.set', a.season_id, a.region_id))
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P2-04.2. 0035. The reach is checked before anything of the application is read.
-- ---------------------------------------------------------------------------------------------------------

-- What no statement may do to a contribution, whoever runs it: in a live context, nothing of an application
-- the context does not reach under contributions.set, refused as row security refuses it, before anything of
-- the application is told; its season is its application's, only an accepted application has one, nobody
-- sets their own, an archived season's do not change; who set it and when are the context's person and the
-- moment. A write outside every context is the seed's.
create or replace function contribution_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent record;
  person uuid := public.ctx_person();
begin
  if public.ctx_live()
     and not coalesce(public.application_opens(new.application_id, 'contributions.set'), false) then
    raise exception 'new row violates row-level security policy for table "contribution"'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.season_id is distinct from old.season_id
       or new.created_at is distinct from old.created_at then
      raise exception 'What a contribution belongs to does not change'
        using errcode = '23514', constraint = 'contribution_guard';
    end if;
  end if;

  select a.season_id, a.person_id, a.status, s.state into parent
    from public.application a
    join public.season s on s.id = a.season_id
   where a.id = new.application_id;
  if not found then
    raise exception 'No such application' using errcode = '23503', constraint = 'contribution_application';
  end if;
  if person is not null and person = parent.person_id then
    raise exception 'Nobody sets their own contribution'
      using errcode = '23514', constraint = 'contribution_self';
  end if;
  if parent.status <> 'accepted' then
    raise exception 'Only an accepted application has a contribution'
      using errcode = '23514', constraint = 'contribution_accepted';
  end if;
  if parent.state = 'archived' then
    raise exception 'The contributions of an archived season do not change'
      using errcode = '23514', constraint = 'contribution_archived';
  end if;

  new.season_id := parent.season_id;
  if public.ctx_live() then
    if person is null then
      raise exception 'A contribution is set by a person'
        using errcode = '23514', constraint = 'contribution_guard';
    end if;
    new.set_by := person;
    new.set_at := now();
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- P4-01.3. 0058. Every Alumni role a claim gives has its audit entry.
-- ---------------------------------------------------------------------------------------------------------

create or replace function claim_person(sub text, email text, given_name text, family_name text, locale text)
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
    select array_agg(distinct coalesce(p.merged_into, p.id)) into imported
      from public.person p
      join public.person_contact c on c.person_id = p.id
     where p.source = 'imported' and p.account_sub is null and c.email = email;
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

-- ---------------------------------------------------------------------------------------------------------
-- Owed from H1. 0063. An invitation the person made that someone accepted is counted as kept.
-- ---------------------------------------------------------------------------------------------------------

-- The counts, to staff who export or delete for the organisation, never of their own data, and only of a
-- person `lifecycle_person_shown` opens. Whether rows are kept is their table's (`lifecycle_kept`), and for
-- an invitation to a role it is the invitation's own, as the erasure (0065) decides it: one the person made
-- that someone else accepted is kept, in the group `roles`; the rest go.
create or replace function lifecycle_holdings(subject uuid)
returns table (entity text, holding text, rows integer, kept boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with own_person as (
    select unnest(public.lifecycle_own_people(lifecycle_holdings.subject)) as id
  ),
  held as (
    select r.entity,
           public.lifecycle_kept(r.entity)
           or (r.entity = 'role_invitation'
               and r.item ->> 'accepted_at' is not null
               and (r.item ->> 'invited_by')::uuid in (select id from own_person)
               and not coalesce((r.item ->> 'accepted_by')::uuid in (select id from own_person), false))
             as kept
      from public.lifecycle_rows(lifecycle_holdings.subject) r
     where (public.lifecycle_exports() or public.lifecycle_deletes())
       and lifecycle_holdings.subject is distinct from public.ctx_person()
       and public.lifecycle_person_shown(lifecycle_holdings.subject)
  )
  select h.entity,
         case when h.kept and not public.lifecycle_kept(h.entity) then 'roles'
              else public.lifecycle_group(h.entity)
         end,
         count(*)::integer,
         h.kept
    from held h
   group by h.entity, h.kept
   order by h.entity, h.kept
$$;
