-- Contact (docs/slices/P1-09.md), after its build and its review: who can read a message, which
-- assignments count for the inbox, the route every form falls back to, and the arguments of the function
-- the public site writes with.

-- ---------------------------------------------------------------------------------------------------------
-- Which assignments open the inbox. A role holds `inbox.manage` for the whole organisation when its grant
-- reaches the organisation, or when the assignment itself is for the organisation: a Coordinator of one
-- season holds the permission for that season only, and the inbox has no season. The functions that name
-- people for the inbox count as the access code does (packages/core/src/access).
-- ---------------------------------------------------------------------------------------------------------

-- Whom a route or an assignment may name (decision 4), replacing the function of 0018, which counted
-- every live assignment whatever its scope.
create or replace function contact_inbox_people()
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
   where public.ctx_has('inbox.manage', array['addressed_to_actor'])
     and (rp.reach = 'org' or a.scope_type = 'org')
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
   order by p.family_name, p.given_name, p.id
$$;

-- Who could read a message addressed to a person or a role (decision 5): a message is assigned only to
-- someone it is already open to. Those who hold `inbox.manage` plainly for the organisation; and, among
-- those who hold it under `addressed_to_actor`, the addressed person and the holders of the addressed
-- role by a live assignment. The caller passes the addressee of a message it reads under its own
-- policies: the owner of this function reads no message. No row unless the caller's context holds
-- `inbox.manage` in some way.
create function contact_message_readers(addressed_person uuid, addressed_role text)
returns table (person uuid, given_name text, family_name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.person p
    join public.role_assignment a on a.person_id = p.id
    join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
   where public.ctx_has('inbox.manage', array['addressed_to_actor'])
     and (rp.reach = 'org' or a.scope_type = 'org')
     and a.active
     and a.revoked_at is null
     and a.starts_at <= now()
     and (a.ends_at is null or a.ends_at > now())
     and (
       not ('addressed_to_actor' = any (rp.conditions))
       or p.id = contact_message_readers.addressed_person
       or exists (
            select from public.role_assignment held
             where held.person_id = p.id
               and held.role = contact_message_readers.addressed_role
               and held.active
               and held.revoked_at is null
               and held.starts_at <= now()
               and (held.ends_at is null or held.ends_at > now())
          )
     )
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function contact_message_readers(uuid, text) from public;
grant execute on function contact_message_readers(uuid, text) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The route `general` stays listed (decisions 3 and 6): a form that offers no choice sends to it, and a
-- route the form does not offer takes no message.
-- ---------------------------------------------------------------------------------------------------------

alter table contact_route
  add constraint contact_route_general check (key <> 'general' or listed);

-- ---------------------------------------------------------------------------------------------------------
-- The insert function checks its arguments as the tables do (decision 13) and refuses each with SQLSTATE
-- 22023 and a message that names the argument, never its value. The function of 0018 left the lengths to
-- the tables' checks, whose refusal carries another code and, in its detail, the row.
-- ---------------------------------------------------------------------------------------------------------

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
    or coalesce(char_length(location ->> 'reason'), 0) not between 10 and 2000
    or location ->> 'reason' ~ lines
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
