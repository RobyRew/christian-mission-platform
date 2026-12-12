-- docs/slices/P1-09.md, part 2, ruling 35: which assignments make a message "addressed to" their holder.
--
-- Decision 5 opens a message addressed to a role to whoever holds that role, and ruling 15 counts only an
-- assignment that reaches the organisation, since the inbox has no season. 0019 wrote that rule for who
-- holds `inbox.manage` and left it out for the role a message is addressed to: someone who holds the inbox
-- under `addressed_to_actor` (a Treasurer) and is also the Coordinator of one season was shown, and could
-- change, every message addressed to the role `coordinator`, the proposals of a place among them. Both
-- functions now count the addressed role as they count the permission: its grant of `inbox.manage` reaches
-- the organisation, or the assignment is for it.

-- The policies of contact_message, location_proposal and contact_reply ask this function (0018). It reads
-- the caller's own assignments under the caller's policies, and the grants every service reads.
create or replace function contact_addressed_to_actor(person uuid, role text) returns boolean
language sql stable
as $$
  select person = public.ctx_person()
      or exists (
           select from public.role_assignment a
             join public.role_permission rp on rp.role = a.role and rp.permission = 'inbox.manage'
            where a.person_id = public.ctx_person()
              and a.role = contact_addressed_to_actor.role
              and (rp.reach = 'org' or a.scope_type = 'org')
              and a.active
              and a.revoked_at is null
              and a.starts_at <= now()
              and (a.ends_at is null or a.ends_at > now())
         )
$$;

-- Who could read a message addressed to a person or a role (0019). Among those who hold `inbox.manage`
-- under `addressed_to_actor`: the addressed person, and whoever holds the addressed role by an assignment
-- the rule above counts.
create or replace function contact_message_readers(addressed_person uuid, addressed_role text)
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
              join public.role_permission hp on hp.role = held.role and hp.permission = 'inbox.manage'
             where held.person_id = p.id
               and held.role = contact_message_readers.addressed_role
               and (hp.reach = 'org' or held.scope_type = 'org')
               and held.active
               and held.revoked_at is null
               and held.starts_at <= now()
               and (held.ends_at is null or held.ends_at > now())
          )
     )
   order by p.family_name, p.given_name, p.id
$$;
