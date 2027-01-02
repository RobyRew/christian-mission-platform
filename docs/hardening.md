# Hardening owed

From 2026-12-12 the platform is built first and hardened after (docs/plan/09-decisions.md, P-254). This file
is the list of what each part still owes. A line leaves the list when the work is done and recorded in
PROGRESS.md. Order of the hardening: access and personal data, then money, then everything else.

What "hardening" means for a part:

- **Tests of its rules**, written by someone who has not read the code, from the part's specification and
  from the rules its builder named; each seen to fail with its rule taken out.
- **A review** against the specification, by a reader other than the builder.
- **The reading** of its Romanian and Spanish by a second reader (`npm run i18n:unread` lists what waits;
  `TEXTS_READ_GATE=1 npx vitest run --project unit packages/i18n` is the gate of the launch).
- **Browser specs** of its screens (WebKit and Chromium, a phone and a wide screen), accessibility included.

What every commit still passes, by machine: format, lint, the theme's lint, the dependency rules, contrast,
types, and every unit, integration and browser test that exists.

## By part

| Part                                                                                                        | Owed                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1-11 part 2 — the builder of a season's questions                                                          | Its browser spec (the tests "in the browser" of docs/slices/P1-11.md, part 2) and the design pass of its pages.                                                                                                                                                                                                                                                                                  |
| P1-S2 — key dates page                                                                                      | `tests/e2e/specs/calendar.spec.ts`: acceptance tests 12 to 17 of docs/slices/P1-S2.md.                                                                                                                                                                                                                                                                                                           |
| P1-10 part 2 — the donate counter                                                                           | The browser tests of the counter; a test of the pages that hand `from` on to their blocks.                                                                                                                                                                                                                                                                                                       |
| P1-07 part 3 — the support letter                                                                           | Its browser test (acceptance test 25).                                                                                                                                                                                                                                                                                                                                                           |
| P1-12 part 3 — applying                                                                                     | The second reading of the texts changed after its review; its two lists of mutation checks; browser tests 33 to 38.                                                                                                                                                                                                                                                                              |
| P1-13 part 1 — staff applications, the data and its functions                                               | The blind tests of access (tests 6 to 27 of part 1, begun), the two reviews (access; the work), the mutation checks; the seed's five more invented applications; the second reading of `email.notice.c3_reason.*` and the export's words.                                                                                                                                                        |
| P1-13 part 2 — staff applications, the screens                                                              | Everything: tests of the rules its builder names, review, readings, browser specs (acceptance tests of part 2).                                                                                                                                                                                                                                                                                  |
| P1-18 — the control panel and the language control                                                          | Browser specs at 390, 820 and 1440 px; a review of the side bar against the permissions of every role; readings.                                                                                                                                                                                                                                                                                 |
| P1-14 part 2c — notices and the template editor                                                             | Tests of the rules below, its browser spec (acceptance test 38), review, readings.                                                                                                                                                                                                                                                                                                               |
| P2-01 — people directory, churches, import of earlier years                                                 | Tests of the rules below, a review of who the directory opens to, the import tried on an invented workbook of every shape the real one has, browser specs, readings.                                                                                                                                                                                                                             |
| P2-02 — the portal's shell, the dashboard, a person's data requests, install                                | Tests of the rules below, browser specs at three widths and offline, readings.                                                                                                                                                                                                                                                                                                                   |
| P2-03 — locations, teams, functions, the assignment board, publishing                                       | Tests of the rules below, a review of the team-scoped roles, browser specs, readings.                                                                                                                                                                                                                                                                                                            |
| P2-04 — travel, contributions, the T-shirt order                                                            | Tests of the rules below, a review of who reads travel and contributions (Treasurer and Regional Coordinator were not driven), browser specs, readings.                                                                                                                                                                                                                                          |
| P2-05 — resources by level, songs, set lists, offline reading                                               | Tests of the rules below, a review of the level rule in its two SQL functions and of what the offline cache keeps, browser specs online and offline, readings.                                                                                                                                                                                                                                   |
| P2-06 — checklists and the acknowledgement of the rules                                                     | Tests of the rules below, browser specs, readings.                                                                                                                                                                                                                                                                                                                                               |
| P2-07 — events, the calendar views, the calendar files and feeds                                            | Tests of the rules below, a review of the one visibility rule and of the feed token, a limit on `/feeds/[token].ics`, browser specs, readings.                                                                                                                                                                                                                                                   |
| P2-08 — campaigns, starter templates, announcements, the newsletter notice                                  | Tests of the rules below, a review of the audiences and of the unsubscribe link, a limit on `/unsubscribe`, the browser run of `season-editor.spec.ts` as changed, browser specs, readings.                                                                                                                                                                                                      |
| P2-09 — testimonials, the gallery, their public pages, the social sync's frame                              | Tests of the rules below, a review of the consent rules and of what the moderation screen shows of a person, browser specs of the public pages and the portal form, readings. The reader of the social accounts is a stand-in until the owner's token exists (I-07).                                                                                                                             |
| P2-10 — scheduled publication of a page, season clone                                                       | Tests of the rules below, a review of the worker's rights on the page tables, browser specs, readings. The two teaser blocks (resources, events) are not built.                                                                                                                                                                                                                                  |
| P2-11 — delegation, the role editor, a season's digest switch                                               | **A review of access before anything else**: this part changes how a permission is decided (role_permission rows are edited, a delegation narrows an actor to one permission, SQL functions were re-created with the permission filter). Then tests of the rules below, the three specs that walk the routes, browser specs, readings.                                                           |
| P2-12 — in-app notifications and web push                                                                   | Tests of the rules below, a review of the push endpoint allow-list and of what a payload holds, web push tried on an installed iPhone app on staging and against real push services, browser specs, readings.                                                                                                                                                                                    |
| P2-13 — statistics, the audit explorer, the system panels, the health and statistics emails                 | Tests of the rules below, a review of the fifteen counting functions (each returns counts only and checks the context first) and of the owner's read of the outbox, browser specs, readings. No job copies visit totals from the analytics service yet, and nothing records a backup.                                                                                                            |
| P3-05 — tasks                                                                                               | Tests of the rules below (none exists for the policies, the triggers or the due notices of 0045), a browser spec of the leader's pages with a Team Leader whose role is active, readings. Updates made offline are P3-06's.                                                                                                                                                                      |
| P1-S3 and P1-S4 — the newsletter box and its confirmation; saved views                                      | Tests of the rules below, the confirm page's expired and limit views and the job's daily cap and gap tried in a browser, browser specs, readings.                                                                                                                                                                                                                                                |
| P2-14 — the chat's frame, tickets, provisioning, gates and badge (the platform's side)                      | **A review of the ticket and of the service credential first.** Tests of the rules below; the stand-in of the chat service wired into the browser harness (it is not started, because a chat origin changes the frame policy that security-base.spec asserts); a minor in a team in the seed; the microphone in the frame's permissions when voice notes come; the run against the real service. |
| P3-01 — budgets, allocations, advances, categories, expenses, revisions                                     | **A review of the money rights first** (who sets, who spends, who sees). Tests of the rules below, a Treasurer in the seed and in the stand-in provider (those paths were tried in SQL only), browser specs of the portal's money pages with a Team Leader whose role is active, readings. The review queue is P3-04's; a clone does not copy a season's hidden categories yet.                  |
| P3-07 — surveys and the leader evaluation                                                                   | Tests of the rules below, browser specs, readings. Reminders are pressed by staff (no job); no notification kind and no card on the dashboard for an open survey.                                                                                                                                                                                                                                |
| P4-01 — the thanks state, the archive, alumni access                                                        | Tests of the rules below, a review of what an archived season still opens and to whom (the Applicant and Missionary roles end at archiving; imported participations give no Alumni role), browser specs, readings.                                                                                                                                                                               |
| P3-02 — receipt capture                                                                                     | Tests of the rules below, browser specs of the capture on a phone, readings. The code is decoded only where the browser has BarcodeDetector (not Safari on iPhone): a library for it is a dependency the owner decides. The reading service is a stand-in until I-04. No removal of a photograph and no retention of captures never joined to an expense.                                        |
| P3-03 — exchange rates and conversion                                                                       | Tests of the rules below, the job's first run against the real address of the bank's daily rates (the parser was tried on one day of the real feed on 2026-12-14 and read it; the hour of the job is an assumption), the portal's money pages seen by a Team Leader whose role is active, readings.                                                                                              |
| P3-04 — review, reconciliation, closing, the export pack                                                    | Tests of the rules below, **a review of who decides an expense and who closes** first, the export with real photographs and a large season (it is made inside the request), the PDF with Romanian letters (written by hand, their marks are lost), the pages not seen in a browser (the close form, the send-back form), readings.                                                               |
| P3-06 — offline writing and sync                                                                            | Tests of the rules below, the held path (a refused write on replay) and its removal tried in a browser, a job that removes old sync rows, a notice on the dashboard for a refused write, a phone left offline for a day on staging, readings.                                                                                                                                                    |
| P4-02 — data lifecycle                                                                                      | **A review first**: the erasure removes for good and the owner's functions read every table that names a person. Tests of the rules below, the erasure and the export tried end to end on staging with an invented person, the season-wide deletion of ADM-04 (not built), the account at the identity provider (not deleted), readings.                                                         |
| P2-15 — the links between the parts                                                                         | Tests of the rules below (the Team Leader's read of travel is a new policy), the gallery teaser seen with pictures, the clone page seen in a browser, readings.                                                                                                                                                                                                                                  |
| P4-06 — a season's deletion, the seed's Treasurer and minor, reminders, retention of sync rows and captures | **A review first**: the deletion of a season removes for good. Tests of the rules below, the deletion tried end to end on staging with an invented season, browser specs of its two pages, readings.                                                                                                                                                                                             |
| P4-07 — more gaps the builders named                                                                        | Tests of the rules below, the app's integration and browser tests on the merged tree (not run before the push), browser specs, readings.                                                                                                                                                                                                                                                         |
| P4-08 — the owed notices                                                                                    | Tests of the rules below, the app's integration and browser tests on the merged tree (not run before the push), browser specs, readings.                                                                                                                                                                                                                                                         |
| P4-09 — Romanian letters in the PDF, the export pack as a job                                               | Tests of the rules below, the PDF read back in each language, a pack made from a season with many photographs, the app's integration and browser tests on the merged tree, readings.                                                                                                                                                                                                             |
| P1-21 — link previews, the season's pictures, Share                                                         | A restore tried with drawn pictures. A row whose file is not in the store goes in the worker's first round and is drawn again. A file drawn after the dump comes back without a row: `/files` answers 404 and nothing removes it. A photograph withdrawn since the copy is shown again, with its pictures: step 7 of the restore names erasures alone.                                           |

## The rules their builders named

Each line is a rule worth a test, with the file it lives in, as the builder of the part wrote it down. The
tests are written later by someone who has not read the code.

### P1-18 — the control panel

- Every page route under /admin has a PANEL_PAGES entry, every entry is a route, parents exist, no loops, labels are English keys: apps/app/src/panel/nav.ts (panel-nav.test.ts covers this structurally)
- sees(): a permission guard opens an item only if some way's conditions are all in guard.holds; anywhere guards and missing target params use authorizeAnywhere; webhook routes are never seen; staff needs secondFactor plus a staff assignment: apps/app/src/panel/nav.ts
- sideBar leaves out a group with no visible item and marks the nearest grouped page in the chain as current: apps/app/src/panel/nav.ts
- tabBar always draws More and marks More for a page reached from the overview that no other tab holds: apps/app/src/panel/nav.ts
- placeOfPath prefers a pattern with more fixed segments (/admin/seasons/new is not a season): apps/app/src/panel/nav.ts
- backOf: none for a tab root; an item whose parent is /admin leads back to /admin/more; an explicit `back` uses the word 'Back': apps/app/src/panel/nav.ts
- setTabs: tabs of the nearest set in the chain, filtered by sees for the current record's params; a set of one tab draws none: apps/app/src/panel/nav.ts
- trailOf: the last crumb has no href; record names come from `names` by pattern; every href keeps ?lang=: apps/app/src/panel/nav.ts
- readQueue asks a kind only when the page that answers it is seen; a failed read gives 'failed' and the others still return; the inbox is read under addressed_to_actor and the expenses under entered_by_treasurer; no archived season is counted: apps/app/src/panel/queue/queue.ts
- readToday writes one record of the names of one opening, and draws nobody when it cannot: apps/app/src/panel/queue/today.ts
- Language links keep the page's parameters except JUST_DONE and lang; the current language has aria-current and a check: apps/app/src/layouts/frame.ts
- Panel throws when reached without a session and an actor (guard fault): apps/app/src/layouts/Panel.astro
- Browser: side bar from 1024 px, rail from 768 to 1023 px, tab bar below 768 px, 44 px targets on phones, no transition under prefers-reduced-motion: apps/app/src/layouts/panel.css

### P1-18 — the language control of the public site

Since P1-23, section 5, the language stands in the site's Settings, beside light and dark, and `LanguageSwitch.astro` is
gone. Its rules as they hold now:

- There is one Settings per place (bar, menu, footer), never a link or pill per language or theme outside its sheet — apps/web/src/components/SiteSettings.astro
- Every row of a language has hreflang and lang equal to its locale; only the row that counts has aria-current=true and a tick, in each of the two lists — SiteSettings.astro
- The sheet scrolls when it is higher than the screen — site-settings.css
- Escape closes the sheet alone, gives the focus back to its button and leaves the menu open; a press outside closes it, and on a phone follows no link under it — SiteSettings.astro (popover), site-settings.css
- Without a script the sheet still opens, and each row is a plain link to ?lang=<code> or ?appearance=<choice>; a browser without popovers has the two lists open in the footer, and its page still begins at the top — SiteSettings.astro, site-settings.css
- The footer's sheet opens above its button and the bar's under it, inside the screen; on a phone, and in the menu, it comes from the bottom — site-settings.css
- The menu holds Settings whatever pages the site has, and every link and button of it that takes the focus is inside the screen — SiteHeader.astro, site-menu.css
- The season's button of the bar and of the menu follows the days of registration, and stands neither on the page it leads to nor beside a main action on screen — `frameActionOf` of apps/web/src/home.ts, MenuSeason.astro
- The word `signed-in` changes two links of the frame, any other word none; a page drawn for it leaves with Cache-Control private, and every page with Vary: Cookie — apps/web/src/signed-in.ts, middleware.ts

### P1-13 part 2 — the screens of staff applications

- The selection takes 1 to 50 rows, each '<id>:<version>' once, plus a target status; anything else is 422 and changes nothing — actions.ts tickedRows/parseSelection
- Each ticked application changes in its own transaction under applications.decide; refusals of reason stale, move, own, consent, address, archived or not_found are collected, other errors end the run — actions.ts changeSelection
- All changed → 303 with done=status&count=n; some refused → 409 redraw naming each skipped application by name and reason — pages/admin/applications/status.astro
- A text search is posted and never written into an address; an invalid text is 422 with the text kept in its field — pages/admin/applications/index.astro, Narrow.astro
- Every link in the table (tiles, sort headers, pages, filters' clear, detail) keeps the rest of the view through viewQuery; select, open, done and the search text are never carried — paths.ts viewAddress/tableAddress
- A form is drawn only where its POST would pass the route's guard (mayUse mirrors the guard; conditions not held count as closed) — load.ts mayUse/tableRights/detailRights
- A group's way is plain, reason or none by authorize with its held conditions; none draws nothing, and one's own application gets none for every group — load.ts groupWay/detailRights
- A group is read only when open=<group> names it, the notes too; each read runs in its own asStaffSensitive transaction, and a failure draws 'failed' in that group only — load.ts readGroups
- The emergency contact is no row of the answers: open=emergency reads it under applications.read and records it as emergency_contact; who opened the record is read by open=history for audit.read alone, the person's own visits left out, and the row of a private part is named only to whoever may read that part plainly, and to nobody on their own application — around.ts, packages/db/src/reports/openings.ts
- That the account is suspended is said on the record to applications.read for the organisation, as in the directory, and to whoever may lift it; a coordinator of one season is not told — Detail.astro
- A minor is said to be in pictures only with their own yes and the parent's — course.ts mayBePictured
- A part of the trip that could not be read stands neither as done nor as missing, and in an archived season nothing is offered for a contribution or a team — Steps.astro, Detail.astro
- asStaffSensitive, given a reason, takes a context that carries it first, then one without; with neither it opens nothing — staff.ts
- Moves come from STAFF_MOVES minus Accept when consent is missing, and none for own or archived; the answers of one that waits are in the strip, every other move behind the three dots — moves.ts
- StaffError and ApplyError map to 422 (invalid, limit, too_many), 409 (stale, move, own, consent, address, archived), 403 (reason) and 404 (not_found); anything else is logged by name and code and answered 500 — refusal.ts
- Detail form redirects drop open= and keep the view; a refused note, reason or consent keeps what was typed — pages/admin/applications/[application]/*.astro
- A remove of a note or file without confirm=yes is refused — actions.ts actOnNote/actOnDocument
- A stored file whose row could not be written is deleted again; a removed row's asset is deleted after commit — actions.ts actOnDocument
- Documents POST: cap (413), media type (415) and upload bucket (429) are checked before the form is read — documents/index.astro
- File route: a picture is answered as its largest WebP variant, 409 while pending; a PDF as stored; another application's file is 404 — documents/[document].ts
- Export file: strict view (400 when out of form), then 10 per 10 minutes per person (429), then the form; too_many or bad columns → 303 to the page with ?error= — export/file.ts
- The export file is named applications-<slug|all>-<day>.<ext>, the slug only when it matches [a-z0-9-]{1,60} — actions.ts makeExport
- The export page refuses an address out of form (400), takes choose with 1 to 50 ids, and shows the step-up link when the sign-in is not recent — export/index.astro
- The separator defaults to ';' for ro and es and ',' for en; XLSX is checked first — ExportForm.astro
- The detail lists no medical answer in C2 (health step rows filtered by the medical labels) — answers.ts staffRows
- The names of skipped applications are read only within applications.read reach and only for sent rows — load.ts namesOf
- The settings of a season say how many are coming, in all and from each region, only to whoever applications.read opens that season to — components/season-editor/office.ts readHead

### P1-18 — the pages moved into the panel (pages, resources, inbox, questions)

- The preview of a page is the page in its editor since P1-23: pages/admin/pages/[key]/preview.astro leads on to /website/[key], ?revision= as the version that is looked at (an out-of-form one is left out), ?lang= as the language that is written in, ?editor= as the language of the editor
- The page in the frame shows the version asked for, else the draft, else the page as visitors have it; a version the page has not, and one out of form, is 404: components/page-editor/canvas-read.ts + pages/admin/pages/[key]/canvas.astro
- The questions preview's phone back link leads to the version in the editor's language: pages/admin/seasons/[season]/questions/[version]/preview.astro
- The inbox toolbar shows 'Show all messages' while a filter is on, or on an empty page beyond the last: pages/admin/inbox/index.astro offersAll
- The message page's h1 and title name the kind only; the .in-title line names the visitor: pages/admin/inbox/[id].astro
- Inbox and resource tables draw as cards below 1024 px (64rem): components/inbox/inbox.css, components/resource-editor/editor.css
- One primary per screen: Publish on the page editor with a draft, open-draft without one; Publish or else Save on a resource; New resource on the list; Add route on routes: the respective pages
- The questions publish is primary only when the draft changed: components/form-builder/QuestionsScreen.astro
- The trail names: resource title under /admin/resources/[resource], season name and 'Version N' under questions: the respective pages' names prop

### P1-14 part 2c — notices and the template editor

- noticesOf: the digest goes to whoever holds applications.read plainly for the organisation or for a season or team-season of theirs, and the alert to whoever holds inbox.manage for the organisation in any way; it must match readersOf/inboxReaders (packages/email/src/notifications.ts)
- switchNotice refuses a kind the person's roles do not bring and a malformed kind or enabled value with UnknownAction, and writes only under ownContext (apps/app/src/components/notifications/notices.ts)
- listedKey: a key that stands in no list, or at a season's level one whose words a season may not change (isEditable), names no page; at the organisation's level an email whose words are fixed has a page with the letter alone (apps/app/src/components/email-templates/paths.ts)
- postedTexts: a sharedSubject key never sends subject or preheader; a key with action 'none' never sends a label; a paragraph blank in all three languages is dropped and its field index kept (apps/app/src/components/email-templates/actions.ts)
- faultsOfTexts maps a checkOverride fault on paragraphs.N back to the form field it came from, and a list-level fault to 'paragraphs' (actions.ts)
- expectedOf: an empty expected means no override; anything that is not toISOString form is a 400 (actions.ts)
- reset without expected is refused as stale; reset without confirm=yes only asks (actions.ts)
- One audit entry per save/reset with entity email_template.<key>, entityId = season id or none, fields = part names, never text (actions.ts)
- A season POST for a season that does not exist is 404 before any write (seasonOfLevel, load.ts)
- loadList applies season > organisation > default per key and counts the seasons with their own words at org level (load.ts)
- loadEditor draws the form from the level's own words, else from the level below; expected comes from own.updatedAt only (load.ts)
- A refused save whose posted expected differs from the current one is drawn as stale with nothing kept (page.ts)
- refusalOf: EmailError stale -> 409, key/seasonId -> 404, any other field -> 422 on that field, everything else logged -> 500 (refusal.ts)
- renderPreview refuses an override of another key and uses the override's English where a language is missing (packages/email/src/templates/render.ts)
- faultText maps paragraphs+too_long to too_large (words.ts)

### P2-01 — people directory, churches, import

- Directory reads only under applications.read/decide or system.manage for the organisation, and only people in person_in_directory (imported/staff, sent application, granted role, participation): 0032_people.sql person_directory / person_contact_directory
- A person with only a draft or only an account is not opened by an org-level context: 0032_people.sql person_in_directory
- Merge refused (23514 person_merge) unless the source has no account, application or role and is not merged, and the target stands; people merged into the source follow it to the new target: 0032_people.sql person_directory_guard + packages/apply/src/people/merge.ts
- Merge moves participations to the target and drops one for a season the target already has: packages/apply/src/people/merge.ts
- Suspension only under system.manage, never one's own, suspended_by = ctx_person(): 0032_people.sql person_directory_guard / person_suspend; packages/apply/src/people/suspend.ts (own/account/state refusals)
- A suspended account gets no person (person_of_account) and claim_person raises 42501: 0032_people.sql
- claim_person links the merged-into imported person when the email belongs to a merged record, and links nobody when the target has an account: 0032_people.sql claim_person
- returnee is true for a participation in another season: 0032_people.sql application_derive
- Church writes only under seasons.manage or system.manage (or superuser); folded name unique across church and church_alias (23505 church_name_taken): 0032_people.sql church_guard
- Church merge: aliases move, the source is deleted, its name becomes an alias, the target's version goes up; rename refused as stale on a version mismatch: packages/apply/src/people/churches.ts
- Import: header recognition (en/ro/es, full name with family name first), email/birth date/country/phone checks, matching by email then by names plus birth date, ambiguous rows left out, participation once per season, unknown church added, one audit record: packages/apply/src/people/import.ts
- Import CLI exits 2 for usage/file problems, 1 when the person may not import or the season is unknown, and rolls back on --dry-run; nothing it prints holds a value from the file: packages/apply/src/people/import-cli.ts
- XLSX reader: shared/inline/boolean strings, column letters, part size cap, sheet by name; CSV with ; or , and quoted line breaks: packages/sheet/src/read.ts
- Prefill carries only the CARRIED core keys (no C3, consents, dependents, extra), profile values win, else the church of the latest participation: packages/apply/src/prefill.ts; startApplication merges it under the about step: packages/apply/src/application.ts
- Merge post requires confirm=yes and that source or target be the page's person; suspension post requires confirm=yes and suspend yes/no: apps/app/src/components/people/actions.ts
- Person page draws the suspension form only with a recent sign-in, otherwise the step-up link; never on one's own page: apps/app/src/components/people/load.ts personRights
- People view parsing: unknown source/state ignored, page 1–10000, search 1–100 code points: packages/apply/src/people/directory.ts peopleViewOf

### P2-02 — the portal's shell

- A person reads, asks for and withdraws only their own data_request, and only in a context with no purpose; a staff context cannot insert one: packages/db/migrations/0034_portal.sql
- data_request is read and closed only under a context made for exports.people held for the organisation; a region-scoped holder sees nothing: 0034_portal.sql
- Staff cannot close their own request (policy plus the data_request_not_own check), and closeRequest refuses it as 'own': 0034_portal.sql, packages/apply/src/portal/requests.ts
- At most one open request per person and kind; a second ask is refused as 'exists', not duplicated: 0034_portal.sql data_request_one_open, requests.ts askRequest
- A closed request never changes and no request is ever deleted or truncated; closed_at comes from the database: 0034_portal.sql data_request_guard
- A correction is asked for with the person's words and no other request has any; they are never written over, are emptied as the request is closed, and stand in no record of a change, log or address: 0106_correction.sql data_request_words, data_request_own_insert, data_request_guard; requests.ts askRequest
- Withdrawing someone else's request gives not_found; withdrawing a closed one gives closed: requests.ts withdrawRequest
- staff may read person names only for people who asked or closed a request (person_data_request_reader): 0034_portal.sql
- setLanguage accepts only en/ro/es, changes only your own person.locale in your own context, and records person.language: packages/apply/src/portal/profile.ts
- nextStepOf: a draft maps to send or closed depending on whether the season takes applications; each other status maps to its own step: packages/apply/src/portal/dashboard.ts
- readDashboard leaves out archived seasons and counts them as earlier, orders by start date, and records the read: dashboard.ts
- comingDates keeps dates from today on, in the season's zone, in calendar order: dashboard.ts
- portalSees: session and public routes are open to every signed-in person; any other guard needs the actor; an unknown pattern is never seen: apps/app/src/portal/nav.ts
- opensPanel is true only for an actor whose roles open /admin once a second factor is assumed, and not for a person whose only staff role is Team Leader (P1-22, repair 44): portal/nav.ts
- The bars hold the places of who the person is (P1-22, section 2): none for whoever applied and waits, at most five on a phone, Money in the place of My trip for a leader: portal/nav.ts portalPlaces, portal/person.ts
- Back link: a page leads to the page above it by its name; a place of the person's own bar has none: portal/nav.ts portalBackOf
- /icons/[icon] serves only the listed names, anything else is 404; the mark stays inside the 0.4 safe zone: apps/app/src/portal/install.ts
- The manifest takes its name from ORG_NAME, falls back to 'Your portal' as short name past 12 graphemes, and its colours from the tokens: install.ts manifestOf
- The service worker answers only portal navigations offline and caches only /offline and its CSS, never a session page: apps/app/src/portal/worker.ts
- Sign out everywhere drops every session of the account, the current one included: components/portal/actions.ts signOutEverywhere (more since review H7, "the sign-out on every device")
- /account POST saves the language and redirects without ?lang, so the new language shows; a person-less account gets 400: apps/app/src/pages/account.astro
- /admin/requests guard is exports.people on the organisation for both GET and POST: apps/app/src/routes.ts

### P2-03 — teams and the assignment board

- Only a person with an accepted application of the season is placed (team_member_candidate) - 0033_teams.sql team_member_guard
- A person is in at most one team of a season (team_member_one_team) - 0033_teams.sql
- Nobody places themselves, changes their own function or takes themselves out (team_member_self) - 0033_teams.sql team_member_guard
- Teams of an archived season do not change (team_member_archived, refuseArchived) - 0033_teams.sql and packages/season/src/teams/teams.ts
- Another team clears the mark of an opening, and the mark of being told of whoever knew the old one; another function clears it where the email names it; no staff context writes a mark - 0089_team_opening.sql team_member_marks and its grants
- A leader whose team is open to them gets team_leader inactive, an assistant leader assistant_leader active; function change, move, removal or a closing revokes; nothing before the team is out for everybody and they open it, or the morning after the first day - 0089_team_opening.sql team_roles_sync, team_role_wanted
- Application leaving 'accepted' deletes the membership and revokes team roles, also under the person's own context - 0033_teams.sql application_team_leave + role_assignment_guard exception
- role_assignment_guard keeps team_id fixed - 0033_teams.sql
- Experience level only under a teams.manage context, never on oneself - 0033_teams.sql person_experience_guard
- team_candidates gives rows only for teams.read/teams.manage in reach of the season, accepted only - 0033_teams.sql
- team_openings_tell gives addresses only under the system context team-opening, thirty seconds after an opening, each person once, in an order that follows no team, and nobody while an evening lasts - 0089_team_opening.sql
- team_open_to is true only for a member who has opened their team, in a season without a secret for their function, or from six in the morning after the season's first day when the office has opened it - 0089_team_opening.sql
- Every function of a person's own context answers the same for somebody in no team and for somebody placed whose team is closed; own_team_doors says closed, ready or open and names no team - 0089_team_opening.sql
- team_open_mine opens the presser's own team alone, writes nothing too early, without a team or for another season, and waits for a closing under way - 0089_team_opening.sql
- An opening is closed again only while nobody has opened theirs, or within thirty seconds of a team opened by hand; leaders who opened theirs at an hour of their own keep it, and stand in nobody's way - 0089_team_opening.sql team_opening_close, team_known, team_leaders_stay
- A team's role that was given while its opening was being taken back is revoked by the job of the next minute - 0089_team_opening.sql team_openings_tell
- A name or an address no email takes keeps back that person's email that their team is ready, and nobody else's - packages/email/src/notices/openings.ts
- Somebody placed whose team is closed and somebody in no team are answered in the same bytes at every address of src/routes.ts, before the hour, after it without a press, and after a move - apps/app/test/rules-p1-24.integration.test.ts
- team.assignment_published, which names the team, is refused by the outbox for a season with a secret; team.ready has no hole for a team, a village, a function or a leader - 0089_team_opening.sql email_outbox_team_named and packages/email/src/templates/catalogue.ts
- A leader told early reads the place, own_team_numbers (counts, no name) and who leads with them; the roster, the role, tasks, events, travel, money and the chat of the team wait until it is out for everybody - 0089_team_opening.sql
- Whoever knew their team is told of a move; whoever did not is moved without a word - 0089_team_opening.sql team_member_marks
- team_roster gives no telephone number from thirty days after the season's last day - 0089_team_opening.sql
- own_teams/team_roster give only the teams open to the context person, only in an own context; contact only for leaders and assistant leaders - 0089_team_opening.sql
- A member reads no row of team_member in their own context, open or closed: own_teams is what they are given - 0089_team_opening.sql
- Team Leader with teams.read reads only their team's members (team_member_read ctx_teams) - 0033_teams.sql
- Locations writable only by a context that holds teams.manage somewhere - 0033_teams.sql location policies
- team_age_groups accepts at most 8 {from,to} ranges 0..18, from<=to, nothing else - 0033_teams.sql and readAgeGroups in packages/season/src/teams/input.ts
- Album URL must be https without spaces, <=500 - packages/season/src/teams/input.ts and 0033 check
- Team name falls back to the location's name when empty - packages/season/src/teams/input.ts readTeam
- Unique folded names: location_name, team_name per season, team_location_once map to 'taken' with the field - packages/season/src/teams/errors.ts teamRefusalOf
- saveLocation/saveTeam refuse a stale version - packages/season/src/teams/locations.ts, teams.ts
- removeTeam refuses a team with members (in_use) - packages/season/src/teams/teams.ts
- People are placed, moved and taken out by team_act_move alone, which decides of each: the same team and function is no change, and oneself, whoever is not accepted and whoever is under 18 without a parent's agreement stay - 0093_team_places.sql and packages/season/src/teams/move.ts
- A move holds the applications of its people first, so that whoever leaves the season in the same moment is in no team, and two moves of one person wait for each other; the same press sent twice is one act with one Undo - 0093_team_places.sql team_act_move
- What is kept of a move for its Undo goes with the application, so an erasure and the deletion of a season's data leave nothing of it - 0093_team_places.sql team_act_person
- An id of nobody who applied for the season is answered as no id at all, whether a person has it or not - 0093_team_places.sql team_act_move
- Whether a parent's agreement is missing is told under teams.manage and is null under teams.read - 0093_team_places.sql team_people
- statsOf counts functions, ages, minors, languages, levels, wishes - packages/season/src/teams/board.ts
- planOpening, closeOpening, endEvening and chooseWhoKnows refuse an archived season and a version that moved on, and each records one audit event - packages/season/src/teams/opening.ts
- readBoard and readOwnTeams each write one data_access_event - packages/season/src/teams/board.ts, portal.ts
- The board's post writes a level only when it differs from levelWas, and places and takes out nobody - apps/app/src/components/teams/actions.ts
- Refusal codes map to 404/409/422 - apps/app/src/components/teams/refusal.ts
- Route guards: teams.read GET / teams.manage POST for the season, board teams.manage, locations teams.manage anywhere, /portal/team session - apps/app/src/routes.ts
- Actor reads a team-scoped assignment with its season (team_season) - packages/db/src/actor.ts
- Activation names a waiting team role by the team's name - apps/app/src/activation.ts

### P2-04 — travel, contributions, the T-shirt order

- Only the person writes their travel, in a context of their own; staff contexts cannot insert or update travel_details (0035 policies travel_details_own_*)
- travel_details takes only an accepted application and refuses changes once the season is in_mission/thanks/archived (0035 travel_details_guard)
- season_id/person_id of travel_details and contribution are copied from the application and cannot be supplied or changed (0035 guards)
- Staff read travel_details only where application_opens(…, 'applications.read') (0035 travel_details_staff)
- Nobody sets their own contribution: contribution_self (0035 contribution_guard)
- A contribution is only for an accepted application, never in an archived season; set_by/set_at come from the context (0035 contribution_guard)
- contribution is written only under contributions.set within reach; read under read_contribution or contributions.set or by its own person (0035 contribution_* policies)
- contribution_list gives names, region, cost and state only for accepted applications in reach under read_contribution/contributions.set, and nothing outside it (0035)
- tshirt_order gives counts only under teams.read for the season; sizes outside the form's lists count as not given (0035)
- readTravel: days required and real, departure not before arrival, HH:MM hours, lists for transport/meeting, normaliseText (no control chars, no markup) and length limits (packages/apply/src/trip/travel.ts)
- saveTravel: the stay must touch the season's days, insert vs version-checked update, stale, closed and not_found refusals (packages/apply/src/trip/travel.ts)
- travelRowsOf orders by day and hour with a missing hour last in its day; chosenSeason prefers the asked season, then the featured non-archived one, then the first (travel.ts)
- readAmount: both blank means null; currency must be known to Intl; the fraction may not be longer than the currency's minor digits; there is a maximum amount (packages/apply/src/trip/contributions.ts)
- expectedOf: the set amount wins over the season cost; voluntary gives null (contributions.ts)
- figuresOf counts per state and totals by currency and state; filterContributions with region 'none' (contributions.ts)
- setContribution: stale vs not_found when nothing is written (contributions.ts)
- orderOf/orderSheet: every adult size is listed, a no-size line appears only when it has answers, and numbers are number cells (packages/apply/src/trip/tshirts.ts)
- tripRefusalOf maps the 0035 constraint names to their codes (packages/apply/src/trip/errors.ts)
- Routes: /admin/travel anywhere applications.read; /admin/contributions GET read_contribution, POST contributions.set; tshirts and file under teams.read for the season; /travel and /travel/[season] session (apps/app/src/routes.ts)
- The T-shirt file: a format other than xlsx or csv answers 400, and a season that is not there answers 404 (apps/app/src/pages/admin/seasons/[season]/tshirts/file.ts)
- The seed writes 2 dependents, 7 travel details and 6 contributions through the 0035 guards (packages/db/src/seed/travel.ts)

Not built in this part, as its builder listed it:

- The application's detail page (APL-16 'contribution, team') does not show the contribution or the travel yet: that page is P1-13's file and I did not edit it
- Team Leaders do not see their members' travel: application_in_reach has no team scope, and applications.read for a Team Leader holds only under assignments_published
- Per-season extra travel questions of the form engine (P-06, kind 'travel') are not built: the travel form has fixed typed fields (choice 1)
- The dashboard (/home, P2-02's file) has no link to /travel; the person reaches it from the side bar and More
- FIN-15 (contributions as income in the season summary) is for the finance slice; the contribution rows hold what it needs
- No Treasurer or Regional Coordinator in the seed, so the reach of those roles was not driven in the browser
- The app's integration tests need a built dist, so they cannot run in the repository; run in a temp copy with a build, 702 of 703 passed. The one failure is season-editor 28, which gets an extra '&notice=sent' from another builder's work and does not touch my files

### P2-05 — resources by level, songs, offline reading

- A resource below the public level never appears in resource_public, resource_season_public or resource_item_public — 0036_portal_resources.sql
- asset_in_public_use counts a PDF only for a published resource at the public level — 0036_portal_resources.sql
- resource_readable: published, season out of draft, tagged with that season or untagged, leaders level only in a context made for teams.read, other levels only in one made for portal.read; a context for any other permission opens nothing — 0036_portal_resources.sql
- portal_reach: a team-scoped teams.read context (Team Leader) reaches the team's season — 0036_portal_resources.sql
- song_guard refuses a song row for a resource not of kind song and audio that is not kind audio; resource_song_kind refuses changing the kind of a resource that has song rows — 0036_portal_resources.sql
- A published song without items stays visible with lyrics; removing its last lyrics is refused (resource_visible plus song_lyrics_visible) — 0036_portal_resources.sql, packages/resources/src/song.ts removeLyrics
- media_asset_audio_private: audio can never be public — 0036_portal_resources.sql
- setAccess: going to public publishes PDFs before the mark and undoes them on failure; leaving public withdraws them after the mark; stale on version change — packages/resources/src/publish.ts
- publishResource and setItem make no PDF public below the public level — packages/resources/src/publish.ts
- deleteResource deletes a song's audio — packages/resources/src/publish.ts
- lyricsInput: lyrics required, chords optional, normaliseText, LYRICS_MAX code points; videoInput accepts only an https:// address of another site — packages/resources/src/input.ts
- Set list: add appends without duplicates and stops at SETLIST_MAX, move swaps neighbours, remove closes the gap, a non-song is refused — packages/resources/src/setlist.ts
- joinResources, joinSetlists and joinSeasons order and deduplicate the readings of two contexts — packages/resources/src/portal.ts
- readingContexts gives no context for a permission held nowhere — apps/app/src/components/portal-resources/load.ts
- rangeOf and sliceOf: suffix, open-ended and past-the-end ranges (416); sliceOf yields exactly the asked bytes — apps/app/src/components/portal-resources/serve.ts
- sniff detects ID3 and MPEG-frame MP3 and M4A brands, and a JPEG is not taken for MPEG — packages/media/src/kinds.ts
- Service worker: fetches only addresses matching the KEPT pattern; clears its cache on a sign-out POST and on a 401, 403, 404 or redirect from the list; serves kept audio by range — apps/app/src/portal/worker.ts
- Audio upload: cap, 415, limit, kind audio only, non-song refused, stored asset deleted when setAudio fails — apps/app/src/pages/admin/resources/[resource]/audio.ts
- The offline copies and the offline list show no handle or name — apps/app/src/pages/portal/resources/offline.astro, [resource]/offline.astro
- Browser specs: the portal's resources for missionary, leader and applicant; the admin song page; the set lists; offline reading after setOffline

Not built in this part, as its builder listed it:

- The set list is not copied by a season clone (SEA-06): no clone exists yet
- Rules, checklists, calendar, team roster and chat history offline (other parts of OFF-02): roster and chat hold personal data and belong to other slices
- Public songs still show only their files and links on the public site; lyrics and audio are portal only (choice 4)
- apps/app/test/resource-editor.integration.test.ts not run: it needs apps/app/dist built in the repository, which the job forbids
- apps/web donate and redirects integration tests not run: they need apps/web built (not my files)

### P2-06 — checklists and the acknowledgement of the rules

- A tick needs a context made for checklists.use that reaches the season, and only the context's own person: policies checklist_state_own_* — packages/db/migrations/0037_checklists.sql
- A tick names a note/bring item of the current rules revision (checklist_state_item), and an archived season's ticks never change (checklist_state_archived), whenever a context is set — 0037_checklists.sql checklist_state_guard
- A checklist_state row is never updated, only inserted or deleted — 0037 checklist_state_guard
- An acknowledgement names only rules_revision(), happens once per person and revision (rules_ack_once), and is never updated or deleted except by retention — 0037 rules_ack_guard
- rules_ack.text_ref equals 'page:rules@'||revision_id — 0037 rules_ack
- Staff read the ticks and acknowledgements only of people whose sent application in that season is in reach under applications.read; drafts never — 0037 checklist_state_staff_read, rules_ack_staff_read, checklist_person_open
- rules_revision() is the published rules revision with the highest number, the same one page_public shows — 0037
- Only note/bring cards are checklists; do/dont are conduct; an item or card that does not resolve is neither drawn nor counted — packages/season/src/checklists/rules.ts cardsOf/checklistKeys
- setItem refuses invalid key or done, not_found, archived, no_rules and not_on_list, and a repeated press changes nothing and records nothing — packages/season/src/checklists/own.ts setItem
- acknowledgeRules: stale when the posted revision is not the current one; a second press returns the first acknowledgement with no new audit row — own.ts acknowledgeRules
- The season list holds non-draft seasons in reach of checklists.use, archived last, with counts against current keys only — own.ts listOwnChecklists
- readSeasonProgress counts only ticks of current keys; acknowledgedAt is for the current revision; earlier is true for other revisions — packages/season/src/checklists/staff.ts
- Database refusals map to named codes (23514 constraint names, 23503/42501 to not_found, 22xxx to invalid) — packages/season/src/checklists/errors.ts checklistRefusalOf
- Route guards: /checklists and /checklists/rules under checklists.use anywhere; /checklists/[season] for the season; the staff tab under applications.read for the season — apps/app/src/routes.ts
- CheckList.astro posts done=1 or 0 as the opposite of the drawn state, uses aria-pressed, and is read-only with a hidden state word in an archived season — apps/app/src/components/checklists/CheckList.astro
- Each card says its tone in words to screen readers before its title — RuleList.astro and CheckList.astro
- Browser specs for the four pages at 390 and 1440 for Elena, Ana, Sam and Kit, and a second reading of the checklists.* words

Not built in this part, as its builder listed it:

- The rules page in the portal draws only the rich_text and rule_cards blocks of the Rules page; heroes, pictures and calls to action stay on the public page
- The application's conduct consent at sending is not counted as an acknowledgement (choice 4); the person acknowledges again in the portal
- Regional Coordinators cannot open the staff tab, because its guard asks applications.read for the season and a region role reaches no season (P-110). They still see their people in the applications list
- There is no link from the dashboard (/home) to the checklists; the portal manifest entry puts it in the side bar and in 'More'
- SEA-06 clone has nothing to copy for checklists, since the lists live on the Rules page; the P2-10 clone slice should note this

### P2-07 — events, calendar views, feeds

- Only a context made for events.manage reads or writes event. Org-wide reaches all events, a season scope its season's events, a region scope only public and regional events of its regions (event_in_reach, packages/db/migrations/0038_events.sql)
- event_visible_to: public is visible to all unless its season is a draft. Other audiences need portal.read reaching the event's season; region means person.region_id or a region-scoped assignment; team means a member to whom the team is open (0089_team_opening.sql); role means a live assignment of that role in the season (0038_events.sql)
- An inactive (waiting) staff role grants no role-audience event in the portal or the feed (event_role_holder / event_assignment_live, 0038_events.sql)
- own_events returns nothing without a person context, or with a purpose set (0038_events.sql)
- calendar_feed_events, calendar_feed_dates and calendar_feed_locale return nothing for a revoked or unknown hash, for a suspended person and outside the system context calendar-feed; events from 90 days back otherwise (0038_events.sql, 0072_feed_suspension.sql, 0094_calendar_links.sql)
- calendar_feed_events gives an event of a team without its title, description and place, before the teams are out and after; the file says its kind and its hours (0094_calendar_links.sql, apps/app/src/components/events/ics.ts)
- season_dates_for: the days of a season follow the state of the application, and the hour of the teams stands for every accepted person while the countdown is shown, whether they have a team, have none or lead one; not once participants know their team when they are placed. It is granted to no service role; own_season_dates and calendar_feed_dates read through it (0094_calendar_links.sql)
- While the teams are a secret the file of the link is the same bytes for whoever is placed, placed elsewhere and in no team (apps/app/test/calendar-link.integration.test.ts)
- calendar_feed_token: five live tokens per person at most, two posts at once included (calendar_feed_token_count); revoked once; besides that only last_read_on moves, once a day, under calendar-feed; no other column changes; no delete or truncate; the person acts only in their own context (0094_calendar_links.sql)
- event_change_tell: once a version, to whoever event_visible_to admits but the one who tells; nobody for an event that ended, a season that is a draft or archived, a team that is not out, an evening on the big screen that lasts; refused out of the reach of events.manage (0094_calendar_links.sql)
- season_dates_public lists the seasons in announced..thanks and has no hour of the teams (0094_calendar_links.sql)
- event_audience check: season events need a season, region events a region, team events one team or a list of two to a hundred, all of the event's own season, role events exactly a role (0038_events.sql, event_teams in 0101_day_programme.sql)
- programme.manage reads the programme (kind programme) of a team within reach and writes the rows of that team alone, for a Team Leader their own, once the team is out for its members and while the season runs (programme_teams and event_day_read, _add, _change, _remove in 0101_day_programme.sql; asLeader in apps/app/src/components/events/team-day.ts). A programme is for a season or for teams, has hours, is never public, is not reminded of and stands in no calendar link
- A leader's row stands in the place of one written for more teams than theirs, once for a row and a team (event_replaces_once, event_shared_with, 0101_day_programme.sql); whoever has opened that team reads the leader's, everybody else the office's (event_visible_to)
- An event for several teams loses the team that is deleted, and goes with the last (event_team_gone, 0101_day_programme.sql)
- An event of an archived season is neither added nor changed (inOpenSeason, packages/season/src/events/season.ts), and the programme of a day is taken once a season at a time, under a lock (takeDay, packages/season/src/events/programme.ts)
- A post of the leader's page changes the team it names, and is not_found for another's or for none where the leader has several (teamPosted, apps/app/src/components/events/team-day.ts)
- event_public lists only public events of no season or of a season in announced..thanks (0038_events.sql)
- readEvent rules: a translation without English is refused; a region/team/role is kept only for its audience; a team event takes the team's season; endsOn earlier than startsOn is refused; a timed event needs startTime; a timed event with no end hour ends at its start hour (packages/season/src/events/input.ts)
- Instants are made in SQL from day + time in the zone; all-day runs midnight to the midnight after its last day (STARTS/ENDS in packages/season/src/events/events.ts)
- saveEvent, setCancelled and removeEvent refuse with stale when the version read differs, and with not_found out of reach (packages/season/src/events/events.ts)
- issueFeedLink makes a link beside the live ones and refuses the sixth with too_many; stopFeedLink ends one of the person's own and leaves the others, and is not_found for anything else (packages/season/src/events/feed.ts)
- feedTokenHash accepts only 43 canonical base64url letters that decode to 32 bytes (packages/season/src/events/feed.ts)
- eventDays: an all-day event does not fall on its exclusive end day; at most 62 days (packages/season/src/events/calendar.ts)
- monthGrid: weeks start on Monday, every week has 7 days, the days of the months around fill the first and last week (packages/season/src/events/calendar.ts)
- A cancelled event is written STATUS:CANCELLED; the UID is stable per event and host, and per day of a season (apps/app/src/components/events/ics.ts)
- An event without an end has no DTEND, and a calendar without an event has one time zone as its component; no alarm is written (asAsked in apps/app/src/components/events/ics.ts)
- /feeds/[token].ics answers 404 with no body for a token that is malformed. An unknown, a revoked and a suspended person's token answer 200 with one empty calendar, the same bytes and headers. A failure answers 500 or 503 and never a calendar. Cache-Control no-store, no ETag (apps/app/src/pages/feeds/[token].ics.ts)
- A new feed link appears only in the body of the POST answer, never in a redirect (apps/app/src/pages/calendar/feed.astro)
- calendarViewOf: ?month=YYYY-MM or ?view=month gives the month view, anything else the list; the public page counts events as content (apps/web/src/calendar.ts)
- Get ready offers Subscribe/Download while it lists a date to come, of an event or of a season (apps/web/src/components/CalendarViews.astro, pages/rules.astro)

Not built in this part, as its builder listed it:

- Upcoming events on the portal dashboard /home (POR-01): P2-02 decision 5 waits for this slice; not drawn yet
- Event reminders (worker 'reminders' job), an Event in the public page's structured data (PUB-14), recurrence

### P2-08 — campaigns, announcements, the newsletter notice

- A campaign is read and written only in a context made for campaigns.send that reaches it: the organisation, a season (only when its audience names no other season), or a region — campaign_in_reach / policy campaign_send, packages/db/migrations/0039_campaigns.sql
- Words, season, region and audience change only while the campaign is a draft; states go draft→scheduled→(draft|sending)→sent; only a draft is removed — campaign_guard, 0039_campaigns.sql
- app_rw never writes a campaign as sending or sent, and never reads or writes a newsletter-kind campaign other than reading it with org-level campaigns.send/newsletter.manage — policies campaign_send, campaign_newsletter_read, 0039
- campaign_audience: AND across filter kinds, OR within one, hand-picked people added; everyone limited to the campaign's region and seasons; drafts excluded; address only if verified; opt-out read from notification_pref 'campaigns'; nobody is counted through a team that is a secret — 0039, 0090
- Recipients are fixed at schedule time and removed when the campaign goes back to a draft; inserting them is refused unless the campaign is still a draft — scheduleCampaign / unscheduleCampaign in packages/email/src/campaigns/campaigns.ts, policies campaign_recipient_fix and campaign_recipient_unfix
- scheduleCampaign refuses: incomplete (no subject or body in the fallback language), unknown_variable, no_audience (nobody with an address who takes campaigns), not_draft, stale, an invalid moment (past or more than a year ahead, read in the season's zone) — campaigns.ts
- A test goes only to the sender's own verified address, at most 20 per campaign, transactional with no unsubscribe link — testCampaign, campaigns.ts
- resolveCampaign: the reader's language, else the fallback; with lenient false a variable with no value gives null (the reader is skipped); a subject is one line cut to 200 code points — packages/email/src/campaigns/texts.ts
- unknownVariables accepts {name}, the six {link.*} and the season variables for the region keys, and nothing else — texts.ts
- deliverCampaigns starts only due scheduled campaigns, queues at most 100 per run at bulk priority with a list_unsubscribe address, and marks a campaign sent once nobody is waiting. Before each message it asks campaign_recipient_stop (0069) again and skips 'opted_out' (the person turned 'campaigns' off since the schedule), 'left' (the subscriber left since the freeze) and 'refused' (the address is on the suppression list); it also skips 'unresolved' (a variable without a value, or an event the site no longer shows) and 'refused' (the outbox refused the message) — packages/email/src/campaigns/delivery.ts
- A newsletter notice fixes the live, confirmed subscribers as its recipients when it starts — startDue, delivery.ts
- newsletter_notice_request needs a seasons.manage context that reaches the season, the season in the notice's state, and makes at most one notice per season and state — 0039
- The state page asks for the notice only for announced or registration_open and only when the box is ticked; a failed request leaves the state change made and shows notice=failed — apps/app/src/pages/admin/seasons/[season]/state.astro
- An unsubscribe token is 43 base64url characters and stored only as its SHA-256; view and use work only under mail-unsubscribe; using it switches the person's 'campaigns' off or ends the subscription; a used token answers done again; an unknown one answers unknown — packages/email/src/campaigns/unsubscribe.ts and mail_unsubscribe_use in 0039
- GET /unsubscribe changes nothing; POST works without Origin (webhook guard) — apps/app/src/pages/unsubscribe.astro, apps/app/src/routes.ts
- Announcements are written only by announcements.write for the season, never in an archived season, author = the context's person; read only in a person's own context by season members (accepted, a published team member, or a live non-applicant role in the season or one of its teams) — policies announcement_write and announcement_member, season_member, 0039
- An announcement body is 1–8 paragraphs of at most 1000 characters in every language, English required (the DB check and readAnnouncement must agree) — announcement_body in 0039, packages/email/src/campaigns/announcements.ts
- The announcement email goes only to season members with a verified address, through season.announcement at digest priority — writeAnnouncement / announcement_recipients
- A newsletter consent given makes a confirmed subscription of the verified address, at most one live per address; a consent withdrawn ends the person's application subscriptions — newsletter_from_consent, 0039
- A subscription that left never changes again; staff remove one only with newsletter.manage held for the organisation — newsletter_subscription_guard and policies, 0039
- Detail reads are recorded: subscribers, a campaign's audience and its pickable people — recordAccess in newsletter.ts and campaigns.ts
- The dashboard shows only the announcements of seasons the person is in, grouped under their season — readDashboard in packages/apply/src/portal/dashboard.ts, apps/app/src/pages/home.astro
- Romanian and Spanish starter texts have the same holes as English and none equal to English — packages/i18n/src/messages/*.ts

Not built in this part, as its builder listed it:

- The public newsletter box and its confirmation (P1-S3) are not built; newsletter_subscription takes source 'box' rows when P1-S3 adds its request and confirmation columns
- No page lets a person switch campaigns back on after an unsubscribe (/settings/notifications only lists the two staff notices)
- The announcements feed inside the chat interface (C8) is not built here; announcement is its source table
- Public events (P2-07) do not yet offer 'notify subscribers'; newsletter_notice_request takes only the two season notices
- The new unsubscribe route has no rate limit (its key is a 256-bit token); P1-S3 planned limits for its link pages
- tests/e2e/specs/season-editor.spec.ts was updated for the second status line but the browser suite was not run
- 03-data-and-permissions.md §2 not updated with mail_unsubscribe and the campaign kind 'newsletter'

### P2-09 — testimonials and the gallery

- Editing the name, the portrait or the words in the original language clears the consent; doing it while published is refused (testimonial_shown) — packages/db/migrations/0040_showcase.sql (testimonial_guard)
- A guardian's consent is refused (42501 testimonial_guardian_consent) unless the person holds applications.record_consent for the organisation — 0040_showcase.sql (testimonial_guardian_recorder)
- An author may only send a pending row, change a pending one, and withdraw a pending or published one; a withdrawn testimonial never returns — 0040_showcase.sql (testimonial_guard, testimonial_own_* policies)
- Publishing a testimonial or a picture of a draft season is refused (testimonial_visible / gallery_item_visible) — 0040_showcase.sql
- A published testimonial or gallery item cannot be deleted — 0040_showcase.sql
- One testimonial per author and season; the duplicate maps to the refusal `exists` — 0040_showcase.sql + packages/showcase/src/errors.ts
- A context for testimonials.moderate held for one season reads only that season's testimonials; staff-added rows have no author — 0040_showcase.sql (testimonial_in_reach, testimonial_moderate_add)
- An author inserts only for a season within portal_reach('testimonials.submit') — 0040_showcase.sql (testimonial_own_send)
- testimonial_public and gallery_item_public show published rows only, never consent, author or version, and a picture only while it is public and ready — 0040_showcase.sql
- asset_in_public_use is true for the portrait of a published testimonial and the picture of a published gallery item, whatever context asks — 0040_showcase.sql (showcase_asset_published)
- worker_rw (social-sync) may add only unpublished non-upload gallery items; content.manage for the organisation is needed for everything else — 0040_showcase.sql (gallery_item_* policies)
- Publishing refuses with no_consent, invalid['quote'] (no English), not_visible or not_ready; the picture is made public before the mark and withdrawn again when the mark fails — packages/showcase/src/pictures.ts (publishTestimonial, publishGalleryItem)
- Staff take a testimonial back to pending, an author withdraws it for good, and the portrait is withdrawn unless still in public use — packages/showcase/src/pictures.ts (takeDown)
- Setting a portrait is refused while published; the replaced asset is deleted; an author's photo re-records their online consent — packages/showcase/src/pictures.ts (setPhoto)
- Input limits: name 40, words 220, place 40, alt 160, caption 200; line breaks become spaces; alt and caption need English when translated; a participant's form needs the consent box — packages/showcase/src/input.ts
- Database errors map to refusals by constraint (23514, 23505, 23503, 42501, 22xxx) — packages/showcase/src/errors.ts (showcaseRefusalOf)
- Sync: posts are keyed on provider + external id; a picture is stored once with an unpublished gallery item; a re-sync updates caption and counts; bad ids are skipped; captions are cut to 2,200 code points with control characters removed — packages/showcase/src/social.ts
- Public paging: a page out of range or out of form reads as the first; filter counts per source; previous/next follow the newest-first order — packages/showcase/src/public.ts
- Panel reads of testimonials and gallery items each write a data_access_event — packages/showcase/src/testimonials.ts, gallery.ts
- Upload endpoint: the version is checked before storing; the stored asset is deleted when attaching it fails; a participant's portrait needs consent=yes — apps/app/src/components/showcase/pictures.ts, apps/app/src/pages/portal/testimonials/[season]/photo.ts
- Guards: moderation anywhere('testimonials.moderate'), the gallery content.manage for the organisation, the portal list anywhere('testimonials.submit'), a season's page and portrait testimonials.submit for that season — apps/app/src/routes.ts

Not built in this part, as its builder listed it:

- The home page's voices and gallery blocks, and page keys/blocks for the intros of /testimonials and /gallery (P1-S1 decision 15); the intros come from the messages
- The script that opens a gallery picture in a modal with swipe (05 §5); opening a picture goes to its own page, with previous/next links
- A real reader for Instagram/Facebook (waits for I-07); the stand-in returns nothing
- Synced posts are not published automatically: staff publish them as they publish uploads (choice 5)
- Uploading several pictures at once
- The moderation screen shows the first name typed on the testimonial, never the author's person record (an Editor reads no person)

- When the reader of the social accounts exists: the worker's right to add a row of media_asset, for the social-sync job alone, and packages/media/test/schema.integration.test.ts brought to it — 0040_showcase.sql holds the note.

### P2-10 — scheduled publication, season clone

- A schedule needs a moment at least 60 s ahead and at most 366 days ahead, and the database clock is checked again at write: packages/content/src/schedule.ts (scheduleFault, writeSchedule)
- A posted datetime-local is read as UTC, and a day the calendar lacks (31 April, 24:00) is refused: apps/app/src/components/page-editor/actions.ts (momentOf)
- Scheduling refuses a draft that fails publish mode or has pictures that are not ready, as publishing does, and makes the draft's pictures public: packages/content/src/schedule.ts (prepareSchedule)
- writeSchedule refuses a draft whose id or version changed since prepareSchedule (stale/no_draft) and replaces the page's earlier schedule: packages/content/src/schedule.ts
- The job publishes only a draft still at the scheduled version, in publish mode, with every picture a ready public image; anything else is dropped and recorded as page.schedule.drop: packages/content/src/schedule.ts (publishOne)
- The job claims a due schedule by deleting it, so two runs never publish the same one, and a failure rolls the claim back: packages/content/src/schedule.ts (publishDueSchedules)
- Discarding the draft removes its schedule (on delete cascade): packages/db/migrations/0041_page_schedule_season_clone.sql
- asset_in_public_use counts the pictures of a still-valid scheduled draft, so another page's publication does not withdraw them: 0041 (page_scheduled_asset)
- page_schedule rows are written only under content.manage and only in the name of ctx_person(); worker_rw reads and deletes only under the page-schedule context: 0041 policies
- season_clone is written only under seasons.manage for the organisation, only by ctx_person(), and only for a draft season: 0041 (season_clone_write)
- Team shells can be inserted under seasons.manage only into a draft season recorded in season_clone, and never with an album: 0041 (team_clone_shell)
- moveDay moves a date by whole years and turns 29 February of a non-leap year into the 28th; moveYears moves four-digit years in names and addresses: packages/season/src/clone.ts
- The clone refuses years outside 0..10 (invalid/years) and an unknown source (not_found), and copies forms as version 1 drafts (published version preferred over the draft): packages/season/src/clone.ts
- A clone copies no people, applications, team members, money, messages, events or checklists: packages/season/src/clone.ts (COPY)
- The clone form refuses a blank English name, a malformed address and years that are not 0..10 before calling the store: apps/app/src/components/season-editor/clone.ts (cloneInputOf)
- The clone route and its tab are guarded by seasons.manage for the organisation (a season-only Coordinator gets 403 and sees no tab): apps/app/src/routes.ts

Not built in this part, as its builder listed it:

- The two teaser blocks P1-04 left to this slice (resources_teaser, events_teaser) are not built. Each needs the public readers of resources and events passed into three block renderers (home, content pages, preview). The slice doc says they are owed.
- Dragging blocks or inline editing with script is not built: the editor keeps its move buttons, with no script (P-97)
- Hidden expense categories (SEA-06) are not copied: no table for them exists yet
- Testimonials and gallery blocks are left to P2-09 / P1-S1
- A taken season address on the clone is refused with the generic 'Check this field.', not a message of its own

### P2-11 — delegation and the role editor

- Only Coordinator, Treasurer and Regional Coordinator delegate, only from a standing assignment of their own that is not itself a delegation, and only with a second factor: maySource/checkDelegate, packages/core/src/access/delegation.ts (DB side: delegation_fits in 0042)
- A delegation is in the source's scope and role; its permission must be one the role holds; its start is not in the past; its end is after the start and not after the source's end; no end means the source's end: checkDelegate, delegation.ts
- Nobody delegates to themselves; a delegate who already holds the role or that permission there (as far as the delegator can see) is refused: checkDelegate + policy role_assignment_delegate, 0042
- Only the delegator revokes a delegation as delegator (not-found/revoked/ended): checkRevokeDelegation, delegation.ts; policy role_assignment_delegator_revoke, 0042
- Revoking a source revokes its delegations; shortening a source caps their ends and revokes those that start after the new end; each writes audit entries: trigger role_assignment_follow_source, 0042
- The guard allows the follow-up change on a delegate's own row only when it shortens to the source's end or revokes with the source: role_assignment_guard, 0042
- Ordinary grants must start now and carry no permission: policy role_assignment_grant, 0042
- A one-permission delegation gives only that permission: actorFrom, packages/core/src/access/authorize.ts; SQL: contact_inbox_people, contact_addressed_to_actor, contact_message_readers, application_opens_sensitive, c3_access_reason_give, event_portal_reader (0042)
- event_role_holder counts only whole-role assignments: 0042
- The System Admin's permission set cannot change (invariant 3): checkPermissionsEdit 'fixed', definitions.ts; role_define_grant/role_define_take, 0042
- Role editor writes only in a plain roles.define context: mayDefine, definitions.ts; role_define_* raise 42501, 0042
- A permission added to a built-in role must be held by every granter role in GRANT_TABLE (beyond-granter): checkPermissionsEdit, definitions.ts
- C3 permissions are added with the 'reason' condition, others plain with reach scope: grantOfAdded, definitions.ts
- An added role's key comes from its name; empty name, over 100 characters, a control character, a taken key, or a scope set that is empty, repeated or outside org/season/region is refused: keyOfName/checkNewRole, definitions.ts; role_define_add, 0042
- An added role is granted only by someone holding roles.assign plainly and every permission of the role in that scope, under no extra condition; a missing second factor is reported as second-factor: mayGrantAdded, packages/core/src/access/grants.ts
- The stale-grants list shows standing or waiting assignments of an added role whose granter could not grant it now; built-in roles and delegations are never listed: staleGrants, definitions.ts; readStaleGrants, packages/db/src/role-definitions.ts
- grantRole decides staff/active from the role table and ignores one-permission rows when checking already-held: packages/db/src/roles.ts
- A granter cannot change a delegation's end (RoleError 'end'): changeAssignmentEnd, packages/db/src/roles.ts
- The delegation page refuses a POST without a recent sign-in (NotRecent, 403): actOnDelegation, apps/app/src/components/delegations/delegations.ts
- The 'what' field accepts only an offered source id, or source:permission with a permission of that source; a first day that has already begun starts now: readDelegate, delegations.ts
- Per-season digest switches are offered only for non-archived seasons where the person plainly holds applications.read, and only while the digest kind is on; a POST for another season is UnknownAction (400): digestSeasons/choiceOf/switchNotice, apps/app/src/components/notifications/notices.ts
- readersOf leaves out a person whose digest is switched off for that season: reachable, packages/email/src/notices/recipients.ts
- notification_season_pref policies: own rows only for app_rw; worker_rw reads only under the digest context: 0042

Not built in this part, as its builder listed it:

- The delegate and delegator are not emailed when a delegation waits for a second factor or becomes active: role.waiting is queued under roles.assign, which a Treasurer does not hold.
- A delegator's already-held check only sees the delegate's assignments through the delegator's own delegations; under their own context they cannot read anyone else's grants.
- Conditions and reach cannot be edited in the role editor. Added permissions reach the role's scope with no condition, except C3 permissions, which get 'reason'.
- Added roles have one name text in every language; they cannot be renamed or removed.

### P2-12 — notifications and web push

- A muted kind writes no notification: notification_add in packages/db/migrations/0043_notifications_push.sql
- An announcement notifies everyone in the season except its author, and only when the writer's context is made for announcements.write: announcement_notify, 0043
- An application status change notifies its person only for in_review/accepted/waitlisted/declined and never for their own change: application_status_notify, 0043. The list and the counts leave out in_review, and an answer that can still be taken back: packages/email/src/notify/store.ts
- A team member is notified once, as they are told, and the notice holds no team: team_openings_tell, 0089
- app_rw cannot insert a notification and can change only read_at, never back to null: grants and policy notification_self_read, 0043
- A person reads and opens only their own notifications; another's id gives not_found (404): openNotification in packages/email/src/notify/store.ts, apps/app/src/pages/notifications/[notification].ts
- push_subscribe replaces a row with the same endpoint held by anyone, and refuses a context with a purpose or without a person: 0043
- A device endpoint must be https on a Google/Mozilla/Apple/Microsoft push host with no port or credentials: pushServiceOf in packages/email/src/notify/webpush.ts (checked on save in devices.ts and on send)
- encryptPayload matches the RFC 8291 §5 vector, and messages longer than one record are refused: packages/email/src/notify/webpush.ts
- The VAPID token is ES256 over {aud: endpoint origin, exp ≤ 24 h, sub}: vapidToken in webpush.ts
- 404/410 → gone and the device is removed; 2xx → sent and failures reset; other answers → failed, and the device is removed at 5 failures: sendPush in webpush.ts, recordPushes in delivery.ts
- Claiming marks every due notification pushed, does not send ones older than 24 h, and a second claim returns nothing: claimPushes in delivery.ts
- The payload names no content, only a sentence per kind and /notifications/<id>: pushMessage in delivery.ts
- Push settings: all three keys or none; a partial set or a mismatched pair is a SettingsError naming the variables: readPushSettings in packages/email/src/notify/settings.ts
- The service worker follows only addresses under /notifications/: the push handler in apps/app/src/portal/worker.ts
- The settings accept mute only for WRITTEN_KINDS with muted=true|false; any other post is 400: settingsAction in apps/app/src/components/notifications/actions.ts
- The bell draws no number and does not fail the page when the count cannot be read: bellCount in apps/app/src/components/notifications/load.ts

Not built in this part, as its builder listed it:

- No live count over server-sent events (02 §8): the count is read again on each page load (choice 11)
- No panel page for staff: nothing in this slice is done to other people's notifications, and the bell links staff to the portal list
- Web push on a real installed iPhone, and on real push services, was not tried: Playwright WebKit has no PushManager. 08-phases names a staging check before P2-12 is done
- No screenshot of the 'push is off' state (no keys)

### P2-13 — statistics, audit, system panels, report emails

- The owner reads every row of email_outbox and email_suppression only where system_reach() holds, and the guardian's and an application's messages otherwise — 0044_reports.sql (email_outbox_figures, email_suppression_figures), 0030, 0031
- application_mail_states answers only messages of the kinds application.* — 0044_reports.sql
- application_figures, season_figures and season_curve count only sent applications, and only where application_in_reach('statistics.people') or ctx_system()='digest' (a region coordinator sees their region alone): packages/db/migrations/0044_reports.sql
- visit_figures and donate_figures return rows only with ctx_has('statistics.visits') or the digest context; stat_counter stays unreadable by app_rw and worker_rw: 0044_reports.sql
- storage_people answers only under system.manage, never under digest; the other system figures answer system.manage or digest: 0044_reports.sql
- history_trail, access_trail and audit_actors return nothing without ctx_has('audit.read'); what a thing is recorded by matches the start of the action or the whole subject: 0105_history.sql, 0044_reports.sql
- report_pref: a person reads and writes only their own row; the worker reads every row only under digest; statistics cannot be 'daily' (check constraint): 0044_reports.sql
- age_band bands (under 16, 16–17, 18–24, 25–34, 35–49, 50 and over, unknown) on the season's first day: 0044_reports.sql
- seasonParameter / periodParameter / auditFilterOf / accessFilterOf refuse malformed values with ReportError('invalid', [field]), and periods come only from SITE_PERIODS / AUDIT_PERIODS: packages/db/src/reports/statistics.ts, audit.ts
- readAuditTrail and readAccessTrail record a data_access_event read (subject audit_event or data_access_event, filter without the cursor, the number of rows shown); readStoragePeople records storage_by_person: packages/db/src/reports/audit.ts, system.ts
- filledWeeks fills empty weeks with 0 and keeps the last 104; the season curve is cumulative, capped at 52 weeks, drawn for the 6 latest seasons: packages/db/src/reports/statistics.ts
- takesReport: health = system.manage plain for the org; statistics = statistics.people plain for the org or a season (a region alone does not count); seesVisits = statistics.visits plain: packages/db/src/reports/prefs.ts
- setReportPref accepts only the report's cadences (health: daily/weekly/off; statistics: weekly/off) and records report_pref.set with field cadence: packages/db/src/reports/prefs.ts
- performReportAction refuses an action other than 'cadence' (UnknownAction) and a report the actor does not take (not_taken): apps/app/src/components/reports/actions.ts
- reportRecipients returns no one outside the digest context, and drops people with cadence off or no verified address: packages/email/src/reports/recipients.ts
- The health job sends to daily readers every slot and to weekly readers only when the slot falls on a Monday in UTC; the statistics job sends only on Mondays: apps/worker/src/reports/health.ts, weekly.ts, slot.ts
- weeklyLines lists only the seasons the reader reaches, and visits/donate only for seesVisits; with no line, no message is sent: packages/email/src/reports/weekly.ts
- The probe marks a certificate ok only when trusted and at least 14 days remain; it deletes non-backup probes older than 40 days: apps/worker/src/reports/probe.ts

Not built in this part, as its builder listed it:

- The job that copies visit totals from the analytics service (Umami) into visit_day is not built; it needs the service's API address and key in the worker settings. Until then production shows 'No visit figures yet' and the seed's rows are the only visits
- Sign-in anomalies: the platform does not read the identity provider's log; the health email says so in one line
- The season comparison draws a single line in the seed because only one season has applications; adding a past season's applications would mean touching other builders' seed modules
- Money statistics (statistics.money, the Treasurer) have no screen; left for P3 as choice 9
- Storage by person is empty in the seed because the seed has no media_asset rows

### P3-05 — tasks

- A tasks.manage context reads and writes only the tasks of teams in its season reach or named teams (task_in_reach) — packages/db/migrations/0045_tasks.sql
- A member reads every task of a team open to them in their own context, and nothing of a closed one (task_member) — 0089_team_opening.sql
- An assignee may change only the state of their task; any other column needs tasks.manage (task_guard) — 0045_tasks.sql
- An assignee must be a member of the task's team, which is said to those alone who may read who is in it, and nothing of an archived season changes (task_assignee_guard, task_guard, task_check_item_guard) — 0045_tasks.sql, 0090
- An assignee ticks or unticks items of their own task only (task_check_item_guard) — 0045_tasks.sql
- task_assigned goes to the assigned person unless they assigned themselves, and only once their team is open to them (task_assignee_notify) — 0089_team_opening.sql
- A member who leaves or moves team loses the assignments of the old team (team_member_task_leave) — 0045_tasks.sql
- task_due_notices tells each assignee once per due date, from the day before; done tasks, archived seasons and a team not open to the assignee tell nobody; a changed due date tells again — 0045_tasks.sql, 0090
- A change carrying a stale version (expected) is refused — packages/season/src/tasks/tasks.ts
- Title, description, due date, state and label inputs are parsed with named refusals — packages/season/src/tasks/input.ts
- Overdue = due before today (UTC) and not done; due today = today and not done — packages/season/src/tasks/tasks.ts (card columns) and apps/app/src/components/tasks/words.ts dueOf
- A portal session post accepts only task.state and task.item — apps/app/src/components/tasks/actions.ts performOwnTaskAction
- An attachment is one image or PDF within the media store's limits, and replacing or removing it discards the old file once nothing names it — apps/app/src/components/tasks/attachment.ts
- A task's file is served only to someone who can read the task — apps/app/src/pages/portal/team/tasks/[task]/attachment.ts and the admin counterpart
- A post on a panel task page acts on that page's task only, and a task of another season is not_found — apps/app/src/pages/admin/seasons/[season]/tasks/[task]/index.astro, apps/app/src/components/tasks/load.ts loadManagedTask
- TaskError codes map to their HTTP status and words — apps/app/src/components/tasks/refusal.ts
- task-due is registered every 900 s and needs no settings — apps/worker/src/queue/kinds.ts, apps/worker/src/notices/task-due.ts

Not built or not tried in this part, as its builder listed it:

- Updates made offline (TSK-03, second sentence) are P3-06's.
- The leader's pages work only when the Team Leader role is active. In the e2e stand-in, Nadia has no second factor, so a future browser spec of the leader's pages must enrol her (secondFactor plus factor entries) and visit /account/second-factor first. Sam (Coordinator) also has no second factor, so the panel shots were taken as Ana.

### P1-S3 and P1-S4 — the newsletter box, saved views

- Every sending of /newsletter that passes the guards gets the same thanks view whatever the address, and stores a request only through submit_newsletter_request; apps/web/src/forms/newsletter.ts
- Guard order of the box (body, token of kind newsletter, honeypot, fill time, field, limit, bot check, insert) and its own bucket (5, refilled 5 an hour per address); apps/web/src/forms/newsletter.ts and apps/web/src/forms/limit.ts
- submit_newsletter_request answers 'duplicate' for a submission id seen before and reads nothing back; packages/db/migrations/0046_newsletter_box_saved_views.sql
- At most three confirmations to one address per UTC day (counted over every row of the address, including those that left), none while a link younger than 10 minutes is live, and a request over gap or cap is dropped; packages/email/src/campaigns/confirm.ts (planConfirmation, confirmRequests)
- Two runs of newsletter-confirm never take one request (for update skip locked), and worker_rw can lock newsletter_request rows but never change them (newsletter_request_lock with check false); 0046 and packages/email/src/campaigns/confirm.ts
- confirm_newsletter: confirmed once within expiry, expired after, unknown for used, replaced, left or never made; it refuses any context other than newsletter-confirm; 0046
- GET /newsletter/confirm changes nothing; POST takes the token from the body, has a bucket of 20 an hour per address, and returns 400/404/410/429/503 by state; apps/app/src/components/newsletter/confirm.ts
- The footer box is drawn on every page but /newsletter and only when form settings exist; apps/web/src/components/SiteFooter.astro
- saved_view rows are read only in a context made for applications.read (own plus shared) and written only by their owner; 0046 policies saved_view_*
- viewName normalises names and allows 1 to 80 code points; a name already taken (compared without case) gives 'taken'; at most 50 views per person per screen gives 'limit'; a saved address over 2,000 characters gives 'query'; changing or removing a view not one's own gives 'not_found'; packages/apply/src/staff/views.ts
- A post to the views page names its action (save, change or remove); refusal statuses are 404 for not_found, 409 for taken or limit, 422 for the rest; apps/app/src/components/saved-views/actions.ts
- After any post the views page returns to the view it was opened with, with ?done=; apps/app/src/pages/admin/applications/views.astro
- A saved view is read back through viewOf, so parameters a later version no longer knows are left out, and a shared view opens under the reader's own reach; packages/apply/src/staff/views.ts listViews

Not built or not tried in this part, as its builder listed it:

- The confirm page's 'expired' and 'limit' views and the job's daily cap and 10-minute gap were not driven in the browser; only send, confirm and incomplete were.

### P2-14 — the chat in the portal

- A ticket redeems once, only within 60 s, and unknown, used and expired tickets get the same answer — packages/season/src/chat/store.ts (redeemTicket) + 0047 policy chat_ticket_redeem
- Only the ticket's SHA-256 is stored; the ticket is 43 base64url chars and travels in the fragment — packages/season/src/chat/store.ts (issueTicket) + apps/app/src/components/chat/load.ts (frameAddress)
- The hook answers 503 without settings, 401 without the exact bearer, 400 for a bad body, 404 for unknown — apps/app/src/components/chat/actions.ts (redeemFromHook)
- The bearer check compares SHA-256 digests in constant time — packages/season/src/chat/settings.ts (carriesCredential)
- The worker reads chat settings: none set means off; one set or malformed gives SettingsError naming each — packages/season/src/chat/settings.ts (readChatSettings)
- Under 18 means the birth date today, else the application's mark — 0047 chat_minor
- A minor whose last guardian_chat answer is not yes is gated and a member of no conversation — packages/season/src/chat/roster.ts (gateOf, buildRoster) + 0047 chat_guardian_consent
- A group opens with at least 3 members of whom at least 2 are adults — packages/season/src/chat/roster.ts (opensGroup)
- Team leader and assistant leader are 'leader' in the team; Directors and Coordinators lead the leaders' conversation, team leaders are members, assistant leaders and System Admins are not in it — roster.ts (teamPartOf, leadersPartOf)
- A season's chat people are its accepted applicants, its team members and its active Coordinators, Directors and System Admins — 0047 chat_season_people, chat_staff_role
- A season is served when its teams, or one of them, are open and it is within 12 months of its end; writableUntil is ends_on + 12 months — 0047 chat_serves, chat_seasons
- The same roster state gives the same digest; a roster is resent when its digest changed or after 24 h — roster.ts (rosterDigest) + store.ts (needsSending)
- A failed roster try keeps the digest and sent_at it had before and records the failure — store.ts (recordSync)
- Unread totals: any entry out of form rejects the whole answer, duplicates are refused, 0 is dropped, values are capped at 1,000,000 — packages/season/src/chat/wire.ts (fetchUnread)
- replaceUnread deletes people the answer does not name; the job keeps only people from this round's rosters — store.ts (replaceUnread) + apps/worker/src/chat/provision.ts
- A reset's effectiveAt must parse and not be before requestedAt — wire.ts (sendReset)
- requestReset refuses invalid ids, people outside every served roster (outside_chat) and a second waiting request (waiting), and writes audit 'chat.reset_request' — store.ts (requestReset) + 0047 index chat_reset_request_waiting and policy chat_reset_request_ask
- A reset request is given up after 10 failed tries and stops blocking a new one — 0047 chat_reset_request_waiting predicate + store.ts (resetStateOf, recordReset)
- Without chat.reset_access the definer reads return nothing and an insert is refused (42501) — 0047 chat_roster_states, chat_people, chat_resets, chat_reset_request_ask
- A search shorter than 2 or longer than 100 characters reads nothing; a search records a data_access_event — store.ts (searchPeople) + 0047 chat_people
- The badge is drawn only when the chat is set up and the Chat tab is drawn for the person — apps/app/src/layouts/Portal.astro
- /chat answers 'not available yet' without the settings and draws no frame — apps/app/src/pages/chat.astro + components/chat/load.ts (loadChatPage)
- Routes: /chat requires chat.use anywhere, /admin/chat requires chat.reset_access for the organisation, /hooks/chat/ticket uses the webhook guard — apps/app/src/routes.ts

Not built in this part, as its builder listed it:

- CHT-12's email to the person, the cancel link and the 24-hour delay are left to the chat service (choice 8); the platform records, audits and sends the request and shows the service's effectiveAt
- The seed has no minor in a team, so the panel's 'waiting for a guardian's consent' and 'under 18' counts show 0; the gate screen was produced by editing a birth date by hand in the live-check database
- The leaders' conversation is sent with name null for the service to name in each language
- The fake-chat stand-in is not wired into playwright.config.ts (see forLead)
- The badge is read from the database on each page load; there is no live push of new counts (server-sent events are not built)

### P3-01 — budgets and expenses

- Allocations whose sum passes the budget are refused without a reason (allocation_over), and the reason is cleared when within: 0048_finance.sql allocation_guard
- A budget total below the allocations needs a reason (budget_under); its currency changes only with no allocations or lines (budget_currency): 0048_finance.sql budget_guard
- An allocation takes the budget's currency, whatever the statement says: 0048_finance.sql allocation_guard
- An advance goes only to a team member whose function is 'leader', and never to the person recording it: 0048_finance.sql cash_advance_guard
- Only the leader confirms an advance, in their own context, once; a voided or confirmed advance never changes again: 0048_finance.sql cash_advance_guard + policy cash_advance_confirm
- A leader's money.view context reads only their team's expenses, advances and allocation, never the budget or the pot: 0048_finance.sql policies (money_in_reach)
- An expense is entered only for a team or season in reach of expenses.enter; the author, the draft state and entered_by_treasurer come from the database: 0048_finance.sql expense_enter + expense_guard
- Only the author revises (draft, submitted, queried); a revision number must be the last plus 1 (expense_stale): 0048_finance.sql expense_revision_guard
- A negative amount only on a correcting entry; a correction has the original's currency, team and season, and corrects only an accepted original that is not itself a correction: 0048_finance.sql expense_guard / expense_revision_guard
- A hidden or archived category is refused for a new choice but kept on revision: 0048_finance.sql expense_revision_guard
- State moves: submitted from draft and answered from queried by the author only; accepted, queried or rejected only from submitted and never by the author; a note is needed for queried, answered and rejected: 0048_finance.sql expense_event_guard + expense_event_note
- Review reach: a plain way, or the entered_by_treasurer way only for expenses a Treasurer entered: 0048_finance.sql expense_review_reach
- Revisions and events refuse update, delete and truncate (retention may delete): 0048_finance.sql expense_record_guard
- An archived season's money refuses every write: 0048_finance.sql money_season_open
- Category catalogue writes need budgets.set held for the organisation; hiding needs budgets.set reaching the season: 0048_finance.sql expense_category_guard, expense_category_hidden_guard
- money_names gives only the people the reader's rows name, plus the leaders of the teams in reach that are out: 0048_finance.sql, 0090 money_names
- readMinor: signed, positive, 2 decimals, max 1e11, commas accepted; readText counts code points and refuses control characters: packages/season/src/finance/money.ts
- readExpenseValues: a note is needed when there is no document, and every field at fault is named: packages/season/src/finance/expenses.ts
- expenseChoices: revise, submit and answer are the author's; correct only for an accepted original: packages/season/src/finance/expenses.ts
- financeRefusalOf maps each named constraint to its code and field: packages/season/src/finance/errors.ts
- spentBy, leftOf and readFigures give totals per currency; the allocation is compared only in its own currency: packages/season/src/finance/summary.ts
- performAdvanceAction reads the recipient as '<team>:<leader>'; performNewExpense takes the portal's team from the address, never from the form: apps/app/src/components/finance/actions.ts
- Portal team pages: an expense of another team is not_found, even on POST: apps/app/src/components/finance/load.ts loadTeamExpense, pages/portal/money/[team]/[expense].astro
- teamTarget turns a non-id into no target (404): apps/app/src/routes.ts

Not built in this part, as its builder listed it:

- No review screen: FIN-09 review is in the rules (reviewExpense) and the database, but the queue and the review buttons are P3-04's, as the task said
- The entered_by_treasurer paths were checked only in SQL
- Season clone (packages/season/src/clone.ts) does not copy a season's hidden categories, which 01-product says a clone carries. I left it alone (not my file)
- docs/panel.md still lists the side bar groups without 'money' (not my file)

### P3-07 — surveys

- survey_guard: words, audience, notes and form_definition change only while draft; states only draft→open→closed; only a draft is deleted; nothing of an archived season changes — 0049_surveys.sql
- survey_guard: form_definition_id must be a published 'survey' definition of the same season — 0049_surveys.sql
- survey_assignment_guard: assignments are inserted only while the survey is open; survey/person/team never change except team going null — 0049_surveys.sql
- survey_response_guard: response is the person's own assignment, survey open and closing day not passed in the season's time zone, version equals the survey's, notes only for mission days of a daily-notes survey, sent never changes, never deleted — 0049_surveys.sql
- survey_response_read: staff read only sent responses, only in seasons reached for surveys.manage — 0049_surveys.sql
- survey_assigned / survey_assignment_own / survey_response_own: a person reads non-draft surveys sent to them and writes their own response only in a context with no purpose — 0049_surveys.sql
- survey_audience: everyone in the season (accepted, a team that is out, live or waiting role, not applicant) narrowed by every list named and picked people added; only the picked people when nothing else is named; nothing outside reach — 0049_surveys.sql, 0090
- openSurvey refuses a past/missing closing day, no published survey questions, a C3 or file question, an empty audience; fixes version, people and team; queues invitations only to verified addresses — packages/season/src/surveys/surveys.ts
- remindSurvey: only an open, not-ended survey, at most once in 20 h, only to people without a sent response — packages/season/src/surveys/surveys.ts
- createSurvey with starter 'leader' fills the season's survey draft only when the season has no survey version — packages/season/src/surveys/surveys.ts
- readSurveyInput: English title required, lengths 120/1000, audience ids and words checked, closing day a calendar date — packages/season/src/surveys/surveys.ts
- saveOwnResponse: draft validated as draft and send as submit; stale version, closed survey and sent response refused — packages/season/src/surveys/own.ts
- readNotes: one note per mission day, at most 2000 characters, empty is none — packages/season/src/surveys/own.ts
- questionResult: rating average and one tally per scale value; choice and yes/no counts; text answers with their assignment — packages/season/src/surveys/results.ts
- surveyResults narrows only to a team present among the respondents ('none' for no team), and never to one of the reader's own — packages/season/src/surveys/results.ts
- every read of respondents/answers is a data_access_event; the sheet is recorded as an export — packages/season/src/surveys/results.ts
- the export route asks a recent sign-in and surveys.manage held anywhere — apps/app/src/routes.ts
- performPost with a kind: a draft of another kind or season is not-found — apps/app/src/components/form-builder/actions.ts
- questionsRequest resolves the season inside each transaction; a survey not reached is 404 — apps/app/src/components/form-builder/request.ts
- surveyRefusalOf maps each named guard of 0049 to its code, 23505 to stale, 23503/42501 to not_found — packages/season/src/surveys/errors.ts
- leaderEvaluation passes definitionSchema with fixed keys qleader0001..0018 — packages/forms/src/starters.ts
- survey.invitation and survey.reminder: holes, words in 3 languages, under the budget — packages/email/src/templates/catalogue.ts

Not built in this part, as its builder listed it:

- No automatic reminder job in apps/worker: reminders are pressed by staff (choice 5); the 'reminders' system context could call remindSurvey's rule later
- No in-app notification kind for a survey (P2-12's kind lists not widened; choice 10)
- The survey builder has no read-only version page or language preview (choice 11); the survey page lists the asked questions instead
- No card on the portal's /home for an open survey (home.astro is another slice's page); the survey is in the side bar, More and the email

### P4-01 — thanks, archive, alumni

- Archiving gives Alumni to every person with an accepted application, once (no duplicate if a live one stands) — 0050_thanks_alumni.sql season_alumni_roles
- Archiving ends the season's Applicant and Missionary roles (ends_at = now) but never the archiver's own, and does not touch team roles or coordinator roles — 0050 season_alumni_roles
- A season archived straight from draft (no accepted applications) writes no role — 0050 season_alumni_roles
- season_thanks is invisible to participants while the season is not in thanks/archived, and to anyone not in the season (season_member) — 0050 policy season_thanks_member
- season_thanks is read/written only by a context made for seasons.manage reaching the season — 0050 policy season_thanks_manage
- No insert/update/delete of season_thanks once its season is archived, under any context (season_thanks_archived 23514); the seed (no context) may — 0050 season_thanks_guard
- season_thanks_figures gives a row only to a seasons.manage context reaching the season, and counts only — 0050 season_thanks_figures
- saveThanks: expected null inserts, a conflicting insert is stale; expected n updates only at version n and bumps it; archived season refused before writing — packages/season/src/thanks/thanks.ts
- readThanksInput: English title and text required, title at most 120 characters, 1 to 8 paragraphs of at most 1,000; faults named as title.xx/body.xx — packages/season/src/thanks/thanks.ts (via readAnnouncement)
- removeThanks: only at the expected version, else stale; archived refused — packages/season/src/thanks/thanks.ts
- readPastSeasons/readPastSeason: only thanks/archived seasons where the person has an accepted application or a live Alumni role; null for anyone else; records an application read — packages/season/src/thanks/past.ts
- closedIn: thanks closes applying and travel; archived closes applying, travel, checklists, teams, announcements — packages/season/src/thanks/past.ts
- thanksRefusalOf maps 23514 season_thanks_archived to archived, other 23514 to invalid, 23503 and 42501 to not_found, and 22xxx to invalid — packages/season/src/thanks/errors.ts
- performThanksAction: save/remove, remove without a version is stale, unknown action is 400 — apps/app/src/components/thanks/actions.ts
- Route guards: /portal/seasons portal.read anywhere; /portal/seasons/[season] portal.read for the season (not-an-id answers 404); /admin/seasons/[season]/thanks seasons.manage for the season on GET and POST — apps/app/src/routes.ts
- Home shows the thank-you only for a season in thanks the person took part in; the past seasons are under More, and Home lists the archived ones only for a person with no current season — apps/app/src/pages/home.astro with packages/season/src/thanks/past.ts

Not built in this part, as its builder listed it:

- Imported participations (APL-21) give no Alumni role: an imported person who later claims an account does not see the past season (choice 2 in the slice)
- Team Leader and Assistant Leader roles of an archived season are left as they are (choice 4); the finance slice decides what they still open
- On /home in thanks state, the status card ('Ai un loc', 'Open your application') and the countdown are still drawn under the thank-you card; they come from the dashboard package and I left them unchanged
- No notification is sent when Alumni access is granted (the notification kinds are another slice's closed list)
- The past-season page does not link the season's calendar events: the dates of Get ready have no season filter
- The link to the Chat tab points at /chat from P2-14, which another builder is still writing in this tree

### P3-02 — receipt capture

- Only a recognised mev.sfs.md link fills fields; anything else fills nothing, and the day must exist (DD.MM.YYYY, YYYY-MM-DD, eight digits) - packages/season/src/finance/receipt-code.ts parseReceiptCode
- captureFill order: the code fills first, then the remembered merchant, then the reader; reader fields under 0.8 confidence are marked unsure - packages/season/src/finance/receipts.ts captureFill
- A reader's proposal is kept only when its fields have the right kind and a confidence from 0 to 1 - packages/season/src/finance/reader.ts readProposal
- RECEIPT_READER is 'none' when unset, or 'cloudflare'; any other value is a SettingsError - packages/season/src/finance/reader.ts readerName; with a service on, the worker needs its account and token - reader-service.ts readReaderService; tests: reader-service.test.ts
- A photograph is sent to the service once, by the worker, as a JPEG without metadata; past the day's most, joined or older than ten minutes it is not - 0083_receipt_reading.sql, apps/worker/src/finance/reading.ts; tests: reading.integration.test.ts, jpeg-copy.test.ts
- An expense entered while the service is asked keeps the person's values and waits for nothing - receipt_reading_end; test: reading.integration.test.ts
- A capture needs a photo or a code (invalid on 'photo'); the code text is one line of at most 2000 characters - packages/season/src/finance/receipts.ts recordCapture/readCodeText
- An unjoined receipt_file or receipt_extraction is readable only by its maker; a joined one by whoever reads its expense - 0051_receipts.sql receipt_visible
- Joining only to the author's own expense in draft, submitted or queried, of the same season and team; nothing else of either row changes - 0051_receipts.sql receipt_join_check, receipt_file_guard, receipt_extraction_guard
- A receipt_file asset must be an image or PDF the context's person uploaded - 0051_receipts.sql receipt_file_guard (receipt_file_asset)
- An expense has at most six photographs (full) - 0051_receipts.sql receipt_file_count
- A capture's photo must be of its place and its capturer, and must join the same expense before the capture does - 0051_receipts.sql receipt_extraction_guard
- Joining a capture with a register and a merchant on revision 1 upserts register_merchant - 0051_receipts.sql receipt_extraction_after
- A capture on the new-expense post joins that expense, never with a correcting entry - apps/app/src/components/finance/actions.ts performNewExpense
- The portal reads only captures and photos of the team in the address - apps/app/src/components/finance/load.ts loadTeamNewExpense, receipts.ts serveReceipt
- An image is served only as its WebP copy (404 until made); a PDF is served as itself - apps/app/src/components/finance/receipts.ts serveReceipt
- Upload order: cap 413, media type 415, per-person limit 429, then storing; a stored file whose row is refused is deleted - apps/app/src/components/finance/receipts.ts receiveCapture/receiveReceiptPhoto
- ?error=receipt.<code> maps to its own words or to a finance refusal; unknown codes show nothing - apps/app/src/components/finance/words.ts receiptErrorText

Not built or not tried in this part, as its builder listed it:

- No library decodes the code on the phone: the repository has none and none was added. Decoding uses the browser's BarcodeDetector where it exists (Chrome on Android and desktop); on Safari and Firefox, or without script, the person pastes or types the link the code carries, or types the expense by hand
- The reading service (P-294) is built and off: it has been asked on a stand-in only, never on a real receipt (I-04)
- No removal of a photograph and no retention of captures that were never joined to an expense; the private file of an abandoned capture stays until a retention job exists
- No live camera preview (getUserMedia): the file field lets the phone take a photo itself
- The seed has no photographs: the media store of a seeded database is empty, so receipt_file has no seed rows

### P3-03 — exchange rates

- Rates are written only under expenses.review held plainly; a Director or Coordinator holding it under entered_by_treasurer is refused (42501 → not_found), also by the database alone, since a context made for the permission counts only where it reaches a place: 0052_exchange_rates.sql fx_rate_guard, 0103_rate_writer.sql fx_rate_writer
- Source 'bnm' only under system context fx-rates (note and replaces cleared); a person's row becomes 'entered' and needs a note: 0052 fx_rate_guard, fx_rate_note
- A correction must replace the current rate of the same day and currency (else stale); a second first rate of a day is 'taken' with field day: 0052 fx_rate_replaces, fx_rate_first; errors.ts GUARDS/TAKEN
- A rate day after tomorrow is refused as invalid on 'day': 0052 fx_rate_date
- fx_rate rows are never updated, deleted or truncated: 0052 fx_rate_guard (+ truncate trigger)
- fx_rate_at takes the latest day on or before the asked day, and the last correction: 0052 fx_rate_at
- fx_convert goes through MDL, rounds half away from zero, keeps the rate to 10 decimals, gives 'none' with null amount when a leg has no rate, and is provisional when no rate on or after the day exists: 0052 fx_convert
- Each revision gets an expense_rate row when inserted by anyone, the seed included; base currency is the budget's, else USD: 0052 expense_revision_rate, expense_rate_write, money_base_currency
- Only draft/submitted/queried expenses are re-rated, on a new rate (spent on that day or later, original or base currency) or on a change of the budget currency; accepted or rejected ones are refused (expense_rate_fixed): 0052 expense_rate_refresh, fx_rate_after, budget_rate_after, expense_rate_guard
- expense_rate is readable only where its expense is visible: 0052 expense_rate_read
- readRateValue refuses zero, more than 6 decimals and 100000 or above; readRateInput needs a note and a valid uuid in replaces: packages/season/src/finance/rates.ts
- daysWithoutRate lists the last 7 days lacking any of EUR/USD/RON, oldest first: rates.ts
- storeBankRates never replaces a rate already stored for that day and currency, and audits each stored row: rates.ts
- conversionAskOf ignores an unknown currency and a day after tomorrow: rates.ts
- parseDailyRates reads comma decimals, divides by Nominal, keeps only EUR/USD/RON and the first of a duplicate, and the stated date: packages/season/src/finance/source.ts
- readRateSourceSettings needs {date} and https (or http on loopback, no user info); unset means the job is off: source.ts
- fetchDailyRates gives RateSourceError status/network/size: source.ts
- fx-rates job stores under the stated day when it is today or earlier, else the asked day; a failed day is retried at the next slot; it writes one log line only when days were asked: apps/worker/src/finance/rates.ts
- spentIn/leftOf count base amounts in the budget currency; unratedOf counts non-rejected expenses without a rate: packages/season/src/finance/summary.ts
- loadShownAmounts uses the stored base figure unless ?in differs or ?at is asked: apps/app/src/components/finance/rates/load.ts
- entersRates is true only for a context of expenses.review without conditions: rates/load.ts
- rate.correct without replaces is UnknownAction (400): rates/actions.ts
- The seed's rates are rerunnable, and a correction is written only when the rate it replaces is the seed's: packages/db/src/seed/seed.ts
- rateLineText turns a rate below 1 the other way round: apps/app/src/components/finance/rates/words.ts

Not built or not tried in this part, as its builder listed it:

- Portal money pages were not seen in the browser, because the seeded leader Nadia has an inactive Team Leader role. The portal expense page uses the same Conversion component that was seen in the panel
- Offline entry (FIN-14) is not built; 'provisional' here means the rate of the expense's day is not known yet
- The bank's XML form is assumed (ValCurs/Valute with CharCode, Nominal, Value; nothing was looked up). The job was not run against the real address

### P3-04 — review, reconciliation, closing

- A leader of the team, in their own context, confirms; anyone else is refused reconciliation_leader — 0053_money_closing.sql team_reconciliation_guard
- Confirm is refused while an expense of the team is draft/submitted/queried or an advance is neither confirmed nor voided (reconciliation_pending) — 0053 team_ledger_pending
- At confirmation the database writes figures = team_ledger(team), whatever the client sends — 0053 team_reconciliation_guard
- team_ledger balance = confirmed non-voided advances minus accepted expenses paid from the advance or own money, per currency; 'other' excluded; correcting entries counted — 0053 team_ledger
- Review only by expenses.review held plainly or made for the season; a way under entered_by_treasurer cannot review a reconciliation — 0053 reconciliation_review_reach
- Nobody reviews, closes or sends back a reconciliation they confirmed (reconciliation_self) — 0053
- Close only from reviewed, under reconciliation.close; a closed reconciliation never changes (reconciliation_state) — 0053
- Send back needs a note (team_reconciliation_note / invalid on note) and reopens the ledger; the leader then confirms again with the version read — 0053 + packages/season/src/finance/reconciliation.ts
- While confirmed/reviewed/closed, a person's insert of expense, revision or event, insert/update of an advance, insert of a receipt_file of the team is refused ledger_locked; a returned one is not — 0053 money_team_guard
- Season close refused while a team with money is not closed or a pot expense is undecided (money_close_pending); afterwards every live money write of the season is refused money_closed — 0053 season_money_close_guard, money_season_open
- money_income gives sums only to a context reaching money.view for the season; amount set, else the region's cost — 0053 money_income
- incomeOf sums only paid contributions by currency — packages/season/src/finance/reconciliation.ts
- The review queue holds only submitted expenses in the reader's reach, never their own, longest waiting first; a Coordinator sees only treasurer-entered ones — packages/season/src/finance/review.ts listReviewQueue
- decisionOf/expectedOf refuse an unknown decision (invalid) and a missing version (stale) — apps/app/src/components/finance/closing/actions.ts
- performReconciliationAction acts under expenses.review / reconciliation.close per action — closing/actions.ts
- reconciliationChoices draws review/close/return only in the right state and never for the confirmer — apps/app/src/components/finance/closing/load.ts
- expenseFilterOf reads from/to (real days only), currency, author id, document; anything else is no filter; listExpenses applies them — packages/season/src/finance/expenses.ts
- columnsOf falls back to DEFAULT_COLUMNS and keeps LEDGER_COLUMNS order — packages/season/src/finance/report.ts
- photoName is ASCII team/day_merchant_amount-currency_n.ext; namedPhotos makes names unique — report.ts, closing/export.ts
- recordExport writes a data_access_event of kind export with season, format and filter — report.ts
- exportAskOf refuses an unknown format (400); a season out of reach gives 404; the file route needs a recent sign-in — closing/export.ts, pages/admin/money/export/file.ts, routes.ts
- writeWorkbook([sheet]) produces the same bytes as before; refuses no sheets and duplicate names; writeZip refuses non-ASCII, absolute and '..' names — packages/sheet/src/xlsx.ts
- glyphsOf folds a character the embedded font lacks to its bare letter, or to ?, and keeps no-break spaces as spaces; writePdf's xref offsets point at each object — packages/sheet/src/pdf.ts

Not built or not tried in this part, as its builder listed it:

- No PDF library exists in the repo, so the report is written by hand: Romanian ș, ț, ă print without their marks; widths are Helvetica's for ASCII only (Inter is embedded since P4-09)
- The ZIP of photographs was only tried with no photographs (the seed's store is empty); its naming and the missing-file index are in code, not seen with real files
- No reopening of a closed reconciliation or a closed season (final by choice 6)
- The expense's own page (P3-01) links to nothing in the review queue; reviewers reach decisions from the queue
- The export is made inside the request, not as a job; large seasons with many photographs load every photograph into memory (a job of the worker since P4-09)
- Pages the copy did not render: the season-close form in the state where nothing is pending (seen only through the flow's post), and the 'send back' form

### P3-06 — offline writing

- Each key arrives once: a second arrival with the same key changes nothing and returns the remembered outcome — packages/season/src/sync/writes.ts (synced)
- A refusal of the rules is remembered with reason <subject>.<code> after rolling back to the savepoint; any other error is rethrown and nothing is remembered — packages/season/src/sync/writes.ts
- refusalOf maps a DB error and a domain error to FinanceError/TaskError/ChecklistError per kind — packages/season/src/sync/writes.ts
- readSyncFields: no key gives null; a key that is not a UUID gives invalid; another owner gives owner; a device moment outside -90d/+1d is replaced by the arrival time; labels are cut to 200 code points between graphemes — packages/season/src/sync/input.ts
- sync_write insert is allowed only in the context of its kind (expense/expenses.enter, checklist/checklists.use, task/own); read only own rows; update and delete refused outside retention — packages/db/migrations/0054_offline_sync.sql
- made_at <= sent_at + 1 day; reason present exactly when refused; link and reason patterns — 0054_offline_sync.sql
- listSyncWrites lists queued rows of the last 30 days, refused first, at most 100 — packages/season/src/sync/writes.ts
- listKeptTasks returns only tasks assigned to the person in seasons that are not archived, done last, and reads no description, assignee or file — packages/season/src/sync/kept.ts
- syncFieldsOf turns a SyncError into FormRefusal(400); the replay header sets queued — apps/app/src/components/sync/post.ts
- settle sets sync-recorded: refused and throws the domain error; seen returns undefined (page goes to /portal/sync) — apps/app/src/components/sync/post.ts
- ownTaskWrite with only=<id> refuses a post about another task as tasks.not_found — apps/app/src/components/sync/actions.ts
- teamExpenseWrite joins the photo in the same transaction as the expense — apps/app/src/components/sync/actions.ts
- receiveKeptExpense deletes the stored photo on refusal and on seen; 429 is reported as busy; 413/415 as form refusals — apps/app/src/components/sync/expense.ts
- reasonKey maps finance._/tasks._ to the pages' refusal sentences, checklists.not_on_list to sync.refused.notOnList, and unknown reasons to sync.refused.other — apps/app/src/components/sync/words.ts
- Worker: carries only WRITES paths; replays only entries whose owner matches the last list read; lets go of an answer that led on or is marked recorded; holds on 400/403/404/409/413/415/422; at a 401 or a redirect to the sign-in forgets the reading and writing caches and keeps the queued writes for the person who made them; keeps 5xx waiting; sign-out drops the queue and the writing cache; a list that names the person signed in drops the writes of every other person — apps/app/src/portal/worker.ts
- Worker: offline maps /portal/money/<team>/new to /offline, and /portal/tasks and /portal/team/tasks/<id> to /portal/tasks/offline; writes the device's rows into /portal/sync with labels HTML-escaped — apps/app/src/portal/worker.ts
- keptTeams lists only teams of the actor's own team-scope roles with plain expenses.enter, in seasons that are not archived — apps/app/src/components/sync/load.ts

Not built or not tried in this part, as its builder listed it:

- No control-panel screen: offline writing is the portal's (choice 3); staff enter online
- Chat messages offline (part of OFF-03) are not built here: 02 §9 gives the chat frame its own store on its own origin
- Retention of sync_write rows: the guard allows deletes only for the retention context; no job deletes them yet
- No notice on /home that a queued write was refused; refusals show on /portal/sync only (home.astro belongs to another slice)
- The device-side list and the reasons for held writes were exercised only for waiting→sent; the held path (403/404/400 on replay) and Remove were not driven in the browser

### P4-02 — data lifecycle

- An export of one's own data, and an erasure of oneself, are refused (data_export_not_own and erasure_not_own checks, policies, LifecycleError 'own') — 0055_data_lifecycle.sql, packages/db/src/lifecycle/export.ts, erasure.ts
- Only lifecycle_exports() (exports.people held for the organisation) makes or reads staff exports; a person reads only their own export that answers a request — 0055 policies data_export_*
- data_export: made_by and expires_at are set from the context and the export_file period; no update; delete only under retention; request_id must be the same person's export request — 0055 data_export_guard
- erasure: decided as scheduled only; only retention moves it scheduled->done once; never deleted; one per person (erasure_one) — 0055 erasure_guard
- retention_period_set changes nothing outside seasons.delete_data for the organisation; bounds 1..90 / 1..7 are enforced by the table check, and TypeScript refuses 'bounds' and 'invalid' first — 0055, packages/db/src/lifecycle/periods.ts
- lifecycle_holdings and lifecycle_export give nothing in any other context and nothing for one's own id — 0055
- erasure_carry_out and retention_apply do nothing outside the retention context — 0055
- After an erasure only lifecycle_kept entities remain for the person (person pseudonym, role_assignment, data_request, erasure), and the person's account_sub is null — 0055 erasure_carry_out
- The four *_guard_remove triggers let only the retention context delete; other contexts still get the old refusal — 0055
- retention_apply: drafts go only when registration_closes_on + days < today; sensitive parts only for declined/withdrawn after ends_on + days; every application of an archived season loses its sensitive parts; exports go at expires_at — 0055
- lifecycle_free_assets removes only assets no other row names (foreign key) and returns the original and variant keys — 0055
- The ZIP is readable by a standard unzip, with UTF-8 names — packages/db/src/lifecycle/zip.ts
- fileName makes safe names, and missing files are listed in data.json missing_files — packages/db/src/lifecycle/export.ts
- makeExport refuses: mismatch (request of another person or kind), erased (person already erased), too_large; records an 'export' access and a change — packages/db/src/lifecycle/export.ts
- decideErasure refuses exists, mismatch, not_found, own, and returns the account to revoke; performErasure refuses 'unconfirmed' without the box — packages/db/src/lifecycle/erasure.ts, apps/app/src/components/lifecycle/actions.ts
- savePeriods sets only changed periods, all in one transaction (one refusal changes none) — apps/app/src/components/lifecycle/actions.ts
- groupHoldings orders groups by HOLDING_GROUPS, and a group counts as kept only when every table in it is kept; lifecycle_group maps every entity — packages/db/src/lifecycle/subject.ts, 0055
- Route guards: erase POST needs a recent sign-in; /admin/lifecycle and erase need seasons.delete_data for the organisation; request pages need exports.people for the organisation — apps/app/src/routes.ts
- /account/data/[export] gives 404 for another person's export or an expired one — apps/app/src/pages/account/data/[export].ts
- The worker handlers remove freed files only when they have a private store, and log how many files were kept — apps/worker/src/lifecycle/retention.ts
- The lifecycle's staff contexts read a person only if the directory holds them or a request, an export or an erasure names them — 0055_data_lifecycle.sql (lifecycle_person_shown, person_lifecycle_reader)
- Every service may run lifecycle_reads() and lifecycle_removes(), which read the context alone; a view of the owner's read by web_ro passes its policies — 0055_data_lifecycle.sql

Not built or not tried in this part, as its builder listed it:

- The season-wide deletion of ADM-04 (one season's personal data, 24 months after it ends, export ZIP first, needs seasons.delete_data) is not built. The slice doc lists it as owed.
- When a published testimonial's photo was freed by an erasure, its public-store copy stayed (the worker only held the private store). Changed in H7, "erasure of public copies" (0109).
- The 24-month limit on supervised conversations is not a setting here: those messages live in the chat service, not in this database (choice 8).
- The account at the identity provider is not deleted: the erasure clears account_sub and drops the sessions; deleting the provider account is left to the provider's console.
- Sealed C3 values are named in the export without their content (choice 5).

### P2-15 — the links between the parts

- A Team Leader's applications.read context (assignments_published) reads travel_details only of members of the teams it names, only of a team open to the leader; an assistant leader reads none — packages/db/migrations/0089_team_opening.sql (travel_team_opens)
- expense_category_hidden accepts an insert from a seasons.manage org context only into a draft season recorded in season_clone; deletes still need budgets.set — packages/db/migrations/0056_links_between_parts.sql
- readApplicationTravel gives null for an application that is not accepted or out of reach, and records the read — packages/apply/src/trip/travel.ts
- readTeamTravel returns only rows the context opens, keyed by person, and records the read — packages/apply/src/trip/travel.ts
- readApplicationContribution reads one row through contribution_list under read_contribution or contributions.set; null out of reach — packages/apply/src/trip/contributions.ts
- teamOfPerson gives the person's team in the season under teams.read; null for no team or bad ids — packages/season/src/teams/teams.ts
- readTripParts: each part asks its own permission (contribution falls back from read_contribution to contributions.set), a part not opened is 'none', a failed read is 'failed' and the rest stands; nothing for a non-accepted application — apps/app/src/components/applications/load.ts
- readsTeamTravel is true only for applications.read held plainly or under assignments_published alone — apps/app/src/components/teams/load.ts
- travelToGive, checklistsWithItems (skips thanks/archived), surveysToAnswer, tasksDue (not done, has a due day, soonest first, at most 5, `more` flag), nextEvents (not cancelled, not ended, at most 3) — apps/app/src/components/portal/waiting.ts
- loadWaiting: a failing part is logged and empty; checklists only with plain checklists.use; money only with an actor — apps/app/src/components/portal/waiting.ts
- drawnItems: at most `most`, none below `fewest` (voices 3, gallery 6, teasers 1) — packages/content/src/feeds.ts
- Fed blocks require a heading to publish and newBlock leaves it blank — packages/content/src/blocks.ts
- composeHome: the first gallery is moved first after the hero (before the donate band) in in_mission; testimonials are kept in every state; teasers are hidden in thanks — packages/home/src/compose.ts
- resourceLines prefers resources tagged with the featured season, else all, links to the card's anchor; eventLines skips cancelled; blockFeeds reads only the types the page holds and turns a failed reader into no items — apps/web/src/feeds.ts
- Teaser draws the preview box when feeds is absent and nothing when its items are under the threshold — packages/content/src/components/Teaser.astro
- /feeds/[token].ics and /unsubscribe take from the links bucket, not the sign-in bucket; 429 with Retry-After when empty — apps/app/src/middleware.ts, apps/app/src/limit.ts
- The clone counts and copies hidden categories (part 'categories') — packages/season/src/clone.ts

Not built or not tried in this part, as its builder listed it:

- The gallery teaser was not seen with items: the seed has no gallery pictures, so it stays hidden by its six-item threshold.
- The clone page itself (with the new 'categories' line) was not opened in the browser; only cloneSeason was exercised against a scratch database.
- app's page preview does not read the feeds (by choice 10): teasers there are a box naming what fills them.

### P4-06 — the gaps the builders named

- Season deletion is refused before ends_on + 24 months and refused without a season export still kept; exported_at records the newest kept export — 0057 season_erasure_guard and packages/db/src/lifecycle/season.ts decideSeasonErasure
- A season export is refused before deletion opens and after it is done; made_by, created_at and expires_at come from the database; only retention removes one; no updates — 0057 season_export_guard and season.ts makeSeasonExport
- season_erasure_carry_out removes only rows of the named season (other seasons' applications, team members and participations stay), records counts per table, audits, and writes retention_run 'season_erasure' — 0057
- season_rows, season_holdings and season_export_rows return nothing outside a seasons.delete_data organisation context; season_export_rows also returns nothing before the opening day — 0057
- A season deletion happens once (unique season_id); only retention moves it scheduled→done; it is never deleted — 0057 season_erasure_guard
- app_rw reads and writes season_export / season_erasure only under lifecycle_deletes(); every other context sees none — 0057 policies
- retention_apply removes sync_write rows sent more than 30 days ago and keeps newer ones — 0057 retention_apply
- retention_apply removes unjoined receipt_extraction and receipt_file rows older than 30 days, frees their assets, and never touches joined ones (policy requires expense_id is null) — 0057
- retention_apply counts expired season_export rows under export_file — 0057
- survey_reminders_due raises outside the reminders context; reminds 7 days after opening/last reminder and once in the last-2-days window; never within 20 h; skips archived seasons, closed surveys, past closing days, and surveys whose people have all sent — 0057
- The reminder job queues survey.reminder to verified addresses only, with a /surveys/[id] link on APP_ORIGIN — packages/season/src/surveys/reminders.ts
- countRefusedWrites counts only the person's own queued refused writes from the last 7 days — packages/season/src/sync/writes.ts
- decidesInQueue is true only for a submitted expense the reader may review and did not write — apps/app/src/components/finance/closing/load.ts
- actOnSeason refuses `unconfirmed` without the box and an unknown action as UnknownAction — apps/app/src/components/lifecycle/actions.ts
- The /admin/lifecycle/seasons/[season] POST and its /export GET require a recent sign-in; GET requires seasons.delete_data for the organisation — apps/app/src/routes.ts
- Seed: Petru's application ends accepted and minor with two guardian consents and no guardian_chat; a second seed run writes nothing — packages/db/src/seed/seed.ts and teams.ts
- The erasure lane carries out people and seasons in a transaction each, both under the retention context, and removes the freed files of both — apps/worker/src/lifecycle/retention.ts

Not built in this part, as its builder listed it:

- No seed rows in season_export or season_erasure. With the real date, the seed's 2025 season opens for deletion on 2027-08-15, so its page shows what goes and stays plus that date, but no export or delete step.
- Season export files over 50 MB are refused (`too_large`); there is no file-store fallback.
- A person's individual erasure does not reach a season export kept for its 7 days.

### P4-07 — more gaps the builders named

- event_reminder_notices tells only from 08:00 local on the day before the start until the start; once per start (a moved event is told again); never a cancelled event or one of a draft or archived season; only people who read the season's portal and whom event_visible_to lets see it — packages/db/migrations/0058_more_gaps.sql
- event_reminder_notices and delegation_notices_due refuse any context but system 'reminders' — 0058_more_gaps.sql
- survey_open_notify writes only in a live context and never to the person who acted; survey_reminder_notify writes only when reminders grows, and only to assignees without a sent response — 0058_more_gaps.sql
- delegation_notify notes 'made' for an active delegation and 'waiting' for an inactive one, 'ended' on the first revocation, at most one of each per assignment, nothing outside a live context, nothing for an assignment that is not a delegation — 0058_more_gaps.sql
- delegation_notices_due notes 'ended' for delegations whose end day passed within 2 days, gives each side (delegate and delegator, with the other's name) only with a verified address and not suspended, and marks each notice sent once — 0058_more_gaps.sql
- delegationKey maps happened × side to the five keys and refuses unknown values; delegatedText names a one-permission delegation with its role — packages/email/src/notices/delegations.ts
- newsletter_event_notice_request: events.manage reaching the event, else 42501; only an event in event_public that is not cancelled and not begun, else 23514 newsletter_event_notice; one notice per event — 0058_more_gaps.sql
- askEventNotice maps the refusal to EventError not_public and returns false when the notice was already asked; offersNotice offers only for a public, not cancelled, future event with no notice — packages/season/src/events/newsletter.ts, apps/app/src/components/events/load.ts
- campaign_kind: an event notice has event_id and no season; a season notice has a season and no event_id; event_id never changes (campaign_guard) — 0058_more_gaps.sql
- Delivery of an event notice skips readers as unresolved when event_public no longer shows the event or it is cancelled; eventWhen writes days or a span of days for an all-day event, and day and hour with the zone otherwise — packages/email/src/campaigns/delivery.ts, newsletter.ts
- claim_person grants Alumni only for archived seasons of the claimed record's participations, never twice, and only on the imported-record path — 0058_more_gaps.sql
- campaignsOn reads true without a row; setCampaigns upserts in the person's own context; switchNotice accepts kind 'campaigns' for any person and still refuses staff kinds the person does not receive — packages/email/src/campaigns/choice.ts, apps/app/src/components/notifications/notices.ts
- takePictures: 413 above one picture's cap, UPLOAD_MAX_BYTES (twice that until review H7); upload.type with no file; upload.many above 10; 429 when the bucket lacks one token per picture; a refused picture stops the post and keeps those before it — apps/app/src/components/showcase/pictures.ts
- The upload route sends one picture to its item page and several to the waiting tab — apps/app/src/pages/admin/gallery/upload.ts
- The unsubscribe page shows the way back only after use: the settings link for a person's token, the public box for a subscription — apps/app/src/pages/unsubscribe.astro

Not built in this part, as its builder listed it:

- No seed rows for delegation_notice, a gallery item or an imported record to claim. Gallery items need files in a store, which the seed does not write; a claim needs a new stand-in IdP account, which is in servers.ts, not my file.
- Alumni is given at claim only. A record that staff merge into a person with an account gets no Alumni, and a season not yet archived gives nothing at claim. (The merge gives it since P4-08.)
- The newsletter page's Season column is blank for event notices: they carry no season_id, so that two events of one season can each have a notice.
- The delegation emails cover made, waiting and ended. The delegator is not emailed when a waiting delegation becomes active; that is still the role.activated mail owed since P1-02. (Sent since P4-08.)
- The kinds task_assigned and task_due are written by 0045 and are not among the kinds a person can mute (packages/email/src/notify/kinds.ts). (They can be muted since P4-08.)

### P4-08 — the owed notices

- role_activation_notify notes only inactive to active, not revoked, with granted_by set and not the person, in a live context; once per assignment — packages/db/migrations/0059_owed_notices.sql
- role_activation_notices_due refuses every context but reminders (42501), gives no row for a suspended granter or one without a verified address, marks each notice sent once — 0059_owed_notices.sql
- merge_alumni refuses a context without applications.decide; gives 0 for a non-imported record, an unmerged one, or a target without account; grants each archived season once, none already held, with audit — 0059_owed_notices.sql
- tellActivations: scope by locale (season/region names, team name, else org); delegation named by permission and role — packages/email/src/notices/activations.ts
- tellActivationsApart rolls back to its savepoint on failure, logs name and code only, and the delegation emails of the run stand — apps/worker/src/notices/delegation-notices.ts
- mergePerson returns alumni and calls merge_alumni before participations move; performMerge answers mergeAlumni only when alumni > 0 — packages/apply/src/people/merge.ts, apps/app/src/components/people/actions.ts
- settingsAction accepts mute for task_assigned and task_due (WRITTEN_KINDS) — packages/email/src/notify/kinds.ts, apps/app/src/components/notifications/actions.ts
- task_due_notices / task_assignee_notify write no notification for a muted kind (via notification_add) — packages/db/migrations/0045_tasks.sql + 0043

Not built in this part, as its builder listed it:

- No route was added or changed in guard, so apps/app/src/routes.ts and routes.test.ts are untouched
- No seed row for role_activation_notice: no screen shows it, and the seed has no waiting assignment with a granter
- The delegation case of role.activated was not driven in the browser (staff-grant case was)
- The people page does not list a person's roles, so the Alumni given shows only as the done line

### P4-09 — Romanian letters in the PDF, the export pack as a job

- Insert sets asked_by/asked_at/expires_at = now()+export_file days and state 'asked', whatever is given — 0060_money_export_pack.sql (money_export_pack_guard)
- A second asked/making pack of the same season by the same person is refused money_pack_waiting — 0060 guard; askPack maps it to FinanceError 'waiting' (409) — packages/season/src/finance/packs.ts, finance/errors.ts
- Only the asker's own context moves state, and only asked→making|failed and making→making|ready|failed; what was asked never changes — 0060 guard (money_pack_state, money_pack_guard)
- Only ctx_system 'retention' deletes, and only rows past expires_at; truncate refused — 0060 guard and policies
- app_rw sees a season's packs only with exports.money reaching the season, never the manifest column; Nadia (money.view for her team only) sees none — 0060 policies/grants
- worker_rw reads/updates only packs where asked_by = ctx_person under exports.money — 0060 policies
- money_export_pack_askers(season) gives names only for packs within exports.money reach — 0060
- askPack refuses a bad name or a manifest whose entries and index rows differ (invalid), a bad season (not_found), and queues money-pack 'begin' in the same transaction — packages/season/src/finance/packs.ts
- beginPack returns false and queues nothing for a pack not asked/making; otherwise queues 'make' — packs.ts
- writePackZip reads each entry only after the previous one is written, marks missing entries 'Missing' in index.csv column inZip, and reports size and missing — packs.ts
- packToDownload: not_found when out of reach or expired, state when not ready — packs.ts
- The make handler rethrows while attempts remain and marks the pack failed on the last one — apps/worker/src/finance/packs.ts
- writeZipStream gives the same bytes as writeZip for the same files; refuses bad names; RangeError past 65,535 parts or 4 GiB — packages/sheet/src/xlsx.ts
- glyphsOf maps through the font's cmap, folds marks only when the font lacks the precomposed glyph, '?' otherwise, drops controls; textWidth uses the same rounded advances the /W array declares — packages/sheet/src/pdf.ts
- writePdf: xref offsets point at each object; only used fonts are embedded; the subset keeps composite components and glyph 0; the head checksum adjustment is valid; same pages give the same bytes — pdf.ts
- cutReportFont output is stable (cut again, compare with inter-report.ts) — packages/ui/scripts/cut-report-font.ts
- file route: format=zip answers 303 to the packs page with the same query — apps/app/src/pages/admin/money/export/file.ts
- Packs POST needs a recent sign-in; the [pack] download needs a recent sign-in and records a data_access_event export {season_id, format zip, pack_id} — routes.ts, components/finance/closing/packs.ts
- askPackFor records the zip export under money.view and writes the pack under exports.money; a season out of reach gives not_found — components/finance/closing/export.ts, closing/packs.ts

Not built in this part, as its builder listed it:

- A refused ask from the packs page's own card leaves WebKit scrolled at the button, even with #pack-lines in the action; the alert is at the top of the page and the button is not in view
- The seeded 'ready' pack has no file in the store, so its download answers 404 in a fresh demo
- Without a worker that has FILES_PRIVATE_DIR, asked packs are never made and also never expire (both handlers are given only with the store)
- The expiry writes no retention_run row (that table's rule check does not list it); it only logs 'money packs expired'
- A race past the guard's check hits the unique index money_export_pack_waiting (23505) and maps to 'taken', not 'waiting'
- The page does not refresh itself (no script): a person reloads to see a pack become ready
- PDF text is not shaped (no kerning or ligatures), as before

### P1-S5 — a role invitation by email

- The token is kept as its SHA-256 alone and the address not at all; the list draws the masked address — packages/db/migrations/0061_role_invitation.sql, packages/db/src/invitations.ts
- Accepting grants as the inviter is at that moment, once, under the row's lock; an expired, cancelled, replaced or unknown link gets one answer — packages/db/src/invitations.ts acceptInvitation
- GET /invite/[token] changes nothing; only the POST accepts, and it passes the origin check in WebKit and Chrome — apps/app/src/pages/invite/[token].astro, tests/e2e/specs/invitation.spec.ts
- The open-invitations list shows only open ones (not accepted, cancelled or expired), within the actor's reach — packages/db/src/invitations.ts listOpenInvitations
- Someone who may not grant an invitation's role in its place cannot cancel it — packages/db/src/invitations.ts revokeInvitation
- A resend goes only to the address the invitation was sent to; the refusal does not name it — packages/db/src/invitations.ts resendInvitation
- A resend within 5 minutes of the invitation's making, or of the resend that ended it, is refused and sends nothing — resendInvitation
- A resend ends the old link and makes one, usable once, with the same role, place, last day and reason — resendInvitation
- A resend is refused to an actor who can no longer grant the role, and changes nothing — resendInvitation
- A resend whose mail cannot be queued is undone — apps/app/src/components/roles/actions.ts
- A person's export of their invitations holds no token hash, address hash or address mark — packages/db/migrations/0074_invitation_resend.sql lifecycle_rows
- The list draws its forms only after a recent sign-in — apps/app/src/components/roles/Invitation.astro
- Each refused cancel or resend has its own status and sentence; another screen's invitation is 404 — apps/app/src/components/roles/refusal.ts
- Cancel and resend without a recent sign-in, or from another origin, get the grant's answers and write nothing — apps/app/src/components/roles/actions.ts
- A cancelled or resent link answers as a bad token — apps/app/src/components/invite/handle.ts

Not built in this part: nothing tells the inviter that an invitation was accepted or ran out; an invitation
made before 0074 cannot be sent again.

### P1-24 — everything else that names a team

- Every function and policy that a person's context reaches and that reads a team, a place in one or a location asks team_open_to or own_team_open, or stands on a list with its reason: packages/db/test/team-secret-walk.integration.test.ts
- A campaign or a survey for a team that is a secret is not sent, by nobody, and the office reads why: 0090_team_secret_everywhere.sql team_audience_guard, packages/email/src/campaigns/errors.ts, packages/season/src/surveys/errors.ts
- A message for a team waits for each of its people until they have opened theirs; whoever is in none of its teams any more is passed over for good: 0090 campaign_recipient_waits, campaign_recipient_stop
- What became of a message for teams carries nobody's name for a row that was sent or waits, but for whoever holds teams.read of the season; an address is given to whoever holds applications.read there, one of a subscriber to newsletter.manage: 0099 campaign_results, also_holds
- An announcement for teams is told to each person once, when they may be told: at once, when they open their team, or by the job once an evening on the big screen is over, also one written before the evening: 0099 announcement_tell, team_member_announcements, announcement_waiting_notices, notification_announcement_read
- A survey for a team is not in the list of whoever has not opened it, nor in their notices, emails and reminders; the office is not told who that is: 0090 team_audience_waits, own_survey_waits, survey_reminder_recipients
- The team beside a survey's answer is written by the database, and only once it is out; no service role reads it from the row: 0090 survey_assignment_team, survey_respondents
- Who has a task of a secret team is read and written by nobody before the team is out, for whoever reads the teams either (rule 5 of 2.3); whoever tries one person after the other gets one answer: 0090 task_staff_reads, task_people, task_assignee_guard
- That a task is theirs is not said to a person who has not opened their team: 0090 task_assigned
- What waited is told as a team opens to a person: their tasks in one notice, their surveys in one, no email, and nothing during an evening on the big screen: 0090 team_waiting_tell, team_waiting_notices
- Neither `waits` nor due_told_on is read by a service role: both say who has opened theirs: 0090 the grants on task_assignee and survey_assignment
- An advance for a team that is a secret is refused before its leader is looked at, and one for a leader who does not know their team yet too; a leader reads their advances only for a team open to them: 0090 cash_advance_guard, cash_advance_visible
- A copy of one's own data leaves out the team, the role of a team, the tasks and their items, the survey, and the message that waits or was passed over, while the team is a secret to them; its README has the same line for everybody, and the office reads on the request that something waits: 0090 lifecycle_export, lifecycle_export_waits, apps/app/src/components/lifecycle/words.ts
- secret_names gives the villages and teams that are a secret to the contexts that write events, messages, surveys, materials and the words of the automatic emails, and the leaders' names to whoever reads the teams alone: 0090 and 0106 secret_names
- The words of an automatic email ask before they are saved, a season's own of its secrets and the organisation's of every season in reach; the words of an archived season are refused: apps/app/src/components/email-templates/actions.ts
- Typed words are compared folded for accents and case, whole words only, in every language typed, and never refused: packages/season/src/teams/secret.ts secretsIn
- What a public page says beside a person (the region, the role, the words of the portrait, what stands behind the name, the heading over the people) is refused when it names a village of the list, open or secret, of any season: 0090 names_a_village, apps/app/src/components/page-editor/village.ts
- The words of a picture that name a village, or a team or a leader still a secret, are asked about before visitors read them, and not refused: a village may stand under a picture of the place alone: apps/app/src/components/showcase/named.ts
- An event asks before it is saved unless its team alone or a role of the office reads it, a material whenever it is saved; words that said the same to the same readers before ask nothing: apps/app/src/components/events/actions.ts, components/resource-editor/actions.ts
- An announcement, a campaign and a survey say it in the question that stands before they are sent, whose way back is then "Change it": apps/app/src/pages/admin/seasons/[season]/announcements.astro, components/campaigns/AppSheet.astro and SendSheet.astro, components/surveys/SurveyScreen.astro

### P1-24 — what may be seen about somebody else

Outside the office (rule 10 of 2.3):

- A page of the applicant reads the status they were told: for as long as an answer can be taken back it is the one from before it, "in review" is "submitted", and what the person did themselves since counts at once - packages/apply/src/told.ts toldStatus, used by application.ts, portal/dashboard.ts, trip/travel.ts, apps/app/src/components/trip-steps/load.ts
- An application the office closed says so, and not that the person withdrew it - packages/apply/src/told.ts closedByUs
- The forms of the applicant carry the version of their application without the acts of the office they are not told of: the number of the row stood in the source of the page and rose when somebody opened the application, and by two when an answer was taken back - packages/apply/src/told.ts toldVersion, used by components/application/OwnForm.astro, components/apply/load.ts, save.ts and withdrawApplication
- That somebody opened the application goes into no email, whatever the sender chose, and stands in no list and no count of notices; a decision that is reopened is told - packages/apply/src/staff/decide.ts changeStatus, packages/email/src/notify/store.ts TOLD
- The line of whoever waits goes from sending to the answer: a step "Being read" stood ahead of them for as long as they waited, whether somebody was reading or not - apps/app/src/components/application/state.ts stepsText, components/trip-steps/steps.ts waiting
- Whoever asks for the form of an application that no longer changes is sent to the office; the page has no word of it before - apps/app/src/components/apply/handle.ts, code `ask-us`
- "Mark all read" leaves unread what the person has not been told - packages/email/src/notify/store.ts markAllRead
- The menu, the roles and the teams of a person leave out a place that was given and not told yet - apps/app/src/portal/person.ts toldRoles
- A contribution with nothing left to give has the same words on Today and the same closed row in My trip, whether it was paid, given, let go or never asked for - apps/app/src/components/portal/ready.ts, components/trip-steps/TripContribution.astro
- A reminder says that the contribution is missing and not how much - packages/i18n/src/messages `reminder.do.contribution`
- A member who is suspended or no longer accepted leaves the page of their team as they leave its tasks; the person reads themselves - packages/season/src/teams/portal.ts readOwnTeams
- A question of a survey that fewer than three people of a group answered has neither an average nor counts, on the page and in the line of a team - packages/season/src/surveys/results.ts summed, FEWEST_ANSWERS
- Whoever is or was in a team is given nothing this team answered, on the results, on the page of one person and in the sheet, and is told that it is left out - packages/season/src/surveys/results.ts readersTeams, keptFrom
- Whoever answers a survey reads before the first question that their name stands beside it - apps/app/src/pages/surveys/[survey].astro
- The copy of a person's own data says "the office" where somebody else wrote, set or placed something and where a message was for somebody, so that the same id in two rows says nothing - packages/db/src/lifecycle/export.ts withoutOthers

Inside the office (rule 5 of 2.3):

- teamsInOrder says of each team whether it is out in the words of team_is_out, which no service role may ask - packages/season/src/teams/order.ts
- While a team is a secret nobody stands beside it outside Teams, for whoever reads the teams either: not in the list of people and beside its ticked rows, on the record and in the years before, in the search and what was opened last, in a field that completes, on Today and in the table of a mission day - packages/season/src/teams/placed.ts, find.ts, apps/app/src/components/applications/load.ts, components/search/hits.ts, src/panel/queue/course.ts
- A team is found by its name and says neither who leads it nor whom it has - packages/season/src/teams/find.ts
- An answer given without an email says to the office that the person reads it on their page; that an application is being read says only that no email leaves - apps/app/src/components/applications/answered.ts emailText
- The role editor gives no role the statistics of applications without the applications themselves, for a count over two people says of each what the list says - packages/core/src/access/definitions.ts checkPermissionsEdit, `counts-alone`
- Whether a person was reminded today is said without the hour, which would be that of an email about a contribution that not everybody there may know of - apps/app/src/components/applications/remind.ts whyText

Not built in this part: the role that an acceptance gives, the page of a team that is open already, and the calendar with its link read the press itself, so within its 30 seconds they can say that something was decided; each needs a function of the database. `application_status_notify` (0076_suspended_people.sql) still writes a notice when somebody opens an application, and the job of the pushes reads its kind and not its detail: a phone that takes pushes says "There is news about your application" half a minute later. It needs a migration that writes no such notice. Two sums of one survey, of everybody and of one team, can still be taken from each other: whoever reads them reads each answer by its name as well.

### Across the parts

- The seed's Treasurer and its one team member under 18 came with P4-06; the Treasurer's screens and the chat's gate before it were tried in SQL only.
- About two hundred scratch databases named test_* were left in the local cluster by builders' runs.

## Hardening review H1 — access and personal data (2026-12-14)

The owner's word on 2026-12-14 started the hardening (P-283). Five read-only reviewers, one per part, read
P2-11, P2-14, P4-02, P4-06 and P1-13 against the lines of this file, their slices and
04-security-privacy.md §7. Their reports, with how each finding was shown, are kept outside the repository.
The lead's ruling on each finding follows; "fix" names the change that answers it.

| Finding                                                                                                                                                                                               | Weight | Ruling                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2-11.1 `mayGrant` read a one-permission delegation as its whole role: a Coordinator of a season holding any delegation of an organisation Coordinator granted and revoked Coordinator of that season | high   | Fix: an assignment carries `delegated`; `mayGrant` (and so `mayChange`, `checkRevoke`) skips it. Tests in packages/core/src/access/definitions.test.ts                                                                                                           |
| P2-11.2 `testimonial_guardian_recorder` (0040) counts a delegation's role rows                                                                                                                        | high   | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-11.3 `chat_staff_role` (0047) puts a delegate in the roster as staff                                                                                                                               | high   | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-11.4 `expense_entered_by_treasurer` (0048) counts a delegation of the Treasurer                                                                                                                    | medium | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-11.5 the role editor took a permission from a granter role while a role it grants kept it                                                                                                          | medium | Fix: refusal `granted-holds`, message `roleDefs.refused.grantedHolds`                                                                                                                                                                                            |
| P2-11.6 the editor's granter check compared names only, so a conditional holding passed a plain addition                                                                                              | medium | Fix: a granter must hold the permission by a way with no condition the addition lacks                                                                                                                                                                            |
| P2-11.7 the database lets a granter move a delegation's end past its source or remove it                                                                                                              | low    | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-11.8 a survey's audience by role counts delegations and waiting roles                                                                                                                              | low    | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-14.1 the chat panel's search of people is a GET: the name typed enters the address                                                                                                                 | high   | Fix: a POST, as `/admin/people`                                                                                                                                                                                                                                  |
| P2-14.2 `chat_in_roster` is a definer read with no context                                                                                                                                            | low    | Fix in 0062                                                                                                                                                                                                                                                      |
| P2-14.3 the chat panel echoes an unchecked `lang`                                                                                                                                                     | low    | Fix: `languageOf`                                                                                                                                                                                                                                                |
| P2-14.4 no test exercises any rule of P2-14                                                                                                                                                           | low    | Owed: blind tests (next wave)                                                                                                                                                                                                                                    |
| P4-02.1 the erasure reaches rows by an address the person never verified, or another person's verified one                                                                                            | high   | Fix in 0063: only the person's own verified addresses that no other person holds verified                                                                                                                                                                        |
| P4-02.2 the export carries rows of another person by the same address                                                                                                                                 | high   | Fix in 0063, same rule                                                                                                                                                                                                                                           |
| P4-02.3 `sync_write` is neither exported, counted nor erased                                                                                                                                          | high   | Fix in 0063                                                                                                                                                                                                                                                      |
| P4-02.4 records merged into the person survive the erasure and are not exported                                                                                                                       | high   | Fix in 0063                                                                                                                                                                                                                                                      |
| P4-02.5 the erasure keeps `experience_level`                                                                                                                                                          | medium | Fix in 0063                                                                                                                                                                                                                                                      |
| P4-02.6 the owner's lifecycle reads answer for any person id, past `lifecycle_person_shown`                                                                                                           | medium | Fix in 0063                                                                                                                                                                                                                                                      |
| P4-02.7 a person's full export is made and downloaded without a recent sign-in                                                                                                                        | medium | Fix: `recent: true` on staff's two routes (the making and staff's download). The person's own file stays under their session alone (P-285): the guard reads `recent` for a permission only, and a participant has no second factor to make a sign-in recent with |
| P4-06.1 a season deletion with tasks raises `task_archived`, rolls back and holds back every person's erasure                                                                                         | high   | Fix in 0064 and in the worker: the retention context passes the task guards; people and seasons in separate transactions                                                                                                                                         |
| P4-06.2 a season deletion leaves the `mail_unsubscribe` rows of its campaigns                                                                                                                         | high   | Fix in 0064                                                                                                                                                                                                                                                      |
| P4-06.3 a season deletion revokes the season's team roles, rewriting their history                                                                                                                    | medium | Fix in 0064                                                                                                                                                                                                                                                      |
| P4-06.4 a season deletion leaves `task_check_item.done_by` naming participants                                                                                                                        | medium | Fix in 0064                                                                                                                                                                                                                                                      |
| P4-06.5 no test asks a recent sign-in of the season deletion's routes                                                                                                                                 | low    | Fix: route-matrix cases                                                                                                                                                                                                                                          |
| P1-13.1 a staff upload is stored before the application, its reach and version are checked                                                                                                            | medium | Fix: the checks first                                                                                                                                                                                                                                            |
| P1-13.2 a reason given in one season is not used when a plain context of another season exists                                                                                                        | low    | Fix: the context chosen fits the target                                                                                                                                                                                                                          |
| P1-13.3 the health group of an archived season says "Nothing was given"                                                                                                                               | low    | Fix in 0062: `application_opens_sensitive` closes the health group of an archived season                                                                                                                                                                         |

### H1, the fixes (2026-12-18)

Four fixers and four read-only verifiers: 0062 (delegations), 0063 (a person's erasure and export, the
invitations), 0064 (a season's deletion, the worker's two transactions), and the app (the chat panel's search
as a post, the checks before an upload is stored, the context of a sensitive read). Each finding has a test
that its fixer and its verifier each saw fail with the fix taken out. The verifiers closed 23 of 24; the one
left was P4-02.7's flag on the person's own download, ruled above.

A second round, 0065 and the app, on what the verifiers found beside the findings:

| What the verifiers found                                                                                                        | Ruling                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| The early return of the team roles' sync under retention also held for a person's erasure, which left a Team Leader's role open | It holds only while that season is being deleted                                                                             |
| An erased person kept every role unrevoked                                                                                      | An erased person holds no live role: the erasure revokes them and the rows stay (docs/slices/P4-02.md, choice 3, as amended) |
| The items of tasks a person ticked were not listed, exported or cleared                                                         | Listed in the group teams, exported, cleared by the erasure                                                                  |
| The erasure removed invitations the person made that someone accepted                                                           | Those stay, as the grant they led to does; the others go                                                                     |
| The removal of old invitations wrote no run                                                                                     | A rule of its own, `role_invitation`, with its run row and its words                                                         |
| A one-permission delegate was offered as a region's contact                                                                     | Only a whole-role assignment makes a candidate                                                                               |
| The retention exemption of a person's experience level held for any role that set the system value                              | It holds for the owner's function alone                                                                                      |
| The page of a request drew its buttons to a staff member whose sign-in is not recent                                            | It draws the way to a recent sign-in in their place                                                                          |

Owed after the second round: the holdings of a person still count as going the invitations that stay; two
clauses of the role guard's new branch (the owner, the scheduled erasure) have no test of their own.

## Hardening review H2 and H3 (2026-12-18)

Seven read-only reviewers: the people directory, the control panel, teams, travel and contributions, the archive (H2, access and personal data), budgets and expenses, review and closing (H3, money). The lead's rulings; each finding's file and line are in the review as the lead keeps it.

| Finding | Weight | The fault                                                                                                                 | Ruling                                                                                                                         |
| ------- | ------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| P2-01.1 | medium | An actor of a suspended person passed the import command, which builds its actor by id.                                   | Fix: no actor is made for a suspended person, so the command and every other caller refuse. 0067 and packages/db/src/actor.ts. |
| P2-01.2 | low    | A person's page read up to twenty other people for the merge and recorded one row.                                        | Fix: the access record of the page counts and names what it read.                                                              |
| P1-18.1 | medium | The trail and the link back led to pages the person is refused at.                                                        | Fix: they link only pages the person sees; a step they do not see is drawn as words.                                           |
| P1-18.2 | low    | A refused post of an application's pages was drawn without its place in the panel.                                        | Fix: those pages pass their place.                                                                                             |
| P2-03.1 | high   | Under teams.manage the whole row of a person in reach could be changed, where the slice gives the experience level alone. | Fix in 0066: a teams.manage context changes the experience level and nothing else of a person.                                 |
| P2-03.2 | medium | Under teams.manage the whole row of every accepted person of a reached season could be read.                              | Fix in 0066: that policy goes; the board reads people through the functions that return what it draws.                         |
| P2-03.3 | high   | A person who once held a role of a team kept reading the team's row after the role ended.                                 | Fix in 0066: only a live, active assignment counts, in the person's own context.                                               |
| P2-03.4 | low    | A notification mark could be cleared, also in an archived season.                                                         | Fix in 0066: the mark is set once; nothing of an archived season changes.                                                      |
| P2-03.5 | low    | A granter could revoke or end a team role by hand.                                                                        | Fix in 0066: a team role changes only by the sync of its team.                                                                 |
| P2-04.1 | medium | The list of contributions gave each person's country to readers who may not read the application.                         | Fix in 0067: the country goes only to a reader of the application.                                                             |
| P2-04.2 | low    | A refused write of a contribution told whether the application exists and its state before the reach was checked.         | Fix in 0067: the reach is checked first.                                                                                       |
| P2-04.3 | low    | A team's travel was read under a plain context where the leader held one, not under the team's.                           | Fix: the read names the context of the team.                                                                                   |
| P4-01.1 | medium | The teams of an archived season could be published, which gave team roles there.                                          | Fix in 0066: no publication in an archived season.                                                                             |
| P4-01.2 | medium | A team of an archived season could be changed or removed.                                                                 | Fix in 0066: a team of an archived season does not change.                                                                     |
| P4-01.3 | low    | An Alumni role given when an imported record is claimed left no audit entry.                                              | Fix in 0067: the entry is always written.                                                                                      |
| P3-01.1 | medium | The leader an advance was handed to could void it.                                                                        | Fix in 0068: a leader's write is the confirmation alone; a void asks advances.record and another person.                       |
| P3-01.2 | low    | A step of an expense compared its version without the row's lock.                                                         | Fix in 0068 and expenses.ts: the version is compared under the lock.                                                           |
| P3-01.3 | low    | Reading a budget left no access record.                                                                                   | Fix: readBudget records its read.                                                                                              |
| P3-04.1 | medium | A confirmation and a new expense of one team at the same moment could both pass.                                          | Fix in 0068: both take the team's lock.                                                                                        |
| P3-04.2 | medium | An export could be made for a season reached under money.view alone.                                                      | Fix: the season is one reached under exports.money.                                                                            |
| P3-04.3 | medium | An asked season out of reach was answered with another season's export.                                                   | Fix: 404.                                                                                                                      |
| P3-04.4 | low    | The expiry of export packs removed the rows before the files, and stopped at the first file that failed.                  | Fix: a failed removal leaves its row for the next run.                                                                         |

### H2 and H3, the fixes (2026-12-18)

Three SQL fixers in sequence and an app fixer, each read by a verifier: 0066 (teams and the archive), 0067
(people, contributions, the claim), 0068 (money: advances, the row's lock of an expense's steps, the team's
lock, the packs), and the app (the trail, the places of refused posts, the context of a team's travel, the
season of an export). Each finding has a test that fails with its fix taken out.

Rulings made on the way: under teams.manage a person's experience level changes through one function of the
owner and nothing else of the person does; `team_own_role` counts a live assignment, a waiting one too (the
activation reads the team's name through it); a team role changes only by the sync of its team; the mark that
a member was told may be set on the announcer's own row, since it moves nobody and gives no role.

A second round on what the verifiers found: an announcement by a staff member placed in a team of the season
failed and completes now; the second team-role branch of the role guard has its test; the new refusals have
their words; the export form offers the seasons an export is made for.

## Hardening review H4 (2026-12-18)

Eight read-only reviewers: notifications and web push, statistics and audit, offline writing, surveys, campaigns and the newsletter, testimonials and the gallery, tasks, the links between the parts. The lead's rulings.

| Finding | Weight | The fault                                                                                                               | Ruling                                                                                                                                |
| ------- | ------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| P2-15.1 | high   | The portal read a person's actor as if a second factor were present, and the dashboard drew rows from it.               | Fix: the portal reads the actor with the session's own second factor.                                                                 |
| P2-12.1 | low    | The push handler checked an address by its first characters, before resolving it.                                       | Fix: the resolved address is checked.                                                                                                 |
| P2-13.1 | medium | The record of a read of the audit lists kept the page cursor in its filter.                                             | Fix: the cursor is left out.                                                                                                          |
| P3-06.1 | medium | The device forgot its queue and its writing cache only at a sign-out post; a session that ended another way left them.  | Fix: they are forgotten when the server answers that the session is gone, and a queued write is sent only for the person who made it. |
| P3-07.1 | medium | A survey of an archived season could still be answered.                                                                 | Fix in 0069: the season's state is checked.                                                                                           |
| P3-07.2 | medium | A draft survey of an archived season could be removed at the database.                                                  | Fix in 0069.                                                                                                                          |
| P3-07.3 | low    | A person outside a survey's audience could be added to it while it is open.                                             | Fix in 0069: an assignment names a person of the audience.                                                                            |
| P3-07.4 | low    | The export of results ignored the team the page showed.                                                                 | Fix: the export carries the page's team, and its button says what it exports.                                                         |
| P3-07.5 | low    | Four guards of the surveys had no words.                                                                                | Fix: named in the map of refusals.                                                                                                    |
| P2-08.1 | medium | A campaign scheduled ahead read who opted out once, at scheduling.                                                      | Fix: the delivery reads it again before each message.                                                                                 |
| P2-08.2 | low    | A recipient could be written into a draft campaign by hand, with any address.                                           | Fix in 0069: recipients are written by the scheduling alone.                                                                          |
| P2-08.3 | low    | The contacts of a season were given to a campaigns.send context that does not reach the season.                         | Fix in 0069.                                                                                                                          |
| P2-08.4 | low    | An announcement of an archived season could be removed.                                                                 | Fix in 0069.                                                                                                                          |
| P2-09.1 | medium | The consent's giver and means could be changed without the consent's checks.                                            | Fix in 0070: the checks hold for every change of the consent's columns.                                                               |
| P2-09.2 | medium | A minor's own testimonial was marked as consented by the minor, and could be published.                                 | Fix in 0070: a minor's testimonial is publishable only with a guardian's consent recorded by staff.                                   |
| P2-09.3 | low    | The moment of a consent came from the statement.                                                                        | Fix in 0070: the database writes it.                                                                                                  |
| P2-09.4 | low    | Withdrawing a declined testimonial changed nothing and said nothing.                                                    | Fix: refused by name.                                                                                                                 |
| P2-09.5 | low    | Reading a private portrait or picture in the panel left no access record.                                               | Fix: recorded.                                                                                                                        |
| P3-05.1 | medium | Who ticked an item, and when a task was done, could be rewritten while it stayed done.                                  | Fix in 0070: fixed once set.                                                                                                          |
| P3-05.2 | medium | The season's task pages took every manager action, and a removal there left the attachment's file.                      | Fix: the pages take the actions they draw and discard the file.                                                                       |
| P3-05.3 | medium | The retention exemptions of several guards held for any role that set the system value.                                 | Fix in 0071: each asks `retention_runs()`: `retention`, and the worker's role, the owner or a superuser (0070: the owner alone).      |
| P3-05.4 | low    | A post to one season's task page could act on a task of another season in reach.                                        | Fix: the season is checked on the post.                                                                                               |
| P2-15.2 | low    | The limit of the calendar feed and the unsubscribe page counted by address alone, which hosted calendar services share. | Fix: counted by token and address.                                                                                                    |

### H4, the fixes (2026-12-19)

Two SQL fixers in sequence and an app fixer, each read by a verifier: 0069 (surveys, campaigns,
announcements; the delivery reads who opted out before each message; the audit's record leaves the cursor
out), 0070 (a testimonial's consent, the marks of a done task, the retention exemptions), and the app (the
portal's actor, the push address, the device's queue, the task pages, the limits). Each finding has a test
that fails with its fix taken out.

A second round, 0071 and the app, on what the verifiers found:

| What the verifiers found                                                                                                                                                                                                            | Ruling                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An exemption for the retention context that asks whether the owner runs the statement is passed by an owner's trigger fired from the app's own statement; older guards asked only for the system value, which any session can write | One function, `retention_runs()`: the system value is `retention` and the session is the worker's, the owner's or a superuser's. Every guard and policy that lets retention through asks it |
| The function that tells whether a testimonial's author is under 18 answered for any person                                                                                                                                          | It answers for an author with a testimonial of that season in reach, or for the caller                                                                                                      |
| The limit by token let one address try any number of tokens                                                                                                                                                                         | Two budgets: by address for all tokens together, and by token and address                                                                                                                   |
| The device deleted every queued write when its session was gone                                                                                                                                                                     | The caches are forgotten and the queued writes stay for the person who made them; they go at a sign-out or when another person signs in                                                     |
| The leader's new-task page and the export of a survey's results were left as they were                                                                                                                                              | The page passes the actions it draws; the export carries the page's team                                                                                                                    |
| The notification settings read the actor as if a second factor were present                                                                                                                                                         | Read with the session's own                                                                                                                                                                 |

## Hardening review H5 (2026-12-19)

Eleven read-only reviewers: resources and songs, checklists, events and feeds, receipt capture, exchange rates, the newsletter box and saved views, the two waves of gaps, the export pack, the portal's shell, scheduled publication and the season clone. Resources, checklists and the owed notices came back with no finding. The lead's rulings.

| Finding | Weight | The fault                                                                                                                                                                  | Ruling                                                                                                                                  |
| ------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| P2-07.1 | high   | The calendar feed of a suspended person still answered every event their roles reach, while the portal shows them nothing.                                                 | Fix in 0072: the feed answers as an unknown link while its person is suspended.                                                         |
| P2-07.2 | high   | The guard of feed tokens refused every delete, so the erasure of a person who ever made a feed link failed, and with it every other erasure of the run.                    | Fix in 0072: the guard lets `retention_runs()` delete; a test erases a person, and a season, with a row in every table that names them. |
| P2-07.3 | medium | The feed read the tables of events and people with no context.                                                                                                             | Fix in 0072: a named system context, `calendar-feed`, which the feed's functions ask for.                                               |
| P3-02.1 | medium | The day of a receipt link was also taken as DD-MM-YYYY and with mixed separators; the slice names three forms.                                                             | Fix: the three forms of the slice; anything else is unrecognised.                                                                       |
| P3-02.2 | low    | A receipt's photograph could be a file its uploader had already given to another record, which readers of the expense then read.                                           | Fix in 0073: a receipt's file is one that no other record names.                                                                        |
| P3-03.1 | medium | An expense rated provisionally kept the mark when the rate of a later day arrived.                                                                                         | Fix in 0073: a new rate re-rates the undecided provisional expenses of earlier days too.                                                |
| P3-03.2 | medium | Any session that set the system value `fx-rates` could write a rate marked as the bank's.                                                                                  | Fix in 0073: the bank's source asks for the system value and a session of the worker, the owner or a superuser.                         |
| P3-03.3 | medium | The rates job followed a redirect to any host.                                                                                                                             | Fix: a redirect is an error.                                                                                                            |
| P3-03.4 | medium | The call to the central bank was missing from the list of third parties.                                                                                                   | Done by the lead: docs/plan/04-security-privacy.md, section 5, lists it (a date, no personal data).                                     |
| P3-03.5 | low    | An impossible stated date in the bank's answer failed the whole round, the well-formed days with it.                                                                       | Fix: such an answer is malformed, and a failed day does not cost the others their rates.                                                |
| P1-S3.1 | medium | A submission id of the newsletter box was known only until the job took its request, so one form token could stand behind several requests.                                | Fix in 0073: the id stays known for as long as a form token is valid, without the address.                                              |
| P1-S3.2 | low    | The policies of saved views asked what the context was made for, not that it holds the permission.                                                                         | Fix in 0073: they ask both.                                                                                                             |
| P4-07.1 | low    | The reminder of an event told suspended people.                                                                                                                            | Fix in 0072: a suspended person gets no notice; the other notice functions of 0058 and 0059 are read for the same.                      |
| P4-09.1 | high   | The list of a season's export packs, their askers and the download asked for `exports.money` alone; asking a pack and the file export also ask to view the season's money. | Fix: the list, the askers and the download ask both.                                                                                    |
| P4-09.2 | high   | A ZIP written before its row recorded it stayed in the private store when the job failed after the write.                                                                  | Fix: the expiry and the failure remove the file at the pack's own key, whether or not the row names it.                                 |
| P2-02.1 | medium | Signing out on every device left the device's caches and its queue.                                                                                                        | Fix: the worker forgets them at that post too.                                                                                          |
| P2-10.1 | medium | The worker's right to mark a revision published held outside the scheduling job and for a draft with no schedule.                                                          | Fix in 0073: a guard: the worker publishes only a draft whose schedule is due, under `page-schedule`.                                   |
| P2-10.2 | low    | The worker could read `page_revision_media`, which the job never reads.                                                                                                    | Fix in 0073: revoked.                                                                                                                   |
| P2-10.3 | low    | Publishing a scheduled draft at once left its schedule row until its moment.                                                                                               | Fix: publishing removes it.                                                                                                             |
| P2-10.4 | low    | A refused scheduling left the draft's pictures public.                                                                                                                     | Fix: they are withdrawn, as a refused publication's are.                                                                                |

Owed across the parts, from this review: every guard and policy that trusts a system value is to name the
session that may set it (0071 did so for `retention`, 0073 for `fx-rates`); every reader and notice is to
leave a suspended person out. Each gets a review of its own.

### H5, the fixes (2026-12-19)

Two SQL fixers in sequence and two app fixers, each read by a verifier: 0072 (the calendar feed and
suspended people, the feed's own system context, the guard of feed tokens against the erasure, the notices
of events and surveys), 0073 (a receipt's file, the re-rating of provisional expenses, the bank's source,
the export packs' readers, the newsletter box's submission ids, saved views, the worker on pages), the
money code (the packs' list and download, the ZIP of a failed pack, the receipt link's day, the rates job)
and the portal and pages code (the sign-out on every device, the schedule of a draft). Each finding has a
test that fails with its fix taken out. 0072 comes with a test that gives one person, and one season, a row
in every table that names them and carries out the erasure of each: no other guard refused.

How three rulings were held:

- Saved views (P1-S3.2): the policies ask that the context was made for `applications.read` and that it
  holds the permission plainly or for a season, a region or a team; the permission alone would have shut out
  a Coordinator who holds it for a season.
- The export packs (P4-09.1): the app's loaders ask what asking a pack asks; the policy also asks
  `money.view` of the whole season for another person's pack.
- Publishing a scheduled draft at once (P2-10.3) removes the schedule's row in the statement of the mark,
  whose callers have already been asked for `content.manage`.

A second round, on what the verifiers found:

| What the verifiers found                                                                                                                        | Ruling                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0073 held the worker's publishing by a new table that kept the id of who scheduled, with no foreign key, which a person's erasure did not reach | No such table. The job takes a due schedule by locking its row, marks the draft while the row is there and deletes it at the end; the guard on `page_revision` reads `page_schedule`: the system value `page-schedule`, a draft becoming published, a due row that names the revision and its publisher |
| A failing attempt of the pack job removed the ZIP that another attempt, begun beside it, had recorded as ready                                  | An attempt with others left removes nothing; the last one marks the pack failed and removes the file unless a committed ready row names it; the expiry removes whatever is left at the pack's key                                                                                                       |
| Seven of the first rule tests passed when run and did not typecheck                                                                             | Their types were corrected, no assertion changed; a tester's gates now include the typecheck of its workspaces                                                                                                                                                                                          |

Left as it is: a session of the worker under `page-schedule` could mark a due draft, as the person who
scheduled it, without holding the row's lock (the job always locks first); the job and the editor take the
page's lock and the schedule's row in opposite orders, so one of two at the same moment on one page is
aborted and, if it is the job, the schedule is taken at the next run.

## Hardening review H6 (2026-12-19)

Five read-only reviewers: the pages moved into the panel (pages, resources, inbox, questions), the notices and
the template editor, the invitation to a role, and two rules read across the whole platform: an opening made
for a system value names the role that may use it, and nothing that acts for or tells a person outside the
actor reaches a suspended person. The lead's rulings.

| Finding             | Weight | The fault                                                                                                                                                                                                                                                                             | Ruling                                                                                                                                                                                            |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-S5.1             | high   | An invitation's link gave its role to whatever signed-in account opened it: an account with a person here was asked nothing, and one whose provider holds another address was taken as it was.                                                                                        | Fix: an account whose provider holds an address accepts only when that address is the invited one; an account without one always types the invited address, with or without a person here.        |
| P1-S5.2             | high   | An acceptance by a typed address linked the account to an imported person with that address, on the proof of a link whose own message names the address.                                                                                                                              | Fix: an acceptance by a typed address never links an imported person; that link asks for an address the provider verified, as before. The typed address is recorded for the account's own person. |
| P1-S5.3             | medium | Sending again compared the typed address before it asked whether the actor may grant the role, so a reader who may not grant could confirm a guessed address, without a limit on tries.                                                                                               | Fix: the right to grant is asked first, and tries are limited.                                                                                                                                    |
| P1-S5.4             | medium | The invitation page read the invitation with no context.                                                                                                                                                                                                                              | Fix: a named system context, `role-invitation`, which the function asks for.                                                                                                                      |
| P1-S5.5             | low    | Nothing limited the invitation page's tries of an address.                                                                                                                                                                                                                            | Fix: limited by address and by token, as the other links are.                                                                                                                                     |
| P1-14.1             | medium | A reset of a template's words asked for its confirmation without comparing the version the editor had read, and the confirmation then carried the newer one, so it removed words saved meanwhile.                                                                                     | Fix: the version is compared before the question, and the confirmation carries the version that was posted.                                                                                       |
| P1-14.2             | low    | An override's text could hold an address on any host, which mail programs turn into a link.                                                                                                                                                                                           | Fix: an address in an override's text is one of the allowed origins.                                                                                                                              |
| P1-18-pages.1       | low    | The empty state of the questions' version and preview pages linked the list of seasons, which a Coordinator of one season cannot open.                                                                                                                                                | Fix: the link is drawn only for someone who may open it.                                                                                                                                          |
| X-system.1 to .4    | low    | Four openings made for a system value (the season's advance, the report figures, the contacts of a campaign's delivery, the outbox's insert) held for any session that wrote the value; the app's role could write it by hand. Each gave nothing a person's permission does not give. | Fix in one place: `ctx_system()` gives the value only in a session of a role that runs that context (the owner and a superuser pass). Every opening is then tied, the later ones too.             |
| X-suspended.1       | high   | A suspended person stayed in the roster sent to the chat service, as a leader if they held a staff role.                                                                                                                                                                              | Fix: left out of the roster, and the suspension asks for the roster's sending.                                                                                                                    |
| X-suspended.2       | high   | A season's announcements were mailed, noted and pushed to suspended people.                                                                                                                                                                                                           | Fix: left out of the recipients.                                                                                                                                                                  |
| X-suspended.3       | high   | A suspended Director kept receiving the notice that names who opened an application's sensitive groups, and the live System Admins then got none.                                                                                                                                     | Fix: left out; the fallback counts live Directors.                                                                                                                                                |
| X-suspended.4       | high   | A campaign's audience kept suspended people, and its delivery did not stop for one suspended after the scheduling.                                                                                                                                                                    | Fix: left out of the audience, and the delivery stops for them.                                                                                                                                   |
| X-suspended.5 to .8 | medium | Survey invitations and reminders by mail, a team's published assignment, task notices and the notice of an application's status still reached suspended people.                                                                                                                       | Fix: each list leaves them out, and no notice row is written for a suspended person, whoever writes it.                                                                                           |
| X-suspended.9       | medium | Pushes went to the stored devices of a suspended person.                                                                                                                                                                                                                              | Fix: none while suspended.                                                                                                                                                                        |
| X-suspended.10      | low    | A device that stays offline keeps its kept copies after its person is suspended.                                                                                                                                                                                                      | Left: the device cannot be reached; the copies go at its next contact with the server.                                                                                                            |
| X-suspended.11      | low    | A newsletter subscription made from a person's consent outlives the suspension.                                                                                                                                                                                                       | Left: the newsletter is what the public site shows, by address, with its own unsubscribe link.                                                                                                    |
| X-suspended.12      | low    | A role could be granted to a suspended person, and the waiting notice mailed.                                                                                                                                                                                                         | Fix: refused by name.                                                                                                                                                                             |

### H6, the fixes (2026-12-19)

Three SQL fixers in sequence and an app fixer, each read by a verifier. Each finding has a test that fails
with its fix taken out.

- 0075: `ctx_system()` gives a system value only in a session of a role that runs that context
  (`system_context_roles()` holds the table: the worker's jobs, the app's links and hooks, both for the
  newsletter's confirmation and the chat service; the owner and a superuser pass). The four openings of the
  review are closed by that one change, and none of them was re-created. Tests that wrote a worker's value
  in a session of the app's role were brought to a value that role runs.
- 0076: a suspended person is left out of the chat roster, the recipients of announcements, the notice of
  a sensitive read (whose fallback now counts live Directors), a campaign's audience and its delivery, the
  audience and reminders of surveys, a team's published assignment, the people a task is offered to and its
  notices, and the notice of an application's status; a trigger on the notification table writes no row for
  a suspended person, whoever asks; no push is claimed for one; a grant to one is refused by name.
- 0077: an invitation is accepted by an account whose provider holds the invited address, or, with no
  address at the provider, by typing it, compared inside the acceptance's own transaction; an acceptance by
  a typed address links no imported person; sending again asks for the right to grant before it compares
  the address, and its tries are limited; the invitation is read under the system context `role-invitation`;
  the invitation page is limited by address and by token.
- The app: a reset of a template's words compares the version before it asks; a text of an override refuses
  an address off the allowed origins, a backslash in one included; the empty states of a season's pages and
  of the lists of templates link the list of seasons only for someone who may open it (the verifier found
  the same link on ten more pages, and a test now reads every page of a season for it).

How two rulings were held: the roster without a suspended person is sent by the job's own round, within a
minute, since nothing in the code asks for a roster's sending; a campaign's skip of a suspended person is
recorded with the reason `refused`, the one an address that takes no mail has.

A second round, on what the verifiers found:

| What the verifiers found                                                                                                                                                                                                              | Ruling                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An acceptance by a typed address recorded the address as verified for the accepting account, so the address's real owner, signing in later with the provider holding it, was refused her address and her imported record              | An address verified by a link gives way to the provider: a contact says where its verification came from, and a claim the provider verified sets a link-verified contact of another person back to unverified and goes on (0078) |
| The grant form took the address of a suspended person's account for one nobody here uses, and invited it                                                                                                                              | Refused by name; nothing is sent                                                                                                                                                                                                 |
| A delegation to a suspended person was answered as a failure                                                                                                                                                                          | A named refusal                                                                                                                                                                                                                  |
| An address verified by a link counted among a person's own, so what is kept by address alone (contact messages, newsletter subscriptions) of its real owner went into a stranger's export and was removed with the stranger's erasure | It does not count until the provider verifies it (0078, `lifecycle_own_addresses`); until then staff handle such rows by hand                                                                                                    |

Left as it is: an invitation that was open before its address's person was suspended can be sent again (its
acceptance is refused), but not to a person without an account, whose address is refused by name since 0080; when an owner's sign-in and a link's acceptance of the same address fall in the same
moment, the owner may be refused once and is taken at the next try; roles the database gives by itself (the Missionary's on acceptance, a team's, the Alumni's)
are not refused for a suspended person; they open nothing while the suspension stands.

## Tests of the rules, written from the sentences

One tester per part, who did not build it, takes the lines of "The rules their builders named" one by one:
a line that an existing test already holds is left; otherwise a test is written from the sentence, with the
control beside it, and the rule is then taken out in a second copy of the tree to see the test fail. A rule
held by two layers (a policy and the function above it) fails its test only with both taken out; the
testers' notes say where. The files are named `rules-<part>*.test.ts`.

### The first five parts (2026-12-19)

| Part  | Tested | Already held | Not tested | What is owed                                                                                                                                                                                      |
| ----- | ------ | ------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2-11 | 21     | 2            | 1          | `application_opens_sensitive` and `c3_access_reason_give` under a one-permission delegation (they need an application's fixture).                                                                 |
| P2-14 | 23     | 0            | 0          | Nothing.                                                                                                                                                                                          |
| P4-02 | 20     | 2            | 0          | Nothing.                                                                                                                                                                                          |
| P4-06 | 15     | 2            | 0          | Nothing. The sentence on the erasure lane said one transaction; since 0064 it is a transaction each, which an earlier test holds.                                                                 |
| P1-13 | 17     | 0            | 6          | Six rules that live in a page's own code (the status page, the detail's redirects, the documents post, the file route, the export page, the season editor's action): tests through the built app. |

No test showed the code doing other than its sentence. Two sentences of the list were out of date and were
reworded: the order in which `asStaffSensitive` takes its contexts, and the erasure lane's transactions.

### Three more waves (2026-12-19 to 2026-12-23)

| Part  | Tested | Already held | Not tested | What is owed                                                                                    |
| ----- | ------ | ------------ | ---------- | ----------------------------------------------------------------------------------------------- |
| P2-01 | 15     | 0            | 2          | The posts of a merge and of a suspension, and who sees the suspension's form.                   |
| P1-18 | 19     | 2            | 0          | Nothing.                                                                                        |
| P2-03 | 29     | 1            | 0          | Nothing.                                                                                        |
| P2-04 | 19     | 2            | 0          | Nothing.                                                                                        |
| P4-01 | 15     | 0            | 1          | The dashboard's thank-you.                                                                      |
| P3-01 | 24     | 0            | 0          | Nothing.                                                                                        |
| P3-04 | 23     | 0            | 0          | Nothing.                                                                                        |
| P2-12 | 16     | 1            | 0          | Nothing.                                                                                        |
| P2-13 | 18     | 0            | 0          | Nothing.                                                                                        |
| P3-06 | 16     | 0            | 1          | The post of an expense kept on a device.                                                        |
| P3-07 | 21     | 1            | 0          | Nothing.                                                                                        |
| P2-08 | 21     | 2            | 0          | The state page's notice and that opening the unsubscribe page changes nothing are held in part. |
| P2-09 | 20     | 1            | 0          | Nothing.                                                                                        |
| P3-05 | 17     | 0            | 0          | Nothing.                                                                                        |
| P2-15 | 15     | 2            | 0          | Nothing.                                                                                        |
| P2-05 | 20     | 0            | 0          | Nothing.                                                                                        |
| P2-06 | 17     | 0            | 0          | Nothing.                                                                                        |
| P2-07 | 20     | 0            | 0          | Nothing.                                                                                        |
| P3-02 | 16     | 0            | 0          | Nothing.                                                                                        |
| P3-03 | 24     | 0            | 0          | Nothing.                                                                                        |
| P1-S3 | 13     | 0            | 1          | The return of the page of saved views after a post.                                             |

One test of these waves showed the code doing other than its sentence: the longest announcement (P2-08). Its rule is eight
paragraphs of 1,000 characters; the table also held the whole text to 8,000, the breaks between the paragraphs
included, and refused what the form took. 0079 lets the table take the longest text of the rule, and the form
writes one blank line between two paragraphs, so that the two bounds are one; the season's thank-you uses the
same check. A comment that named another refusal than an author gets for a second withdrawal of a testimonial
was brought to the code, and two sentences of the list that were out of date were reworded.

Since 0075 the digest's figures open in the worker's session alone, and the worker may run only those its two
emails read (the statuses, the visits and donations, the files, the mail, the suppressions, the probes); the
tests of P2-13 say so. A rule's line names the migration that first held it; a later migration may hold the latest definition of the
same function (0041, 0070 and 0071 re-created several). A test that takes a rule out does so in the latest.

### The last wave (2026-12-23)

| Part        | Tested | Already held | Not tested | What is owed                                                                                                |
| ----------- | ------ | ------------ | ---------- | ----------------------------------------------------------------------------------------------------------- |
| P4-07       | 15     | 0            | 0          | An event notice's delivery that skips its readers once the event is cancelled or gone from the public list. |
| P4-08       | 8      | 0            | 0          | Nothing.                                                                                                    |
| P4-09       | 18     | 3            | 0          | The refusal of an archive past 4 GiB.                                                                       |
| P2-10       | 16     | 0            | 0          | That a season's clone copies no message and no checklist: the test's season has none.                       |
| P1-S5       | 1      | 14           | 0          | Nothing.                                                                                                    |
| P1-14       | 15     | 0            | 0          | That the readers of the inbox's notices are those the database's functions name.                            |
| P2-02       | 21     | 0            | 0          | Nothing.                                                                                                    |
| P1-18 lang  | 8      | 0            | 0          | The menu of the control panel: it stays open on Escape and on a press outside.                              |
| P1-18 pages | 7      | 3            | 0          | Nothing; two of its lines are held by browser specs.                                                        |

No test showed the code doing other than its sentence. One sentence was out of date and was reworded: the sheet
of the site's header holds the language control always.
The rules of P1-20 and of 0080 have their tests from the slices themselves: those of 0080, and the later
corrections of P1-20, were each seen to fail with the rule taken out.

### The browser tests that were owed (2026-12-24)

Seventeen tests in five files of `tests/e2e/specs`, written from the documents and run in both browsers; each was
seen to fail with one line of the code changed.

| File                        | What it holds                                                                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `checklists.spec.ts`        | The rules read once a version and never a version not seen; the same press from two open pages; a tick made offline, stored later.             |
| `portal-resources.spec.ts`  | A resource for leaders and a missionary; a song moved in the panel and in the portal; a song kept for offline reading, gone after signing out. |
| `trip.spec.ts`              | A departure before the arrival; travel once the mission began; a contribution marked and undone; the T-shirt order.                            |
| `page-editor-rules.spec.ts` | A stale save; discarding a draft; a draft and an empty English text on the site; a schedule lost by a later change.                            |
| `language-menus.spec.ts`    | The site's lists on Escape and on a press outside; the panel's menu by keyboard, with the filter kept.                                         |

Found by them: in the control panel the account menu and its language list are plain `details` elements, which stay
open on Escape and on a press outside. No sentence of the documents asked otherwise; they change with the frame of
the panel. Found by photographing every page as each role: the money overview linked a treasurer to the budget's
page, which refuses who may not set it. The figures stay for them, without the link
(`apps/app/test/money-overview.render.test.ts`).

Not held by these: the panel's language menu on a phone, and the job that publishes a scheduled page seen from a
browser.

### The season's pictures and the new frames, what their second readers left open (2026-12-24)

- A photograph chosen for the pictures people share is not tied to the consent of who is in it: a consent withdrawn
  later does not take the photograph out. Staff take it out by hand (docs/handbook.md).
- A restore from a copy brings back photographs that were withdrawn after the copy was made.
- 0084 locks `season` while it adds its columns, without a `lock_timeout`.
- The drawing of a round was measured on macOS alone (peak resident size 259 to 348 MB). The worker's container has a
  limit of 256 MB; the first round on a server is to be watched.
- Two people adding a photograph at the same moment: about one in twelve gets the answer that the page is out of
  date, and the page sends it again.
- These places still have the older question, or none, before an act: a page's draft, the resource editor, email
  templates, the form builder, the inbox's routes, songs. Surveys were on this list until P1-23: the question before one
  is sent, closed or removed is the panel's sheet since.
- The panel's frame adds one transaction and up to nine counts to each page. It was not measured under load.
- The panel is in English for a person made by the first-admin command, or imported without a language, until that
  person chooses one: the column's default is English.

### A context that names a permission its person does not hold (2027-01-02)

- `plainContext` (packages/core/src/access/authorize.ts) gave whoever holds a permission only under a condition, or not
  at all, a context that reached nothing and still named the permission. Most policies and functions ask `ctx_for(name)`
  beside the place, so nothing opened; `fx_rate_writer()` asked the name alone, and with the guard of the route left
  out the post of a Director wrote a rate (0103_rate_writer.sql narrows the function).
- It gives the context of the person themselves now, which names no permission. A rule of the database that asks the
  name alone refuses them, whether or not it asks for the place as well.

## The page in our own frame (2027-01-02)

Every answer of both services says `frame-ancestors 'none'`. One address of `app` says `'self'` in its place:
`/admin/pages/[key]/canvas`, the page of the site as visitors will see it, which the page editor shows between the list and
the fields (`docs/slices/P1-23.md`, section 4, Website). It is the site's markup with the site's own style sheet, and two
style sheets in one document change each other, so it is a document of its own. The policy of each address is chosen in
`policyOf` of `apps/app/src/middleware.ts` (`framedByOwn` and `framesOwn` of `packages/core/src/http/headers.ts`).

- **Who is answered.** `content.manage` for the organisation, the guard of the editor: 401 for a visitor, and 403 for
  everybody else. An answer that is not the page (a refusal, a 404, a failure) keeps `frame-ancestors 'none'`.
- **Who may frame it.** This service alone. The pages that hold the frame (`/website`, `/website/[key]`, and the two
  addresses its forms post to) have `'self'` in `frame-src`; no other page has it, and these four are framed by nobody.
- **What it may do.** Its policy has `'none'` for `script-src`, `connect-src`, `form-action` and `frame-src`, and the
  frame's `sandbox` allows no scripts, no forms and no new windows. None of the site's scripts is in it, so nothing of it
  sends or counts. `web` counts the visits of a page where it answers it
  (`apps/web/src/page-visits.ts`), and the frame asks `web` for nothing.
- **What a press does.** What a part holds is `inert`; over each part lies one link that opens that part in the editor.
  The sandbox lets the frame move the page around it by a press of the person alone
  (`allow-top-navigation-by-user-activation`), and every address it leads to is the editor's own.
- **Why `allow-same-origin`.** After a save the editor's script, outside the frame, puts the part that changed into the
  frame and keeps where it was scrolled to. The frame runs no script that could use the origin the other way.
- **Its pictures** come from the private route of the pages (`/admin/pages/files/...`), under the same permission, and only
  three kinds of them: a picture that a revision of a page uses, one the reader sent and has not used yet, and the
  picture of the opening of a season visitors were told of, or that the reader prepares. Every other is a 404, so the id
  of a picture tells nobody of a season that is still a draft.

Held by `packages/core/src/http/framed-page.test.ts`, `apps/app/test/page-canvas.render.test.ts`, over HTTP by
`apps/app/test/page-editor.integration.test.ts`, and in a browser by `tests/e2e/specs/security-base.spec.ts`.

## Hardening review H7 (2027-01-02)

### H7, delegations and the lowest age

- A delegation rests while the person who gave it is suspended (`delegation_rests`, 0112): before, whoever a suspended
  person had delegated to, which may be a second account of theirs, went on under that person's role. `readActor` and the
  functions that ask the assignments past the context leave it out; nothing is written, so it comes back when the
  suspension is lifted, and a role a suspended person granted stays. The pages that list it say that it is paused and not
  why, since a Coordinator of one season is not told who is suspended. `packages/db/test/h7-delegation.integration.test.ts`
  names every function that counts an assignment without asking.
- That the lowest age can be worked out by trying birth dates in the form is written beside the setting in
  `docs/plan/03-data-and-permissions.md` as known and accepted. No code changed.

### H7, erasure of public copies

- The erasure of a person and the deletion of a season deleted the row of a published testimonial's photograph, and with
  it the names of its copies in the public store, so `/files/<name>` went on answering them and nothing could take them
  away. `lifecycle_free_assets` keeps those names in `erased_public_file` in the same transaction (0109), and the
  worker's erasure lane deletes each file under the lock of the public store, unless another published asset names it.
  A name is forgotten after its file is deleted, so one the store did not delete is tried again every minute, and that
  run is recorded as failed. The worker takes `FILES_PUBLIC_DIR` for this whether or not it draws the season's pictures;
  without it the names wait and the line `erasures carried out` says how many.
  `apps/worker/src/lifecycle/retention.integration.test.ts`, `packages/db/test/rules-p4-02.integration.test.ts`.
- Left: the copies of erasures carried out before 0109 have no name in the database. They are the files of the public
  store that neither `media_asset` nor `season_picture` names, to be looked for once on each server that has carried an
  erasure out. A private file the store does not delete is not tried again: its key is given to one run alone.

### H7, the words beside a person and the copies left public

- A page's card of a person was compared with the villages in its region alone, so the role, the words of the portrait,
  the heading over the people and what stands behind the name ("Ana, " and a village) took one. `villageFaults`
  compares each of them at a save, at a publication and when an hour is given, and refuses it beside its own field; the
  names of people are read for the question about secrets too. What somebody is called is not compared, a family name
  included: the comparison begins at the first mark or small word behind the name. A village written straight after a
  name, with nothing between, is therefore taken for a family name, and a family name with a small word in it ("de la")
  is compared from that word on. `apps/app/test/page-village.test.ts`, `apps/app/test/page-editor.integration.test.ts`.
- The words of a picture were read by nobody before visitors were. `gallery.publish`, and `gallery.save` of a picture
  that is on the site, ask when they name a village or what is still a secret (`namedInPicture`); publishing several
  leaves such a picture out and counts it, and its own page asks. `apps/app/test/pictures.render.test.ts`,
  `apps/app/test/website-library.integration.test.ts`.
- A public copy that the store did not delete, when a picture or a testimonial was taken off, was told to nobody. It
  is logged with the asset's id (`moving` in `components/showcase/actions.ts`), and so is one that a failed
  publication left. A picture that is down already is withdrawn again by the same act, which its page offers while the
  copy is there. `packages/db/test/rules-p2-09-showcase.integration.test.ts`.
- Left: the portrait of a testimonial its author withdrew is taken back by deleting the testimonial, after the line in
  the log. A page that was given its hour before this change goes out at it with the words it has, and the command that
  loads the first content publishes its pages without comparing them with the villages.

### H7, files

- A published file was sent with a cache life of a year, so a photograph taken off the site could be read at its address
  for as long in a network in front of the site. `publicFileHeaders` now says an hour, as the drawn pictures do. What a
  network took in before keeps its year until it is cleared once (`docs/deployment.md`, "Behind a content-delivery
  network", step 3), and a browser's own copy is out of reach. `packages/media/test/serve.test.ts`,
  `tests/e2e/specs/files.spec.ts`.
- Only `/apply` limited how many large bodies `app` holds in memory at once, so a few photographs of 25 MiB sent
  together could ask for more than its container has. `readUploadForm` now takes a place in the same room (27 MiB,
  `LARGE_BODIES`) for a body of more than 1 MiB, one for each person, and answers 503 with `Retry-After` when there is
  none. A caller names the person or says that it made room itself, so none can forget it. The place is given back when
  the body breaks off or is refused, and by the middleware when the route has answered or failed. A recording of 30 MiB
  is larger than the room and is taken when nothing else is held. The post of several pictures of the gallery, which
  only a browser without the page's script sends, may be as large as one picture and no longer as two.
  `apps/app/test/upload.test.ts`, `apps/app/test/middleware-limit.test.ts`,
  `apps/app/test/rules-p2-09.integration.test.ts`, `apps/app/test/page-files.integration.test.ts`.
- The picture of a task was given to its team as it was uploaded, with the place and the hour it was taken and the phone.
  `serveAttachment` gives its largest WebP copy, 409 while the copies are being made; a PDF is given as it was
  uploaded. `apps/app/test/rules-p3-05.test.ts`, `apps/app/test/rules-p3-05.integration.test.ts`.
- `/apply/<season>/photo` went on answering with the main picture of an archived season, which archiving takes off the
  site; it is 404 now. `apps/app/test/apply-one.integration.test.ts`.
- Left: whoever sends a large body slowly holds its place until the server ends the request, which Node does after about
  five minutes, and the large uploads of others wait for that time. Where the form of an open season asks for a file, a
  visitor needs no account for it, so one address can keep the office and the leaders from sending photographs; before
  this change it kept other applicants alone from sending files. A second room would close that and needs more memory: a
  form of 25 MiB, read through the same parser in a Node process of its own on a computer, took about 75 MiB more at its
  peak, three times its size as `limit.ts` says, and the container has 192 MiB. The container was not measured.

### H7, the parent's consent

- An applicant under 18 whose parent had said no could write another address and send the link there, and a yes from it
  stood over the no. `guardian_request_issue` answers `declined` once the details were written after the request that was
  declined (`guardian_once_refused`, 0110): the same parent is asked again as before, and the page leads to the team in
  place of "Ask again" and no longer to another address after a no. What staff record then counts; a no they record does
  not open the link to the new details, which would undo that no as it did the first.
  `packages/apply/test/guardian.integration.test.ts`, `apps/app/test/application.integration.test.ts`.
- An applicant could give their own address as the parent's and agree for them. No link goes to the mailbox the applicant
  has proven (`requestGuardianConsent`, `guardian_request_applicant`, 0110); the application is taken all the same, the
  page says that the team asks by phone or on paper, and the applicant's own phone is taken as the parent's. Beside a
  consent given by the link staff read that the applicant typed its address. `apps/app/test/record.render.test.ts`.
- A name of up to 100 characters took a web address, and the names of the applicant and of the parent begin the email to
  an address nobody has proven. `personName` (`packages/apply/src/core.ts`) refuses a name that holds `://`, `www.`, `@`
  or a dot with two letters right behind it, and the form asks for a space after the dot.
  `packages/apply/test/core.test.ts`.
- Left: a second mailbox of the applicant's passes for a parent's, and a false parent named at the first sending is not
  seen. Only the time the details were written is compared, so the same address typed again after a no leads to the team
  too, and an edit begun before a request and saved after it carries the earlier time. A link that was on its way to the
  applicant's own mailbox before this change can be answered until it ends. Between asking the same parent again and
  their answer the page still offers "Change the address", which leads to the team. A name that was sent before this
  change is not read again.

### H7, the sign-out on every device

- "Sign out of all" deleted the rows of the account and left the sign-in service's own session on each device, so one
  press on "Sign in" entered the account again without the password. The press now keeps its moment
  (`signed_out_everywhere`, 0111), and `createAuth` refuses, at the callback and at every read of a session, an
  authentication older than it or of no known time; the callback then begins a sign-in with `prompt=login`, back to the
  same address. The browser of the press leaves through the service's end of session, as the sign-out does.
  `apps/app/test/session.integration.test.ts`, `apps/app/test/step-up.integration.test.ts`,
  `packages/db/test/signed-out.integration.test.ts`, and the button with two devices in `tests/e2e/specs/session.spec.ts`.
- The suspension of a person, the handbook's other answer to a stolen device, left the same way back for the day it is
  lifted. It keeps the moment too (`endSessions`). `apps/app/test/session.integration.test.ts`.
- A session that was being renewed at that moment was written back by the session helper and lived on. The helper still
  writes it; the same read that renewed it refuses it and deletes its row. `apps/app/test/session.integration.test.ts`.
- A device went on being told of a person's notices after both sign-outs. The service worker ends the browser's
  subscription at both posts, and "Sign out of all" deletes the person's rows of `push_subscription` before the
  sessions. `apps/app/test/worker.test.ts`, `apps/app/test/rules-p2-12.integration.test.ts`.
- Left: the sessions at the sign-in service on the other devices stay alive, and another application that uses the same
  service would still take them. The moment is kept for 30 days after it last refused a session: a service set to keep
  its sessions longer needs a longer time, by a migration. A new `APP_SESSION_SECRET` forgets the moments. After the
  sign-out of one device alone, its row of `push_subscription` stays until the push service says that it is gone. An
  applicant's pass, which a mailed code gives without an account, is ended in the browser of the press alone; on another
  device it opens that application until its day is over.
