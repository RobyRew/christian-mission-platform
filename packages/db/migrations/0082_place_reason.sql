-- A proposal of a place asks one question about it, "Who is there, and why this place?", where it asked two
-- that were answered alike: what the mission could do there (`aim`) and why the place (`reason`). The one
-- text is kept in `aim`; `reason` may now be empty. A proposal sent before holds both texts as it was sent,
-- and the inbox still shows both: `location_proposal_guard` keeps every row as it was written.
--
-- The check of 0018 is null, so passed, for a reason that is not given; its bounds hold for one that is.
alter table location_proposal alter column reason drop not null;

-- The function of 0019 with one clause changed: `reason` is held to its limits when it is given, as `region`
-- and `phone` are, where it was asked for. Its owner, its search path and its grants stay as they are.
create or replace function submit_contact_message(
  submission uuid, kind text, route text, locale text, name text, email text, body text, location jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  target text;
  chosen record;
  -- The id is made here, not read back, and a submission seen before is told by its unique key: a
  -- `returning` or an `on conflict` would need the owner to read the message, and the owner reads no
  -- message (forced row security, and no policy of select for it).
  stored uuid := gen_random_uuid();
  broken text;
  -- No control character in one line; in a text of several lines, none but the line feed.
  one_line constant text := '[\u0001-\u001F\u007F-\u009F]';
  lines constant text := '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]';
begin
  if submission is null then
    raise exception 'The argument submission is missing' using errcode = '22023';
  end if;
  if kind is null or kind not in ('message', 'location') then
    raise exception 'The argument kind is not one the function takes' using errcode = '22023';
  end if;
  if locale is null or locale not in ('en', 'ro', 'es') then
    raise exception 'The argument locale is not a language of the platform' using errcode = '22023';
  end if;
  if name is null or char_length(name) not between 1 and 80 or name ~ one_line then
    raise exception 'The argument name is out of its limits' using errcode = '22023';
  end if;
  if not public.is_mail_address(email) then
    raise exception 'The argument email is not an address' using errcode = '22023';
  end if;
  if kind = 'message'
     and (body is null or char_length(body) not between 10 and 4000 or body ~ lines) then
    raise exception 'The argument body is out of its limits' using errcode = '22023';
  end if;

  target := case when kind = 'location' then 'location' else route end;
  select r.key, r.addressed_person, r.addressed_role, r.listed
    into chosen
    from public.contact_route r
   where r.key = target;
  if not found then
    raise exception 'The argument route names no route' using errcode = '22023';
  end if;
  if kind = 'message' and not chosen.listed then
    raise exception 'The argument route names a route the form does not offer' using errcode = '22023';
  end if;
  if (kind = 'location') <> (location is not null) then
    raise exception 'The argument location goes with a proposal and only with one' using errcode = '22023';
  end if;
  if kind = 'location' and (
       jsonb_typeof(location) is distinct from 'object'
    or coalesce(location ->> 'country', '') !~ '^[A-Z]{2}$'
    or coalesce(char_length(location ->> 'place'), 0) not between 1 and 120
    or location ->> 'place' ~ one_line
    or coalesce(location ->> 'site', '') not in ('school', 'church', 'yard', 'other')
    or (location ->> 'site' = 'other' and location ->> 'site_detail' is null)
    or (location ->> 'site_detail' is not null
        and (char_length(location ->> 'site_detail') not between 1 and 200
             or location ->> 'site_detail' ~ one_line))
    or coalesce(char_length(location ->> 'aim'), 0) not between 10 and 2000
    or location ->> 'aim' ~ lines
    or (location ->> 'reason' is not null
        and (char_length(location ->> 'reason') not between 10 and 2000
             or location ->> 'reason' ~ lines))
    or (location ->> 'phone' is not null
        and (char_length(location ->> 'phone') not between 6 and 24
             or location ->> 'phone' !~ '^[0-9 +().-]+$'))
    or (location ->> 'region' is not null
        and (char_length(location ->> 'region') not between 1 and 80
             or location ->> 'region' ~ one_line))
  ) then
    raise exception 'The argument location is out of its limits' using errcode = '22023';
  end if;

  begin
    insert into public.contact_message
      (id, submission_id, kind, route, addressed_person, addressed_role, locale, name, email, body)
    values
      (stored, submission, kind, target, chosen.addressed_person, chosen.addressed_role, locale, name,
       email, case when kind = 'message' then body end);
  exception when unique_violation then
    get stacked diagnostics broken = constraint_name;
    if broken = 'contact_message_submission_id_key' then
      return 'duplicate';
    end if;
    raise;
  end;

  if kind = 'location' then
    insert into public.location_proposal
      (message_id, phone, country, region, place, site, site_detail, aim, reason)
    values
      (stored, location ->> 'phone', location ->> 'country', location ->> 'region', location ->> 'place',
       location ->> 'site', location ->> 'site_detail', location ->> 'aim', location ->> 'reason');
  end if;
  return 'stored';
end
$$;
