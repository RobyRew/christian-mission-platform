-- All people (docs/slices/P1-23.md, sections 4 and 7): the list of everybody over the years, and the invitation to a
-- season.
--
-- 1. `everyone_list`: one piece of the list, with the numbers of its chips. A row takes facts that no one permission
--    reads: who holds a role, who leads a team that is out, who only left an email. The list is given under
--    `applications.read` or `exports.people` for the organisation, and its people are those of the directory (0032).
--    Whoever only left an email is given to a person who keeps the newsletter's list besides, and who holds a role to one
--    who gives roles, as `also_holds` (0099) asks it: neither is read under anything else.
-- 2. `season_invitation`: one email a person and a season at most.
-- 3. Who an invitation would reach, and its taking. The parent of somebody under 18 is written to in their stead; the
--    parent's address stays sealed, and the server alone opens it under `guardian-consent`, as for the reminder of 0086.
-- 4. The export and the deletions.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The list.
-- ---------------------------------------------------------------------------------------------------------

-- The list leaves out whoever was erased.
create policy erasure_everyone on erasure
  for select to migrator
  using (ctx_for('applications.read') or ctx_for('exports.people'));

-- Everybody with where they stand in `season`, the one that stands. It asks nothing of the context: the functions that
-- are granted do.
--
-- - `came`: the seasons they were accepted in or, before the platform, took part in.
-- - `status`: that of their application of the season, when they sent one.
-- - `roles`: what they hold now, in the office or in a season that is not archived: after its last day a season still has
--   whoever closes it. That somebody leads a team is as secret as the team (docs/slices/P1-24.md, 2.3): it is said once
--   the team is out, also to whoever may read the teams.
-- - `chips`: the chips of the page the row stands under. `interested` is whoever asked to be told, or applied once, and
--   never came; `new` is whoever applied for the season and never came before.
create function everyone_of(season uuid, state text)
returns table (
  entry uuid, kind text, given_name text, family_name text, place text, country text, email text, phone text,
  since timestamptz, source text, account boolean, suspended boolean, came uuid[], status text, roles text[],
  languages text[], chips text[], shown text, sought text
)
language sql stable
set search_path = pg_catalog, public
as $$
  with held as (
    select s.person_id, array_agg(distinct s.role order by s.role) as roles
      from public.role_assignment s
      join public.role r on r.key = s.role
      left join public.team t on t.id = s.team_id
      left join public.season n on n.id = coalesce(t.season_id, s.season_id)
     where public.also_holds('roles.assign', null, null)
       and s.active
       and s.revoked_at is null
       and s.starts_at <= now()
       and (s.ends_at is null or s.ends_at > now())
       -- A single permission that somebody lends for a time is no role.
       and s.permission is null
       and n.state is distinct from 'archived'
       and case when s.role in ('team_leader', 'assistant_leader') then public.team_is_out(t.id) else not r.automatic end
     group by s.person_id
  ),
  sent as (
    select a.person_id, a.season_id, a.status, a.core, a.submitted_at
      from public.application a
     where a.submitted_at is not null
  ),
  last_sent as (
    select distinct on (a.person_id) a.person_id, a.core
      from sent a order by a.person_id, a.submitted_at desc
  ),
  came as (
    select c.person_id, array_agg(c.season_id) as seasons,
           bool_or(c.season_id is distinct from everyone_of.season
                   and coalesce(s.starts_on <= current_date, true)) as before
      from (
        select a.person_id, a.season_id from sent a where a.status = 'accepted'
        union
        select p.person_id, p.season_id from public.participation p
      ) c
      join public.season s on s.id = c.season_id
     group by c.person_id
  ),
  people as (
    select p.id, p.given_name, p.family_name, p.locale, p.source, p.account_sub is not null as account,
           p.suspended_at is not null as suspended, c.email, c.phone,
           coalesce(nullif(btrim(p.country), ''), nullif(btrim(l.core ->> 'country'), '')) as country,
           coalesce(nullif(btrim(p.city), ''), nullif(btrim(l.core ->> 'city'), '')) as city,
           coalesce(
             nullif(btrim(l.core ->> 'church'), ''),
             (select max(b.church) from public.participation b where b.person_id = p.id)
           ) as church,
           l.core -> 'languages' as languages, l.person_id is not null as applied,
           coalesce(m.seasons, '{}') as came, coalesce(m.before, false) as before,
           n.status, coalesce(h.roles, '{}') as roles
      from public.person p
      left join public.person_contact c on c.person_id = p.id
      left join last_sent l on l.person_id = p.id
      left join came m on m.person_id = p.id
      left join sent n on n.person_id = p.id and n.season_id = everyone_of.season
      left join held h on h.person_id = p.id
     where case everyone_of.state
             when 'merged' then p.merged_into is not null
             when 'suspended' then p.merged_into is null and p.suspended_at is not null
             when 'account' then p.merged_into is null and p.account_sub is not null
             when 'no_account' then p.merged_into is null and p.account_sub is null
             else p.merged_into is null
           end
       -- Somebody recorded by the staff and somebody who applied are in the directory by its own rule (0032); it is asked
       -- of the others alone, one by one.
       and (p.source in ('imported', 'staff') or l.person_id is not null or public.person_in_directory(p.id))
       -- What an erasure leaves of somebody is a row without a name (0063).
       and not exists (
         select from public.erasure x where x.state = 'done' and x.person_id in (p.id, p.merged_into)
       )
  )
  select e.id, 'person', e.given_name, e.family_name, coalesce(e.city, e.church), e.country, e.email, e.phone,
         null::timestamptz, e.source, e.account, e.suspended, e.came, e.status, e.roles,
         case when jsonb_typeof(e.languages) = 'array' and jsonb_array_length(e.languages) > 0
           then array(select jsonb_array_elements_text(e.languages)) else array[e.locale] end,
         array_remove(array[
           case when e.applied and e.status is null and not e.before and cardinality(e.roles) = 0 then 'interested' end,
           case when e.status in ('submitted', 'in_review', 'waitlisted', 'accepted') and not e.before then 'new' end,
           case when e.status = 'accepted' then 'coming' end,
           case when e.before then 'before' end,
           case when cardinality(e.roles) > 0 then 'role' end
         ], null),
         public.fold_text(e.given_name || ' ' || e.family_name),
         public.fold_text(concat_ws(' ', e.given_name, e.family_name, e.city, e.church, e.email))
    from people e
  union all
  -- Whoever only left an email: they confirmed it, did not leave, and the address is that of nobody of the directory.
  select n.id, 'address', null, null, null, null, n.email, null, n.confirmed_at, null, false, false, '{}', null, '{}',
         array[n.locale], array['interested'], public.fold_text(n.email), public.fold_text(n.email)
    from public.newsletter_subscription n
   where everyone_of.state = 'standing'
     and public.also_holds('newsletter.manage', null, null)
     and n.confirmed_at is not null
     and n.unsubscribed_at is null
     and (n.person_id is null or not public.person_in_directory(n.person_id))
     and not exists (
       select from public.person_contact c
        where c.email = n.email and public.person_in_directory(c.person_id)
     )
