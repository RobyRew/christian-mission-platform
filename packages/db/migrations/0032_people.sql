-- docs/slices/P2-01.md: the people directory (ADM-03), the historical import (APL-21), the list of known
-- churches (APL-22) and a person's seasons (APL-20).
--
-- What the database holds here, whoever wrote the statements: staff who read the directory read it under
-- `applications.read` for the organisation; a duplicate is folded into another person under
-- `applications.decide` for the organisation, and only one without an account, an application or a role;
-- an account is suspended under `system.manage`, never by its own person; the import writes people without
-- an account and their participations under `system.manage`; the list of churches is written under
-- `seasons.manage` for the organisation or by the import, and no name is both a church and an alias.

-- ---------------------------------------------------------------------------------------------------------
-- A person merged into another, and a suspended account (choices 2 and 3).
-- ---------------------------------------------------------------------------------------------------------

alter table person
  add column merged_into uuid references person (id),
  add column merged_at timestamptz,
  add column suspended_at timestamptz,
  add column suspended_by uuid references person (id),
  add constraint person_merged check ((merged_into is null) = (merged_at is null) and merged_into <> id),
  add constraint person_suspended check ((suspended_at is null) = (suspended_by is null));

create index person_merged_into on person (merged_into) where merged_into is not null;

-- ---------------------------------------------------------------------------------------------------------
-- A person's seasons before the platform (APL-21): what the import writes. Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table participation (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  season_id uuid not null references season (id),
  -- The church as the list of that year wrote it.
  church text check (
    char_length(church) between 1 and 120 and church !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  source text not null default 'imported' check (source in ('imported')),
  created_by uuid default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  constraint participation_once unique (person_id, season_id)
);

create index participation_season on participation (season_id);

alter table participation enable row level security;
alter table participation force row level security;

grant select on participation to app_rw;
grant insert (person_id, season_id, church) on participation to app_rw;
grant update (person_id) on participation to app_rw;
grant delete on participation to app_rw;

create policy participation_own on participation
  for select to app_rw
  using (person_id = ctx_person());
create policy participation_directory on participation
  for select to app_rw
  using (ctx_has('applications.read') or ctx_has('applications.decide') or ctx_has('system.manage'));
create policy participation_import on participation
  for insert to app_rw
  with check (
    ctx_has('system.manage')
    and exists (select from person p where p.id = person_id and p.merged_into is null)
  );
-- A merge moves the participations of the merged person to a person that stands, and drops those of a
-- season the other already has.
create policy participation_merge on participation
  for update to app_rw
  using (
    ctx_has('applications.decide')
    and exists (select from person p where p.id = person_id and p.merged_into is not null)
  )
  with check (
    ctx_has('applications.decide')
    and exists (select from person p where p.id = person_id and p.merged_into is null)
  );
create policy participation_merge_drop on participation
  for delete to app_rw
  using (
    ctx_has('applications.decide')
    and exists (select from person p where p.id = person_id and p.merged_into is not null)
  );
-- The owner's functions read it (application_derive).
create policy participation_owner on participation
  for select to migrator
  using (true);

-- Whom the directory holds: the people the organisation has a reason to know (04 §4.1), who were imported or
-- entered as staff, who sent an application, were granted a role or took part in a season. Someone who only signed up
-- or only began a draft is their own, as their draft is (docs/slices/P1-13.md, decision 2). The owner's, so
-- that it reads the same under every context.
create function person_in_directory(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.person p
     where p.id = person_in_directory.person
       and (p.source in ('imported', 'staff')
            or exists (select from public.application a
                        where a.person_id = p.id and a.submitted_at is not null)
            or exists (select from public.role_assignment s
                         join public.role r on r.key = s.role
                        where s.person_id = p.id and not r.automatic)
            or exists (select from public.participation pa where pa.person_id = p.id))
  )
$$;

revoke execute on function person_in_directory(uuid) from public;
grant execute on function person_in_directory(uuid) to app_rw;

