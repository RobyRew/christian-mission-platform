# Data and permissions

This is the first cut. Phase 0 turns it into the Drizzle schema and the permission catalogue in code; from then
on the code is the source and this file is kept in step with it.

## 1. Data classes

| Class | What | Handling |
|---|---|---|
| C0 public | Published pages, public resources, public events, published testimonials and gallery. | Readable by the `web` role through views of published rows. |
| C1 internal | Seasons, teams as structures, tasks, budgets, drafts, templates, queue state. | `app` and `worker` roles. |
| C2 personal | Names, birth date and the minor flag, contact details, application answers, team membership, contributions, expenses with their author, contact messages, newsletter addresses. | Row security by the actor's scopes. Detail reads and exports are logged. |
| C3 sensitive | Medical needs, allergies and diet; guardian details and consent evidence; the pastor's contact; internal notes about a person; answers to questions an author marked sensitive; and, in the chat service, supervised conversations. | Everything of C2, plus: one table, one row-security policy and one encryption key per kind (AES-256-GCM, a data key per kind wrapped by a master key from the environment, key id stored for rotation). Never written to logs or to the audit trail. |

The platform never stores personal data of the children who attend a camp. It stores counts.

## 2. Entities

Key columns and constraints only.

**People and identity**
- `person` — one per human. Names, birth date, country (ISO), region, city, locale, T-shirt size and fit,
  experience level, `source` (self, imported, staff), `account_sub` (unique, nullable).
- `person_contact` — email (normalised, unique among verified ones), phone (E.164). Built with the address and
  when it was verified (docs/slices/P1-14.md); the phone comes with the slice that first stores one.
- `dependent` — child travelling with a person in a season: name, age, T-shirt size. No account.
- `church` — canonical entries; `church_alias` — spelling variants pointing to one church.
- `consent` — person, kind, text version, given or withdrawn, time, `given_by` (self or guardian), evidence.
- `data_request` — a person's request to export, erase or correct their data, its state and who handled it; an
  open correction holds what is wrong in the person's own words.

**Seasons and teams**
- `season` — SEA-01 fields, the training venue, address and hour, and `state`.
- `season_cost` — season, region, amount, currency, note. `season_region_contact` — season, region, person.
- `season_transition` — from, to, who, when, automatic or manual.
- `region` — configurable list; `country_region` — ISO country → region.
- `season_state_text` — season, public state, headline and sentence per language: the words the home page
  shows of a season in each state (docs/slices/P1-01.md, decision 11). The season also holds its start hour,
  whether it advances by itself, a version every write raises, its hero picture, and its place as visitors read
  it (a town or region per language, at most 60 characters; docs/slices/P1-21.md).
  What it promises stands on the season too, each part optional and an empty one said nowhere: the day by which an
  answer comes, the days the contribution and the travel details are due, and the age that is said
  *(docs/slices/P1-22.md, P-297)*.
- `season_lowest_age` — season, age: the lowest age an application is taken at on the season's first day, never
  above the age that is said. A staff value of class C2, read and written under `seasons.manage` alone: it is in
  no page of the site or the form, no public view, no answer, email or log, and the history of the season names the
  field and not the number. Everyone else has one question, `season_takes_age` (season, birth date), answered with
  yes or no; the form, a save and the sending of an application ask it, and a trigger asks it again when an
  application is sent or a sent one gets another birth date. The children who travel with a participant and the
  accounts are not asked about *(docs/slices/P1-22.md, P-297)*. Whoever tries several birth dates in the form can work
  the number out from its answers: any form that says at once whether an age is taken gives it away in the end. This is
  known and accepted, since the number is a setting of the office and nobody's personal data. Only taking every
  application and leaving the answer to the office would close it, which is for the owner to decide.
