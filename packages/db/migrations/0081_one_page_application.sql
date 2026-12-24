-- The application on one page, with no account first (docs/slices/P1-19.md, rules 3 to 8).
--
-- Until now a person was made for an account alone (`claim_person`, 0021) or by the import (0032), and an
-- application was begun by someone signed in. Here the address is proven by a code sent to it, and the person
-- it belongs to is found or made then, without an account:
--
-- 1. `applicant_code`: a code that was asked for. It keeps no address and no code: a keyed mark of each, whose
--    key `app` derives from its session secret and never writes here.
-- 2. `applicant_pass`: what a browser holds for a day after a right code, kept as the SHA-256 of its token.
-- 3. The named context `applicant-code`, which `app_rw` runs: the functions below answer under it and under no
--    other, and `app_rw` holds no grant on either table.
-- 4. `person_contact.verified_by` gains `code`. An address verified by a link gives way to one proven by a code,
--    as it gives way to the provider's (0078).
-- 5. `claim_person` is the one of 0080, every clause kept, which also finds a person without an account who holds
--    the address verified by a code, or the one whom staff merged that person into. The address of a suspended
--    person who has no account (`suspended_without_account`, 0080) gets no pass either.
-- 6. The passes of a person end with their suspension, and with a withdrawal by staff.
-- 7. The lifecycle: `lifecycle_rows` (0074), `erasure_carry_out` and `retention_apply` (0065), every clause
--    kept, reach the two tables. The retention also removes the message of a code a day after it was queued, and
--    a person made by a code for whom nothing followed.
-- 8. `dependent` takes a child without a T-shirt size under 2, and the adult sizes.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The named context `applicant-code`.
-- ---------------------------------------------------------------------------------------------------------

-- 0077, with the row of `applicant-code`.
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
      ('role-invitation',    array['app_rw']),
      ('applicant-code',     array['app_rw'])
    ) as v (context, roles)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The code and the pass. Class C2: neither holds an address, a code or a token in the clear.
-- ---------------------------------------------------------------------------------------------------------

