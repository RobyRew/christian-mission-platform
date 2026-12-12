-- docs/slices/P1-12.md, part 3 (ruling 29 after the review of part 1; ruling 47): what became of the email
-- that carried a guardian's link. The applicant's page says whether it was sent, could not be delivered or
-- was never queued. The application's role reads no row of the outbox, and the address is the guardian's:
-- the applicant learns the state and nothing else.

-- The message of a request. No key, as a contact reply's: the outbox's rows are emptied and later removed.
alter table guardian_consent_request add column outbox_id uuid;

grant select (outbox_id) on guardian_consent_request to app_rw;

-- A request now changes in a third way, once and while it is live: it is given the message that carried it.
create or replace function guardian_consent_request_guard() returns trigger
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
  if old.outbox_id is null and new.outbox_id is not null
     and old.used_at is null and old.superseded_at is null
     and (to_jsonb(new) - 'outbox_id') = (to_jsonb(old) - 'outbox_id') then
    return new;
  end if;
  if (to_jsonb(new) - array['used_at', 'outcome', 'superseded_at'])
       <> (to_jsonb(old) - array['used_at', 'outcome', 'superseded_at'])
     or old.used_at is not null
     or old.superseded_at is not null
     or (new.used_at is not null) = (new.superseded_at is not null) then
    raise exception 'A request is superseded once, used once with its outcome, or given its message once'
      using errcode = '23514', constraint = 'guardian_consent_request_guard';
  end if;
  return new;
end
$$;

-- Names the message that carries a live request's link, in the transaction that made the request and
-- queued the message, under the context both were made in. False when no live request without a message
-- has that token.
create function guardian_request_mailed(token_hash bytea, message uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    raise exception 'A guardian''s request is made under its own context' using errcode = '42501';
  end if;
  if message is null then
    raise exception 'The argument message is missing' using errcode = '22023';
  end if;
  update public.guardian_consent_request r
     set outbox_id = message
   where r.token_hash = token_hash
     and r.outbox_id is null
     and r.used_at is null
     and r.superseded_at is null;
  return found;
end
$$;

revoke execute on function guardian_request_mailed(bytea, uuid) from public;
grant execute on function guardian_request_mailed(bytea, uuid) to app_rw;

-- The outbox is under forced row security, so the owner of the function below needs a policy to read it: of
-- the messages that carried a guardian's link, and no other.
create policy email_outbox_guardian_state on email_outbox
  for select to migrator
  using (kind = 'guardian.consent_request');

-- What became of the email of the latest request of the person's own application: `waiting` until the lane
-- has sent it, `sent` once a server took it, `undelivered` when it was refused, bounced or held back, `lost`
-- when it was never queued or its row is gone. No row without a request, nor for an application that is not
-- the context's person's, nor in a context made for a permission.
create function application_guardian_mail(application uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case
           when m.state in ('queued', 'sending') then 'waiting'
           when m.state in ('sent', 'complained') then 'sent'
           when m.state in ('failed', 'suppressed', 'limited', 'bounced') then 'undelivered'
           else 'lost'
         end
    from public.guardian_consent_request r
    join public.application a on a.id = r.application_id
    left join public.email_outbox m
      on m.id = r.outbox_id and m.kind = 'guardian.consent_request'
   where r.application_id = application_guardian_mail.application
     and a.person_id = public.ctx_person()
     and public.ctx_purpose() is null
   order by r.created_at desc, r.id desc
   limit 1
$$;

revoke execute on function application_guardian_mail(uuid) from public;
grant execute on function application_guardian_mail(uuid) to app_rw;

-- The name of a file an applicant answered a question with (ruling 48). `media_asset` has no row security, so
-- the name of a person's file is not kept there (docs/slices/P1-03.md, decision 9): it stands in the row that
-- says whose file it is. Null when nothing of the name was left once it was cleaned.
alter table document
  add column name text check (length(name) between 1 and 200 and name !~ '[[:cntrl:]]');

-- A new request, as 0021 made it, refused also once the guardian's consent stands (ruling 62).
create or replace function guardian_request_issue(application uuid, person uuid, token_hash bytea, locale text)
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
  -- Nobody is asked for what they have given: a form to ask again, kept open since before the answer, would
  -- send a link on which the consent could be taken back by mistake.
  if public.application_guardian_consent(application) then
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
  -- Asked again: the update waits for an answer being recorded on the live link at this moment, and that
  -- answer may be the consent.
  if public.application_guardian_consent(application) then
    return 'gone';
  end if;
  insert into public.guardian_consent_request (application_id, token_hash, locale, created_by)
  values (application, token_hash, locale, person);
  insert into public.application_event (application_id, kind)
  values (application, 'guardian_requested');
  return 'issued';
end
$$;
