-- Applications (docs/slices/P1-12.md; docs/plan/01-product.md APL-01 to APL-14;
-- docs/plan/03-data-and-permissions.md §1, §2 and rows 5 to 9 of §5): the application itself, its history,
-- consents, the guardian's consent by a link, dependents, file answers, and the four kinds of sensitive
-- answers, each sealed under its own key.
--
-- What the database holds here, whoever wrote the statements: one application per person and season; the
-- moves of its status; that the applicant alone changes the answers, in a context of their own, and only
-- until review starts; that a season takes applications only while its registration is open; that a minor
-- is not accepted without a guardian's consent; that a consent is never changed; that a sensitive value is
-- sealed under the key that seals new rows of its kind; that the applicant never reads back the guardian's
-- details or the pastor's contact (row 9 of the matrix).

-- ---------------------------------------------------------------------------------------------------------
-- What an application copies to its person (decision 26).
-- ---------------------------------------------------------------------------------------------------------

alter table person
  add column region_id uuid references region (id),
  add column tshirt_size text check (tshirt_size in ('xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl')),
  add column tshirt_fit text check (tshirt_fit in ('fitted', 'straight'));

alter table person_contact
  add column phone text check (phone ~ '^\+[1-9][0-9]{7,14}$');

grant update (given_name, family_name, birth_date, country, region_id, city, tshirt_size, tshirt_fit, updated_at)
  on person to app_rw;
grant update (phone, updated_at) on person_contact to app_rw;

-- A person changes their own row in a context made for no permission: a context made for a permission
-- acts on other people.
create policy person_own_update on person
  for update to app_rw
  using (id = ctx_person() and ctx_purpose() is null)
  with check (id = ctx_person() and ctx_purpose() is null);

create policy person_contact_own_update on person_contact
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null)
  with check (person_id = ctx_person() and ctx_purpose() is null);

-- ---------------------------------------------------------------------------------------------------------
-- A person for an account (decision 2).
-- ---------------------------------------------------------------------------------------------------------

-- The function below is the owner's, and forced row security holds for the owner (0009): what it writes
-- and reads it does through these policies and no other.
create policy person_owner_claim on person
  for insert to migrator
  with check (source = 'self' and account_sub is not null);
create policy person_owner_link on person
  for update to migrator
  using (source = 'imported' and account_sub is null)
  with check (source = 'imported' and account_sub is not null);
create policy person_contact_owner on person_contact
  for all to migrator
  using (true)
  with check (true);

-- The person of an account, made or linked when there is none: (a) the person the account is linked to,
-- whose address becomes `email`, verified now; (b) else the one imported person without an account whose
-- address is `email`, who is linked; (c) else, with both names, a new person; (d) else null. `email` is
-- the provider's verified claim, never a form's value. An address another person holds verified is
-- refused with the constraint's name and never the address.
create function claim_person(sub text, email text, given_name text, family_name text, locale text)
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

  if found is null then
    select array_agg(p.id) into imported
      from public.person p
      join public.person_contact c on c.person_id = p.id
     where p.source = 'imported' and p.account_sub is null and c.email = email;
    if cardinality(imported) = 1 then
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

revoke execute on function claim_person(text, text, text, text, text) from public;
grant execute on function claim_person(text, text, text, text, text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Whether a season takes applications now (decisions 4 and 19): registration is open, and today, in the
-- season's own time zone, lies inside its registration days.
-- ---------------------------------------------------------------------------------------------------------

create function season_accepts_applications(season uuid) returns boolean
language sql stable
as $$
  select exists (
    select
      from public.season s
     where s.id = season_accepts_applications.season
       and s.state = 'registration_open'
       and (now() at time zone s.time_zone)::date
           between s.registration_opens_on and s.registration_closes_on
  )
$$;

grant execute on function season_accepts_applications(uuid) to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The application (decisions 3, 4, 10 to 12, 15). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table application (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  person_id uuid not null references person (id),
  status text not null default 'draft' check (
    status in ('draft', 'submitted', 'in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn')
  ),
  -- The published version of the season's questions these answers answer (decision 12).
  form_definition_id uuid not null references form_definition (id),
  -- The core answers and, until sending, the consents' answers (decision 7): class C2, no sealed value.
  core jsonb not null default '{}' check (
    jsonb_typeof(core) = 'object' and octet_length(core::text) <= 65536
  ),
  -- The answers to the season's questions that are not marked sensitive, under the questions' keys.
  extra jsonb not null default '{}' check (
    jsonb_typeof(extra) = 'object' and octet_length(extra::text) <= 786432
  ),
  -- The furthest step reached.
  step text check (
    step in (
      'about', 'contact', 'church', 'help', 'health', 'guardian', 'dependents', 'season', 'consents', 'review'
    )
  ),
  -- Derived at every write (application_derive): never written by a service.
  minor boolean not null default false,
  returnee boolean not null default false,
  country text check (country ~ '^[A-Z]{2}$'),
  region_id uuid references region (id),
  idempotency_key uuid unique,
  submitted_at timestamptz,
  withdrawn_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_one_per_season unique (season_id, person_id),
  constraint application_sent check ((status = 'draft') = (submitted_at is null)),
  constraint application_idempotency check ((submitted_at is null) = (idempotency_key is null)),
  constraint application_withdrawn check ((status = 'withdrawn') = (withdrawn_at is not null))
);

create index application_season_status on application (season_id, status);
create index application_region on application (region_id);
create index application_person on application (person_id);

alter table application enable row level security;
alter table application force row level security;

grant select on application to app_rw;
grant insert (season_id, person_id, form_definition_id, core, extra, step) on application to app_rw;
grant update (status, form_definition_id, core, extra, step, idempotency_key, submitted_at, withdrawn_at,
              version, updated_at)
  on application to app_rw;

create policy application_own on application
  for select to app_rw
  using (person_id = ctx_person());
create policy application_own_insert on application
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null and status = 'draft');
create policy application_own_update on application
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null)
  with check (person_id = ctx_person() and ctx_purpose() is null);

