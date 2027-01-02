-- A parent's or guardian's no, and the mailbox their link may not go to (docs/hardening.md, "H7, the parent's consent";
-- docs/slices/P1-12.md, decision 22 and ruling 62).
--
-- 1. What was at fault: `guardian_request_issue` refused a request once the consent stood and not once it was refused.
--    An applicant whose parent said no could write other details and send the link there, and a yes from the second
--    address is the latest answer, so it stood over the first parent's no with nobody of the office told.
--    What changes: after a no the link goes again to the details the no was given under, and to no others. Once they
--    are written anew the answer is `declined`, and what staff hear (`applications.record_consent`) is what counts. A
--    no they record does not open the link to the new details, which would undo it in the same way; a yes ends it.
-- 2. What was at fault: an applicant could give their own address as the parent's and answer the link themselves.
--    What changes: `guardian_request_applicant` gives the request the applicant's own address to hold the parent's
--    against (`requestGuardianConsent`, packages/apply/src/guardian.ts). The form takes such details as before.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The details written anew after a no.
-- ---------------------------------------------------------------------------------------------------------

-- Whether an application's parent or guardian said no to either required question, with no yes to it since, and their
-- details are not the ones the no was given under: written since the request that was answered, or, for an answer staff
-- recorded, since that answer. Every no since the last yes is held against them, so that a later one, of other details,
-- does not put the first aside. It reads when the sealed row was written and nothing of what it holds. False for an
-- application that is not the context's person's, but under `guardian-consent`, which makes the requests.
create function guardian_once_refused(application uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select
      from public.application a
      join public.application_guardian g on g.application_id = a.id and g.part = 'details'
      join public.consent answer
        on answer.application_id = a.id
       and answer.kind in ('guardian_processing', 'guardian_rules')
       and not answer.given
      -- An answer by the link is written in the transaction that uses its request, so both have one moment.
      left join public.guardian_consent_request r
        on r.application_id = a.id
       and r.outcome = 'declined'
       and r.used_at = answer.created_at
       and answer.recorded_by is null
     where a.id = guardian_once_refused.application
       and (public.ctx_system() = 'guardian-consent'
            or (a.person_id = public.ctx_person() and public.ctx_purpose() is null))
       and g.created_at > coalesce(r.created_at, answer.created_at)
       and not exists (
         select from public.consent later
          where later.application_id = a.id
            and later.kind = answer.kind
            and later.given
            and (later.created_at, later.id) > (answer.created_at, answer.id)
       )
  )
$$;

revoke execute on function guardian_once_refused(uuid) from public;
grant execute on function guardian_once_refused(uuid) to app_rw;

-- 0030, with the answer `declined`.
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
  -- Nobody else is asked for what was refused.
  if public.guardian_once_refused(application) then
    return 'declined';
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
  -- answer may be the consent, or a no to details that were changed since.
  if public.application_guardian_consent(application) then
    return 'gone';
  end if;
  if public.guardian_once_refused(application) then
    return 'declined';
  end if;
  insert into public.guardian_consent_request (application_id, token_hash, locale, created_by)
  values (application, token_hash, locale, person);
  insert into public.application_event (application_id, kind)
  values (application, 'guardian_requested');
  return 'issued';
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The applicant's own address.
-- ---------------------------------------------------------------------------------------------------------

-- The address the person of an application has proven, for the request that may not go to it: of a minor's application,
-- sent and not yet decided, as `guardian_request_details` takes it. Null under any other context than
-- `guardian-consent`, and for a person without a proven address.
create function guardian_request_applicant(application uuid, person uuid) returns text
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select c.email
    from public.application a
    join public.person_contact c on c.person_id = a.person_id and c.verified_at is not null
   where public.ctx_system() = 'guardian-consent'
     and a.id = guardian_request_applicant.application
     and a.person_id = guardian_request_applicant.person
     and a.minor
     and a.status in ('submitted', 'in_review', 'waitlisted')
$$;

revoke execute on function guardian_request_applicant(uuid, uuid) from public;
grant execute on function guardian_request_applicant(uuid, uuid) to app_rw;