$$;

revoke execute on function everyone_of(uuid, text) from public;

-- One piece of the list under its filters, by the name as it is read, and how many stand under each chip.
--
-- - `words`: each stands somewhere in the name, the place, the church or the address, whatever its case and accents.
-- - `came_in`: a season they came in. `made_by`: how the record came to be (`person.source`).
-- - `among`: the entries themselves, as for the ticked rows.
--
-- The address and the telephone of a person are given for an export alone; the list shows neither.
create function everyone_list(
  season uuid, state text, made_by text, came_in uuid, language text, words text[], chip text, many integer,
  skipped integer, among uuid[]
)
returns table (
  everyone integer, interested integer, fresh integer, coming integer, before integer, with_role integer, rows jsonb
)
language plpgsql stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  if not coalesce(
    (public.ctx_for('applications.read') and public.ctx_has('applications.read'))
    or (public.ctx_for('exports.people') and public.ctx_has('exports.people')),
    false
  ) then
    raise exception 'All people are read under applications.read or exports.people for the organisation'
      using errcode = '42501';
  end if;
  return query
    with held as materialized (
      select e.* from public.everyone_of(season, state) e
       where (made_by is null or e.source = made_by)
         and (came_in is null or came_in = any (e.came))
         and (language is null or language = any (e.languages))
         and (among is null or e.entry = any (among))
         and not exists (
           select from unnest(words) as typed (word)
            where strpos(e.sought, public.fold_text(typed.word)) = 0
         )
    ),
    piece as (
      select h.* from held h
       where chip is null or chip = any (h.chips)
       order by h.shown, h.entry
       limit many offset skipped
    )
    select count(*)::integer,
           (count(*) filter (where 'interested' = any (h.chips)))::integer,
           (count(*) filter (where 'new' = any (h.chips)))::integer,
           (count(*) filter (where 'coming' = any (h.chips)))::integer,
           (count(*) filter (where 'before' = any (h.chips)))::integer,
           (count(*) filter (where 'role' = any (h.chips)))::integer,
           (select coalesce(jsonb_agg(
                     to_jsonb(p) - array['sought', 'shown']
                       - case when p.kind = 'person' and not public.ctx_for('exports.people')
                           then array['email', 'phone'] else '{}' end
                     order by p.shown, p.entry), '[]')
              from piece p)
      from held h;