-- Staff who record a guardian's consent given by phone or on paper read the application they record it
-- for (row 7 of the matrix): the whole organisation's, or those of the seasons the context reaches.
create policy application_record_consent on application
  for select to app_rw
  using (
    ctx_for('applications.record_consent')
    and (ctx_has('applications.record_consent') or season_id = any (ctx_seasons()))
  );

-- The functions and triggers of this file are the owner's; forced row security holds for the owner.
create policy application_owner on application
  for select to migrator
  using (true);

-- The day a text names, or null when it names none.
create function day_of(value text) returns date
language plpgsql immutable
as $$
begin
  if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return null;
  end if;
  return value::date;
exception when others then
  return null;
end
$$;

-- What a row says about its person without anyone typing it: the country and its region, whether the
-- person is a minor on the season's first day, and whether they come back. The owner's function, so that
-- it reads the same under every context.
create function application_derive() returns trigger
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
    or exists (select from public.person p where p.id = new.person_id and p.source = 'imported');
  return new;
end
$$;

create trigger application_derive
  before insert or update on application
  for each row execute function application_derive();
alter table application enable always trigger application_derive;

-- A consent is a record: one row per answer, never changed (decision 18). Class C2.
create table consent (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  application_id uuid references application (id),
  kind text not null check (
    kind in (
      'privacy', 'conduct', 'photo', 'newsletter',
      'guardian_processing', 'guardian_rules', 'guardian_photo', 'guardian_chat'
    )
  ),
  -- The text that was shown: a published revision of a page, or a text of the messages by its digest.
  text_ref text not null check (
    text_ref ~ '^(page:[a-z0-9-]{1,60}@[0-9a-f-]{36}|text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16})$'
  ),
  locale text not null check (locale in ('en', 'ro', 'es')),
  given boolean not null,
  given_by text not null check (given_by in ('self', 'guardian')),
  -- The staff member who recorded a guardian's consent given by phone or on paper.
  recorded_by uuid references person (id),
  created_at timestamptz not null default now(),
  constraint consent_guardian_kinds check ((given_by = 'guardian') = (kind like 'guardian\_%')),
  constraint consent_recorded check (recorded_by is null or given_by = 'guardian')
);

create index consent_application on consent (application_id, kind, created_at);

alter table consent enable row level security;
alter table consent force row level security;

grant select on consent to app_rw;
grant insert (person_id, application_id, kind, text_ref, locale, given, given_by, recorded_by)
  on consent to app_rw;

create policy consent_own on consent
  for select to app_rw
  using (person_id = ctx_person());
create policy consent_own_insert on consent
  for insert to app_rw
  with check (
    person_id = ctx_person()
    and ctx_purpose() is null
    and given_by = 'self'
    and recorded_by is null
    and (
      application_id is null
      or exists (select from application a where a.id = application_id and a.person_id = ctx_person())
    )
  );
create policy consent_record on consent
  for insert to app_rw
  with check (
    ctx_for('applications.record_consent')
    and given_by = 'guardian'
    and recorded_by = ctx_person()
    and exists (
      select from application a
       where a.id = application_id
         and a.person_id = consent.person_id
         and (ctx_has('applications.record_consent') or a.season_id = any (ctx_seasons()))
    )
  );
-- The owner's functions write a guardian's answers given by a link, and read whether consent stands.
create policy consent_guardian on consent
  for insert to migrator
  with check (given_by = 'guardian' and recorded_by is null);
create policy consent_owner on consent
  for select to migrator
  using (true);

-- Rows that are records: nothing changes or removes one but the retention job (P4-02).
create function application_record_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and public.ctx_system() = 'retention' then
    return old;
  end if;
  raise exception 'A record of an application is kept as it was written'
    using errcode = '23514', constraint = tg_table_name || '_guard';
end
$$;

