-- docs/slices/P2-08.md: campaigns and their recipients, the announcements of a season, the newsletter's
-- subscribers, and the tokens of the links that stop either (COM-02, COM-04, COM-05, COM-11).
--
-- What the database holds here, whoever wrote the statements: a campaign is read and written only in a
-- context made for campaigns.send that reaches it (the organisation, its one season, or its region); its words
-- and audience change only while it is a draft; its recipients are fixed by its sender and sent by the job
-- `campaign-delivery` alone; an announcement is written for a season by a context made for
-- announcements.write that reaches the season, and read by everyone in that season in their own context; a
-- subscription that has left never changes again; a link's token is kept as its SHA-256 and used through two
-- functions under the context `mail-unsubscribe`.

-- ---------------------------------------------------------------------------------------------------------
-- The forms of a campaign's texts and audience.
-- ---------------------------------------------------------------------------------------------------------

-- Texts per language, any of en, ro, es (a campaign's fallback is the author's to pick, COM-02): an object
-- whose values are texts of 1 to `longest` characters, without control characters but the line break when
-- `lines` is true. False, never null, for anything else.
create function campaign_texts(value jsonb, longest integer, lines boolean) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'object' then
      not exists (
        select from jsonb_each(value) as entry (language, words)
         where entry.language not in ('en', 'ro', 'es')
            or jsonb_typeof(entry.words) <> 'string'
            or char_length(entry.words #>> '{}') not between 1 and longest
            or (entry.words #>> '{}') ~ case when lines then '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
                                             else '[\u0001-\u001F\u007F-\u009F]' end
      )
    else false
  end
$$;

-- A list of ids under `key` of an audience: absent, or an array of at most 200 UUIDs.
create function campaign_id_list(value jsonb, key text) returns boolean
language sql immutable
as $$
  select case
    when not (value ? key) then true
    when jsonb_typeof(value -> key) <> 'array' then false
    else jsonb_array_length(value -> key) <= 200
      and not exists (
        select from jsonb_array_elements(value -> key) as item (id)
         where jsonb_typeof(item.id) <> 'string'
            or (item.id #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
  end
$$;

-- An audience (COM-02): seasons, statuses, teams, regions, roles and people, each a list; any may be absent.
create function campaign_audience_form(value jsonb) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(value) = 'object' then
      not exists (
        select from jsonb_object_keys(value) as entry (key)
         where entry.key not in ('seasons', 'statuses', 'teams', 'regions', 'roles', 'people')
      )
      and public.campaign_id_list(value, 'seasons')
      and public.campaign_id_list(value, 'teams')
      and public.campaign_id_list(value, 'regions')
      and public.campaign_id_list(value, 'people')
      and case
        when not (value ? 'statuses') then true
        when jsonb_typeof(value -> 'statuses') <> 'array' then false
        else not exists (
          select from jsonb_array_elements(value -> 'statuses') as item (status)
           where jsonb_typeof(item.status) <> 'string'
              or (item.status #>> '{}') not in (
                'submitted', 'in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn'
              )
        )
      end
      and case
        when not (value ? 'roles') then true
        when jsonb_typeof(value -> 'roles') <> 'array' then false
        else not exists (
          select from jsonb_array_elements(value -> 'roles') as item (role)
           where jsonb_typeof(item.role) <> 'string'
              or (item.role #>> '{}') not in (
                'applicant', 'missionary', 'alumni', 'team_leader', 'assistant_leader'
              )
        )
      end
    else false
  end
$$;

-- The seasons an audience draws its people from: the ones it names, else the campaign's own season.
create function campaign_seasons(audience jsonb, season uuid) returns uuid[]
language sql immutable
as $$
  select case
    when jsonb_typeof(audience -> 'seasons') = 'array' and jsonb_array_length(audience -> 'seasons') > 0
      then array(select (jsonb_array_elements_text(audience -> 'seasons'))::uuid)
    when season is not null then array[season]
    else '{}'::uuid[]
  end
$$;

-- An audience's list under `key` as ids, empty when absent.
create function campaign_ids(audience jsonb, key text) returns uuid[]
language sql immutable
as $$
  select case when jsonb_typeof(audience -> key) = 'array'
    then array(select (jsonb_array_elements_text(audience -> key))::uuid)
    else '{}'::uuid[] end
$$;

-- An audience's list under `key` as texts, empty when absent.
create function campaign_words(audience jsonb, key text) returns text[]
language sql immutable
as $$
  select case when jsonb_typeof(audience -> key) = 'array'
    then array(select jsonb_array_elements_text(audience -> key))
    else '{}'::text[] end
$$;

grant execute on function
  campaign_texts(jsonb, integer, boolean),
  campaign_id_list(jsonb, text),
  campaign_audience_form(jsonb),
  campaign_seasons(jsonb, uuid),
  campaign_ids(jsonb, text),
  campaign_words(jsonb, text)
  to app_rw, worker_rw;

-- ---------------------------------------------------------------------------------------------------------
-- Reach (the slice's choice 2): campaigns.send for the organisation reaches every campaign; for one season, a
-- campaign of that season whose audience names no other; for a region, a campaign limited to that region.
-- ---------------------------------------------------------------------------------------------------------

create function campaign_in_reach(season uuid, region uuid, audience jsonb) returns boolean
language sql stable
as $$
  select coalesce(public.ctx_for('campaigns.send'), false)
     and (
       coalesce(public.ctx_has('campaigns.send'), false)
       or (season is not null
           and coalesce(season = any (public.ctx_seasons()), false)
           and public.campaign_seasons(audience, season) <@ array[season])
       or (region is not null and coalesce(region = any (public.ctx_regions()), false))
     )
$$;

revoke execute on function campaign_in_reach(uuid, uuid, jsonb) from public;
grant execute on function campaign_in_reach(uuid, uuid, jsonb) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- The newsletter's subscribers (COM-04; 03 §2). Class C2: addresses. P1-S3 adds what the public box needs.
-- ---------------------------------------------------------------------------------------------------------

create table newsletter_subscription (
  id uuid primary key default gen_random_uuid(),
  email text not null check (is_mail_address(email)),
  locale text not null default 'en' check (locale in ('en', 'ro', 'es')),
  source text not null check (source in ('application', 'box')),
  -- The person whose application's checkbox made it.
  person_id uuid references person (id),
  -- The text the person agreed to, as the consent names it.
  consent_ref text check (char_length(consent_ref) between 1 and 200),
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint newsletter_subscription_person check (source <> 'application' or person_id is not null)
);

-- At most one subscription of an address has not left; one that left stays as the record.
create unique index newsletter_subscription_live on newsletter_subscription (email)
  where unsubscribed_at is null;
create index newsletter_subscription_person on newsletter_subscription (person_id)
  where person_id is not null;

alter table newsletter_subscription enable row level security;
alter table newsletter_subscription force row level security;

grant select on newsletter_subscription to app_rw, worker_rw;
grant update (unsubscribed_at) on newsletter_subscription to app_rw;

-- The list staff keep under newsletter.manage for the organisation: the newsletter is the organisation's.
create policy newsletter_subscription_manage on newsletter_subscription
  for select to app_rw
  using (ctx_for('newsletter.manage') and ctx_has('newsletter.manage'));
create policy newsletter_subscription_remove on newsletter_subscription
  for update to app_rw
  using (ctx_for('newsletter.manage') and ctx_has('newsletter.manage') and unsubscribed_at is null)
  with check (ctx_for('newsletter.manage') and ctx_has('newsletter.manage') and unsubscribed_at is not null);

-- The job that sends a newsletter reads the subscribers.
create policy newsletter_subscription_delivery on newsletter_subscription
  for select to worker_rw
  using (ctx_system() = 'campaign-delivery');

-- The functions of this file are the owner's, and forced row security holds for the owner.
create policy newsletter_subscription_owner on newsletter_subscription
  for all to migrator
  using (true)
  with check (true);

-- A subscription that has left never changes again; one that has not changes only by leaving.
create function newsletter_subscription_guard() returns trigger
language plpgsql
as $$
begin
  if old.unsubscribed_at is not null
     or new.id <> old.id
     or new.email <> old.email
     or new.source <> old.source
     or new.person_id is distinct from old.person_id
     or new.created_at <> old.created_at then
    raise exception 'A subscription changes only by leaving, once'
      using errcode = '23514', constraint = 'newsletter_subscription_guard';
  end if;
  return new;
end
$$;

create trigger newsletter_subscription_guard
  before update on newsletter_subscription
  for each row execute function newsletter_subscription_guard();
alter table newsletter_subscription enable always trigger newsletter_subscription_guard;

-- The application's checkbox (COM-04): a newsletter consent given makes a subscription of the person's
-- verified address, confirmed at once (the address was proved at sign-in); one withdrawn ends the person's.
create function newsletter_from_consent() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  address text;
begin
  if new.given then
    select c.email into address
      from public.person_contact c
     where c.person_id = new.person_id and c.verified_at is not null;
    if address is not null then
      insert into public.newsletter_subscription
        (email, locale, source, person_id, consent_ref, confirmed_at)
      values (address, new.locale, 'application', new.person_id, new.text_ref, new.created_at)
      on conflict (email) where unsubscribed_at is null do nothing;
    end if;
  else
    update public.newsletter_subscription s
       set unsubscribed_at = now()
     where s.person_id = new.person_id and s.source = 'application' and s.unsubscribed_at is null;
  end if;
  return null;
end
$$;

create trigger newsletter_from_consent
  after insert on consent
  for each row when (new.kind = 'newsletter')
  execute function newsletter_from_consent();
alter table consent enable always trigger newsletter_from_consent;

-- The consents given before this file: each person's latest newsletter answer, when it was yes.
insert into newsletter_subscription (email, locale, source, person_id, consent_ref, confirmed_at)
select distinct on (c.email) c.email, latest.locale, 'application', latest.person_id, latest.text_ref,
       latest.created_at
  from (
    select distinct on (n.person_id) n.person_id, n.given, n.locale, n.text_ref, n.created_at
      from consent n
     where n.kind = 'newsletter'
     order by n.person_id, n.created_at desc, n.id
  ) latest
  join person_contact c on c.person_id = latest.person_id and c.verified_at is not null
 where latest.given
 order by c.email, latest.created_at desc;

-- ---------------------------------------------------------------------------------------------------------
-- Campaigns (COM-02, COM-11) and the newsletter's notices (COM-04). Class C2: an audience names people.
-- ---------------------------------------------------------------------------------------------------------

create table campaign (
  id uuid primary key default gen_random_uuid(),
  -- `newsletter`: a notice of a season to the subscribers, written by code from the season.
  kind text not null default 'campaign' check (kind in ('campaign', 'newsletter')),
  name text not null check (char_length(name) between 1 and 120 and name !~ '[\u0001-\u001F\u007F-\u009F]'),
  -- The season whose variables its texts read, and to which it belongs.
  season_id uuid references season (id),
  -- A Regional Coordinator's campaign: its people are those whose application is of this region.
  region_id uuid references region (id),
  audience jsonb not null default '{}' check (campaign_audience_form(audience)),
  subject jsonb not null default '{}' check (campaign_texts(subject, 200, false)),
  body jsonb not null default '{}' check (campaign_texts(body, 8000, true)),
  -- The language a reader gets when the campaign has no text in theirs.
  fallback_locale text not null default 'en' check (fallback_locale in ('en', 'ro', 'es')),
  starter text check (starter in ('welcome', 'logistics')),
  notice text check (notice in ('announced', 'registration_open')),
  state text not null default 'draft' check (state in ('draft', 'scheduled', 'sending', 'sent')),
  scheduled_at timestamptz,
  scheduled_by uuid references person (id),
  started_at timestamptz,
  sent_at timestamptz,
  -- The people it was fixed for when scheduled (or the subscribers, for a notice when it started).
  recipients integer not null default 0 check (recipients between 0 and 100000),
  -- Tests sent to the sender's own address (the slice's choice 5).
  tests smallint not null default 0 check (tests between 0 and 20),
  created_by uuid default ctx_person() references person (id),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_kind check (
    case kind
      when 'newsletter' then
        notice is not null and season_id is not null and region_id is null and audience = '{}'::jsonb
        and starter is null and subject = '{}'::jsonb and body = '{}'::jsonb
      else notice is null
    end
  ),
  constraint campaign_schedule check ((state = 'draft') = (scheduled_at is null)),
  constraint campaign_started check ((state in ('sending', 'sent')) = (started_at is not null)),
  constraint campaign_sent check ((state = 'sent') = (sent_at is not null)),
  -- A campaign leaves the drafts with a subject and a text in its fallback language.
  constraint campaign_words check (
    kind = 'newsletter' or state = 'draft' or (subject ? fallback_locale and body ? fallback_locale)
  )
);

-- One notice of a season for each public state it reaches (the slice's choice 7).
create unique index campaign_notice_once on campaign (season_id, notice) where kind = 'newsletter';
create index campaign_due on campaign (scheduled_at) where state in ('scheduled', 'sending');
create index campaign_listed on campaign (created_at desc, id);

alter table campaign enable row level security;
alter table campaign force row level security;

grant select, delete on campaign to app_rw;
grant insert (name, season_id, region_id, audience, subject, body, fallback_locale, starter)
  on campaign to app_rw;
grant update (name, season_id, region_id, audience, subject, body, fallback_locale, state, scheduled_at,
              scheduled_by, recipients, tests, version, updated_at)
  on campaign to app_rw;
grant select on campaign to worker_rw;
grant update (state, started_at, sent_at, recipients, updated_at) on campaign to worker_rw;

-- A campaign of the context's reach, written by a person as a draft or scheduled, never as sent.
create policy campaign_send on campaign
  for all to app_rw
  using (kind = 'campaign' and campaign_in_reach(season_id, region_id, audience))
  with check (
    kind = 'campaign'
    and state in ('draft', 'scheduled')
    and campaign_in_reach(season_id, region_id, audience)
  );

-- The newsletter's notices, listed to those who hold row 11 for the organisation.
create policy campaign_newsletter_read on campaign
  for select to app_rw
  using (
    kind = 'newsletter'
    and (
      (ctx_for('campaigns.send') and ctx_has('campaigns.send'))
      or (ctx_for('newsletter.manage') and ctx_has('newsletter.manage'))
    )
  );

create policy campaign_delivery on campaign
  for select to worker_rw
  using (ctx_system() = 'campaign-delivery');
create policy campaign_delivery_update on campaign
  for update to worker_rw
  using (ctx_system() = 'campaign-delivery' and state in ('scheduled', 'sending'))
  with check (ctx_system() = 'campaign-delivery' and state in ('sending', 'sent'));

create policy campaign_owner on campaign
  for all to migrator
  using (true)
  with check (true);

-- What no statement may do to a campaign, whoever runs it: its words, season and audience change only while
-- it is a draft; its states follow draft, scheduled (and back), sending, sent; only a draft is removed.
create function campaign_guard() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.state <> 'draft' then
      raise exception 'Only a draft campaign is removed'
        using errcode = '23514', constraint = 'campaign_guard';
    end if;
    return old;
  end if;
  if new.id <> old.id
     or new.kind <> old.kind
     or new.notice is distinct from old.notice
     or new.created_by is distinct from old.created_by
     or new.created_at <> old.created_at
     or new.starter is distinct from old.starter then
    raise exception 'What a campaign is does not change'
      using errcode = '23514', constraint = 'campaign_guard';
  end if;
  if old.state <> 'draft'
     and (new.name, new.season_id, new.region_id, new.audience, new.subject, new.body, new.fallback_locale)
         is distinct from
         (old.name, old.season_id, old.region_id, old.audience, old.subject, old.body, old.fallback_locale) then
    raise exception 'A campaign is written while it is a draft'
      using errcode = '23514', constraint = 'campaign_draft';
  end if;
  if new.state <> old.state and not (
       (old.state = 'draft' and new.state = 'scheduled')
       or (old.state = 'scheduled' and new.state in ('draft', 'sending'))
       or (old.state = 'sending' and new.state = 'sent')
     ) then
    raise exception 'A campaign moves from draft to scheduled, sending and sent'
      using errcode = '23514', constraint = 'campaign_state';
  end if;
  return new;
end
$$;

create trigger campaign_guard
  before update or delete on campaign
  for each row execute function campaign_guard();
alter table campaign enable always trigger campaign_guard;

-- ---------------------------------------------------------------------------------------------------------
-- The recipients of a campaign, fixed when it is scheduled (choice 3), or of a notice when it starts. C2.
-- ---------------------------------------------------------------------------------------------------------

create table campaign_recipient (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaign (id) on delete cascade,
  person_id uuid references person (id),
  subscription_id uuid references newsletter_subscription (id),
  email text check (is_mail_address(email)),
  locale text not null check (locale in ('en', 'ro', 'es')),
  -- The key of the region of the person's application, for `{cost}` and `{contact}`.
  region_key text check (region_key ~ '^[a-z][a-z0-9-]{0,29}$'),
  given_name text check (char_length(given_name) between 1 and 100),
  state text not null default 'waiting' check (state in ('waiting', 'queued', 'skipped')),
  -- Why no message went: no verified address, the person stopped campaigns, a variable had no value for
  -- them (choice 4), the subscriber left before the job reached them, or the outbox refused the message (an
  -- unsubscribe address that is not on https, P0-08).
  skipped text check (skipped in ('no_address', 'opted_out', 'unresolved', 'left', 'refused')),
  -- The outbox row that carries the message; no foreign key, as the outbox's rows are later removed.
  outbox_id uuid,
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  constraint campaign_recipient_who check ((person_id is null) <> (subscription_id is null)),
  constraint campaign_recipient_skipped check ((state = 'skipped') = (skipped is not null)),
  constraint campaign_recipient_queued check ((state = 'queued') = (outbox_id is not null and queued_at is not null)),
  constraint campaign_recipient_address check (state = 'skipped' or email is not null)
);

create unique index campaign_recipient_person on campaign_recipient (campaign_id, person_id)
  where person_id is not null;
create unique index campaign_recipient_subscription on campaign_recipient (campaign_id, subscription_id)
  where subscription_id is not null;
create index campaign_recipient_waiting on campaign_recipient (campaign_id, created_at)
  where state = 'waiting';

alter table campaign_recipient enable row level security;
alter table campaign_recipient force row level security;

grant select, delete on campaign_recipient to app_rw;
grant insert (campaign_id, person_id, email, locale, region_key, given_name, state, skipped)
  on campaign_recipient to app_rw;
grant select on campaign_recipient to worker_rw;
grant insert (campaign_id, subscription_id, email, locale, state, skipped) on campaign_recipient to worker_rw;
grant update (state, skipped, outbox_id, queued_at) on campaign_recipient to worker_rw;

-- The recipients of a campaign the context reads; written by its sender while it is a draft (the schedule
-- writes them, then the state), removed while it is scheduled (back to a draft).
create policy campaign_recipient_read on campaign_recipient
  for select to app_rw
  using (exists (select from campaign c where c.id = campaign_id));
create policy campaign_recipient_fix on campaign_recipient
  for insert to app_rw
  with check (
    person_id is not null
    and exists (
      select from campaign c where c.id = campaign_id and c.kind = 'campaign' and c.state = 'draft'
    )
  );
create policy campaign_recipient_unfix on campaign_recipient
  for delete to app_rw
  using (
    exists (
      select from campaign c
       where c.id = campaign_id and c.kind = 'campaign' and c.state in ('draft', 'scheduled')
    )
  );

create policy campaign_recipient_delivery on campaign_recipient
  for all to worker_rw
  using (ctx_system() = 'campaign-delivery')
  with check (ctx_system() = 'campaign-delivery');

create policy campaign_recipient_owner on campaign_recipient
  for select to migrator
  using (true);

-- ---------------------------------------------------------------------------------------------------------
-- A person's choice to receive no campaign (an unsubscribe link, the slice's choice 8).
-- ---------------------------------------------------------------------------------------------------------

alter table notification_pref drop constraint notification_pref_kind_check;
alter table notification_pref
  add constraint notification_pref_kind_check
  check (kind in ('application_digest', 'contact_alert', 'campaigns'));

create policy notification_pref_owner on notification_pref
  for all to migrator
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------------------------------------
-- The tokens of the unsubscribe links: one per message, kept as its SHA-256. Class C2: it names a person.
-- ---------------------------------------------------------------------------------------------------------

create table mail_unsubscribe (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  person_id uuid references person (id),
  subscription_id uuid references newsletter_subscription (id),
  campaign_id uuid references campaign (id) on delete set null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  constraint mail_unsubscribe_who check ((person_id is null) <> (subscription_id is null))
);

alter table mail_unsubscribe enable row level security;
alter table mail_unsubscribe force row level security;

grant insert (token_hash, person_id, subscription_id, campaign_id) on mail_unsubscribe to worker_rw;

create policy mail_unsubscribe_make on mail_unsubscribe
  for insert to worker_rw
  with check (ctx_system() = 'campaign-delivery' and used_at is null);

create policy mail_unsubscribe_owner on mail_unsubscribe
  for all to migrator
  using (true)
  with check (true);

-- What a link stops, in the language of its person or subscriber: nothing for an unknown token.
create function mail_unsubscribe_view(token_hash bytea)
returns table (kind text, locale text, used boolean)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select case when u.person_id is null then 'newsletter' else 'campaign' end,
         coalesce(p.locale, s.locale, 'en'),
         u.used_at is not null
    from public.mail_unsubscribe u
    left join public.person p on p.id = u.person_id
    left join public.newsletter_subscription s on s.id = u.subscription_id
   where public.ctx_system() = 'mail-unsubscribe'
     and u.token_hash = mail_unsubscribe_view.token_hash
$$;

-- The link used: the person's campaigns switched off, or the subscription left. `done` again for a link used
-- before; `unknown` for a token no message carried.
create function mail_unsubscribe_use(token_hash bytea) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  link record;
begin
  if public.ctx_system() is distinct from 'mail-unsubscribe' then
    raise exception 'A link is used under its own context' using errcode = '42501';
  end if;
  select u.person_id, u.subscription_id into link
    from public.mail_unsubscribe u
   where u.token_hash = token_hash
     for update;
  if not found then
    return 'unknown';
  end if;
  if link.person_id is not null then
    insert into public.notification_pref (person_id, kind, enabled)
    values (link.person_id, 'campaigns', false)
    on conflict (person_id, kind) do update set enabled = false, updated_at = now();
  else
    update public.newsletter_subscription s
       set unsubscribed_at = now()
     where s.id = link.subscription_id and s.unsubscribed_at is null;
  end if;
  update public.mail_unsubscribe u set used_at = coalesce(u.used_at, now()) where u.token_hash = token_hash;
  return 'done';
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Announcements (COM-05): a read-only channel to everyone in a season. Class C2: it names its author and is
-- the season's people's alone.
-- ---------------------------------------------------------------------------------------------------------

-- A text of an announcement in every language: 1 to 8 paragraphs (split on a blank line) of at most 1,000
-- characters each, so that it can always be emailed (choice 9).
create function announcement_body(value jsonb) returns boolean
language sql immutable
as $$
  select coalesce(public.is_translation(value, 8000), false)
     and not exists (
       select from jsonb_each_text(value) as entry (language, words)
        where entry.words ~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
           or (select count(*) from regexp_split_to_table(entry.words, '\n[ \t]*\n') as part (text)
                where btrim(part.text, E' \t\n') <> '') not between 1 and 8
           or exists (
                select from regexp_split_to_table(entry.words, '\n[ \t]*\n') as part (text)
                 where char_length(btrim(part.text, E' \t\n')) > 1000
              )
     )
$$;

grant execute on function announcement_body(jsonb) to app_rw;

create table announcement (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  title jsonb not null check (is_translation(title, 120)),
  body jsonb not null check (announcement_body(body)),
  -- Whether it was also emailed to everyone in the season when it was written.
  emailed boolean not null default false,
  author_id uuid default ctx_person() references person (id),
  created_at timestamptz not null default now()
);

create index announcement_season on announcement (season_id, created_at desc);

alter table announcement enable row level security;
alter table announcement force row level security;

grant select, delete on announcement to app_rw;
grant insert (season_id, title, body, emailed) on announcement to app_rw;

-- Whether the context's person is in the season (choice 10): an accepted application, a membership of one of
-- its teams once published, or a live role held in it or in one of its teams, other than Applicant.
create function season_member(season uuid) returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select public.ctx_person() is not null
     and (
       exists (
         select from public.application a
          where a.person_id = public.ctx_person() and a.season_id = season_member.season
            and a.status = 'accepted'
       )
       or exists (
         select from public.team_member m
          where m.person_id = public.ctx_person() and m.season_id = season_member.season
            and public.team_published(m.season_id)
       )
       or exists (
         select from public.role_assignment r
           left join public.team t on t.id = r.team_id
          where r.person_id = public.ctx_person()
            and r.role <> 'applicant'
            and r.active
            and r.revoked_at is null
            and r.starts_at <= now()
            and (r.ends_at is null or r.ends_at > now())
            and (r.season_id = season_member.season or t.season_id = season_member.season)
       )
     )
$$;

revoke execute on function season_member(uuid) from public;
grant execute on function season_member(uuid) to app_rw;

-- Written and removed for a season the context reaches for announcements.write, never in an archived one.
create policy announcement_write on announcement
  for all to app_rw
  using (season_in_reach('announcements.write', season_id))
  with check (
    season_in_reach('announcements.write', season_id)
    and author_id = ctx_person()
    and created_at = now()
    and exists (select from season s where s.id = season_id and s.state <> 'archived')
  );

-- Read by everyone in the season, in their own context.
create policy announcement_member on announcement
  for select to app_rw
  using (ctx_purpose() is null and season_member(season_id));

create policy announcement_owner on announcement
  for select to migrator
  using (true);

-- Everyone in a season with their language and verified address (none when they have none), for the email
-- of an announcement: only in a context made for announcements.write that reaches the season.
create function announcement_recipients(season uuid)
returns table (person uuid, given_name text, locale text, email text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with members as (
    select a.person_id as id
      from public.application a
     where a.season_id = announcement_recipients.season and a.status = 'accepted'
    union
    select m.person_id
      from public.team_member m
     where m.season_id = announcement_recipients.season and public.team_published(m.season_id)
    union
    select r.person_id
      from public.role_assignment r
      left join public.team t on t.id = r.team_id
     where r.role <> 'applicant'
       and r.active
       and r.revoked_at is null
       and r.starts_at <= now()
       and (r.ends_at is null or r.ends_at > now())
       and (r.season_id = announcement_recipients.season or t.season_id = announcement_recipients.season)
  )
  select p.id, p.given_name, p.locale, c.email
    from members
    join public.person p on p.id = members.id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   where public.ctx_for('announcements.write')
     and public.season_in_reach('announcements.write', announcement_recipients.season)
   order by p.family_name, p.given_name, p.id
$$;

revoke execute on function announcement_recipients(uuid) from public;
grant execute on function announcement_recipients(uuid) to app_rw;

-- ---------------------------------------------------------------------------------------------------------
-- What crosses a context for a campaign, as only what a screen or the job draws.
-- ---------------------------------------------------------------------------------------------------------

-- Who a campaign reaches (choice 1): the people with a sent application to one of its seasons that passes
-- every filter it names, and the people it picks, each limited to its region; with the region of the
-- application of its own season first, the verified address and whether the person stopped campaigns. Only
-- in a context that reaches the campaign.
create function campaign_audience(campaign uuid)
returns table (
  person uuid,
  given_name text,
  family_name text,
  locale text,
  region_key text,
  email text,
  opted_out boolean
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  with target as (
    select c.*, public.campaign_seasons(c.audience, c.season_id) as seasons
      from public.campaign c
     where c.id = campaign_audience.campaign
       and c.kind = 'campaign'
       and public.campaign_in_reach(c.season_id, c.region_id, c.audience)
  ),
  chosen as (
    select a.person_id
      from target
      join public.application a on a.season_id = any (target.seasons)
     where a.status <> 'draft'
       and (target.region_id is null or a.region_id = target.region_id)
       and (cardinality(public.campaign_words(target.audience, 'statuses')) = 0
            or a.status = any (public.campaign_words(target.audience, 'statuses')))
       and (cardinality(public.campaign_ids(target.audience, 'regions')) = 0
            or a.region_id = any (public.campaign_ids(target.audience, 'regions')))
       and (cardinality(public.campaign_ids(target.audience, 'teams')) = 0
            or exists (
              select from public.team_member m
               where m.person_id = a.person_id
                 and m.team_id = any (public.campaign_ids(target.audience, 'teams'))
            ))
       and (cardinality(public.campaign_words(target.audience, 'roles')) = 0
            or exists (
              select from public.role_assignment r
                left join public.team t on t.id = r.team_id
               where r.person_id = a.person_id
                 and r.role = any (public.campaign_words(target.audience, 'roles'))
                 and r.active
                 and r.revoked_at is null
                 and r.starts_at <= now()
                 and (r.ends_at is null or r.ends_at > now())
                 and (r.season_id = a.season_id or t.season_id = a.season_id)
            ))
    union
    select a.person_id
      from target
      join public.application a
        on a.person_id = any (public.campaign_ids(target.audience, 'people'))
     where a.status <> 'draft'
       and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
       and (target.region_id is null or a.region_id = target.region_id)
  )
  select distinct on (p.id)
         p.id, p.given_name, p.family_name, p.locale, r.key, c.email,
         coalesce((select not n.enabled from public.notification_pref n
                    where n.person_id = p.id and n.kind = 'campaigns'), false)
    from chosen
    join public.person p on p.id = chosen.person_id
    cross join target
    left join public.application a
      on a.person_id = p.id and a.status <> 'draft'
     and (cardinality(target.seasons) = 0 or a.season_id = any (target.seasons))
    left join public.region r on r.id = a.region_id
    left join public.person_contact c on c.person_id = p.id and c.verified_at is not null
   order by p.id, (a.season_id = target.season_id) desc nulls last, a.created_at desc nulls last
$$;

-- The people a campaign may pick: those with a sent application to one of its seasons (to any, when it names
-- none), within its region. Only in a context that reaches the campaign.
create function campaign_people(campaign uuid)
returns table (person uuid, given_name text, family_name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct p.id, p.given_name, p.family_name
    from public.campaign c
    join public.application a
      on a.status <> 'draft'
     and (cardinality(public.campaign_seasons(c.audience, c.season_id)) = 0
          or a.season_id = any (public.campaign_seasons(c.audience, c.season_id)))
     and (c.region_id is null or a.region_id = c.region_id)
    join public.person p on p.id = a.person_id
   where c.id = campaign_people.campaign
     and c.kind = 'campaign'
     and public.campaign_in_reach(c.season_id, c.region_id, c.audience)
   order by p.family_name, p.given_name, p.id
$$;

-- The teams an audience may name: those of the seasons the context reaches for campaigns.send that are not
-- archived (every such season for the organisation or a region).
create function campaign_teams()
returns table (team uuid, season uuid, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select t.id, t.season_id, t.name
    from public.team t
    join public.season s on s.id = t.season_id
   where s.state <> 'archived'
     and public.ctx_for('campaigns.send')
     and (
       public.ctx_has('campaigns.send')
       or t.season_id = any (public.ctx_seasons())
       or cardinality(public.ctx_regions()) > 0
     )
   order by s.starts_on desc nulls last, t.name, t.id
$$;

-- The names of a season's regional contacts by region key, for `{contact}`: to the job, and to a context made
-- for campaigns.send (the preview).
create function campaign_contacts(season uuid)
returns table (region_key text, name text)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select r.key, p.given_name || ' ' || p.family_name
    from public.season_region_contact c
    join public.region r on r.id = c.region_id
    join public.person p on p.id = c.person_id
   where c.season_id = campaign_contacts.season
     and (public.ctx_system() = 'campaign-delivery' or public.ctx_for('campaigns.send'))
   order by r.key
$$;

-- The policy of season_region_contact reads only for seasons.manage: the owner reads it for the function above.
create policy season_region_contact_owner on season_region_contact
  for select to migrator
  using (true);

-- A notice of a season to the subscribers (COM-04; choices 6 and 7): asked by the person who moved the season
-- into that state, in a context made for seasons.manage that reaches it. Its id, or null when one was asked
-- before.
create function newsletter_notice_request(season uuid, notice text) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  made uuid;
begin
  if not (coalesce(public.ctx_for('seasons.manage'), false)
          and public.season_in_reach('seasons.manage', newsletter_notice_request.season)) then
    raise exception 'A notice is asked for in a context made for the season' using errcode = '42501';
  end if;
  if newsletter_notice_request.notice is null
     or newsletter_notice_request.notice not in ('announced', 'registration_open') then
    raise exception 'The argument notice is not one the function takes' using errcode = '22023';
  end if;
  if not exists (
    select from public.season s
     where s.id = newsletter_notice_request.season and s.state = newsletter_notice_request.notice
  ) then
    raise exception 'The season is not in the state of the notice'
      using errcode = '23514', constraint = 'newsletter_notice_state';
  end if;
  -- The columns of the conflict are the table's; the values are the arguments, named by the function.
  insert into public.campaign as c (kind, name, season_id, notice, state, scheduled_at, scheduled_by)
  values ('newsletter', newsletter_notice_request.notice, newsletter_notice_request.season,
          newsletter_notice_request.notice, 'scheduled', now(), public.ctx_person())
  on conflict (season_id, notice) where kind = 'newsletter' do nothing
  returning c.id into made;
  return made;
end
$$;

revoke execute on function
  campaign_audience(uuid),
  campaign_people(uuid),
  campaign_teams(),
  campaign_contacts(uuid),
  newsletter_notice_request(uuid, text),
  mail_unsubscribe_view(bytea),
  mail_unsubscribe_use(bytea)
  from public;
grant execute on function
  campaign_audience(uuid),
  campaign_people(uuid),
  campaign_teams(),
  newsletter_notice_request(uuid, text),
  mail_unsubscribe_view(bytea),
  mail_unsubscribe_use(bytea)
  to app_rw;
grant execute on function campaign_contacts(uuid) to app_rw, worker_rw;