end
$$;

revoke execute on function
  everyone_list(uuid, text, text, uuid, text, text[], text, integer, integer, uuid[]) from public;
grant execute on function
  everyone_list(uuid, text, text, uuid, text, text[], text, integer, integer, uuid[]) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 2. The invitations. Class C2: whom the organisation wrote to, and for which season.
-- ---------------------------------------------------------------------------------------------------------

create table season_invitation (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  -- It goes with the address it was written to, whichever deletion removes that.
  person_id uuid references person_contact (person_id) on delete cascade,
  subscription_id uuid references newsletter_subscription (id) on delete cascade,
  -- Who read it: the person, or the parent of somebody under 18, who is named nowhere here.
  recipient text not null check (recipient in ('person', 'guardian')),
  sent_by uuid references person (id),
  created_at timestamptz not null default now(),
  constraint season_invitation_whom check ((person_id is null) <> (subscription_id is null)),
  constraint season_invitation_guardian check (recipient = 'person' or person_id is not null),
  constraint season_invitation_person unique (season_id, person_id),
  constraint season_invitation_subscription unique (season_id, subscription_id)
);

create index season_invitation_person_id on season_invitation (person_id);
create index season_invitation_subscription_id on season_invitation (subscription_id);
create index season_invitation_sent_by on season_invitation (sent_by);

alter table season_invitation enable row level security;
alter table season_invitation force row level security;

-- Read and written through the functions below alone: no service holds a right to the table.
create policy season_invitation_owner on season_invitation
  for all to migrator
  using (true)
  with check (true);

-- An address that sent an email back takes none again (0010): the question before an invitation says so.
create policy email_suppression_invitation on email_suppression
  for select to migrator
  using (ctx_for('campaigns.send'));

-- ---------------------------------------------------------------------------------------------------------
-- 3. Who it would reach, and its taking.
-- ---------------------------------------------------------------------------------------------------------

-- Who an invitation to `season` goes to, and why somebody gets none:
-- - `suspended`; `applied`: they sent an application for the season, whatever became of it; `invited` already;
-- - `unsubscribed`: from the emails of the organisation or from its news. An address that marked one as unwanted counts
--   as this, since who did so is told to nobody (0099);
-- - `parent`: they are under 18, and no parent's details are kept;
-- - `address`: they have none, it was never proved by whoever typed it, or it sends emails back. An address the office
--   wrote down itself, as those of the years before the platform, is taken as it is.
-- An address somebody left and the person whose it is are one: the address is nobody here once the person is in the
-- directory, as in the list, and what went to it counts as theirs. Of two birth dates the later one says how old they are.
create function invitation_state(season uuid, people uuid[], addresses uuid[])
returns table (
  entry uuid, kind text, given_name text, family_name text, email text, locale text, recipient text, left_out text
)
language sql stable
set search_path = pg_catalog, public
as $$
  select p.id, 'person', p.given_name, p.family_name, c.email, p.locale,
         case when young.is_so then 'guardian' else 'person' end,
         case
           when p.suspended_at is not null then 'suspended'
           when exists (
             select from public.application a
              where a.person_id = p.id and a.season_id = invitation_state.season and a.submitted_at is not null
           ) then 'applied'
           when exists (
             select from public.season_invitation i
               join public.person q on q.id = i.person_id
              where i.season_id = invitation_state.season and (q.id = p.id or q.merged_into = p.id)
           ) or (not young.is_so and exists (
             select from public.season_invitation i
               join public.newsletter_subscription n on n.id = i.subscription_id
              where i.season_id = invitation_state.season and n.email = c.email
           )) then 'invited'
           when exists (
             select from public.notification_pref n
              where n.person_id = p.id and n.kind = 'campaigns' and not n.enabled
           ) or (
             exists (select from public.newsletter_subscription n
                      where n.email = c.email and n.unsubscribed_at is not null)
             and not exists (select from public.newsletter_subscription n
                              where n.email = c.email and n.unsubscribed_at is null)
           ) then 'unsubscribed'
           when young.is_so then case when not exists (
             select from public.application a
               join public.application_guardian g on g.application_id = a.id
              where a.person_id = p.id and a.submitted_at is not null and g.part = 'details' and g.complete
           ) then 'parent' end
           when c.email is null or (c.verified_at is null and p.source = 'self') then 'address'
           when stopped.reason = 'complaint' then 'unsubscribed'
           when stopped.reason is not null then 'address'
         end
    from public.person p
    left join public.person_contact c on c.person_id = p.id
    left join public.email_suppression stopped on stopped.address = c.email
    cross join lateral (
      select coalesce(
               extract(year from age(current_date, greatest(p.birth_date, (
                 select public.day_of(a.core ->> 'birthDate') from public.application a
                  where a.person_id = p.id and a.submitted_at is not null
                  order by a.submitted_at desc limit 1
               )))) < 18,
               false
             ) as is_so
    ) young
   where p.id = any (people)
     and p.merged_into is null
     and public.person_in_directory(p.id)
  union all
  select n.id, 'address', null, null, n.email, n.locale, 'person',
         case
           when n.unsubscribed_at is not null then 'unsubscribed'
           when exists (
             select from public.person_contact c
               join public.person p on p.id = c.person_id
              where c.email = n.email and p.suspended_at is not null
           ) then 'suspended'
           when exists (
             select from public.season_invitation i
               join public.newsletter_subscription other on other.id = i.subscription_id
              where i.season_id = invitation_state.season and other.email = n.email
           ) then 'invited'
           when stopped.reason = 'complaint' then 'unsubscribed'
           when stopped.reason is not null then 'address'
         end
    from public.newsletter_subscription n
    left join public.email_suppression stopped on stopped.address = n.email
   where n.id = any (addresses)
     and n.confirmed_at is not null
     and public.also_holds('newsletter.manage', null, null)
     and not exists (
       select from public.person_contact c
        where c.email = n.email and public.person_in_directory(c.person_id)
     )