-- Who reads the directory: staff who read applications for the organisation, who merge people, and the
-- import, which finds the people a row names. A context made for a season or a region opens no one here.
create policy person_directory on person
  for select to app_rw
  using (
    (ctx_has('applications.read') or ctx_has('applications.decide') or ctx_has('system.manage'))
    -- The kind is read from the row too: a person the import writes is returned by the statement that
    -- writes it, which the function, reading the statement's snapshot, does not see yet.
    and (source in ('imported', 'staff') or person_in_directory(id))
  );
create policy person_contact_directory on person_contact
  for select to app_rw
  using (
    (ctx_has('applications.read') or ctx_has('applications.decide') or ctx_has('system.manage'))
    and person_in_directory(person_id)
  );

-- The import writes a person without an account, and their address unverified.
grant insert (given_name, family_name, birth_date, country, region_id, city, locale, source)
  on person to app_rw;
create policy person_import on person
  for insert to app_rw
  with check (
    ctx_has('system.manage') and source = 'imported' and account_sub is null and merged_into is null
    and suspended_at is null
  );
grant insert (person_id, email, phone) on person_contact to app_rw;
create policy person_contact_import on person_contact
  for insert to app_rw
  with check (
    ctx_has('system.manage')
    and verified_at is null
    and exists (
      select from person p
       where p.id = person_id and p.source = 'imported' and p.account_sub is null
    )
  );

grant update (merged_into, merged_at, suspended_at, suspended_by) on person to app_rw;

-- A merge changes rows of people without an account; who may merge whom is the guard's below.
create policy person_merge on person
  for update to app_rw
  using (ctx_has('applications.decide') and account_sub is null)
  with check (ctx_has('applications.decide') and account_sub is null);

-- A suspension changes the row of a person with an account, never the actor's own.
create policy person_suspend on person
  for update to app_rw
  using (ctx_has('system.manage') and account_sub is not null and id <> ctx_person())
  with check (ctx_has('system.manage') and account_sub is not null and id <> ctx_person());

-- Whether a person may be folded into another: no account, not merged, no application and no role. The
-- owner's, so that it reads the same under every context.
create function person_mergeable(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select from public.person p
     where p.id = person_mergeable.person
       and p.account_sub is null
       and p.merged_into is null
       and not exists (select from public.application a where a.person_id = p.id)
       and not exists (select from public.role_assignment s where s.person_id = p.id)
  )
$$;

-- Whether a person can take another in: one that stands, not merged itself.
create function person_stands(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select from public.person p where p.id = person_stands.person and p.merged_into is null)
$$;

revoke execute on function person_mergeable(uuid), person_stands(uuid) from public;
grant execute on function person_mergeable(uuid), person_stands(uuid) to app_rw;

-- The rules of a merge and of a suspension, for every role but one that passes row security (the seed).
-- A merge sets `merged_into` on a mergeable person, towards one that stands; a person merged into the one
-- being merged follows it to its new place. A suspension is set and lifted by someone else who holds
-- `system.manage`, and names who set it.
create function person_directory_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  );
begin
  if bypass then
    return new;
  end if;

  if new.merged_into is distinct from old.merged_into or new.merged_at is distinct from old.merged_at then
    if not public.ctx_has('applications.decide') then
      raise exception 'People are merged under applications.decide for the organisation'
        using errcode = '42501';
    end if;
    if old.merged_into is null then
      if new.merged_into is null
         or not public.person_mergeable(old.id)
         or not public.person_stands(new.merged_into) then
        raise exception 'Only a person without an account, an application or a role is merged, into one that stands'
          using errcode = '23514', constraint = 'person_merge';
      end if;
    elsif new.merged_into is distinct from (
      select p.merged_into from public.person p where p.id = old.merged_into
    ) or new.merged_at is distinct from old.merged_at then
      raise exception 'A merged person only follows the person it was merged into'
        using errcode = '23514', constraint = 'person_merge';
    end if;
  end if;

  if new.suspended_at is distinct from old.suspended_at or new.suspended_by is distinct from old.suspended_by then
    if not public.ctx_has('system.manage') or old.id = public.ctx_person() then
      raise exception 'An account is suspended under system.manage, never by its own person'
        using errcode = '42501';
    end if;
    if new.suspended_at is not null and new.suspended_by is distinct from public.ctx_person() then
      raise exception 'A suspension names who set it' using errcode = '23514', constraint = 'person_suspended';
    end if;
  end if;
  return new;