- `season_photo` — season, picture, position 1 to 3: the photographs staff chose for the pictures people share, from
  the season's hero and the published uploads of the gallery. `season_picture` — one row for each picture the
  worker drew: season (none: the organisation's card), style, photograph, language, format, the name of its file,
  the digest of what it was made from, when it was retired. Both C2. What may be used and what may be seen at a
  moment is asked of the views `season_photo_usable` and `season_picture_public` *(docs/slices/P1-21.md)*.
- `erased_public_file` — the name of a copy in the public store whose asset an erasure deleted, and when: a row for
  each copy, until the worker has deleted the file too. It names no person and no asset. C2, because the name is the
  address of a photograph while the file stands. Read and deleted under `retention` alone, through
  `erased_public_files` and `erased_public_files_done` *(migration 0109)*.
- `location` — catalogue; `team` — season × location, expected children, age groups (JSON), album link.
- `team_member` — team, person, function (leader, assistant leader, teacher, helper, other). Unique (team,
  person).
- `team_day_note` — team, day of the mission, how it went, one thing to remember, who wrote it last. Unique (team,
  day). C2: written by the team's leader from 20:00 to 6:00, read by them and by whoever reads the season's teams
  *(docs/slices/P1-22.md, 3.11 and 3.13)*.

**Forms**
- `form_definition` — kind (application, survey, testimonial, travel), season, version, schema (JSON; each
  question carries its data class), status. A published row is immutable.
- `application` — season, person, status, flags (minor, returning), form version, core snapshot and extra
  answers (JSON, C2 only), submitted time. **Unique (season, person).** `idempotency_key` unique. Who decided
  it and when is its last `status` event, not a column *(docs/slices/P1-13.md)*.
- `application_medical`, `application_guardian`, `application_pastor`, `application_note`,
  `application_sensitive_answer` — the C3 kinds, each in its own table.
- `application_note` — an internal note: application, author and moment in clear, the text sealed. Never
  changed; removed by its author or by whoever holds `applications.notes` for the organisation; at most a
  hundred for an application.
- `application_event` — history: kind, the statuses from and to, the names of the fields changed, who, when.
  A change of status by staff (kind `status`) also holds the message it queued (`outbox_id`, no foreign key,
  as the outbox's rows are later removed) or that its sender held it back (`mail_held`): exactly one of the
  two. One taken back within its 30 seconds keeps its line, and a line of the kind `undone` follows it: who decided
  is then said by the `status` line before those two *(docs/slices/P1-22.md, 3.1)*. `document` — a file of an
  application, later of a team: one that answers a question (`question_key`) or one staff added, which has no
  question and has a `name`.
- `application_undo` — what an application was before its latest decision: its status and dates, who decided, and
  the place in a team and the tasks that ended with an acceptance. One row for an application, reached through three
  functions alone. It goes when the decision is taken back, when the application is decided again, and with the next
  decision of anyone a minute later. Class C2 *(docs/slices/P1-22.md, 3.1)*.
- `travel_details`, `contribution` (expected amount and currency, state, who set it).
- `survey_assignment`, `survey_response` — named responses, optional per-day entries.

**Access**
- `role` — key, name, `system` flag, `automatic` flag, `staff` flag; `role_scope` — the kinds of scope a
  role is held in; `permission` — key; `role_permission` — with the conditions that limit it and how far it
  reaches from the role's scope *(P-100, P-106, P-110)*.
- `role_assignment` — person, role, scope type (org, region, season, team) with the id of that scope in a
  column of its own kind (`season_id`, and the columns for a region and a team when their tables arrive; P-52),
  starts, ends, granted by, delegated from, reason, revoked at, revoked by, active *(P-168)*.
- `c3_access_reason` — who, which application, why, when, until when (thirty minutes later); referenced by the
  access context of §3. Class C2. Never changed; removed by `retention` alone. The reasons for supervised
  conversations come with the slice that reads them.
- `held_form` — what was typed in a form whose act asks a fresh sign-in, for 15 minutes at most: a mark, a mark of the
  account, the sealed fields, when it ends. The marks and the seal are made in `app` from the account, a value of the
  browser and the address of the form, so the row names no person and the database cannot read it. Class C2. Given
  once and removed; what ended is removed under `retention` *(docs/slices/P1-22.md, 3.1)*.
- `signed_out_everywhere` — when an account was last signed out on every device, by its person or by a
  suspension: a mark of the account, the moment, until when it is kept (30 days from the press or from the last
  session it refused, longer than a session lives). The mark is made in `app` under the deployment's key, so the
  row names no person. Class C2. Read and written through functions alone; removed with the person's erasure, and
  under `retention` when its time is over *(review H7)*.
- `saved_view` — owner, screen, the view's URL state, name.

**Content**
- `page`, `page_revision` (blocks as JSON, translations inside each block, status, a version every write of
  a draft raises; the schedule arrives with the slice that schedules a publication), `page_revision_media`
  (the pictures a revision uses) *(P-178)*.
- `media_asset` (hash, type, size, variants, visibility), `resource` (kind, title and description per
  language, a place in its kind, published or not; the access level and the offline flag arrive with P2-05),
  `resource_season` (its season tags), `resource_item` (per language, one PDF or one link)
  *(docs/slices/P1-08.md)*, `song` (lyrics per language, chords, audio, video link), `season_setlist`.
- `event` (times with zone, kind, visibility scopes, season; one team, or `teams` for several; `replaces`, the programme
  row a Team Leader's own stands in the place of), `calendar_feed_token` (hashed, revocable). *(docs/slices/P1-22.md,
  question 7)*
- `testimonial` (author, season, place, text, photo, status), `gallery_item` (source: upload, instagram,
  facebook; when the consent of who is seen on it was written down, and by whom), `social_post` cache.
- `checklist_template`, `checklist_item`, `checklist_state` (person, season, item).
- `rules_version`, `rules_ack` (person, version, time).

**Communication**
- `email_template` (key, optional season for an override, translations), `email_outbox` (priority, state,
  provider id, attempts, and the decision a message tells of while that can be taken back: such a message waits 30
  seconds), `email_suppression`, `campaign` (audience definition, translations, schedule), `campaign_recipient`.
- `newsletter_subscription` (email, locale, source, confirmed at, unsubscribed at, consent text version).
- `season_invitation` (season, person or subscription, whether it went to a parent, by whom, when): one a person and a
  season; it holds no address.
- `announcement` (season, text per language, emailed flag) — the only home of announcements; the chat
  interface reads them from here. `notification`, `notification_pref`, `push_subscription`. `notification_pref`
  is built with the two notices of COM-06, and `notification_state` beside it holds when a person was last
  alerted. `digest_run` holds one row for each daily digest that ran: the slot of its schedule (the key), the
  start and the end of the window it counted, and when the row was written; `worker_rw` reads and inserts it
  (docs/slices/P1-14.md).
- `contact_route` (a key, a label, the person or the role a message on it is addressed to, listed or not),
  `contact_message` (kind: a message or a location proposal; route; addressed role or person; language;
  the visitor's name, address and text, kept as sent; status, assignee, spam mark), `location_proposal`
  (what a proposal adds to its message: phone, country, region, place, kind of site, aim, reason),
  `contact_reply` (author, text, the outbox row that carried it) *(docs/slices/P1-09.md)*.

**Old addresses and loads** — `redirect` (an old address of the site the platform replaces, reduced to one
form, and the path of the site it leads to; the public site reads it through the view `redirect_public`),
`content_load` (the content tool's ledger: for each item of a bundle, the row it made and a digest of the
item and its files) *(docs/slices/P1-15.md)*. Both class C1, without row security.

**Tasks** — `task` (team, state, due), `task_assignee`, `task_check_item`.

**Money** — in [07-finance.md](07-finance.md). **Chat** — in [06-chat.md](06-chat.md) §4, in the chat
service's own database.

**Records**
- `audit_event` — actor, action, entity, the ids and names of the fields changed (never their values), time.
  Append-only.
- `data_access_event` — actor, what was read or exported, filter, row count, time. Append-only.
- `stat_counter` — the day in UTC, the kind (`donate`), the country (two letters, `ZZ` when not known), the
  referrer host (empty for none, `other` past 200 hosts of a kind in a day) and the count, with the first four
  as its key. No identifiers. `web_ro` adds to it through the function `count_stat` and reads nothing of it
  *(docs/slices/P1-10.md, part 2)*.
- `page_visit` — the day in UTC, the page of the site and the count, with the first two as its key. No identifiers, no
  country and no hour. `web_ro` adds to it through the function `count_page_visit` and reads nothing of it; `app` reads
  the sums of a page through `page_visit_figures`, under `statistics.visits` *(docs/slices/P1-22.md, 3.8; migration 0107)*.

## 3. Database roles and row security

| Role | Rights |
|---|---|
| `migrator` | Owns the schema. Used only by the migration step. |
| `web_ro` | `SELECT` on views of published rows; `EXECUTE` on three insert functions (contact message and location proposal: `submit_contact_message`; newsletter request; counter). Nothing else. |
| `app_rw` | Data changes on platform tables, under row security. No schema changes. Insert-only on the two record tables. |
| `worker_rw` | The queue, the outbox, caches and derived tables; other tables under row security. |
| `backup_ro` | Reads everything and bypasses row security. Reachable only from the host; its credential is guarded like the master key. |

- Row security is enabled and forced on every table holding C2 or C3 data. At the start of each transaction the
  application sets the actor's context: the person, the organisation-wide permissions, the sets of region,
  season and team ids the actor may act in, and — only after the step of note 2 in §5 — the id of a recorded
  reason. Policies compare a row's scope columns with those sets. A query that forgets its filter returns
  nothing instead of everything. The context is made for the permission the transaction uses: the sets are
  the places where the actor holds that permission, not every place where they hold anything *(P-103)*. It
  names that permission, and a policy over the rows of a season, a region or a team asks for it beside the
  place *(P-169)*. It also says under which conditions the actor holds it, and a policy that does not name
  those conditions is answered as if the context opened nothing *(P-111)*.
- The medical policy also tests the season's state; the policies on C3 tables admit a System Admin only when
  the context carries a reason id.
- Which applications a context opens to staff is written once, in functions the policies ask
  (`0031_staff_applications.sql`, docs/slices/P1-13.md):
  - `application_in_reach(permission, season, region, held)`: the context holds the permission for the
    organisation, or was made for it and names the application's season or its region.
  - `application_opens(application, permission, held)`: the same for an application by its id, one that was
    sent. A draft is nobody's but its person's. `person_application_open(person)`: the person has one that the
    context opens for reading, deciding or exporting, which opens their names and their address.
  - `application_opens_sensitive(application, permission, held)`: as `application_opens`, and the application
    is not the context's person's own; with a reason in the context, the reason is this person's, for this
    application, and live; without one, the person holds the permission by a live assignment that asks for
    none. Every staff policy on a C3 table asks it.
  - `application_takes_consent(application)`: whether staff may record a guardian's consent there: a minor's
    application, sent, neither declined nor withdrawn, in reach, and not their own.
  - What staff read of rows their context does not open comes from functions that give no key, no sealed value
    and no reason: `application_people` and `application_note_authors` (the names in a history, and of its
    notes' authors), `application_mail_states` (the state of a status email, never its address),
    `c3_reason_people` (the names of those who gave a reason) and `c3_reason_recipients` (whom a reason is
    told to, with their addresses, only in the transaction that gave one).
  - `fold_text` and `church_key` compare names without case, accents or repeated spaces, and name a church in
    an address by the digest of its folded name.
- The moves of an application's status, the refusal of one's own, the consent a minor's acceptance needs and
  the season that is not archived are held by the trigger `application_guard`; the trigger
  `application_missionary_role` gives the Missionary role at an acceptance and revokes it when the application
  stops being accepted.
- A job that acts for a person (an export, a campaign someone sent) runs under that person's context.
- A job with no person behind it runs under a named system context with its own narrow policy and its own
  audit entries: `digest`, `campaign-delivery`, `reminders` (events, surveys, tasks due), `season-advance`,
  `retention`, `import-link`, `guardian-consent` (the guardian's confirmation link), `idp-webhook`,
  `mail-webhook`, `social-sync`, `media-processing` *(P-122)*, `mail-delivery` *(P-140)*, `contact-alert`
  (the alerts of contact messages to the staff they are addressed to; docs/slices/P1-14.md), `calendar-feed`
  (a person's calendar feed, read by its link's token; docs/slices/P2-07.md), `role-invitation` (an
  invitation's page; docs/slices/P1-S5.md), `season-pictures` (the drawing of a season's pictures, by the worker
  alone; docs/slices/P1-21.md). The value is given only in a session of a role that runs that
  context (`system_context_roles()`, 0075). There is no general
  bypass for application
  code.
- Updates and deletes on the record tables are refused by trigger for every role.
- Uniqueness, foreign keys and check constraints carry the invariants (one application per season and person,
  one membership per team and person, amounts in minor units ≥ 0, valid state values).

## 4. Roles and scopes

| Role | Granted in | How it is obtained |
|---|---|---|
| System Admin | Organisation | Granted by a System Admin. Holds every permission. |
| Director | Organisation | Granted by a System Admin. Holds every organisational permission: all except the system panels and editing role definitions. |
| Coordinator | Organisation, or one season | Granted (table below). |
| Treasurer | Organisation, or one season | Granted. |
| Regional Coordinator | One region | Granted. |
| Editor | Organisation | Granted. |
| Team Leader | One team in one season | Automatic: follows the function "leader" (TEA-06). |
| Assistant Leader | One team in one season | Automatic: follows the function "assistant leader". |
| Missionary | One season | Automatic: on acceptance. |
| Alumni | One past season | Automatic: when the season is archived. |
| Applicant | One season | Automatic: when the person creates a draft application for it. |

Before any role exists, a signed-in person is just an account: they can start an application and nothing else.
Automatic roles are never granted, revoked or delegated by hand.

**Staff** means Team Leader, Editor, Regional Coordinator, Treasurer, Coordinator, Director and System Admin.
Staff need a second factor, and the platform enforces it:

- the platform asks the identity provider which second factors the account has enrolled and since when, keeps
  the answer for the account for a few minutes, and counts a session as having a second factor only when one
  was enrolled at the moment the session signed in; the provider challenges enrolled accounts at every
  sign-in *(docs/slices/P0-02c.md, part 2)*;
- `authorize` refuses every staff permission to a session without it;
- the provider's events for the account make the platform forget its answer, and no answer is kept more than
  a few minutes, so a removed enrolment takes the mark at the next answer;
- a staff role assigned to an account without a second factor — by grant, by delegation, or automatically
  through the leader function — is stored inactive, and becomes active when the person enrols one. The person
  and whoever assigned it are told.

A person can hold several assignments: Coordinator for the organisation and Team Leader of one team. An
assignment can have an end date.

**Who can grant what** (granted roles only)

| Granter | Can grant |
|---|---|
| System Admin | System Admin, Director, Coordinator, Treasurer, Regional Coordinator, Editor, in any scope. |
| Director | Coordinator, Treasurer, Regional Coordinator, Editor, in any scope. |
| Coordinator of the organisation | Coordinator of one season, Treasurer, Regional Coordinator, Editor. |
| Coordinator of one season | Treasurer for that season. |

- Delegation: a Coordinator, Treasurer or Regional Coordinator can pass their role, or one of its permissions,
  to another person inside their own scope, for a period or for good. A delegation never reaches beyond what
  the table lets the delegator grant, except their own role in their own scope. It records its source and ends
  when the source assignment ends. It rests while the person who gave it is suspended, and comes back when the
  suspension is lifted; a role a suspended person granted is an act of the office and stays. System Admin and Director
  are not delegated; they are granted.
- Nobody grants or delegates to themselves.
- A role added by a System Admin can be granted only by someone who holds every permission in it, in that scope.
- When a System Admin changes a role's permissions, existing grants and the table above are checked again.

**Invariants**, enforced in code and tested:
1. A System Admin cannot revoke or shorten their own System Admin assignment.
2. The last System Admin cannot be removed.
3. The System Admin role's permission set cannot be edited.
4. Nobody reviews their own expense or decides their own application.
5. Every grant, change and revocation is an `audit_event`.

## 5. Permission matrix

● yes within the role's scope · ◐ limited as noted · — no. The catalogue in code is finer-grained
(`applications.read`, `applications.decide`…); this table is its summary. Columns: **SA** System Admin, **Dir**
Director, **Coo** Coordinator, **Tre** Treasurer, **Reg** Regional Coordinator, **Edi** Editor, **TL** Team
Leader, **AL** Assistant Leader, **Mis** Missionary, **Alu** Alumni, **App** Applicant.

| Capability | SA | Dir | Coo | Tre | Reg | Edi | TL | AL | Mis | Alu | App |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Seasons: create, edit, change state, clone, archive | ● | ● | ● | — | — | — | — | — | — | — | — |
| Public content, resources, events, gallery | ● | ● | ● | — | ◐ events of own region | ● | ◐ programme of own team once assignments are published | — | — | — | — |
| Testimonials: moderate | ● | ● | ● | — | — | ● | — | — | — | — | — |
| Testimonials: submit or add | ● | ● | ● | — | — | ● | ● | ● | ● | ● | — |
| Applications: list and detail | ● | ● | ● | ◐ name and contribution | ◐ own region | — | ◐ own team once assignments are published | — | ◐ own | ◐ own | ◐ own |
| Applications: decide status | ● | ● | ● delegable | — | — | — | — | — | — | — | — |
| Guardian consent: record | ● | ● | ● | — | — | — | — | — | — | — | — |
| Medical details | ◐ note 2 | ● note 1 | ● note 1 | — | — | — | ◐ own team, note 1 | — | ◐ own | — | ◐ own |
| Guardian details, pastor's contact, internal notes | ◐ note 2 | ● | ● | — | — | — | — | — | — | — | — |
| Teams and assignment | ● | ● | ● | — | — | — | ◐ view own | ◐ view own | ◐ view own | ◐ view own past | — |
| Campaigns and newsletter | ● | ● | ● | — | ◐ campaigns to own region | — | — | — | — | — | — |
| Announcements | ● | ● | ● | — | — | — | — | — | — | — | — |
| Contact inbox | ● | ● | ● | ◐ addressed to them | ◐ addressed to them | — | — | — | — | — | — |
| Budgets and allocations: set | ● | ● | ● | — | — | — | — | — | — | — | — |
| Money: view | ● | ● | ● | ● | — | — | ◐ own team | — | — | — | — |
| Cash advances: record | ● | ● | ● | ● | — | — | — | — | — | — | — |
| Contributions: set state | ● | ● | ● | ● | — | — | — | — | — | — | — |
| Expenses: enter | ● | ● | ● | ● | — | — | ● own team | — | — | — | — |
| Expenses: review | ● | ◐ those a Treasurer entered | ◐ those a Treasurer entered | ● never their own | — | — | — | — | — | — | — |
| Reconciliation: close | ● | ● | ● | — | — | — | — | — | — | — | — |
| Tasks: create and assign | ● | ● | ● | — | — | — | ● own team | ● own team | ◐ update own | — | — |
| Supervised conversations: read | ◐ note 2 | ● | ● | — | — | — | ◐ minors of own team | — | — | — | — |
| Chat access: reset | ● | ● | — | — | — | — | — | — | — | — | — |
| Surveys: define, send, read results | ● | ● | ● | — | — | — | ◐ answer | — | — | — | — |
| Statistics | ● | ● | ● | ◐ money | ◐ own region | ◐ visits | — | — | — | — | — |
| Exports of personal data | ● | ● | ● | ◐ money | ◐ own region | — | — | — | — | — | — |
| Season data deletion after 24 months | ● | ● | — | — | — | — | — | — | — | — | — |
| Audit explorer | ● | ◐ read | — | — | — | — | — | — | — | — | — |
| System panels, health email, role definitions | ● | — | — | — | — | — | — | — | — | — | — |
| Rules and checklists | ● | ● | ● | ● | ● | ● | ● | ● | ● | ◐ past seasons | ● |
| Portal of a season: resources by level, calendar | ● | ● | ● | ● | ● | ● | ● | ● | ● | ◐ read, past seasons | — |
| Portal of a season: team page, tasks | ● | ● | ● | — | — | — | ● own team | ● own team | ● own team | ◐ read, past seasons | — |
| Chat of a season | ● | ● | ● | — | — | — | ● | ● | ● | ◐ until 12 months after its end | — |
| Roles: grant, change, revoke | ● | ● | ◐ as who can grant what (§4) | — | — | — | — | — | — | — | — |

Notes:
1. **Medical details** — "during the season only" (D-16) is read as: Director and Coordinator from submission
   until the season is archived; a team's leaders for their own members while the season is in preparation or
   in mission. *(A-29)*
2. **System Admin and class C3.** A System Admin opens C3 data — medical, guardian, pastor, notes, supervised
   conversations — only through a step that records a reason and notifies the Director. *(A-20)*
3. **Assistant leaders** see no medical details and no money and are not in the leaders' conversation. *(A-22)*
4. **Editors** see no personal data beyond the name and photo an author attached to a testimonial.
5. **Chat** follows season end plus 12 months, not the role (CHT-09), and opens for a minor only after the
   guardian's consent (CHT-11).
6. Every C2 or C3 detail read, by anyone, produces a `data_access_event`.
7. **Guardian details, pastor's contact, internal notes** — the row has a fourth kind: the answers to the
   questions an author marked sensitive, under a permission of their own (`applications.read_sensitive`) held
   as its neighbours are. Read as medical details they would reach the Team Leaders, whatever the question was
   about. Nobody reads as staff what any of the five kinds holds about themselves. *(docs/slices/P1-13.md)*