$$;

revoke execute on function invitation_state(uuid, uuid[], uuid[]) from public;

-- Whether the context may invite: `campaigns.send` for the organisation, by somebody who reads everybody.
create function may_invite() returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select coalesce(
    public.ctx_for('campaigns.send') and public.ctx_has('campaigns.send')
      and public.also_holds('applications.read', null, null),
    false
  )
$$;

revoke execute on function may_invite() from public;

-- Whom of `people` a message can be written to: the audience of a message is whoever sent an application and is not
-- suspended (`campaign_audience`, 0090). The others are named before one is begun.
create function message_people(people uuid[])
returns table (entry uuid, given_name text, family_name text, reached boolean)
language plpgsql stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  if not public.may_invite() then
    raise exception 'A message to people of the list is begun under campaigns.send for the organisation'
      using errcode = '42501';
  end if;
  return query
    select p.id, p.given_name, p.family_name,
           p.suspended_at is null and exists (
             select from public.application a where a.person_id = p.id and a.status <> 'draft'
           )
      from public.person p
     where p.id = any (people) and p.merged_into is null and public.person_in_directory(p.id);
end
$$;

revoke execute on function message_people(uuid[]) from public;
grant execute on function message_people(uuid[]) to app_rw;

-- The question before it is sent. The address is given of whoever only left one, by which they are known; that of a
-- person is not.
create function invitation_people(season uuid, people uuid[], addresses uuid[])
returns table (
  entry uuid, kind text, given_name text, family_name text, email text, locale text, recipient text, left_out text
)
language plpgsql stable
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
begin
  if not public.may_invite() then
    raise exception 'An invitation is sent under campaigns.send for the organisation' using errcode = '42501';
  end if;
  return query
    select s.entry, s.kind, s.given_name, s.family_name, case when s.kind = 'address' then s.email end, s.locale,
           s.recipient, s.left_out
      from public.invitation_state(season, people, addresses) s;
end
$$;

revoke execute on function invitation_people(uuid, uuid[], uuid[]) from public;
grant execute on function invitation_people(uuid, uuid[], uuid[]) to app_rw;

