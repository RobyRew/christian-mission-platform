-- The invitation to a role by email, for a person without an account (the owner, 2026-12-15): the roles
-- screen finds a person only by the address their account holds, and an account of a provider that signs up
-- with a user name holds none. Class C2: who invited whom to what, and a masked address.

create table role_invitation (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the link's token, so no row here opens a link. The message that carries the link is the
  -- outbox's, as the guardian's is; once the link is used, revoked or past its time, it opens nothing.
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  -- SHA-256 of the token and the address, which nobody without the link can try addresses against: whoever
  -- accepts without a person here types the address, and it is compared with this.
  address_hash bytea not null check (octet_length(address_hash) = 32),
  -- The address with its name masked, for the list of open invitations; the address itself is the outbox's.
  masked text not null check (length(masked) between 3 and 260 and masked !~ '[[:cntrl:]]'),
  role text not null,
  scope_type text not null check (scope_type in ('org', 'season', 'region')),
  season_id uuid references season (id),
  region_id uuid references region (id),
  ends_at timestamptz check (ends_at is null or isfinite(ends_at)),
  reason text check (length(reason) <= 500),
  invited_by uuid not null default ctx_person() references person (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references person (id),
  -- The assignment it became. No foreign key: role_assignment refuses its own emptying by a trigger, whose
  -- answer a reference from here would come before (0013_roles.sql).
  assignment_id uuid,
  revoked_at timestamptz,
  revoked_by uuid references person (id),
  constraint role_invitation_role_scope_fkey foreign key (role, scope_type)
    references role_scope (role, scope_type),
  constraint role_invitation_scope check (
    (scope_type = 'season') = (season_id is not null) and (scope_type = 'region') = (region_id is not null)
  ),
  -- A link lives for at most fourteen days.
  constraint role_invitation_period check (
    expires_at > created_at and expires_at <= created_at + interval '14 days'
  ),
  constraint role_invitation_accepted check (
    (accepted_at is null) = (accepted_by is null) and (accepted_at is null) = (assignment_id is null)
  ),
  constraint role_invitation_revoked check ((revoked_at is null) = (revoked_by is null)),
  constraint role_invitation_one_end check (accepted_at is null or revoked_at is null)
);

create index role_invitation_created on role_invitation (created_at desc, id);

alter table role_invitation enable row level security;
alter table role_invitation force row level security;

grant select, insert on role_invitation to app_rw;
grant update (accepted_at, accepted_by, assignment_id, revoked_at, revoked_by) on role_invitation to app_rw;

-- The reach of a granter, as on role_assignment (0013_roles.sql).
create policy role_invitation_read on role_invitation
  for select to app_rw
  using (
    ctx_has('roles.assign')
    or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
  );

create policy role_invitation_create on role_invitation
  for insert to app_rw
  with check (
    (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    )
    and invited_by = ctx_person()
    and exists (select 1 from role r where r.key = role_invitation.role and not r.automatic)
    and accepted_at is null
    and revoked_at is null
  );

-- An open invitation ends once: an accepted or a revoked one is out of reach of every later change.
create policy role_invitation_end on role_invitation
  for update to app_rw
  using (
    accepted_at is null
    and revoked_at is null
    and (
      ctx_has('roles.assign')
      or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
    )
  )
  with check (
    ctx_has('roles.assign')
    or (ctx_for('roles.assign') and scope_type = 'season' and season_id = any (ctx_seasons()))
  );

create policy role_invitation_owner on role_invitation for select to migrator using (true);

-- What the holder of a link may learn. Whoever calls it has the token; an invitation that is accepted,
-- revoked or past its time gives no row, as an unknown one gives none.
create function open_role_invitation(hash bytea)
  returns table (id uuid, invited_by uuid, inviter text, role text, scope_type text, season_id uuid,
    region_id uuid, ends_at timestamptz, reason text, expires_at timestamptz, address_hash bytea,
    place jsonb)
  language sql stable security definer set search_path = ''
  as $$
    select i.id, i.invited_by, p.given_name, i.role, i.scope_type, i.season_id, i.region_id, i.ends_at,
           i.reason, i.expires_at, i.address_hash, coalesce(s.name, r.name)
      from public.role_invitation i
      join public.person p on p.id = i.invited_by
      left join public.season s on s.id = i.season_id
      left join public.region r on r.id = i.region_id
     where i.token_hash = hash
       and i.accepted_at is null
       and i.revoked_at is null
       and i.expires_at > pg_catalog.now()
  $$;

revoke execute on function open_role_invitation(bytea) from public;
grant execute on function open_role_invitation(bytea) to app_rw;
