-- docs/slices/P3-07.md: surveys and the leader evaluation (SUR-01 to SUR-03): a survey of a season, the
-- people it was sent to, and their named answers with their notes per mission day.
--
-- What the database holds here, whoever wrote the statements: a survey is read and written only in a context
-- made for surveys.manage that reaches its season; its words, audience and questions change only while it is a
-- draft, and its states follow draft, open, closed; the version it asks is a published `survey` definition of
-- its own season; its people are fixed while it is open, by the same context; a person reads the surveys sent
-- to them and their own assignment, and writes their own response in their own context, while the survey is
-- open and its closing day has not passed; a sent response never changes and no response is removed. Nothing
-- of an archived season changes.

-- ---------------------------------------------------------------------------------------------------------
-- The notes of a response per mission day: an object of at most 62 days (`YYYY-MM-DD`), each a text of 1 to
-- 2,000 characters without control characters but the line break. False, never null, for anything else.
-- ---------------------------------------------------------------------------------------------------------

create function survey_days_form(value jsonb) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'object' then
      (select count(*) from jsonb_object_keys(value)) <= 62
      and not exists (
        select from jsonb_each(value) as entry (day, words)
         where entry.day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            or jsonb_typeof(entry.words) <> 'string'
            or char_length(entry.words #>> '{}') not between 1 and 2000
            or (entry.words #>> '{}') ~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
      )
    else false
  end
$$;

grant execute on function survey_days_form(jsonb) to app_rw, worker_rw;

-- The day a note's key names, or null when it names none (`2027-02-30`). The guard below asks it in a
-- person's own context, which may not call the owner's `day_of` of 0021.
create function survey_day(value text) returns date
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

grant execute on function survey_day(text) to app_rw;

-- Whether the role running a statement may write past the guards below: a superuser or a role that
-- bypasses row security, with no context (the seed's writes).
create function survey_bypass() returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select not public.ctx_live() and exists (
    select from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  )
$$;

grant execute on function survey_bypass() to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The survey (SUR-01, SUR-02). Class C2: an audience may name people, and it says who wrote and sent it.
-- ---------------------------------------------------------------------------------------------------------

create table survey (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  -- Per language, English always (the respondents read it in theirs).
  title jsonb not null check (campaign_texts(title, 120, false) and title ? 'en'),
  intro jsonb not null default '{}' check (campaign_texts(intro, 1000, true)),
  -- As a campaign's (0039), without seasons: a survey is of its own season.
  audience jsonb not null default '{}' check (
    campaign_audience_form(audience) and not (audience ? 'seasons')
  ),
  -- Whether a respondent may write a note for each mission day (SUR-01).
  daily_notes boolean not null default false,
  -- The last day answers are taken, in the season's time zone.
  closes_on date,
  state text not null default 'draft' check (state in ('draft', 'open', 'closed')),
  -- The published version of the season's survey questions it asks, fixed when it opens (the slice's choice 1).
  form_definition_id uuid references form_definition (id),
  opened_at timestamptz,
  opened_by uuid references person (id),
  closed_at timestamptz,
  reminded_at timestamptz,
  reminders smallint not null default 0 check (reminders between 0 and 1000),
  created_by uuid default ctx_person() references person (id),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint survey_of_season unique (id, season_id),
  constraint survey_opened check ((state = 'draft') = (opened_at is null)),
  constraint survey_asks check (
    state = 'draft' or (form_definition_id is not null and closes_on is not null)
  ),
  constraint survey_closed check ((state = 'closed') = (closed_at is not null))
);

create index survey_listed on survey (season_id, created_at desc);

-- ---------------------------------------------------------------------------------------------------------
-- The people a survey was sent to (SUR-02), fixed when it opens. Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table survey_assignment (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null,
  season_id uuid not null,
  person_id uuid not null references person (id),
  -- The person's team of the season when the survey opened: the results group by it (choice 4).
  team_id uuid references team (id) on delete set null,
  invited_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint survey_assignment_survey foreign key (survey_id, season_id)
    references survey (id, season_id),
  constraint survey_assignment_once unique (survey_id, person_id),
  constraint survey_assignment_of_survey unique (id, survey_id)
);

create index survey_assignment_person on survey_assignment (person_id);

-- ---------------------------------------------------------------------------------------------------------
-- A person's answers (SUR-01): named, a draft until sent, the notes of each mission day beside them. Class C2.
-- ---------------------------------------------------------------------------------------------------------

create table survey_response (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null,
  season_id uuid not null,
  assignment_id uuid not null,
  person_id uuid not null references person (id),
  form_definition_id uuid not null references form_definition (id),
  -- The answers under the questions' keys, as the form engine checks them.
  answers jsonb not null default '{}' check (
    jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 262144
  ),
  days jsonb not null default '{}' check (survey_days_form(days)),
  state text not null default 'draft' check (state in ('draft', 'sent')),
  sent_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint survey_response_survey foreign key (survey_id, season_id)
    references survey (id, season_id),
  constraint survey_response_assignment foreign key (assignment_id, survey_id)
    references survey_assignment (id, survey_id),
  constraint survey_response_once unique (assignment_id),
  constraint survey_response_sent_at check ((state = 'sent') = (sent_at is not null))
);

create index survey_response_survey_state on survey_response (survey_id, state);
create index survey_response_person on survey_response (person_id);

-- ---------------------------------------------------------------------------------------------------------
-- Row security and grants.
-- ---------------------------------------------------------------------------------------------------------

alter table survey enable row level security;
alter table survey force row level security;
alter table survey_assignment enable row level security;
alter table survey_assignment force row level security;
alter table survey_response enable row level security;
alter table survey_response force row level security;

grant select, delete on survey to app_rw;
grant insert (season_id, title, intro, audience, daily_notes, closes_on) on survey to app_rw;
grant update (title, intro, audience, daily_notes, closes_on, state, form_definition_id, reminded_at,
              reminders, version, updated_at)
  on survey to app_rw;

grant select on survey_assignment to app_rw;
grant insert (survey_id, season_id, person_id, team_id, invited_at) on survey_assignment to app_rw;
grant update (invited_at, reminded_at) on survey_assignment to app_rw;

grant select on survey_response to app_rw;
grant insert (survey_id, season_id, assignment_id, person_id, form_definition_id, answers, days, state)
  on survey_response to app_rw;
grant update (answers, days, state, version, updated_at) on survey_response to app_rw;

-- Staff who hold row 24 for the season, or for the organisation; of a response, only one that was sent: a
-- draft is its person's own until then (the slice's choice 7).
create policy survey_manage on survey
  for all to app_rw
  using (season_in_reach('surveys.manage', season_id))
  with check (season_in_reach('surveys.manage', season_id));

create policy survey_assignment_manage on survey_assignment
  for all to app_rw
  using (season_in_reach('surveys.manage', season_id))
  with check (season_in_reach('surveys.manage', season_id));

create policy survey_response_read on survey_response
  for select to app_rw
  using (state = 'sent' and season_in_reach('surveys.manage', season_id));

-- A person's own, in a context made for no permission: a context made for one acts on other people.
create policy survey_assignment_own on survey_assignment
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);