create trigger consent_guard
  before update or delete on consent
  for each row execute function application_record_guard();
create trigger consent_guard_truncate
  before truncate on consent
  for each statement execute function application_record_guard();
alter table consent enable always trigger consent_guard;
alter table consent enable always trigger consent_guard_truncate;

-- Whether a guardian's consent stands for an application (decision 22): its latest answers to the two
-- required questions are both yes.
create function application_guardian_consent(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce((
           select c.given from public.consent c
            where c.application_id = application_guardian_consent.application
              and c.kind = 'guardian_processing'
            order by c.created_at desc, c.id desc limit 1
         ), false)
     and coalesce((
           select c.given from public.consent c
            where c.application_id = application_guardian_consent.application
              and c.kind = 'guardian_rules'
            order by c.created_at desc, c.id desc limit 1
         ), false)
$$;

revoke execute on function application_guardian_consent(uuid) from public;
grant execute on function application_guardian_consent(uuid) to app_rw;

-- What no statement may do to an application, whoever runs it (decisions 4, 12 and 23).
create function application_guard() returns trigger
language plpgsql
as $$
declare
  person uuid := public.ctx_person();
  system text := public.ctx_system();
  purpose text := public.ctx_purpose();
  own boolean;
  definition record;
  before_version integer;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The applications are not truncated'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if tg_op = 'DELETE' then
    if system is distinct from 'retention' then
      raise exception 'An application is removed by the retention job alone'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return old;
  end if;

  -- The version of the questions: published, of this season, an application's.
  if tg_op = 'INSERT' or new.form_definition_id is distinct from old.form_definition_id then
    select d.season_id, d.kind, d.status, d.version into definition
      from public.form_definition d where d.id = new.form_definition_id;
    if definition.season_id is distinct from new.season_id
       or definition.kind is distinct from 'application'
       or definition.status is distinct from 'published' then
      raise exception 'An application answers a published version of its own season''s questions'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- With no context at all only a role that passes row security writes: the seed.
    if person is null and system is null then
      return new;
    end if;
    if system is not null or person is distinct from new.person_id or purpose is not null then
      raise exception 'An application is begun by its own person, in a context of their own'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status <> 'draft' then
      raise exception 'An application begins as a draft'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if not public.season_accepts_applications(new.season_id) then
      raise exception 'The season takes no applications now'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.season_id is distinct from old.season_id
     or new.person_id is distinct from old.person_id
     or new.created_at is distinct from old.created_at then
    raise exception 'What an application is does not change: its person and its season'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'Every write of an application raises its version by one'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  if system is not null then
    raise exception 'No job changes an application'
      using errcode = '23514', constraint = 'application_guard';
  end if;

  if new.form_definition_id is distinct from old.form_definition_id then
    select d.version into before_version from public.form_definition d where d.id = old.form_definition_id;
    if old.status <> 'draft' or definition.version <= before_version then
      raise exception 'A draft moves to a later version of the questions; a sent application keeps its version'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  own := person is not null and person = old.person_id and purpose is null;

  if new.status is distinct from old.status then
    if not (
         (old.status = 'draft' and new.status = 'submitted')
      or (old.status in ('submitted', 'in_review', 'waitlisted', 'accepted') and new.status = 'withdrawn')
      or (old.status = 'submitted' and new.status in ('in_review', 'accepted', 'waitlisted', 'declined'))
      or (old.status = 'in_review' and new.status in ('accepted', 'waitlisted', 'declined'))
      or (old.status = 'waitlisted' and new.status in ('accepted', 'declined'))
    ) then
      raise exception 'An application does not move that way'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if new.status = 'submitted' then
      if person is not null and not own then
        raise exception 'An application is sent by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
      if person is not null and not public.season_accepts_applications(new.season_id) then
        raise exception 'The season takes no applications now'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    elsif new.status = 'withdrawn' then
      if person is not null and not own and purpose is distinct from 'applications.decide' then
        raise exception 'An application is withdrawn by its own person, or by staff who decide applications'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    else
      -- Review, acceptance, the waiting list and a refusal are staff's, and never on one's own application.
      if person is not null and (purpose is distinct from 'applications.decide' or person = old.person_id) then
        raise exception 'An application is decided by staff, in a context made for it, and never by its own person'
          using errcode = '23514', constraint = 'application_guard';
      end if;
    end if;
    if new.status = 'accepted' and new.minor
       and not public.application_guardian_consent(new.id) then
      raise exception 'A minor is not accepted without a guardian''s consent'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;

  -- The answers are the applicant's, in a context of their own, until review starts.
  if new.core is distinct from old.core
     or new.extra is distinct from old.extra
     or new.step is distinct from old.step
     or new.form_definition_id is distinct from old.form_definition_id then
    if person is not null and not own then
      raise exception 'The answers of an application are changed by its own person'
        using errcode = '23514', constraint = 'application_guard';
    end if;
    if old.status not in ('draft', 'submitted') then
      raise exception 'The answers of an application change until review starts'
        using errcode = '23514', constraint = 'application_guard';
    end if;
  end if;
  return new;
end
$$;

-- Named so that it runs after application_derive (triggers of one event run in the order of their
-- names): the guard reads `minor` as derived.
create trigger application_guard
  before insert or update or delete on application
  for each row execute function application_guard();
create trigger application_guard_truncate
  before truncate on application
  for each statement execute function application_guard();
alter table application enable always trigger application_guard;
alter table application enable always trigger application_guard_truncate;

-- The Applicant role comes with the draft (decision 5): an assignment of `applicant` in the season, from
-- nobody, unless one stands. An automatic role is never granted by hand (0013), so this row has a policy
-- of its own.
create policy role_assignment_applicant on role_assignment
  for insert to app_rw
  with check (
    person_id = ctx_person()
    and ctx_purpose() is null
    and role = 'applicant'
    and scope_type = 'season'
    and granted_by is null
    and delegated_from is null
    and reason is null
    and ends_at is null
    and revoked_at is null
    and revoked_by is null
    and active
    and exists (
      select from application a
       where a.person_id = role_assignment.person_id and a.season_id = role_assignment.season_id
    )
  );

create function application_applicant_role() returns trigger
language plpgsql
as $$
begin
  if not exists (
    select from public.role_assignment a
     where a.person_id = new.person_id
       and a.role = 'applicant'
       and a.scope_type = 'season'
       and a.season_id = new.season_id
       and a.active
       and a.revoked_at is null
       and a.starts_at <= now()
       and (a.ends_at is null or a.ends_at > now())
  ) then
    insert into public.role_assignment (person_id, role, scope_type, season_id)
    values (new.person_id, 'applicant', 'season', new.season_id);
  end if;
  return null;
end
$$;

create trigger application_applicant_role
  after insert on application
  for each row execute function application_applicant_role();
alter table application enable always trigger application_applicant_role;

-- ---------------------------------------------------------------------------------------------------------
-- The history of an application (decision 27). Class C2. Names of fields, never values.
-- ---------------------------------------------------------------------------------------------------------

create table application_event (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references application (id),
  kind text not null check (
    kind in (
      'created', 'submitted', 'edited', 'withdrawn',
      'guardian_requested', 'guardian_consented', 'guardian_declined', 'guardian_recorded'
    )
  ),
  from_status text check (
    from_status in ('draft', 'submitted', 'in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn')
  ),
  to_status text check (
    to_status in ('draft', 'submitted', 'in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn')
  ),
  fields text[] not null default '{}' check (
    cardinality(fields) <= 60 and array_to_string(fields, '') ~ '^[A-Za-z0-9_.]*$'
  ),
  actor_person uuid default ctx_person() references person (id),
  actor_system text default ctx_system(),
  created_at timestamptz not null default now(),
  constraint application_event_actor check (num_nonnulls(actor_person, actor_system) = 1)
);

create index application_event_application on application_event (application_id, created_at);

alter table application_event enable row level security;
alter table application_event force row level security;

grant select on application_event to app_rw;
grant insert (application_id, kind, from_status, to_status, fields) on application_event to app_rw;

create policy application_event_own on application_event
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy application_event_own_insert on application_event
  for insert to app_rw
  with check (
    ctx_purpose() is null
    and kind in ('created', 'submitted', 'edited', 'withdrawn')
    and exists (select from application a where a.id = application_id and a.person_id = ctx_person())
  );
create policy application_event_record_consent on application_event
  for insert to app_rw
  with check (
    ctx_for('applications.record_consent')
    and kind = 'guardian_recorded'
    and exists (
      select from application a
       where a.id = application_id
         and (ctx_has('applications.record_consent') or a.season_id = any (ctx_seasons()))
    )
  );
create policy application_event_guardian on application_event
  for insert to migrator
  with check (kind in ('guardian_requested', 'guardian_consented', 'guardian_declined'));

create trigger application_event_guard
  before update or delete on application_event
  for each row execute function application_record_guard();
create trigger application_event_guard_truncate
  before truncate on application_event
  for each statement execute function application_record_guard();
alter table application_event enable always trigger application_event_guard;
alter table application_event enable always trigger application_event_guard_truncate;

-- ---------------------------------------------------------------------------------------------------------
-- Dependents and file answers (decisions 25 and 28). Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table dependent (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references application (id),
  position smallint not null check (position between 0 and 5),
  name text not null check (char_length(name) between 1 and 100 and name !~ '[\u0001-\u001F\u007F-\u009F]'),
  age smallint not null check (age between 0 and 17),
  tshirt_size text not null check (tshirt_size in ('2-4', '5-6', '7-8', '9-11', '12-14')),
  constraint dependent_position unique (application_id, position)
);

alter table dependent enable row level security;
alter table dependent force row level security;

grant select, insert, delete on dependent to app_rw;
grant update (name, age, tshirt_size) on dependent to app_rw;

-- Whether the context is the applicant's own and the application may still be changed by them.
create function application_editable(application uuid) returns boolean
language sql stable
as $$
  select public.ctx_purpose() is null
     and exists (
       select from public.application a
        where a.id = application_editable.application
          and a.person_id = public.ctx_person()
          and a.status in ('draft', 'submitted')
     )
$$;

grant execute on function application_editable(uuid) to app_rw;

create policy dependent_own on dependent
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy dependent_own_insert on dependent
  for insert to app_rw
  with check (application_editable(application_id));
create policy dependent_own_update on dependent
  for update to app_rw
  using (application_editable(application_id))
  with check (application_editable(application_id));
create policy dependent_own_delete on dependent
  for delete to app_rw
  using (application_editable(application_id));

create table document (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references application (id),
  question_key text not null check (question_key ~ '^q[a-z0-9]{10}$'),
  asset_id uuid not null references media_asset (id),
  uploaded_by uuid not null references person (id),
  created_at timestamptz not null default now(),
  constraint document_one_per_question unique (application_id, question_key)
);

alter table document enable row level security;
alter table document force row level security;

grant select, insert, delete on document to app_rw;

create policy document_own on document
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy document_own_insert on document
  for insert to app_rw
  with check (application_editable(application_id) and uploaded_by = ctx_person());
create policy document_own_delete on document
  for delete to app_rw
  using (application_editable(application_id));

-- ---------------------------------------------------------------------------------------------------------
-- The four kinds of sensitive answers (decisions 7 and 17). Class C3: a key and a sealed value in every
-- row, and nothing else of the answer.
-- ---------------------------------------------------------------------------------------------------------

-- A row is sealed under the key that seals new rows of its kind: a retired key, and a key of another
-- kind, are refused for every role. The kind is the trigger's argument.
create function c3_key_current() returns trigger
language plpgsql
as $$
begin
  if not exists (
    select from public.c3_key k
     where k.id = new.key_id and k.kind = tg_argv[0] and k.retired_at is null
  ) then
    raise exception 'A sensitive value is sealed under the current key of its kind'
      using errcode = '23514', constraint = 'c3_key_current';
  end if;
  return new;
end
$$;

create table application_medical (
  id uuid primary key,
  application_id uuid not null references application (id),
  key_id uuid not null references c3_key (id),
  sealed bytea not null,
  -- Whether the value passed the rules of sending when it was saved: read without opening anything.
  complete boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_medical_one unique (application_id)
);

create table application_pastor (
  id uuid primary key,
  application_id uuid not null references application (id),
  key_id uuid not null references c3_key (id),
  sealed bytea not null,
  complete boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_pastor_one unique (application_id)
);

create table application_guardian (
  id uuid primary key,
  application_id uuid not null references application (id),
  -- The guardian's details as the applicant typed them, or the evidence of a consent.
  part text not null check (part in ('details', 'evidence')),
  key_id uuid not null references c3_key (id),
  sealed bytea not null,
  complete boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index application_guardian_details on application_guardian (application_id)
  where part = 'details';
create index application_guardian_application on application_guardian (application_id);

create table application_sensitive_answer (
  id uuid primary key,
  application_id uuid not null references application (id),
  question_key text not null check (question_key ~ '^q[a-z0-9]{10}$'),
  key_id uuid not null references c3_key (id),
  sealed bytea not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_sensitive_answer_one unique (application_id, question_key)
);

create trigger c3_key_current
  before insert or update of key_id, sealed on application_medical
  for each row execute function c3_key_current('medical');
create trigger c3_key_current
  before insert or update of key_id, sealed on application_pastor
  for each row execute function c3_key_current('pastor');
create trigger c3_key_current
  before insert or update of key_id, sealed on application_guardian
  for each row execute function c3_key_current('guardian');
create trigger c3_key_current
  before insert or update of key_id, sealed on application_sensitive_answer
  for each row execute function c3_key_current('sensitive_answer');
alter table application_medical enable always trigger c3_key_current;
alter table application_pastor enable always trigger c3_key_current;
alter table application_guardian enable always trigger c3_key_current;
alter table application_sensitive_answer enable always trigger c3_key_current;

alter table application_medical enable row level security;
alter table application_medical force row level security;
alter table application_pastor enable row level security;
alter table application_pastor force row level security;
alter table application_guardian enable row level security;
alter table application_guardian force row level security;
alter table application_sensitive_answer enable row level security;
alter table application_sensitive_answer force row level security;

grant select on application_medical, application_pastor, application_guardian, application_sensitive_answer
  to app_rw;
grant insert (id, application_id, key_id, sealed, complete) on application_medical to app_rw;
grant insert (id, application_id, key_id, sealed, complete) on application_pastor to app_rw;
grant insert (id, application_id, part, key_id, sealed, complete) on application_guardian to app_rw;
grant insert (id, application_id, question_key, key_id, sealed) on application_sensitive_answer to app_rw;
grant update (key_id, sealed, complete, updated_at) on application_medical to app_rw;
grant update (key_id, sealed, updated_at) on application_sensitive_answer to app_rw;
grant delete on application_sensitive_answer to app_rw;

-- The applicant reads, writes and changes their own medical answers and their own sensitive answers.
create policy application_medical_own on application_medical
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy application_medical_own_insert on application_medical
  for insert to app_rw
  with check (application_editable(application_id));
create policy application_medical_own_update on application_medical
  for update to app_rw
  using (application_editable(application_id))
  with check (application_editable(application_id));

create policy application_sensitive_answer_own on application_sensitive_answer
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy application_sensitive_answer_own_insert on application_sensitive_answer
  for insert to app_rw
  with check (application_editable(application_id));
create policy application_sensitive_answer_own_update on application_sensitive_answer
  for update to app_rw
  using (application_editable(application_id))
  with check (application_editable(application_id));
create policy application_sensitive_answer_own_delete on application_sensitive_answer
  for delete to app_rw
  using (application_editable(application_id));

-- The pastor's contact and the guardian's details are written by the applicant and never read back by
-- them (row 9 of the matrix): an insert, and no policy of select, update or delete for their own context.
create policy application_pastor_own_insert on application_pastor
  for insert to app_rw
  with check (application_editable(application_id));
create policy application_guardian_own_insert on application_guardian
  for insert to app_rw
  with check (part = 'details' and application_editable(application_id));

-- Staff who record a guardian's consent write its evidence (decision 22).
create policy application_guardian_evidence_record on application_guardian
  for insert to app_rw
  with check (
    part = 'evidence'
    and ctx_for('applications.record_consent')
    and exists (
      select from application a
       where a.id = application_id
         and (ctx_has('applications.record_consent') or a.season_id = any (ctx_seasons()))
    )
  );

-- The owner's functions and triggers below: what replaces a group, what says whether a group was given,
-- what opens the guardian's details for a request, what writes the evidence of a link.
create policy application_medical_owner on application_medical
  for select to migrator
  using (true);
create policy application_pastor_owner on application_pastor
  for select to migrator
  using (true);
create policy application_pastor_owner_delete on application_pastor
  for delete to migrator
  using (true);
create policy application_guardian_owner on application_guardian
  for select to migrator
  using (part = 'details');
create policy application_guardian_owner_delete on application_guardian
  for delete to migrator
  using (part = 'details');
create policy application_guardian_evidence_owner on application_guardian
  for insert to migrator
  with check (part = 'evidence');

-- A new group replaces the one it follows: the applicant, who cannot read the old row, cannot remove it
-- either, so the database removes it as the new one arrives. A statement the policies refuse undoes this
-- with itself.
create function c3_part_replace() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_table_name = 'application_pastor' then
    delete from public.application_pastor p where p.application_id = new.application_id;
  elsif new.part = 'details' then
    delete from public.application_guardian g
     where g.application_id = new.application_id and g.part = 'details';
  end if;
  return new;
end
$$;

create trigger c3_part_replace
  before insert on application_pastor
  for each row execute function c3_part_replace();
create trigger c3_part_replace
  before insert on application_guardian
  for each row execute function c3_part_replace();
alter table application_pastor enable always trigger c3_part_replace;
alter table application_guardian enable always trigger c3_part_replace;

-- The evidence of a consent is kept as it was written; the details are replaced, never changed.
create function application_guardian_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The guardians'' rows are not truncated'
      using errcode = '23514', constraint = 'application_guardian_guard';
  end if;
  if tg_op = 'DELETE' and (old.part = 'details' or public.ctx_system() = 'retention') then
    return old;
  end if;
  raise exception 'A guardian''s row is replaced or kept, never changed'
    using errcode = '23514', constraint = 'application_guardian_guard';
end
$$;

create trigger application_guardian_guard
  before update or delete on application_guardian
  for each row execute function application_guardian_guard();
create trigger application_guardian_guard_truncate
  before truncate on application_guardian
  for each statement execute function application_guardian_guard();
alter table application_guardian enable always trigger application_guardian_guard;
alter table application_guardian enable always trigger application_guardian_guard_truncate;

-- When an edit makes the applicant an adult on the season's first day, the guardian's details go with it
-- (04 §4.1): the applicant's own context holds no right to remove them.
create function application_guardian_clear() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.application_guardian g where g.application_id = new.id and g.part = 'details';
  return null;
end
$$;

create trigger application_guardian_clear
  after update on application
  for each row when (old.minor and not new.minor)
  execute function application_guardian_clear();
alter table application enable always trigger application_guardian_clear;

-- Whether each group was given, whether it passed the rules of sending and when it was written: never a
-- key or a sealed value. Rows only for the application's own person, in a context of their own.
create function application_part_state(application uuid)
returns table (part text, complete boolean, written_at timestamptz)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with own as (
    select a.id from public.application a
     where a.id = application_part_state.application
       and a.person_id = public.ctx_person()
       and public.ctx_purpose() is null
  )
  select 'medical', m.complete, m.updated_at
    from public.application_medical m join own on own.id = m.application_id
  union all
  select 'pastor', p.complete, p.updated_at
    from public.application_pastor p join own on own.id = p.application_id
  union all
  select 'guardian', g.complete, g.updated_at
    from public.application_guardian g join own on own.id = g.application_id
   where g.part = 'details'
$$;

revoke execute on function application_part_state(uuid) from public;
grant execute on function application_part_state(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The guardian's consent by a link (decision 22). Class C2. The token is never stored: its SHA-256 is.
-- ---------------------------------------------------------------------------------------------------------

create table guardian_consent_request (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references application (id),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  locale text not null check (locale in ('en', 'ro', 'es')),
  -- The applicant who sent the application or asked for the link again.
  created_by uuid not null references person (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz,
  superseded_at timestamptz,
  outcome text check (outcome in ('given', 'declined')),
  constraint guardian_consent_request_outcome check ((used_at is null) = (outcome is null))
);

-- One live request for an application.
create unique index guardian_consent_request_live on guardian_consent_request (application_id)
  where used_at is null and superseded_at is null;
create index guardian_consent_request_application on guardian_consent_request (application_id, created_at);

alter table guardian_consent_request enable row level security;
alter table guardian_consent_request force row level security;

grant select (id, application_id, locale, created_by, created_at, expires_at, used_at, superseded_at, outcome)
  on guardian_consent_request to app_rw;

create policy guardian_request_own on guardian_consent_request
  for select to app_rw
  using (exists (select from application a where a.id = application_id and a.person_id = ctx_person()));
create policy guardian_request_owner on guardian_consent_request
  for all to migrator
  using (true)
  with check (true);

-- A request changes in two ways, each once: it is superseded, or it is used with its outcome.
create function guardian_consent_request_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'The requests are not truncated'
      using errcode = '23514', constraint = 'guardian_consent_request_guard';
  end if;
  if tg_op = 'DELETE' then
    if public.ctx_system() is distinct from 'retention' then
      raise exception 'A request is removed by the retention job alone'
        using errcode = '23514', constraint = 'guardian_consent_request_guard';
    end if;
    return old;
  end if;
  if (to_jsonb(new) - array['used_at', 'outcome', 'superseded_at'])
       <> (to_jsonb(old) - array['used_at', 'outcome', 'superseded_at'])
     or old.used_at is not null
     or old.superseded_at is not null
     or (new.used_at is not null) = (new.superseded_at is not null) then
    raise exception 'A request is superseded once, or used once with its outcome'
      using errcode = '23514', constraint = 'guardian_consent_request_guard';
  end if;
  return new;
end
$$;

create trigger guardian_consent_request_guard
  before update or delete on guardian_consent_request
  for each row execute function guardian_consent_request_guard();
create trigger guardian_consent_request_guard_truncate
  before truncate on guardian_consent_request
  for each statement execute function guardian_consent_request_guard();
alter table guardian_consent_request enable always trigger guardian_consent_request_guard;
alter table guardian_consent_request enable always trigger guardian_consent_request_guard_truncate;

-- One request at a time for an application: the functions below take this lock first. A lock of the row
-- would need a policy of update on `application` for their owner, which nothing else asks for.
create function guardian_request_lock(application uuid) returns void
language sql
as $$
  select pg_advisory_xact_lock(hashtextextended('guardian-request/' || guardian_request_lock.application::text, 0))
$$;

-- The sealed details of the guardian, for the request the context `guardian-consent` makes: of an
-- application of that person, a minor's, sent and not yet decided. Nothing under any other context.
create function guardian_request_details(application uuid, person uuid)
returns table (id uuid, key_id uuid, sealed bytea)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    return;
  end if;
  perform public.guardian_request_lock(application);
  return query
    select g.id, g.key_id, g.sealed
      from public.application_guardian g
      join public.application a on a.id = g.application_id
     where g.application_id = application
       and g.part = 'details'
       and a.person_id = person
       and a.minor
       and a.status in ('submitted', 'in_review', 'waitlisted');
end
$$;

-- A new request: the limits (3 in 24 hours, 10 in all, for an application), the live one superseded, the
-- new one and its event written. `issued`, `limit`, or `gone` when the application is not one a request
-- is made for.
create function guardian_request_issue(application uuid, person uuid, token_hash bytea, locale text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  recent integer;
  total integer;
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    raise exception 'A guardian''s request is made under its own context' using errcode = '42501';
  end if;
  if token_hash is null or octet_length(token_hash) <> 32 then
    raise exception 'The argument token_hash is not a digest' using errcode = '22023';
  end if;
  if locale is null or locale not in ('en', 'ro', 'es') then
    raise exception 'The argument locale is not a language of the platform' using errcode = '22023';
  end if;
  perform public.guardian_request_lock(application);
  if not exists (
    select from public.application a
     where a.id = application
       and a.person_id = person
       and a.minor
       and a.status in ('submitted', 'in_review', 'waitlisted')
  ) then
    return 'gone';
  end if;

  select count(*) filter (where r.created_at > now() - interval '24 hours'), count(*)
    into recent, total
    from public.guardian_consent_request r
   where r.application_id = application;
  if recent >= 3 or total >= 10 then
    return 'limit';
  end if;

  update public.guardian_consent_request r
     set superseded_at = now()
   where r.application_id = application and r.used_at is null and r.superseded_at is null;
  insert into public.guardian_consent_request (application_id, token_hash, locale, created_by)
  values (application, token_hash, locale, person);
  insert into public.application_event (application_id, kind)
  values (application, 'guardian_requested');
  return 'issued';
end
$$;

-- What the guardian's page shows for a token: the applicant's given name, the season's name, the
-- language of the request and whether the link can still be used. Never the guardian's own details.
create function guardian_request_view(token_hash bytea)
returns table (request uuid, given_name text, season_name jsonb, locale text, live boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.id, p.given_name, s.name, r.locale,
         r.used_at is null
           and r.superseded_at is null
           and r.expires_at > now()
           and a.minor
           and a.status in ('submitted', 'in_review', 'waitlisted')
    from public.guardian_consent_request r
    join public.application a on a.id = r.application_id
    join public.person p on p.id = a.person_id
    join public.season s on s.id = a.season_id
   where public.ctx_system() = 'guardian-consent'
     and r.token_hash = guardian_request_view.token_hash
$$;

-- The guardian's answer: the request used once, the consents written (the four when consent is given,
-- the two required ones as refused on a decline), the sealed evidence, the event. `answers` holds, under
-- each consent's kind, `given` and `text_ref`. `recorded`, or `gone` for a link that cannot be used.
create function guardian_request_confirm(
  token_hash bytea, outcome text, answers jsonb, evidence_id uuid, key_id uuid, sealed bytea
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  request record;
  kinds text[];
  kind text;
  answer jsonb;
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    raise exception 'A guardian''s answer is written under its own context' using errcode = '42501';
  end if;
  if outcome is null or outcome not in ('given', 'declined') then
    raise exception 'The argument outcome is not one the function takes' using errcode = '22023';
  end if;
  if jsonb_typeof(answers) is distinct from 'object' then
    raise exception 'The argument answers is not an object' using errcode = '22023';
  end if;

  select r.id, r.application_id, r.locale, a.person_id
    into request
    from public.guardian_consent_request r
    join public.application a on a.id = r.application_id
   where r.token_hash = token_hash
     and r.used_at is null
     and r.superseded_at is null
     and r.expires_at > now()
     and a.minor
     and a.status in ('submitted', 'in_review', 'waitlisted')
     for update of r;
  if not found then
    return 'gone';
  end if;

  kinds := case when outcome = 'given'
    then array['guardian_processing', 'guardian_rules', 'guardian_photo', 'guardian_chat']
    else array['guardian_processing', 'guardian_rules']
  end;
  foreach kind in array kinds loop
    answer := answers -> kind;
    if jsonb_typeof(answer -> 'given') is distinct from 'boolean'
       or jsonb_typeof(answer -> 'text_ref') is distinct from 'string' then
      raise exception 'The argument answers lacks an answer' using errcode = '22023';
    end if;
    if outcome = 'given' and kind in ('guardian_processing', 'guardian_rules')
       and not (answer ->> 'given')::boolean then
      raise exception 'Consent is given with both required answers' using errcode = '22023';
    end if;
    insert into public.consent (person_id, application_id, kind, text_ref, locale, given, given_by)
    values (
      request.person_id, request.application_id, kind, answer ->> 'text_ref', request.locale,
      outcome = 'given' and (answer ->> 'given')::boolean, 'guardian'
    );
  end loop;

  insert into public.application_guardian (id, application_id, part, key_id, sealed, complete)
  values (evidence_id, request.application_id, 'evidence', key_id, sealed, true);
  update public.guardian_consent_request r
     set used_at = now(), outcome = outcome
   where r.id = request.id;
  insert into public.application_event (application_id, kind)
  values (
    request.application_id,
    case when outcome = 'given' then 'guardian_consented' else 'guardian_declined' end
  );
  return 'recorded';
end
$$;

revoke execute on function
  guardian_request_lock(uuid),
  guardian_request_details(uuid, uuid),
  guardian_request_issue(uuid, uuid, bytea, text),
  guardian_request_view(bytea),
  guardian_request_confirm(bytea, text, jsonb, uuid, uuid, bytea)
  from public;
grant execute on function
  guardian_request_details(uuid, uuid),
  guardian_request_issue(uuid, uuid, bytea, text),
  guardian_request_view(bytea),
  guardian_request_confirm(bytea, text, jsonb, uuid, uuid, bytea)
  to app_rw;
