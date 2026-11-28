-- The roles and the permission catalogue as records (docs/slices/P0-02b.md,
-- docs/plan/03-data-and-permissions.md §2 "Access", §4 and §5). The catalogue in code is the source
-- (packages/core/src/access): the rows below are what it held when this migration was written, a later
-- migration carries each change of it, and a test compares the tables with the code. A System Admin may
-- later change what a role holds and add a role (ADM-02), which is why they are rows and not only code.

create table role (
  key text primary key check (key ~ '^[a-z][a-z0-9_]*$' and length(key) <= 60),
  name text not null check (length(name) between 1 and 100),
  -- It came with the platform.
  system boolean not null default false,
  -- Given by the platform when something else happens, never granted, revoked or delegated by hand.
  automatic boolean not null default false,
  -- A staff role counts only in a session with a second factor. A role is one unless it is said not to
  -- be: a role added later is not let off the second factor by an oversight.
  staff boolean not null default true
);

-- The kinds of scope a role is held in: the organisation, a season, a region, a team.
create table role_scope (
  role text not null references role (key) on delete cascade,
  scope_type text not null check (scope_type in ('org', 'season', 'region', 'team')),
  primary key (role, scope_type)
);

create table permission (
  key text primary key check (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$' and length(key) <= 100)
);

-- What a role holds; what limits it, facts the code that uses the permission has to find true before it
-- acts; and how far it reaches from the scope the role is held in: what lies in that scope, the whole
-- season of the team the role is held in, or everything.
create table role_permission (
  role text not null references role (key) on delete cascade,
  permission text not null references permission (key) on delete cascade,
  conditions text[] not null default '{}' check (
    conditions <@ array[
      'reason', 'application_submitted', 'season_not_archived', 'season_in_preparation_or_mission',
      'assignments_published', 'entered_by_treasurer', 'addressed_to_actor', 'minors_only'
    ]
  ),
  reach text not null default 'scope' check (reach in ('scope', 'season', 'org')),
  primary key (role, permission)
);

-- The application and the worker read them to know what a person's roles give. Nothing writes them but a
-- migration, until the screen that edits roles exists.
grant select on role, role_scope, permission, role_permission to app_rw, worker_rw;

insert into role (key, name, system, automatic, staff) values
  ('system_admin', 'System Admin', true, false, true),
  ('director', 'Director', true, false, true),
  ('coordinator', 'Coordinator', true, false, true),
  ('treasurer', 'Treasurer', true, false, true),
  ('regional_coordinator', 'Regional Coordinator', true, false, true),
  ('editor', 'Editor', true, false, true),
  ('team_leader', 'Team Leader', true, true, true),
  ('assistant_leader', 'Assistant Leader', true, true, false),
  ('missionary', 'Missionary', true, true, false),
  ('alumni', 'Alumni', true, true, false),
  ('applicant', 'Applicant', true, true, false);

insert into role_scope (role, scope_type) values
  ('system_admin', 'org'),
  ('director', 'org'),
  ('coordinator', 'org'),
  ('coordinator', 'season'),
  ('treasurer', 'org'),
  ('treasurer', 'season'),
  ('regional_coordinator', 'region'),
  ('editor', 'org'),
  ('team_leader', 'team'),
  ('assistant_leader', 'team'),
  ('missionary', 'season'),
  ('alumni', 'season'),
  ('applicant', 'season');

insert into permission (key) values
  ('seasons.manage'),
  ('content.manage'),
  ('events.manage'),
  ('testimonials.moderate'),
  ('testimonials.submit'),
  ('applications.read'),
  ('applications.read_contribution'),
  ('applications.decide'),
  ('applications.record_consent'),
  ('applications.read_medical'),
  ('applications.read_guardian'),
  ('applications.read_pastor'),
  ('applications.notes'),
  ('teams.manage'),
  ('teams.read'),
  ('campaigns.send'),
  ('newsletter.manage'),
  ('announcements.write'),
  ('inbox.manage'),
  ('budgets.set'),
  ('money.view'),
  ('advances.record'),
  ('contributions.set'),
  ('expenses.enter'),
  ('expenses.review'),
  ('reconciliation.close'),
  ('tasks.manage'),
  ('conversations.read_supervised'),
  ('chat.reset_access'),
  ('surveys.manage'),
  ('statistics.people'),
  ('statistics.money'),
  ('statistics.visits'),
  ('exports.people'),
  ('exports.money'),
  ('seasons.delete_data'),
  ('audit.read'),
  ('system.manage'),
  ('roles.define'),
  ('checklists.use'),
  ('portal.read'),
  ('portal.team'),
  ('chat.use');

insert into role_permission (role, permission, conditions, reach) values
  ('system_admin', 'seasons.manage', '{}', 'scope'),
  ('system_admin', 'content.manage', '{}', 'scope'),
  ('system_admin', 'events.manage', '{}', 'scope'),
  ('system_admin', 'testimonials.moderate', '{}', 'scope'),
  ('system_admin', 'testimonials.submit', '{}', 'scope'),
  ('system_admin', 'applications.read', '{}', 'scope'),
  ('system_admin', 'applications.read_contribution', '{}', 'scope'),
  ('system_admin', 'applications.decide', '{}', 'scope'),
  ('system_admin', 'applications.record_consent', '{}', 'scope'),
  ('system_admin', 'applications.read_medical', '{reason}', 'scope'),
  ('system_admin', 'applications.read_guardian', '{reason}', 'scope'),
  ('system_admin', 'applications.read_pastor', '{reason}', 'scope'),
  ('system_admin', 'applications.notes', '{reason}', 'scope'),
  ('system_admin', 'teams.manage', '{}', 'scope'),
  ('system_admin', 'teams.read', '{}', 'scope'),
  ('system_admin', 'campaigns.send', '{}', 'scope'),
  ('system_admin', 'newsletter.manage', '{}', 'scope'),
  ('system_admin', 'announcements.write', '{}', 'scope'),
  ('system_admin', 'inbox.manage', '{}', 'scope'),
  ('system_admin', 'budgets.set', '{}', 'scope'),
  ('system_admin', 'money.view', '{}', 'scope'),
  ('system_admin', 'advances.record', '{}', 'scope'),
  ('system_admin', 'contributions.set', '{}', 'scope'),
  ('system_admin', 'expenses.enter', '{}', 'scope'),
  ('system_admin', 'expenses.review', '{}', 'scope'),
  ('system_admin', 'reconciliation.close', '{}', 'scope'),
  ('system_admin', 'tasks.manage', '{}', 'scope'),
  ('system_admin', 'conversations.read_supervised', '{reason}', 'scope'),
  ('system_admin', 'chat.reset_access', '{}', 'scope'),
  ('system_admin', 'surveys.manage', '{}', 'scope'),
  ('system_admin', 'statistics.people', '{}', 'scope'),
  ('system_admin', 'statistics.money', '{}', 'scope'),
  ('system_admin', 'statistics.visits', '{}', 'scope'),
  ('system_admin', 'exports.people', '{}', 'scope'),
  ('system_admin', 'exports.money', '{}', 'scope'),
  ('system_admin', 'seasons.delete_data', '{}', 'scope'),
  ('system_admin', 'audit.read', '{}', 'scope'),
  ('system_admin', 'system.manage', '{}', 'scope'),
  ('system_admin', 'roles.define', '{}', 'scope'),
  ('system_admin', 'checklists.use', '{}', 'scope'),
  ('system_admin', 'portal.read', '{}', 'scope'),
  ('system_admin', 'portal.team', '{}', 'scope'),
  ('system_admin', 'chat.use', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('director', 'seasons.manage', '{}', 'scope'),
  ('director', 'content.manage', '{}', 'scope'),
  ('director', 'events.manage', '{}', 'scope'),
  ('director', 'testimonials.moderate', '{}', 'scope'),
  ('director', 'testimonials.submit', '{}', 'scope'),
  ('director', 'applications.read', '{}', 'scope'),
  ('director', 'applications.read_contribution', '{}', 'scope'),
  ('director', 'applications.decide', '{}', 'scope'),
  ('director', 'applications.record_consent', '{}', 'scope'),
  ('director', 'applications.read_medical', '{application_submitted,season_not_archived}', 'scope'),
  ('director', 'applications.read_guardian', '{}', 'scope'),
  ('director', 'applications.read_pastor', '{}', 'scope'),
  ('director', 'applications.notes', '{}', 'scope'),
  ('director', 'teams.manage', '{}', 'scope'),
  ('director', 'teams.read', '{}', 'scope'),
  ('director', 'campaigns.send', '{}', 'scope'),
  ('director', 'newsletter.manage', '{}', 'scope'),
  ('director', 'announcements.write', '{}', 'scope'),
  ('director', 'inbox.manage', '{}', 'scope'),
  ('director', 'budgets.set', '{}', 'scope'),
  ('director', 'money.view', '{}', 'scope'),
  ('director', 'advances.record', '{}', 'scope'),
  ('director', 'contributions.set', '{}', 'scope'),
  ('director', 'expenses.enter', '{}', 'scope'),
  ('director', 'expenses.review', '{entered_by_treasurer}', 'scope'),
  ('director', 'reconciliation.close', '{}', 'scope'),
  ('director', 'tasks.manage', '{}', 'scope'),
  ('director', 'conversations.read_supervised', '{}', 'scope'),
  ('director', 'chat.reset_access', '{}', 'scope'),
  ('director', 'surveys.manage', '{}', 'scope'),
  ('director', 'statistics.people', '{}', 'scope'),
  ('director', 'statistics.money', '{}', 'scope'),
  ('director', 'statistics.visits', '{}', 'scope'),
  ('director', 'exports.people', '{}', 'scope'),
  ('director', 'exports.money', '{}', 'scope'),
  ('director', 'seasons.delete_data', '{}', 'scope'),
  ('director', 'audit.read', '{}', 'scope'),
  ('director', 'checklists.use', '{}', 'scope'),
  ('director', 'portal.read', '{}', 'scope'),
  ('director', 'portal.team', '{}', 'scope'),
  ('director', 'chat.use', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('coordinator', 'seasons.manage', '{}', 'scope'),
  ('coordinator', 'content.manage', '{}', 'scope'),
  ('coordinator', 'events.manage', '{}', 'scope'),
  ('coordinator', 'testimonials.moderate', '{}', 'scope'),
  ('coordinator', 'testimonials.submit', '{}', 'scope'),
  ('coordinator', 'applications.read', '{}', 'scope'),
  ('coordinator', 'applications.read_contribution', '{}', 'scope'),
  ('coordinator', 'applications.decide', '{}', 'scope'),
  ('coordinator', 'applications.record_consent', '{}', 'scope'),
  ('coordinator', 'applications.read_medical', '{application_submitted,season_not_archived}', 'scope'),
  ('coordinator', 'applications.read_guardian', '{}', 'scope'),
  ('coordinator', 'applications.read_pastor', '{}', 'scope'),
  ('coordinator', 'applications.notes', '{}', 'scope'),
  ('coordinator', 'teams.manage', '{}', 'scope'),
  ('coordinator', 'teams.read', '{}', 'scope'),
  ('coordinator', 'campaigns.send', '{}', 'scope'),
  ('coordinator', 'newsletter.manage', '{}', 'scope'),
  ('coordinator', 'announcements.write', '{}', 'scope'),
  ('coordinator', 'inbox.manage', '{}', 'scope'),
  ('coordinator', 'budgets.set', '{}', 'scope'),
  ('coordinator', 'money.view', '{}', 'scope'),
  ('coordinator', 'advances.record', '{}', 'scope'),
  ('coordinator', 'contributions.set', '{}', 'scope'),
  ('coordinator', 'expenses.enter', '{}', 'scope'),
  ('coordinator', 'expenses.review', '{entered_by_treasurer}', 'scope'),
  ('coordinator', 'reconciliation.close', '{}', 'scope'),
  ('coordinator', 'tasks.manage', '{}', 'scope'),
  ('coordinator', 'conversations.read_supervised', '{}', 'scope'),
  ('coordinator', 'surveys.manage', '{}', 'scope'),
  ('coordinator', 'statistics.people', '{}', 'scope'),
  ('coordinator', 'statistics.money', '{}', 'scope'),
  ('coordinator', 'statistics.visits', '{}', 'scope'),
  ('coordinator', 'exports.people', '{}', 'scope'),
  ('coordinator', 'exports.money', '{}', 'scope'),
  ('coordinator', 'checklists.use', '{}', 'scope'),
  ('coordinator', 'portal.read', '{}', 'scope'),
  ('coordinator', 'portal.team', '{}', 'scope'),
  ('coordinator', 'chat.use', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('treasurer', 'applications.read_contribution', '{}', 'scope'),
  ('treasurer', 'inbox.manage', '{addressed_to_actor}', 'org'),
  ('treasurer', 'money.view', '{}', 'scope'),
  ('treasurer', 'advances.record', '{}', 'scope'),
  ('treasurer', 'contributions.set', '{}', 'scope'),
  ('treasurer', 'expenses.enter', '{}', 'scope'),
  ('treasurer', 'expenses.review', '{}', 'scope'),
  ('treasurer', 'statistics.money', '{}', 'scope'),
  ('treasurer', 'exports.money', '{}', 'scope'),
  ('treasurer', 'checklists.use', '{}', 'scope'),
  ('treasurer', 'portal.read', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('regional_coordinator', 'events.manage', '{}', 'scope'),
  ('regional_coordinator', 'applications.read', '{}', 'scope'),
  ('regional_coordinator', 'campaigns.send', '{}', 'scope'),
  ('regional_coordinator', 'inbox.manage', '{addressed_to_actor}', 'org'),
  ('regional_coordinator', 'statistics.people', '{}', 'scope'),
  ('regional_coordinator', 'exports.people', '{}', 'scope'),
  ('regional_coordinator', 'checklists.use', '{}', 'org'),
  ('regional_coordinator', 'portal.read', '{}', 'org');

insert into role_permission (role, permission, conditions, reach) values
  ('editor', 'content.manage', '{}', 'scope'),
  ('editor', 'events.manage', '{}', 'scope'),
  ('editor', 'testimonials.moderate', '{}', 'scope'),
  ('editor', 'testimonials.submit', '{}', 'scope'),
  ('editor', 'statistics.visits', '{}', 'scope'),
  ('editor', 'checklists.use', '{}', 'scope'),
  ('editor', 'portal.read', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('team_leader', 'testimonials.submit', '{}', 'season'),
  ('team_leader', 'applications.read', '{assignments_published}', 'scope'),
  ('team_leader', 'applications.read_medical', '{season_in_preparation_or_mission}', 'scope'),
  ('team_leader', 'teams.read', '{}', 'scope'),
  ('team_leader', 'money.view', '{}', 'scope'),
  ('team_leader', 'expenses.enter', '{}', 'scope'),
  ('team_leader', 'tasks.manage', '{}', 'scope'),
  ('team_leader', 'conversations.read_supervised', '{minors_only}', 'scope'),
  ('team_leader', 'checklists.use', '{}', 'season'),
  ('team_leader', 'portal.read', '{}', 'season'),
  ('team_leader', 'portal.team', '{}', 'scope'),
  ('team_leader', 'chat.use', '{}', 'season');

insert into role_permission (role, permission, conditions, reach) values
  ('assistant_leader', 'testimonials.submit', '{}', 'season'),
  ('assistant_leader', 'teams.read', '{}', 'scope'),
  ('assistant_leader', 'tasks.manage', '{}', 'scope'),
  ('assistant_leader', 'checklists.use', '{}', 'season'),
  ('assistant_leader', 'portal.read', '{}', 'season'),
  ('assistant_leader', 'portal.team', '{}', 'scope'),
  ('assistant_leader', 'chat.use', '{}', 'season');

insert into role_permission (role, permission, conditions, reach) values
  ('missionary', 'testimonials.submit', '{}', 'scope'),
  ('missionary', 'checklists.use', '{}', 'scope'),
  ('missionary', 'portal.read', '{}', 'scope'),
  ('missionary', 'chat.use', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('alumni', 'testimonials.submit', '{}', 'scope'),
  ('alumni', 'checklists.use', '{}', 'scope'),
  ('alumni', 'portal.read', '{}', 'scope'),
  ('alumni', 'chat.use', '{}', 'scope');

insert into role_permission (role, permission, conditions, reach) values
  ('applicant', 'checklists.use', '{}', 'scope');

-- A role that is assigned is now a role that exists, in a kind of scope it is held in. One foreign key
-- holds both: an assignment in a kind of scope its role is not held in is refused, and so is taking from a
-- role a kind of scope it is assigned in. A foreign key is checked for every role and past row security,
-- which a trigger that looked for the assignments would not see through.
alter table role_assignment
  add constraint role_assignment_role_scope_fkey
  foreign key (role, scope_type) references role_scope (role, scope_type);

-- An assignment begins and ends at a moment. "infinity" is none: it reaches the application as a date that
-- cannot be compared, and an assignment whose end cannot be compared must not read as one without an end.
alter table role_assignment
  add constraint role_assignment_moments check (
    isfinite(starts_at)
    and (ends_at is null or isfinite(ends_at))
    and (revoked_at is null or isfinite(revoked_at))
  );

-- A context says what limits it (docs/slices/P0-02b.md). An actor may hold a permission under conditions:
-- a Treasurer the contact inbox for the messages addressed to them, a Director the review of the expenses
-- a Treasurer entered. The application writes those conditions into the context, and the functions a
-- policy reads the context through answer only to a policy that names every one of them as held: asked
-- without, they answer as if the context opened nothing. A policy that forgets a condition therefore
-- shows a limited actor no row, instead of every row.
create function ctx_conditions() returns text[]
language sql stable
as $$
  select case when public.ctx_live()
    then coalesce(string_to_array(nullif(current_setting('platform.conditions', true), ''), ','), '{}')
    else '{}'
  end
$$;

-- No policy depends on the four functions below yet; they are made again with what the policy holds.
drop function ctx_has(text);
drop function ctx_regions();
drop function ctx_seasons();
drop function ctx_teams();

create function ctx_has(permission text, held text[] default '{}') returns boolean
language sql stable
as $$
  select permission = any (public.ctx_permissions())
     and public.ctx_conditions() <@ coalesce(held, '{}')
$$;

create function ctx_regions(held text[] default '{}') returns uuid[]
language sql stable
as $$
  select case when public.ctx_live() and public.ctx_conditions() <@ coalesce(held, '{}')
    then coalesce(string_to_array(nullif(current_setting('platform.regions', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

create function ctx_seasons(held text[] default '{}') returns uuid[]
language sql stable
as $$
  select case when public.ctx_live() and public.ctx_conditions() <@ coalesce(held, '{}')
    then coalesce(string_to_array(nullif(current_setting('platform.seasons', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

create function ctx_teams(held text[] default '{}') returns uuid[]
language sql stable
as $$
  select case when public.ctx_live() and public.ctx_conditions() <@ coalesce(held, '{}')
    then coalesce(string_to_array(nullif(current_setting('platform.teams', true), ''), ',')::uuid[], '{}')
    else '{}'
  end
$$;

-- ctx_permissions() gives the permissions whatever limits them: ctx_has() is what a policy asks.
grant execute on function
  ctx_conditions(),
  ctx_has(text, text[]),
  ctx_regions(text[]),
  ctx_seasons(text[]),
  ctx_teams(text[])
to app_rw, worker_rw;