create policy survey_assigned on survey
  for select to app_rw
  using (
    state <> 'draft'
    and ctx_purpose() is null
    and exists (
      select from survey_assignment a where a.survey_id = survey.id and a.person_id = ctx_person()
    )
  );

create policy survey_response_own on survey_response
  for select to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null);
create policy survey_response_own_insert on survey_response
  for insert to app_rw
  with check (person_id = ctx_person() and ctx_purpose() is null);
create policy survey_response_own_update on survey_response
  for update to app_rw
  using (person_id = ctx_person() and ctx_purpose() is null)
  with check (person_id = ctx_person() and ctx_purpose() is null);

-- The functions of this file are the owner's; forced row security holds for the owner.
create policy survey_owner on survey
  for select to migrator
  using (true);
create policy survey_assignment_owner on survey_assignment
  for select to migrator
  using (true);
create policy survey_response_owner on survey_response
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- The guards: what no statement may do, whoever runs it (the seed's writes with no context excepted).
-- ---------------------------------------------------------------------------------------------------------

-- A survey: nothing of an archived season changes; its words, audience, notes and questions change only
-- while it is a draft; its states follow draft, open, closed; the version it asks is a published `survey`
-- definition of its season; only a draft is removed. The moments of opening and closing are written here.
create function survey_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := public.survey_bypass();
  season_state text;
begin
  if tg_op = 'DELETE' then
    if old.state <> 'draft' then
      raise exception 'Only a draft survey is removed'
        using errcode = '23514', constraint = 'survey_not_draft';
    end if;
    return old;
  end if;

  select s.state into season_state from public.season s where s.id = new.season_id;
  if season_state = 'archived' and not bypass then
    raise exception 'A survey of an archived season does not change'
      using errcode = '23514', constraint = 'survey_archived';
  end if;

  if tg_op = 'INSERT' then
    if new.state <> 'draft' and not bypass then
      raise exception 'A survey starts as a draft'
        using errcode = '23514', constraint = 'survey_state';
    end if;
  else
    if new.id is distinct from old.id
       or new.season_id is distinct from old.season_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'The id, season and author of a survey never change'
        using errcode = '23514', constraint = 'survey_fixed';
    end if;
    if old.state <> 'draft'
       and (new.title is distinct from old.title
            or new.intro is distinct from old.intro
            or new.audience is distinct from old.audience
            or new.daily_notes is distinct from old.daily_notes
            or new.form_definition_id is distinct from old.form_definition_id) then
      raise exception 'A survey that was sent keeps its words, its audience and its questions'
        using errcode = '23514', constraint = 'survey_fixed';
    end if;
    if not (
      (old.state = 'draft' and new.state in ('draft', 'open'))
      or (old.state = 'open' and new.state in ('open', 'closed'))
      or (old.state = 'closed' and new.state = 'closed')
    ) then
      raise exception 'A survey moves from draft to open to closed'
        using errcode = '23514', constraint = 'survey_state';
    end if;
    if not bypass then
      if old.state = 'draft' and new.state = 'open' then
        new.opened_at := now();
        new.opened_by := public.ctx_person();
      end if;
      if old.state = 'open' and new.state = 'closed' then
        new.closed_at := now();
      end if;
      if old.state = 'closed' and new.closes_on is distinct from old.closes_on then
        raise exception 'A closed survey keeps its closing day'
          using errcode = '23514', constraint = 'survey_fixed';
      end if;
    end if;
    new.updated_at := now();
  end if;

  if new.form_definition_id is not null and not exists (
    select from public.form_definition f
     where f.id = new.form_definition_id
       and f.season_id = new.season_id
       and f.kind = 'survey'
       and f.status = 'published'
  ) then
    raise exception 'A survey asks a published version of its season''s survey questions'
      using errcode = '23514', constraint = 'survey_questions';
  end if;
  return new;
end
$$;

create trigger survey_guard
  before insert or update or delete on survey
  for each row execute function survey_guard();
alter table survey enable always trigger survey_guard;

-- An assignment: written while its survey is open; what it is of never changes but its team, which goes
-- when the team is removed.
create function survey_assignment_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    if not public.survey_bypass() and not exists (
      select from public.survey s where s.id = new.survey_id and s.state = 'open'
    ) then
      raise exception 'People are added to a survey when it opens'
        using errcode = '23514', constraint = 'survey_assignment_open';
    end if;
    return new;
  end if;
  if new.survey_id is distinct from old.survey_id
     or new.season_id is distinct from old.season_id
     or new.person_id is distinct from old.person_id
     or (new.team_id is distinct from old.team_id and new.team_id is not null)
     or new.created_at is distinct from old.created_at then
    raise exception 'An assignment keeps its survey, its person and its team'
      using errcode = '23514', constraint = 'survey_assignment_fixed';
  end if;
  return new;
end
$$;

create trigger survey_assignment_guard
  before insert or update on survey_assignment
  for each row execute function survey_assignment_guard();
alter table survey_assignment enable always trigger survey_assignment_guard;

-- A response: of the person's own assignment, at the version its survey asks; written while the survey is
-- open and its closing day, in the season's time zone, has not passed; a note only for a mission day of a
-- survey that takes them; never changed once sent, never removed. The moment of sending is written here.
create function survey_response_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  bypass boolean := public.survey_bypass();
  target record;
begin
  if tg_op = 'DELETE' then
    raise exception 'A response is never removed'
      using errcode = '23514', constraint = 'survey_response_kept';
  end if;
  if tg_op = 'UPDATE' then
    if old.state = 'sent' then
      raise exception 'A sent response does not change'
        using errcode = '23514', constraint = 'survey_response_sent';
    end if;
    if new.survey_id is distinct from old.survey_id
       or new.season_id is distinct from old.season_id
       or new.assignment_id is distinct from old.assignment_id
       or new.person_id is distinct from old.person_id
       or new.form_definition_id is distinct from old.form_definition_id
       or new.created_at is distinct from old.created_at then
      raise exception 'A response keeps its survey, its person and its version'
        using errcode = '23514', constraint = 'survey_response_fixed';
    end if;
  end if;

  if not bypass then
    select s.state, s.closes_on, s.form_definition_id, s.daily_notes, se.time_zone, se.starts_on,
           se.ends_on
      into target
      from public.survey s
      join public.season se on se.id = s.season_id
      join public.survey_assignment a on a.survey_id = s.id
     where s.id = new.survey_id
       and a.id = new.assignment_id
       and a.person_id = new.person_id;
    if not found then
      raise exception 'A response answers the person''s own assignment'
        using errcode = '23514', constraint = 'survey_response_assignment';
    end if;
    if target.state <> 'open' or (now() at time zone target.time_zone)::date > target.closes_on then
      raise exception 'The survey takes no answers now'
        using errcode = '23514', constraint = 'survey_response_closed';
    end if;
    if new.form_definition_id is distinct from target.form_definition_id then
      raise exception 'A response answers the version its survey asks'
        using errcode = '23514', constraint = 'survey_response_version';
    end if;
    if new.days <> '{}'::jsonb and (
      not target.daily_notes
      or target.starts_on is null
      or target.ends_on is null
      or exists (
        select from jsonb_object_keys(new.days) as entry (day)
         where public.survey_day(entry.day) is null
            or public.survey_day(entry.day) not between target.starts_on and target.ends_on
      )
    ) then
      raise exception 'A note is for a mission day of a survey that takes them'
        using errcode = '23514', constraint = 'survey_response_days';
    end if;
    if new.state = 'sent' then
      new.sent_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;

create trigger survey_response_guard
  before insert or update or delete on survey_response
  for each row execute function survey_response_guard();
alter table survey_response enable always trigger survey_response_guard;

-- ---------------------------------------------------------------------------------------------------------
-- What crosses a context for a survey, as only what a screen draws (choice 3).
-- ---------------------------------------------------------------------------------------------------------

-- Everyone in a season (P2-08, choice 10): an accepted application, a membership of one of its published
-- teams, or a role held in the season or in one of its teams (not Applicant) that has not ended. A role that
-- waits for its holder's second factor counts: the person holds the function. The owner's alone.
create function survey_season_members(season uuid) returns setof uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.person_id
    from public.application a
   where a.season_id = survey_season_members.season and a.status = 'accepted'
  union
  select m.person_id
    from public.team_member m
   where m.season_id = survey_season_members.season and public.team_published(m.season_id)
  union
  select r.person_id
    from public.role_assignment r
    left join public.team t on t.id = r.team_id
   where r.role <> 'applicant'
     and r.revoked_at is null
     and r.starts_at <= now()
     and (r.ends_at is null or r.ends_at > now())
     and (r.season_id = survey_season_members.season or t.season_id = survey_season_members.season)
$$;

revoke execute on function survey_season_members(uuid) from public;

-- Who a survey's audience reaches now: everyone in its season that passes every list it names (statuses and
-- regions of the person's application of the season, teams, roles held there), and the people it picks; only
-- the people it picks when it names nothing else. With the verified address, the language and the team of
-- the season. Only in a context that reaches the survey's season for surveys.manage.
create function survey_audience(survey uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  locale text,
  email text,
  team uuid,
  team_name text
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select s.id, s.season_id, s.audience,
           public.campaign_words(s.audience, 'statuses') as statuses,
           public.campaign_ids(s.audience, 'regions') as regions,
           public.campaign_ids(s.audience, 'teams') as teams,
           public.campaign_words(s.audience, 'roles') as roles,
           public.campaign_ids(s.audience, 'people') as people
      from public.survey s
     where s.id = survey_audience.survey
       and public.season_in_reach('surveys.manage', s.season_id)
  ),
  members as (
    select member.id
      from target
      cross join lateral public.survey_season_members(target.season_id) as member (id)
  ),
  chosen as (
    select members.id
      from members
      cross join target
     where (cardinality(target.people) = 0
            or cardinality(target.statuses) + cardinality(target.regions) + cardinality(target.teams)
               + cardinality(target.roles) > 0)
       and (cardinality(target.statuses) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.status = any (target.statuses)))
       and (cardinality(target.regions) = 0 or exists (
             select from public.application a
              where a.person_id = members.id and a.season_id = target.season_id
                and a.region_id = any (target.regions)))
       and (cardinality(target.teams) = 0 or exists (
             select from public.team_member m
              where m.person_id = members.id and m.team_id = any (target.teams)))
       and (cardinality(target.roles) = 0 or exists (
             select from public.role_assignment r
               left join public.team t on t.id = r.team_id
              where r.person_id = members.id
                and r.role = any (target.roles)
                and r.revoked_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())
                and (r.season_id = target.season_id or t.season_id = target.season_id)))
    union
    select members.id
      from members
      cross join target
     where members.id = any (target.people)
  )
  select p.id, p.given_name, p.family_name, p.locale, c.email, m.team_id, t.name
    from chosen
    cross join target
    join public.person p on p.id = chosen.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
    left join public.team_member m on m.person_id = p.id and m.season_id = target.season_id
    left join public.team t on t.id = m.team_id
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function survey_audience(uuid) from public;
grant execute on function survey_audience(uuid) to app_rw;