end
$$;

create trigger person_directory_guard
  before update on person
  for each row execute function person_directory_guard();
alter table person enable always trigger person_directory_guard;

-- No person for a suspended account: the guard of `app` then refuses it every permission.
create or replace function person_of_account(sub text) returns uuid
language sql stable security definer
set search_path = ''
as $$
  select id from public.person where account_sub = sub and suspended_at is null
$$;

-- The person of an account (0021_application.sql, decision 2), with two changes: a suspended person is
-- refused, and an imported address that belongs to a merged record leads to the person it was merged into,
-- when that person is imported and has no account.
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

-- Someone who took part in a season before comes back, as someone with an earlier application does.
create or replace function application_derive() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  born date := public.day_of(new.core ->> 'birthDate');
  first_day date;
begin
  new.country := case when new.core ->> 'country' ~ '^[A-Z]{2}$' then new.core ->> 'country' end;
  select cr.region_id into new.region_id from public.country_region cr where cr.country = new.country;
  if not found then
    new.region_id := null;
  end if;

  select s.starts_on into first_day from public.season s where s.id = new.season_id;
  -- Full years on the season's first day; a birthday of 29 February turns on 1 March in a common year.
  new.minor := coalesce(born is not null and first_day is not null
                        and extract(year from age(first_day, born)) < 18, false);

  new.returnee := exists (
      select from public.application earlier
       where earlier.person_id = new.person_id
         and earlier.id <> new.id
         and earlier.submitted_at is not null
    )
    or exists (select from public.person p where p.id = new.person_id and p.source = 'imported')
    or exists (
      select from public.participation pa
       where pa.person_id = new.person_id and pa.season_id <> new.season_id
    );
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The known churches (APL-22). Class C1: the names of churches, no person; no row security, as the regions.
-- ---------------------------------------------------------------------------------------------------------

create table church (
  id uuid primary key default gen_random_uuid(),
  name text not null check (
    char_length(name) between 2 and 120 and name = btrim(name) and name !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  -- The name as it is compared (`fold_text`), written by the guard.
  folded text not null default '',
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index church_folded on church (folded);

-- A spelling merged into a church: it is no longer suggested, and still names that church.
create table church_alias (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references church (id) on delete cascade,
  name text not null check (
    char_length(name) between 2 and 120 and name = btrim(name) and name !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  folded text not null default '',
  created_at timestamptz not null default now()
);

create unique index church_alias_folded on church_alias (folded);
create index church_alias_church on church_alias (church_id);

grant select on church, church_alias to app_rw;
grant insert (name), update (name, version, updated_at), delete on church to app_rw;
grant insert (church_id, name), update (church_id), delete on church_alias to app_rw;

-- Who writes the list, for every role but one that passes row security (the seed): seasons.manage held for
-- the organisation, or the import under system.manage. The folded name is written here, and a name that is
-- the other table's is refused as a unique one is.
create function church_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not (public.ctx_has('seasons.manage') or public.ctx_has('system.manage'))
     and not exists (
       select from pg_catalog.pg_roles
        where rolname = current_user and (rolsuper or rolbypassrls)
     ) then
    raise exception 'The churches are written under seasons.manage for the organisation'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.folded := public.fold_text(new.name);
  if new.folded = '' then
    raise exception 'A church has a name' using errcode = '23514', constraint = 'church_name';
  end if;
  if tg_table_name = 'church' then
    if exists (select from public.church_alias a where a.folded = new.folded) then
      raise exception 'The name is another church''s' using errcode = '23505', constraint = 'church_name_taken';
    end if;
  elsif exists (select from public.church c where c.folded = new.folded) then
    raise exception 'The name is another church''s' using errcode = '23505', constraint = 'church_name_taken';
  end if;
  return new;
end
$$;

create trigger church_guard
  before insert or update or delete on church
  for each row execute function church_guard();
alter table church enable always trigger church_guard;

create trigger church_alias_guard
  before insert or update or delete on church_alias
  for each row execute function church_guard();
alter table church_alias enable always trigger church_alias_guard;
