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

| Part                                                          | Owed                                                                                                                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-11 part 2 — the builder of a season's questions            | Its browser spec (the tests "in the browser" of docs/slices/P1-11.md, part 2) and the design pass of its pages.                                                                                                                           |
| P1-S2 — key dates page                                        | `tests/e2e/specs/calendar.spec.ts`: acceptance tests 12 to 17 of docs/slices/P1-S2.md.                                                                                                                                                    |
| P1-10 part 2 — the donate counter                             | The browser tests of the counter; a test of the pages that hand `from` on to their blocks.                                                                                                                                                |
| P1-07 part 3 — the support letter                             | Its browser test (acceptance test 25).                                                                                                                                                                                                    |
| P1-12 part 3 — applying                                       | The second reading of the texts changed after its review; its two lists of mutation checks; browser tests 33 to 38.                                                                                                                       |
| P1-13 part 1 — staff applications, the data and its functions | The blind tests of access (tests 6 to 27 of part 1, begun), the two reviews (access; the work), the mutation checks; the seed's five more invented applications; the second reading of `email.notice.c3_reason.*` and the export's words. |
| P1-13 part 2 — staff applications, the screens                | Everything: tests of the rules its builder names, review, readings, browser specs (acceptance tests of part 2).                                                                                                                           |
| P1-18 — the control panel and the language control            | Browser specs at 390, 820 and 1440 px; a review of the side bar against the permissions of every role; readings.                                                                                                                          |
| P1-14 part 2c — notices and the template editor               | Tests of the rules below, its browser spec (acceptance test 38), review, readings.                                                                                                                                                        |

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
- readOverview asks a number only when its page is seen; a failed read returns 'failed' and the others still return; the inbox count runs under addressed_to_actor: apps/app/src/panel/overview.ts
- seasonsByState lists states in SEASON_STATES order and leaves out states with no season: apps/app/src/panel/overview.ts
- Language links keep the page's parameters except JUST_DONE and lang; the current language has aria-current and a check: apps/app/src/layouts/frame.ts
- Panel throws when reached without a session and an actor (guard fault): apps/app/src/layouts/Panel.astro
- Browser: side bar from 1024 px, rail from 768 to 1023 px, tab bar below 768 px, 44 px targets on phones, no transition under prefers-reduced-motion: apps/app/src/layouts/panel.css

### P1-18 — the language control of the public site

- There is one language control per place (bar, sheet, footer), never a link or pill per language outside its list — apps/web/src/components/LanguageSwitch.astro
- Every row has hreflang and lang equal to its locale, only the current row has aria-current=true and a check, and the trigger names only the current language — LanguageSwitch.astro
- The list scrolls past eight rows (max-height 8 × target + padding, overflow-y auto) — LanguageSwitch.astro
- The bar trigger has the same width in every language (grid of all names) — LanguageSwitch.astro
- Escape inside an open list closes only that list and focuses its summary, and leaves the menu sheet open; a click outside closes every open list — LanguageSwitch.astro script
- Without a script the details still opens, and each row is a plain link to ?lang=<code> — LanguageSwitch.astro
- The footer list opens above its trigger and stays inside the screen; the bar list sits under the trigger at the trigger's width — LanguageSwitch.astro PLACE map
- The sheet holds the language control only when it has a page or donate (hasMenu); otherwise the footer is the only control on phones — SiteHeader.astro

### P1-13 part 2 — the screens of staff applications

- The selection takes 1 to 50 rows, each '<id>:<version>' once, plus a target status; anything else is 422 and changes nothing — actions.ts tickedRows/parseSelection
- Each ticked application changes in its own transaction under applications.decide; refusals of reason stale, move, own, consent, address, archived or not_found are collected, other errors end the run — actions.ts changeSelection
- All changed → 303 with done=status&count=n; some refused → 409 redraw naming each skipped application by name and reason — pages/admin/applications/status.astro
- A text search is posted and never written into an address; an invalid text is 422 with the text kept in its field — pages/admin/applications/index.astro, Search.astro
- Every link in the table (tiles, sort headers, pages, filters' clear, detail) keeps the rest of the view through viewQuery; select, open, done and the search text are never carried — paths.ts viewAddress/tableAddress
- A form is drawn only where its POST would pass the route's guard (mayUse mirrors the guard; conditions not held count as closed) — load.ts mayUse/tableRights/detailRights
- A group's way is plain, reason or none by authorize with its held conditions; none draws nothing, and one's own application gets none for every group — load.ts groupWay/detailRights
- A group is read only when open=<group> names it, or for notes held plainly; each read runs in its own asStaffSensitive transaction, and a failure draws 'failed' in that group only — load.ts readGroups
- asStaffSensitive takes a context without the reason first, then one with it; with neither it opens nothing — staff.ts
- Moves come from STAFF_MOVES minus Accept when consent is missing, and none for own or archived; the next step is in_review from submitted, accepted from in_review or waitlisted — moves.ts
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
- The season editor's Applications action is drawn only when applications.read opens that season — pages/admin/seasons/[season]/index.astro

### P1-18 — the pages moved into the panel (pages, resources, inbox, questions)

- The preview without ?revision= shows the draft if one exists, else the current revision, else 404; an out-of-form revision is still 404: components/page-editor/preview-read.ts defaultRevisionOf + pages/admin/pages/[key]/preview.astro
- The preview without ?lang= is drawn in the request's language; lang outside en/ro/es is 404: pages/admin/pages/[key]/preview.astro
- The page preview's band links (editor, history) and phone back link carry the editor language from ?editor=: pages/admin/pages/[key]/preview.astro (backPath)
- The questions preview's phone back link leads to the version in the editor's language: pages/admin/seasons/[season]/questions/[version]/preview.astro
- The inbox toolbar shows 'Show all messages' while a filter is on, or on an empty page beyond the last: pages/admin/inbox/index.astro offersAll
- The message page's h1 and title name the kind only; the .in-title line names the visitor: pages/admin/inbox/[id].astro
- Inbox and resource tables draw as cards below 1024 px (64rem): components/inbox/inbox.css, components/resource-editor/editor.css
- One primary per screen: Publish on the page editor with a draft, open-draft without one; Publish or else Save on a resource; New resource on the list; Add route on routes: the respective pages
- The questions publish is primary only when the draft changed: pages/admin/seasons/[season]/questions/index.astro
- The trail names: page name under /admin/pages/[key], resource title under /admin/resources/[resource], season name and 'Version N' under questions: the respective pages' names prop

### P1-14 part 2c — notices and the template editor

- noticesOf: the digest goes to whoever holds applications.read plainly for the organisation or for a season or team-season of theirs, and the alert to whoever holds inbox.manage for the organisation in any way; it must match readersOf/inboxReaders (packages/email/src/notifications.ts)
- switchNotice refuses a kind the person's roles do not bring and a malformed kind or enabled value with UnknownAction, and writes only under ownContext (apps/app/src/components/notifications/notices.ts)
- editableKey: a key outside the catalogue, a non-editable key, or a key that is not seasonBound at a season's level names no page (apps/app/src/components/email-templates/paths.ts)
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