create table applicant_code (
  id uuid primary key default gen_random_uuid(),
  -- `send`: the final step of a season's form; `enter`: coming back to what was sent.
  purpose text not null check (purpose in ('send', 'enter')),
  season_id uuid references season (id),
  -- HMAC-SHA256 of the address in lower case.
  address_mark bytea not null check (octet_length(address_mark) = 32),
  -- HMAC-SHA256 of the mailbox the address reaches, as far as its text says (`mailboxOf` of
  -- packages/apply/src/code.ts): what the codes of an hour and of a day are counted by, so that the many
  -- spellings of one mailbox share one budget.
  limit_mark bytea not null check (octet_length(limit_mark) = 32),
  -- HMAC-SHA256 of the random value of the browser that asked: a code is tried only where it was asked for, so
  -- nobody else spends its five tries, and what a try is told depends on that browser's own asking alone.
  browser_mark bytea not null check (octet_length(browser_mark) = 32),
  -- HMAC-SHA256 of the code with its purpose, its season and the two marks.
  code_hash bytea not null check (octet_length(code_hash) = 32),
  -- The wrong tries.
  tries smallint not null default 0 check (tries between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at timestamptz,
  -- Replaced by a later one, or tried wrong five times.
  ended_at timestamptz,
  constraint applicant_code_season check ((purpose = 'send') = (season_id is not null)),
  constraint applicant_code_period check (
    expires_at > created_at and expires_at <= created_at + interval '15 minutes'
  )
);

create index applicant_code_address on applicant_code (address_mark, created_at desc);
create index applicant_code_limit on applicant_code (limit_mark, created_at desc);
create index applicant_code_created on applicant_code (created_at);
create index applicant_code_season_key on applicant_code (season_id);

create table applicant_pass (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  -- SHA-256 of the 32 random bytes the browser holds.
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  ends_at timestamptz not null default now() + interval '24 hours',
  -- Left by its holder, tied to an account, or ended with a withdrawal or a suspension by staff.
  ended_at timestamptz,
  constraint applicant_pass_period check (
    ends_at > created_at and ends_at <= created_at + interval '24 hours'
  )
);

create index applicant_pass_person on applicant_pass (person_id);
create index applicant_pass_ends on applicant_pass (ends_at);

alter table applicant_code enable row level security;
alter table applicant_code force row level security;
alter table applicant_pass enable row level security;
alter table applicant_pass force row level security;

-- The functions of this file are the owner's, and forced row security holds for the owner: they reach the rows
-- under the named context, and the lifecycle's under its own rules (0055, 0071).
create policy applicant_code_owner on applicant_code
  for all to migrator
  using (ctx_system() = 'applicant-code')
  with check (ctx_system() = 'applicant-code');
create policy applicant_code_lifecycle_read on applicant_code
  for select to migrator using (lifecycle_reads());
create policy applicant_code_lifecycle_remove on applicant_code
  for delete to migrator using (lifecycle_removes());

create policy applicant_pass_owner on applicant_pass
  for all to migrator
  using (ctx_system() = 'applicant-code')
  with check (ctx_system() = 'applicant-code');
create policy applicant_pass_lifecycle_read on applicant_pass
  for select to migrator using (lifecycle_reads());
create policy applicant_pass_lifecycle_remove on applicant_pass
  for delete to migrator using (lifecycle_removes());
-- Staff who withdraw an application or suspend a person end the passes, through the triggers below.
create policy applicant_pass_staff_read on applicant_pass
  for select to migrator using (ctx_for('applications.decide') or ctx_has('system.manage'));
create policy applicant_pass_staff_end on applicant_pass
  for update to migrator
  using (ctx_for('applications.decide') or ctx_has('system.manage'))
  with check (ended_at is not null);

-- A person made or tied by a code (the owner's functions below): one without an account is inserted under the
-- context alone, and an account is given to one or taken from an empty one under it alone.
create policy person_owner_applicant on person
  for insert to migrator
  with check (ctx_system() = 'applicant-code' and source = 'self' and account_sub is null);
create policy person_owner_tie on person
  for update to migrator
  using (ctx_system() = 'applicant-code')
  with check (ctx_system() = 'applicant-code');
-- `claim_person` links an account to a person of the form, as `person_owner_link` (0021) links an imported one.
create policy person_owner_link_self on person
  for update to migrator
  using (source = 'self' and account_sub is null)
  with check (source = 'self' and account_sub is not null);

alter table person_contact drop constraint person_contact_verified_by_check;
alter table person_contact add constraint person_contact_verified_by_check
  check (verified_by in ('provider', 'link', 'code'));

-- A size was asked of every child (0021), of which none is made for a baby, and a teenager wears an adult one.
alter table dependent alter column tshirt_size drop not null;
alter table dependent drop constraint dependent_tshirt_size_check;
alter table dependent add constraint dependent_tshirt_size_check check (
  tshirt_size in ('2-4', '5-6', '7-8', '9-11', '12-14', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl')
);
alter table dependent add constraint dependent_size_of_age check (age < 2 or tshirt_size is not null);

-- ---------------------------------------------------------------------------------------------------------
-- 3. Asking for a code.
-- ---------------------------------------------------------------------------------------------------------

-- Keeps a new code of the address and ends the one before it of the same browser, purpose and season; 0. With 3
-- codes of the mailbox (`limit_mark`) in the last hour or 8 in the last day it keeps nothing and gives the
-- seconds until the next one. A code another browser asked for stands: an asking ended it before, so that
-- anyone who knew an address could end the code its owner was typing. Each is tried in its own browser alone,
-- five times at most, so the 8 of a day allow 40 tries. It reads no person: what it does and gives is the same
-- whether the address is anyone's. Under any other context it is refused.
create function applicant_code_ask(purpose text, season uuid, address_mark bytea, limit_mark bytea,
  browser_mark bytea, code_hash bytea)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  frees timestamptz;
begin
  if public.ctx_system() is distinct from 'applicant-code' then
    raise exception 'A code is asked for under its own context' using errcode = '42501';
  end if;
  -- Two askings for one mailbox take turns, so that the count below holds; and an asking and a try of one
  -- address, so that a code is not ended while it is used.
  perform pg_advisory_xact_lock(hashtextextended('applicant-code-limit:' || encode(limit_mark, 'hex'), 0));
  perform pg_advisory_xact_lock(hashtextextended('applicant-code:' || encode(address_mark, 'hex'), 0));
  select greatest(
           (select c.created_at + interval '1 hour' from public.applicant_code c
             where c.limit_mark = limit_mark and c.created_at > now() - interval '1 hour'
             order by c.created_at desc offset 2 limit 1),
           (select c.created_at + interval '1 day' from public.applicant_code c
             where c.limit_mark = limit_mark and c.created_at > now() - interval '1 day'
             order by c.created_at desc offset 7 limit 1)
         ) into frees;
  if frees is not null then
    return greatest(1, ceil(extract(epoch from frees - now())))::integer;
  end if;
  update public.applicant_code c set ended_at = now()
   where c.address_mark = address_mark and c.browser_mark = browser_mark
     and c.purpose = purpose and c.season_id is not distinct from season
     and c.used_at is null and c.ended_at is null;
  insert into public.applicant_code (purpose, season_id, address_mark, limit_mark, browser_mark, code_hash)
  values (purpose, season, address_mark, limit_mark, browser_mark, code_hash);
  return 0;
end
$$;

-- Whether this browser asked for a code of this address, purpose and season within the last day, whatever became
-- of it. Asked before a try takes from the budget everyone shares.
create function applicant_code_asked(purpose text, season uuid, address_mark bytea, browser_mark bytea)
returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_system() is not distinct from 'applicant-code' and exists (
    select from public.applicant_code c
     where c.address_mark = applicant_code_asked.address_mark
       and c.browser_mark = applicant_code_asked.browser_mark
       and c.purpose = applicant_code_asked.purpose
       and c.season_id is not distinct from applicant_code_asked.season
  )
$$;

revoke execute on function applicant_code_ask(text, uuid, bytea, bytea, bytea, bytea),
  applicant_code_asked(text, uuid, bytea, bytea) from public;
grant execute on function applicant_code_ask(text, uuid, bytea, bytea, bytea, bytea),
  applicant_code_asked(text, uuid, bytea, bytea) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. A code tried, and the person of the address it proves.
-- ---------------------------------------------------------------------------------------------------------

-- The Alumni role of each archived season an imported person took part in, given when an account is linked to
-- them: the loop of `claim_person` (0067), for the two ways a link is made here. No service may call it.
create function person_alumni_roles(person uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  changed uuid;
begin
  for changed in
    insert into public.role_assignment (person_id, role, scope_type, season_id)
    select distinct person, 'alumni', 'season', t.season_id
      from public.participation t
      join public.season s on s.id = t.season_id and s.state = 'archived'
     where t.person_id = person
       and not exists (
         select from public.role_assignment h
          where h.person_id = person
            and h.role = 'alumni'
            and h.scope_type = 'season'
            and h.season_id = t.season_id
            and h.active
            and h.revoked_at is null
            and (h.ends_at is null or h.ends_at > now())
       )
    returning id
  loop
    insert into public.audit_event (action, entity, entity_id, actor_person)
    values ('role_assignment.grant', 'role_assignment', changed::text, person);
  end loop;
end
$$;

revoke execute on function person_alumni_roles(uuid) from public;

-- Takes the verified address back from a record merged into `kept`, so that the person who stands can hold it:
-- one address is verified for one row. The audit entry names no address. No service may call it.
create function person_contact_from_merged(kept uuid, email text) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  merged uuid;
begin
  for merged in
    update public.person_contact c
       set verified_at = null, verified_by = 'provider', updated_at = now()
     where c.email = email and c.verified_at is not null
       and exists (select from public.person p where p.id = c.person_id and p.merged_into = kept)
    returning c.person_id
  loop
    -- `claim_person` runs outside a context, where the claimant is the actor; in one, `record_actor` (0003) puts
    -- the context's in its place.
    insert into public.audit_event (action, entity, entity_id, actor_person, fields)
    values ('person_contact.unverify', 'person_contact', merged::text, kept, '{verified_at,verified_by}');
  end loop;
end
$$;

revoke execute on function person_contact_from_merged(uuid, text) from public;

-- Tries a code. `outcome` is:
--
-- - `wrong`: not the code, or this browser asked for none for this address, purpose and season;
-- - `ended`: too old, used, tried wrong five times, or replaced by a later one;
-- - `suspended`: right, and the person of the address is suspended;
-- - `held`: right, and the address is another person's than `own`;
-- - `none`: right, and the address is no person's, for a purpose or with names that make none;
-- - `right`: `person` is the person of the address, and `pass_hash` is kept as a pass of theirs for a day.
--
-- The person is, in this order: who holds the address verified, by the provider or by a code, or the one that
-- record was merged into, who then holds it unless another address of theirs is verified; the one imported
-- person without an account it belongs to; for `send`, a new person of these names, without an account. An
-- address held by a link alone gives way first (0078). With `own`, the person of the account that is signed in,
-- whose provider holds no verified address, the address proven becomes theirs and no pass is kept; `held` when
-- it is another person's. Nothing of a person is read or written before the code is found right, and a wrong try
-- is counted.
create function applicant_code_take(purpose text, season uuid, email text, address_mark bytea,
  browser_mark bytea, code_hash bytea, given_name text, family_name text, locale text, pass_hash bytea, own uuid default null)
returns table (outcome text, person uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  asked record;
  found uuid;
  holder record;
  imported uuid[];
  released uuid;
  moved boolean := false;
  language text := case when locale in ('en', 'ro', 'es') then locale else 'en' end;
begin
  if public.ctx_system() is distinct from 'applicant-code' then
    raise exception 'A code is tried under its own context' using errcode = '42501';
  end if;
  if not public.is_mail_address(email) then
    raise exception 'The argument email is not an address' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('applicant-code:' || encode(address_mark, 'hex'), 0));

  select c.* into asked
    from public.applicant_code c
   where c.address_mark = address_mark and c.browser_mark = browser_mark
     and c.purpose = purpose and c.season_id is not distinct from season
   order by c.created_at desc, c.id desc
   limit 1;
  if asked.id is null then
    outcome := 'wrong';
    return next;
    return;
  end if;
  if asked.used_at is not null or asked.ended_at is not null or asked.expires_at <= now()
     or asked.tries >= 5 then
    outcome := 'ended';
    return next;
    return;
  end if;
  if asked.code_hash <> code_hash then
    update public.applicant_code c
       set tries = c.tries + 1, ended_at = case when c.tries + 1 >= 5 then now() end
     where c.id = asked.id;
    outcome := case when asked.tries + 1 >= 5 then 'ended' else 'wrong' end;
    return next;
    return;
  end if;
  update public.applicant_code c set used_at = now() where c.id = asked.id;

  -- The address is proven. A link's verification of it by another person is taken back, with an audit entry that
  -- names no address.
  for released in
    update public.person_contact c
       set verified_at = null, verified_by = 'provider', updated_at = now()
     where c.email = email and c.verified_at is not null and c.verified_by = 'link'
       and c.person_id is distinct from own
    returning c.person_id
  loop
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('person_contact.unverify', 'person_contact', released::text, '{verified_at,verified_by}');
  end loop;

  select p.id, p.merged_into into holder
    from public.person_contact c join public.person p on p.id = c.person_id
   where c.email = email and c.verified_at is not null;
  found := coalesce(holder.merged_into, holder.id);

  if own is not null then
    if found is distinct from own and found is not null then
      outcome := 'held';
      return next;
      return;
    end if;
    if exists (select from public.person p where p.id = own and p.suspended_at is not null) then
      outcome := 'suspended';
      return next;
      return;
    end if;
    perform public.person_contact_from_merged(own, email);
    insert into public.person_contact (person_id, email, verified_at, verified_by)
    values (own, email, now(), 'code')
    on conflict (person_id) do update
      set email = excluded.email, verified_at = now(), verified_by = 'code', updated_at = now();
    outcome := 'right';
    person := own;
    return next;
    return;
  end if;

  -- The address of a suspended person who has no account makes no person and gives no pass (0080, rule 6), unless
  -- it is, verified, of someone who has an account.
  if not exists (select from public.person p where p.id = found and p.account_sub is not null)
     and public.suspended_without_account(email) then
    outcome := 'suspended';
    return next;
    return;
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
    end if;
  end if;

  if found is null then
    if purpose <> 'send' or coalesce(given_name, '') = '' or coalesce(family_name, '') = '' then
      outcome := 'none';
      return next;
      return;
    end if;
    found := gen_random_uuid();
    insert into public.person (id, given_name, family_name, locale, source)
    values (found, given_name, family_name, language, 'self');
    insert into public.audit_event (action, entity, entity_id)
    values ('person.create', 'person', found::text);
  end if;

  if exists (select from public.person p where p.id = found and p.suspended_at is not null) then
    outcome := 'suspended';
    return next;
    return;
  end if;

  if holder.merged_into is not null and not exists (
    select from public.person_contact c where c.person_id = found and c.verified_at is not null
  ) then
    perform public.person_contact_from_merged(found, email);
    moved := true;
  end if;

  -- An address the person holds verified already stays as it is, whoever verified it.
  if holder.id is null or moved then
    begin
      insert into public.person_contact (person_id, email, verified_at, verified_by)
      values (found, email, now(), 'code')
      on conflict (person_id) do update
        set email = excluded.email, verified_at = now(), verified_by = 'code', updated_at = now()
        where person_contact.verified_at is null;
    exception when unique_violation then
      raise exception 'The address is held, verified, by another person'
        using errcode = '23505', constraint = 'person_contact_verified_email';
    end;
  end if;

  insert into public.applicant_pass (person_id, token_hash) values (found, pass_hash);
  outcome := 'right';
  person := found;
  return next;
end
$$;

revoke execute on function
  applicant_code_take(text, uuid, text, bytea, bytea, bytea, text, text, text, bytea, uuid) from public;
grant execute on function
  applicant_code_take(text, uuid, text, bytea, bytea, bytea, text, text, text, bytea, uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 5. The pass.
-- ---------------------------------------------------------------------------------------------------------

-- The person of a live pass; none for one that ended, of a suspended person or of one merged into another.
create function applicant_pass_person(token_hash bytea) returns uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.person_id
    from public.applicant_pass a
    join public.person p on p.id = a.person_id
   where public.ctx_system() = 'applicant-code'
     and a.token_hash = applicant_pass_person.token_hash
     and a.ended_at is null
     and a.ends_at > now()
     and p.suspended_at is null
     and p.merged_into is null
$$;

-- "Leave this device": ends the pass the browser holds.
create function applicant_pass_leave(token_hash bytea) returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  update public.applicant_pass a set ended_at = now()
   where public.ctx_system() = 'applicant-code'
     and a.token_hash = applicant_pass_leave.token_hash
     and a.ended_at is null
$$;

-- The owner reads these for `person_has_records` under the context of the pass. Forced row security shows the
-- owner no row of a table without such a policy, and the person would then count as one without records; the
-- other tables that function reads have a policy of the owner's from before.
-- They ask a function every service may run, as `lifecycle_reads()` (0055): a policy's function is run by whoever
-- reads, also through a view of the owner's, and the public site, which may not run `ctx_system()`, reads
-- `testimonial_public`.
create function applicant_code_reads() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$ select coalesce(public.ctx_system() = 'applicant-code', false) $$;

revoke execute on function applicant_code_reads() from public;
grant execute on function applicant_code_reads() to app_rw, worker_rw, web_ro;

create policy chat_ticket_owner_records on chat_ticket
  for select to migrator using (applicant_code_reads());
create policy chat_unread_owner_records on chat_unread
  for select to migrator using (applicant_code_reads());
create policy data_export_owner_records on data_export
  for select to migrator using (applicant_code_reads());
create policy data_request_owner_records on data_request
  for select to migrator using (applicant_code_reads());
create policy document_owner_records on document
  for select to migrator using (applicant_code_reads());
create policy erasure_owner_records on erasure
  for select to migrator using (applicant_code_reads());
create policy testimonial_owner_records on testimonial
  for select to migrator using (applicant_code_reads());

-- Whether anything of a person hangs on them beside their address, their passes and what the service told them:
-- a person of whom this is false can lose their account to another or be removed, and nothing is orphaned. What
-- staff and participants alone write names someone with a role or a participation, which is asked here, the
-- ended ones with the rest. A record staff folded into them counts too: what it holds beside its participations
-- stays on it (packages/apply/src/people/merge.ts). Called by the functions below, under the context of the pass and in the retention.
create function person_has_records(person uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select from public.application r where r.person_id = person_has_records.person)
      or exists (select from public.participation r where r.person_id = person_has_records.person)
      or exists (select from public.role_assignment r where r.person_id = person_has_records.person)
      or exists (select from public.role_invitation r
                  where person_has_records.person in (r.accepted_by, r.invited_by))
      or exists (select from public.consent r where r.person_id = person_has_records.person)
      or exists (select from public.data_request r where r.person_id = person_has_records.person)
      or exists (select from public.data_export r where r.person_id = person_has_records.person)
      or exists (select from public.erasure r where r.person_id = person_has_records.person)
      or exists (select from public.document r where r.uploaded_by = person_has_records.person)
      or exists (select from public.newsletter_subscription r
                  where r.person_id = person_has_records.person)
      or exists (select from public.push_subscription r where r.person_id = person_has_records.person)
      or exists (select from public.calendar_feed_token r where r.person_id = person_has_records.person)
      or exists (select from public.chat_reset_request r where r.person_id = person_has_records.person)
      or exists (select from public.chat_ticket r where r.person_id = person_has_records.person)
      or exists (select from public.chat_unread r where r.person_id = person_has_records.person)
      or exists (select from public.testimonial r where r.author_id = person_has_records.person)
      or exists (select from public.person r where r.merged_into = person_has_records.person)
$$;

revoke execute on function person_has_records(uuid) from public;

-- Ties the person of a live pass to the account `sub`, which the caller read from a fresh sign-in, and ends
-- every pass of theirs. `tied`; `closed` for a pass that is not live; `has-account` when the person has one;
-- `other-person` when the account is another person's who is suspended or has records (`person_has_records`). An
-- account whose person has none is taken from that empty person first. It gives no role but the Alumni ones an
-- imported person's link has always given; the audit names the person and the field.
create function applicant_pass_tie(token_hash bytea, sub text) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  mine uuid;
  other uuid;
begin
  if public.ctx_system() is distinct from 'applicant-code' then
    raise exception 'An account is tied under its own context' using errcode = '42501';
  end if;
  if sub is null or sub = '' or length(sub) > 200 then
    raise exception 'The argument sub is not an account' using errcode = '22023';
  end if;
  mine := public.applicant_pass_person(token_hash);
  if mine is null then
    return 'closed';
  end if;
  perform 1 from public.person p where p.id = mine or p.account_sub = sub order by p.id for update;
  if exists (select from public.person p where p.id = mine and p.account_sub is not null) then
    return 'has-account';
  end if;
  select p.id into other from public.person p where p.account_sub = sub;
  if other is not null then
    if exists (select from public.person p where p.id = other and p.suspended_at is not null)
       or public.person_has_records(other) then
      return 'other-person';
    end if;
    update public.person set account_sub = null, updated_at = now() where id = other;
    update public.person_contact c
       set verified_at = null, verified_by = 'provider', updated_at = now()
     where c.person_id = other;
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('person.release_account', 'person', other::text, '{account_sub}');
  end if;
  update public.person set account_sub = sub, updated_at = now() where id = mine;
  insert into public.audit_event (action, entity, entity_id, fields)
  values ('person.tie_account', 'person', mine::text, '{account_sub}');
  perform public.person_alumni_roles(mine);
  update public.applicant_pass a set ended_at = now() where a.person_id = mine and a.ended_at is null;
  return 'tied';
end
$$;

revoke execute on function applicant_pass_person(bytea), applicant_pass_leave(bytea),
  applicant_pass_tie(bytea, text) from public;
grant execute on function applicant_pass_person(bytea), applicant_pass_leave(bytea),
  applicant_pass_tie(bytea, text) to app_rw;

-- A withdrawal by staff ends the passes of the person of the application, and a suspension those of the
-- suspended person. The person's own withdrawal ends none: they read there that it was withdrawn.
create function applicant_pass_end() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_table_name = 'application' then
    if new.person_id is distinct from public.ctx_person() then
      update public.applicant_pass a set ended_at = now()
       where a.person_id = new.person_id and a.ended_at is null;
    end if;
  else
    update public.applicant_pass a set ended_at = now()
     where a.person_id = new.id and a.ended_at is null;
  end if;
  return null;
end
$$;

revoke execute on function applicant_pass_end() from public;

create trigger applicant_pass_end
  after update of status on application
  for each row when (new.status = 'withdrawn' and old.status is distinct from new.status)
  execute function applicant_pass_end();
alter table application enable always trigger applicant_pass_end;
create trigger applicant_pass_end
  after update of suspended_at on person
  for each row when (new.suspended_at is not null and old.suspended_at is null)
  execute function applicant_pass_end();
alter table person enable always trigger applicant_pass_end;

-- ---------------------------------------------------------------------------------------------------------
-- 6. The claim of an account finds the person of a code.
-- ---------------------------------------------------------------------------------------------------------

-- 0080, with the branch of a person without an account who holds the address verified by a code, followed to the
-- one staff merged them into, and the address taken back from a record merged into the person found.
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
  proven uuid;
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

  -- The address of a suspended person who has no account makes no person and links none, by a link or by the
  -- provider. The refusal is a suspended account's own.
  if found is null and public.suspended_without_account(email) then
    raise exception 'The account is suspended' using errcode = '42501', constraint = 'person_suspended';
  end if;

  if found is null and not coalesce(by_link, false) then
    -- A person without an account who holds this address, proven by a code (docs/slices/P1-19.md, rule 6): the
    -- account is theirs, as an imported person's is found below. An address typed on an invitation's page finds
    -- none. The one who stands is linked: a record merged after its code holds the address and takes no account.
    select p.id into proven
      from public.person_contact c
      join public.person h on h.id = c.person_id
      join public.person p on p.id = coalesce(h.merged_into, h.id)
     where p.account_sub is null and p.merged_into is null and p.source in ('self', 'imported')
       and c.email = email and c.verified_at is not null and c.verified_by = 'code';
    if proven is not null then
      -- The update waits for whoever holds the row, and takes it only as it was read above. One that changed
      -- meanwhile (suspended, merged, or linked by another claim) is read again from the beginning.
      update public.person p set account_sub = sub, updated_at = now()
       where p.id = proven
         and p.suspended_at is null and p.account_sub is null and p.merged_into is null
      returning p.id into found;
      if found is null then
        return public.claim_person(sub, email, given_name, family_name, locale, by_link);
      end if;
      perform public.person_alumni_roles(found);
    end if;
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
      -- As above: one that changed meanwhile is read again from the beginning.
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
    perform public.person_contact_from_merged(found, email);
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
-- 7. The export, the erasure and the retention.
-- ---------------------------------------------------------------------------------------------------------

-- 0074, with the passes of the person, without the hash of a token.
create or replace function lifecycle_rows(subject uuid)
returns table (entity text, item jsonb)
language sql stable
set search_path = pg_catalog, public
as $$
  with own_person as (
    select unnest(public.lifecycle_own_people(subject)) as id
  ),
  own_application as (
    select a.id from public.application a where a.person_id in (select id from own_person)
  ),
  own_address as (
    select unnest(public.lifecycle_own_addresses(subject)) as email
  ),
  own_message as (
    select m.id from public.contact_message m where lower(m.email) in (select email from own_address)
  )
  -- The person first, then the records merged into them: the export reads the person's language from the
  -- row of the person's own id.
  select 'person', to_jsonb(p) - 'account_sub' from public.person p
   where p.id in (select id from own_person)
  union all
  select 'person_contact', to_jsonb(c) from public.person_contact c
   where c.person_id in (select id from own_person)
  union all
  select 'application', to_jsonb(a) - 'idempotency_key' from public.application a
   where a.person_id in (select id from own_person)
  union all
  select 'consent', to_jsonb(c) from public.consent c
   where c.person_id in (select id from own_person) or c.application_id in (select id from own_application)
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
  select 'travel_details', to_jsonb(t) from public.travel_details t
   where t.person_id in (select id from own_person)
  union all
  select 'contribution', to_jsonb(c) from public.contribution c
   where c.application_id in (select id from own_application)
  union all
  select 'team_member', to_jsonb(m) from public.team_member m where m.person_id in (select id from own_person)
  union all
  select 'participation', to_jsonb(p) from public.participation p
   where p.person_id in (select id from own_person)
  union all
  select 'checklist_state', to_jsonb(c) from public.checklist_state c
   where c.person_id in (select id from own_person)
  union all
  select 'rules_ack', to_jsonb(r) from public.rules_ack r where r.person_id in (select id from own_person)
  union all
  select 'survey_assignment', to_jsonb(s) from public.survey_assignment s
   where s.person_id in (select id from own_person)
  union all
  select 'survey_response', to_jsonb(s) from public.survey_response s
   where s.person_id in (select id from own_person)
  union all
  select 'task_assignee', to_jsonb(t) from public.task_assignee t where t.person_id in (select id from own_person)
  union all
  select 'task_check_item', to_jsonb(i) from public.task_check_item i
   where i.done_by in (select id from own_person)
  union all
  select 'testimonial', to_jsonb(t) from public.testimonial t where t.author_id in (select id from own_person)
  union all
  select 'notification', to_jsonb(n) from public.notification n where n.person_id in (select id from own_person)
  union all
  select 'notification_pref', to_jsonb(n) from public.notification_pref n
   where n.person_id in (select id from own_person)
  union all
  select 'notification_season_pref', to_jsonb(n) from public.notification_season_pref n
   where n.person_id in (select id from own_person)
  union all
  select 'notification_state', to_jsonb(n) from public.notification_state n
   where n.person_id in (select id from own_person)
  union all
  select 'push_subscription', to_jsonb(s) - 'p256dh' - 'auth' from public.push_subscription s
   where s.person_id in (select id from own_person)
  union all
  select 'calendar_feed_token', to_jsonb(c) - 'token_hash' from public.calendar_feed_token c
   where c.person_id in (select id from own_person)
  union all
  select 'chat_ticket', to_jsonb(c) - 'digest' from public.chat_ticket c
   where c.person_id in (select id from own_person)
  union all
  select 'chat_unread', to_jsonb(c) from public.chat_unread c where c.person_id in (select id from own_person)
  union all
  select 'chat_reset_request', to_jsonb(c) from public.chat_reset_request c
   where c.person_id in (select id from own_person)
  union all
  select 'newsletter_subscription', to_jsonb(n) - 'confirm_hash' from public.newsletter_subscription n
   where n.person_id in (select id from own_person) or lower(n.email) in (select email from own_address)
  union all
  select 'campaign_recipient', to_jsonb(c) from public.campaign_recipient c
   where c.person_id in (select id from own_person) or lower(c.email) in (select email from own_address)
  union all
  select 'mail_unsubscribe', to_jsonb(m) - 'token_hash' from public.mail_unsubscribe m
   where m.person_id in (select id from own_person)
  union all
  select 'contact_message', to_jsonb(m) from public.contact_message m where m.id in (select id from own_message)
  union all
  select 'contact_reply', to_jsonb(r) from public.contact_reply r where r.message_id in (select id from own_message)
  union all
  select 'location_proposal', to_jsonb(l) from public.location_proposal l
   where l.message_id in (select id from own_message)
  union all
  select 'email_outbox', jsonb_build_object(
           'id', o.id, 'kind', o.kind, 'state', o.state, 'recipient', o.recipient, 'locale', o.locale,
           'subject', o.subject, 'body_text', o.body_text, 'created_at', o.created_at, 'sent_at', o.sent_at)
    from public.email_outbox o where lower(o.recipient) in (select email from own_address)
  union all
  select 'sync_write', to_jsonb(w) from public.sync_write w where w.person_id in (select id from own_person)
  union all
  select 'role_invitation', to_jsonb(i) - 'token_hash' - 'address_hash' - 'address_mark'
    from public.role_invitation i
   where i.invited_by in (select id from own_person) or i.accepted_by in (select id from own_person)
  union all
  select 'applicant_pass', to_jsonb(p) - 'token_hash' from public.applicant_pass p
   where p.person_id in (select id from own_person)
  union all
  select 'role_assignment', to_jsonb(r) from public.role_assignment r
   where r.person_id in (select id from own_person)
  union all
  select 'season_region_contact', to_jsonb(s) from public.season_region_contact s
   where s.person_id in (select id from own_person)
  union all
  select 'report_pref', to_jsonb(r) from public.report_pref r where r.person_id in (select id from own_person)
  union all
  select 'saved_view', to_jsonb(s) from public.saved_view s where s.owner_id in (select id from own_person)
  union all
  select 'data_request', to_jsonb(r) from public.data_request r where r.person_id in (select id from own_person)
  union all
  select 'data_export', to_jsonb(e) - 'file' from public.data_export e
   where e.person_id in (select id from own_person)
  union all
  select 'erasure', to_jsonb(e) from public.erasure e where e.person_id in (select id from own_person)
$$;

-- 0065, with the passes of the person. A code names no person and no address the database can read: it is
-- removed by its age, below.
create or replace function erasure_carry_out()
returns table (erasure uuid, person uuid, files text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  due record;
  counts jsonb;
  freed uuid[];
  application uuid;
  people uuid[];
  addresses text[];
  changed uuid;
  invitations integer;
begin
  if not public.lifecycle_removes() then
    return;
  end if;
  for due in
    select e.id, e.person_id from public.erasure e
     where e.state = 'scheduled'
     order by e.decided_at, e.id
     for update skip locked
  loop
    select coalesce(jsonb_object_agg(h.entity, h.rows), '{}') into counts
      from (
        select r.entity, count(*)::integer as rows
          from public.lifecycle_rows(due.person_id) r
         where not public.lifecycle_kept(r.entity)
         group by r.entity
      ) h;

    people := public.lifecycle_own_people(due.person_id);
    addresses := public.lifecycle_own_addresses(due.person_id);

    -- The photo of a testimonial is freed with it.
    select coalesce(array_agg(t.photo_asset_id), '{}') into freed
      from public.testimonial t where t.author_id = any (people) and t.photo_asset_id is not null;
    for application in select a.id from public.application a where a.person_id = any (people) loop
      freed := freed || public.lifecycle_remove_application(application);
    end loop;

    delete from public.consent c where c.person_id = any (people);
    delete from public.team_member m where m.person_id = any (people);
    delete from public.participation p where p.person_id = any (people);
    delete from public.checklist_state c where c.person_id = any (people);
    delete from public.rules_ack r where r.person_id = any (people);
    delete from public.survey_response s where s.person_id = any (people);
    delete from public.survey_assignment s where s.person_id = any (people);
    delete from public.task_assignee t where t.person_id = any (people);
    -- Who ticked an item is cleared; whether and when it was done stays (0064's guard and policy).
    update public.task_check_item i set done_by = null where i.done_by = any (people);
    delete from public.testimonial t where t.author_id = any (people);
    delete from public.notification n where n.person_id = any (people);
    delete from public.notification_pref n where n.person_id = any (people);
    delete from public.notification_season_pref n where n.person_id = any (people);
    delete from public.notification_state n where n.person_id = any (people);
    delete from public.push_subscription s where s.person_id = any (people);
    delete from public.calendar_feed_token c where c.person_id = any (people);
    delete from public.chat_ticket c where c.person_id = any (people);
    delete from public.applicant_pass p where p.person_id = any (people);
    delete from public.chat_unread c where c.person_id = any (people);
    delete from public.chat_reset_request c where c.person_id = any (people);
    delete from public.mail_unsubscribe m where m.person_id = any (people);
    delete from public.campaign_recipient c
     where c.person_id = any (people) or lower(c.email) = any (addresses);
    delete from public.mail_unsubscribe m
     where m.subscription_id in (
       select n.id from public.newsletter_subscription n
        where n.person_id = any (people) or lower(n.email) = any (addresses)
     );
    delete from public.newsletter_subscription n
     where n.person_id = any (people) or lower(n.email) = any (addresses);
    delete from public.contact_reply r
     where r.message_id in (select m.id from public.contact_message m where lower(m.email) = any (addresses));
    delete from public.location_proposal l
     where l.message_id in (select m.id from public.contact_message m where lower(m.email) = any (addresses));
    delete from public.contact_message m where lower(m.email) = any (addresses);
    delete from public.email_outbox o where lower(o.recipient) = any (addresses);
    delete from public.sync_write w where w.person_id = any (people);
    -- An invitation the person made that someone accepted stays, beside the grant it led to; the ones nobody
    -- accepted go, and so do the ones the person accepted.
    delete from public.role_invitation i
     where (i.invited_by = any (people) and i.accepted_at is null) or i.accepted_by = any (people);
    get diagnostics invitations = row_count;
    counts := case
      when invitations > 0 then jsonb_set(counts, '{role_invitation}', to_jsonb(invitations))
      else counts - 'role_invitation'
    end;
    delete from public.season_region_contact s where s.person_id = any (people);
    delete from public.report_pref r where r.person_id = any (people);
    delete from public.saved_view s where s.owner_id = any (people);
    delete from public.data_export e where e.person_id = any (people);
    delete from public.person_contact c where c.person_id = any (people);

    -- Every role of theirs not yet revoked or ended is revoked; the row stays, as the record it is. The team
    -- roles of a live season are revoked above already, when the memberships go (`team_roles_sync`).
    for changed in
      update public.role_assignment r
         set revoked_at = now()
       where r.person_id = any (people)
         and r.revoked_at is null
         and (r.ends_at is null or r.ends_at > now())
      returning r.id
    loop
      insert into public.audit_event (action, entity, entity_id, fields)
      values ('role_assignment.revoke', 'role_assignment', changed::text, '{revoked_at}');
    end loop;

    update public.person p
       set given_name = 'Erased', family_name = 'person', birth_date = null, country = null, city = null,
           region_id = null, tshirt_size = null, tshirt_fit = null, experience_level = null,
           account_sub = null, locale = 'en', updated_at = now()
     where p.id = any (people);

    update public.erasure e set state = 'done', done_at = now(), removed = counts where e.id = due.id;

    insert into public.audit_event (action, entity, entity_id, fields)
    values (
      'erasure.carry_out', 'person', due.person_id::text,
      coalesce((select array_agg(k order by k) from jsonb_object_keys(counts) k), '{}')
    );

    erasure := due.id;
    person := due.person_id;
    files := public.lifecycle_free_assets(freed);
    return next;
  end loop;
end
$$;

alter table retention_run drop constraint retention_run_rule_check;
alter table retention_run add constraint retention_run_rule_check check (
  rule in (
    'unsent_draft', 'sensitive_not_taken', 'sensitive_participant', 'export_file', 'erasure',
    'sync_write', 'unjoined_capture', 'season_erasure', 'role_invitation', 'applicant_code'
  )
);

-- The person the rule `applicant_code` removes below: made by a code, with no account. No other is deleted.
create policy person_lifecycle_remove on person
  for delete to migrator
  using (lifecycle_removes() and source = 'self' and account_sub is null);

-- 0065, with the rule `applicant_code`.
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
  made uuid;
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

  -- An invitation that ended without becoming a role: revoked, or never accepted before its time. One that
  -- was accepted stays beside the assignment it became.
  delete from public.role_invitation i
   where (i.revoked_at is not null and i.revoked_at < now() - interval '30 days')
      or (i.accepted_at is null and i.revoked_at is null and i.expires_at < now() - interval '30 days');
  get diagnostics counted = row_count;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('role_invitation.retention', 'role_invitation', null, '{role_invitation}');
  end if;
  insert into public.retention_run (rule, removed) values ('role_invitation', counted);
  rule := 'role_invitation'; removed := counted; files := '{}';
  return next;

  -- The codes of a day ago and more, which no limit counts any more, and the passes that ended
  -- (docs/slices/P1-19.md, rules 4 and 7). A code names no person: it goes by its age alone. With them goes the
  -- row of the message that carried a code, once it is at an end: it holds an address someone typed and may
  -- never have proven (rule 3), and no erasure of a person reaches it.
  delete from public.applicant_code c where c.created_at < now() - interval '1 day';
  get diagnostics counted = row_count;
  delete from public.applicant_pass p where p.ends_at <= now() or p.ended_at is not null;
  get diagnostics more = row_count;
  counted := counted + more;
  delete from public.email_outbox o
   where o.kind = 'applicant.code' and o.state not in ('queued', 'sending')
     and o.created_at < now() - interval '1 day';
  get diagnostics more = row_count;
  counted := counted + more;
  -- A person a code made whose application was then not sent: a file refused, a season closed, a failure. Nobody
  -- sees them and nothing else removes them. A record that points at them keeps them, whichever it is: the
  -- foreign keys are the last word, and one that stands does not end the run.
  for made in
    select p.id from public.person p
     where p.source = 'self' and p.account_sub is null and p.merged_into is null and p.suspended_at is null
       and p.created_at < now() - interval '1 day'
       and not exists (
         select from public.applicant_pass a
          where a.person_id = p.id and a.ended_at is null and a.ends_at > now()
       )
       and not public.person_has_records(p.id)
  loop
    begin
      delete from public.person p where p.id = made;
      insert into public.audit_event (action, entity, entity_id, fields)
      values ('person.retention', 'person', made::text, '{applicant_code}');
      counted := counted + 1;
    exception when foreign_key_violation then
      null;
    end;
  end loop;
  if counted > 0 then
    insert into public.audit_event (action, entity, entity_id, fields)
    values ('applicant_code.retention', 'applicant_code', null, '{applicant_code}');
  end if;
  insert into public.retention_run (rule, removed) values ('applicant_code', counted);
  rule := 'applicant_code'; removed := counted; files := '{}';
  return next;
end
$$;