-- The people a survey may pick: everyone in its season, by name. Only in a context that reaches it.
create function survey_people(survey uuid)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.given_name, p.family_name
    from public.survey s
    cross join lateral public.survey_season_members(s.season_id) as member (id)
    join public.person p on p.id = member.id
   where s.id = survey_people.survey
     and public.season_in_reach('surveys.manage', s.season_id)
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function survey_people(uuid) from public;
grant execute on function survey_people(uuid) to app_rw;

-- The teams of a survey's season, by name. Only in a context that reaches it.
create function survey_teams(survey uuid)
returns table (team uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.name
    from public.survey s
    join public.team t on t.season_id = s.season_id
   where s.id = survey_teams.survey
     and public.season_in_reach('surveys.manage', s.season_id)
   order by t.name, t.id
$$;

revoke execute on function survey_teams(uuid) from public;
grant execute on function survey_teams(uuid) to app_rw;

-- The people a survey was sent to: names, team, when told, and their response's state. Only in a context
-- that reaches it.
create function survey_respondents(survey uuid)
returns table (
  assignment uuid,
  person uuid,
  given_name text,
  family_name text,
  team uuid,
  team_name text,
  invited_at timestamptz,
  reminded_at timestamptz,
  response uuid,
  state text,
  sent_at timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, p.id, p.given_name, p.family_name, a.team_id, t.name, a.invited_at, a.reminded_at,
         r.id, r.state, r.sent_at
    from public.survey s
    join public.survey_assignment a on a.survey_id = s.id
    join public.person p on p.id = a.person_id
    left join public.team t on t.id = a.team_id
    left join public.survey_response r on r.assignment_id = a.id
   where s.id = survey_respondents.survey
     and public.season_in_reach('surveys.manage', s.season_id)
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function survey_respondents(uuid) from public;
grant execute on function survey_respondents(uuid) to app_rw;

-- Whom a reminder goes to: the people of an open survey without a sent response, with their verified address
-- (none when they have none) and language. Only in a context that reaches it.
create function survey_reminder_recipients(survey uuid)
returns table (assignment uuid, given_name text, locale text, email text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select a.id, p.given_name, p.locale, c.email
    from public.survey s
    join public.survey_assignment a on a.survey_id = s.id
    join public.person p on p.id = a.person_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where s.id = survey_reminder_recipients.survey
     and s.state = 'open'
     and public.season_in_reach('surveys.manage', s.season_id)
     and not exists (
       select from public.survey_response r where r.assignment_id = a.id and r.state = 'sent'
     )
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function survey_reminder_recipients(uuid) from public;
grant execute on function survey_reminder_recipients(uuid) to app_rw;