-- Takes the invitation of one of them, and keeps the digest of the link that stops these emails. It reads again what
-- the question read. Without a row in the answer nobody is there; without an `invitation` in it `left_out` says why,
-- `closed` when the season takes no applications now. A parent's address is not in it: `invitation_guardian` gives what
-- opens it.
create function invitation_take(season uuid, person uuid, subscription uuid, token_hash bytea)
returns table (
  invitation uuid, left_out text, given_name text, email text, locale text, recipient text, season_name jsonb, slug text,
  starts_on date, ends_on date, closes_on date
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  found_state record;
  taken uuid;
  why text;
begin
  if not public.may_invite() then
    raise exception 'An invitation is sent under campaigns.send for the organisation' using errcode = '42501';
  end if;
  select s.* into found_state
    from public.invitation_state(season, array_remove(array[person], null), array_remove(array[subscription], null)) s;
  if not found then
    return;
  end if;
  why := found_state.left_out;
  if not public.season_accepts_applications(season) then
    why := 'closed';
  end if;
  if why is null then
    insert into public.season_invitation as i (season_id, person_id, subscription_id, recipient, sent_by)
    values (season, person, subscription, found_state.recipient, public.ctx_person())
    on conflict do nothing
    returning i.id into taken;
    if taken is null then
      why := 'invited';
    else
      insert into public.mail_unsubscribe as u (token_hash, person_id, subscription_id)
      values (token_hash, person, subscription);
    end if;
  end if;
  return query
    select taken, why, found_state.given_name,
           case when taken is not null and found_state.recipient = 'person' then found_state.email end,
           found_state.locale, found_state.recipient, s.name, s.slug, s.starts_on, s.ends_on, s.registration_closes_on
      from public.season s where s.id = season;
end
$$;

revoke execute on function invitation_take(uuid, uuid, uuid, bytea) from public;
grant execute on function invitation_take(uuid, uuid, uuid, bytea) to app_rw;

-- The sealed details of the parent an invitation was just taken for: those of the last application that has them. To
-- the server alone, and for the minutes a sending takes.
create function invitation_guardian(invitation uuid)
returns table (id uuid, key_id uuid, sealed bytea)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select g.id, g.key_id, g.sealed
    from public.season_invitation i
    join public.application a on a.person_id = i.person_id and a.submitted_at is not null
    join public.application_guardian g on g.application_id = a.id and g.part = 'details' and g.complete
   where public.ctx_system() = 'guardian-consent'
     and i.id = invitation_guardian.invitation
     and i.recipient = 'guardian'
     and i.created_at > now() - interval '10 minutes'
   order by a.submitted_at desc
   limit 1
$$;

revoke execute on function invitation_guardian(uuid) from public;
grant execute on function invitation_guardian(uuid) to app_rw;

-- An invitation whose email to a parent did not leave is given back, so that it can be sent again.
create function invitation_give_back(invitation uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if public.ctx_system() is distinct from 'guardian-consent' then
    raise exception 'The invitation of a parent is given back under guardian-consent' using errcode = '42501';
  end if;
  delete from public.season_invitation i
   where i.id = invitation_give_back.invitation
     and i.recipient = 'guardian'
     and i.created_at > now() - interval '10 minutes';
  return found;
end
$$;

revoke execute on function invitation_give_back(uuid) from public;
grant execute on function invitation_give_back(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- 4. The export and the deletions. A person's go with their address and a subscriber's with the subscription, by the
--    keys above. The three functions are taken as they stand and get one part more: written out here they would put
--    back whatever a migration that is made beside this one gave them.
-- ---------------------------------------------------------------------------------------------------------

do $$
declare
  part record;
  definition text;
begin
  for part in
    select * from (values
      ('public.lifecycle_rows(uuid)',
       $a$select 'mail_unsubscribe', to_jsonb(m) - 'token_hash' from public.mail_unsubscribe m$a$,
       $b$select 'season_invitation', to_jsonb(i) from public.season_invitation i
   where i.person_id in (select id from own_person)
      or i.subscription_id in (
        select n.id from public.newsletter_subscription n
         where n.person_id in (select id from own_person) or lower(n.email) in (select email from own_address)
      )
  union all
  $b$),
      ('public.season_rows(uuid)',
       $a$select 'mail_unsubscribe', to_jsonb(u) - 'token_hash' from public.mail_unsubscribe u$a$,
       $b$select 'season_invitation', to_jsonb(i) from public.season_invitation i where i.season_id = season_rows.season
  union all
  $b$),
      ('public.lifecycle_group(text)',
       $a$when entity in ('newsletter_subscription', $a$,
       $b$when entity = 'season_invitation' then 'mail'
    $b$),
      ('public.season_erasure_carry_out()',
       $a$delete from public.travel_details t where t.season_id = due.season_id;$a$,
       $b$delete from public.season_invitation i where i.season_id = due.season_id;
    $b$)
    ) as v (name, before, added)
  loop
    definition := pg_get_functiondef(part.name::regprocedure);
    if (length(definition) - length(replace(definition, part.before, ''))) <> length(part.before) then
      raise exception 'The part of % that the invitations stand before is not there once', part.name;
    end if;
    execute replace(definition, part.before, part.added || part.before);
  end loop;
end
$$;
