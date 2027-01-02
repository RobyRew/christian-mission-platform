# Progress — platform track

One row per slice of [docs/plan/08-phases.md](docs/plan/08-phases.md). The chat track keeps its own file.

**Status:** `todo` · `doing` · `review` · `done` · `blocked` (waits for the owner; the question is in the
notes) · `waiting` (built against a local stand-in until something outside arrives).
From 2026-12-12 (P-254): `built` — built and in use, with what it still owes (tests, reviews, readings,
browser specs) listed in [docs/hardening.md](docs/hardening.md).

An evidence line records a command and its result on a date. It makes no claim beyond that. A gate that could
not be run is recorded as not run, with the reason.

## Phase 0 — Foundations

| Slice                       | Status | Built by                                                                                                                                                                                            | Commit                                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0-01 Scaffold              | done   | orchestrator                                                                                                                                                                                        | `51a9ad9`                                                       | Spec: [docs/slices/P0-01.md](docs/slices/P0-01.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P0-03a Local database       | done   | orchestrator, tester, auditor                                                                                                                                                                       | `29ec8a5`, `cac3bbe`                                            | Spec: [docs/slices/P0-03a.md](docs/slices/P0-03a.md). I-17 answered on 2026-11-28                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| P0-02a Schema base          | done   | orchestrator, two testers, auditor, adversary                                                                                                                                                       | `7458e08`, `70286da`                                            | Spec: [docs/slices/P0-02a.md](docs/slices/P0-02a.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P0-03b Seed and CI database | done   | builder, tester, orchestrator, three reviewers                                                                                                                                                      | `ac2fa4f`                                                       | Spec: [docs/slices/P0-03b.md](docs/slices/P0-03b.md). The CI service came with P0-02a's second commit; this slice seeds it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P0-02b Permissions          | done   | orchestrator, two reviewers                                                                                                                                                                         | `ae9ba89`                                                       | Spec: [docs/slices/P0-02b.md](docs/slices/P0-02b.md). Five questions for the owner are under "Open for the owner" there; none stops a slice yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P0-02c Routes               | done   | orchestrator, three testers, two reviewers; part 2: three builders, three test writers, a browser-test writer, integrator, four reviewers, three fixers, two test writers after the mutation checks | `f3217b1`, `e203ba8`, `ee3c8d5`                                 | Spec: [docs/slices/P0-02c.md](docs/slices/P0-02c.md). Part 1: the manifest, the guard, the two tests of gate 3, the person of an account, the actor, the worker's resolver, the public site's routes. Part 2: the session of `app` with the session helper (sign-in, callback, sign-out, the provider's webhook, the second factor, the accounts a deployment admits), `/account` and `/admin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P0-04 Upstream              | done   | builder, orchestrator                                                                                                                                                                               | upstream: `84ef8c5`, `3e721d8`, `672c840`, `6f6754b`, `57d0247` | Spec: [docs/slices/P0-04.md](docs/slices/P0-04.md). Released on 2026-12-05 with the owner's word (D-50): the session helper at v0.3.0 and then v0.3.1, the calendar-file generator's package at 1.0.0, the design system at 0.5.0. The platform's lockfile names the released versions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P0-05 Identity              | done   | orchestrator                                                                                                                                                                                        | `41141ab`                                                       | Spec: [docs/slices/P0-05.md](docs/slices/P0-05.md). The script has run against a stand-in only; its first run against a provider is P0-07's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P0-06 Design pass 1         | done   | orchestrator, ui-builder, design-critic                                                                                                                                                             | `55b6e44`, `509d2a0`, `d3def73`                                 | Spec: [docs/slices/P0-06.md](docs/slices/P0-06.md). The owner chose the third concept (D-44). The theme is `packages/ui`; no application imports it yet (P1-05)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P0-07 Server                | doing  | orchestrator, drafter, four builders, four test writers, two more builders, integrator, five reviewers, four fixers, three test writers after the mutation checks                                   | `39605a5`, `83c6661`                                            | Spec: [docs/slices/P0-07.md](docs/slices/P0-07.md), in three parts, for staging on the owner's own servers (D-47 to D-51). Part 1 is built: the compose file of a server and its check, the `ops` image with the one-shot steps, the moved bootstrap, two more images in CI, the client address from ranges, the provisioning script's shared mode. Part 2 is on the owner's second server (D-51), which his infrastructure repository now sets up as a machine of its own, each outward step shown to him first; part 3 after the domain's zone is live at the content-delivery network. Needs I-12, P0-04 released (I-14 was answered on 2026-11-28: the repository is public). From P0-05: the first run of the provisioning script against the staging provider is `--dry-run`; the size of the blocked-domains list is tried there. From P0-02a: the server's provisioning takes large objects from `PUBLIC` in the platform's database and lets no role of the platform into `postgres` and `template1`, as the bootstrap does here. From P0-03b: the server's bootstrap marks the staging database `staging` and production with nothing (P-56), creates a database as `createDatabase` does (P-69), and calls `seed()` on staging with its own address; how production gets its first people and role assignments (A-09) is an instance step to propose there. From P0-09 (P-126): the worker's service is started again when it ends with a code other than 0, since an attempt that outlasts its lease ends it |
| P0-08 Email                 | done   | four builders, four testers, integrator, fixer, two reviewers, orchestrator                                                                                                                         | `60274b0`, `f416396`                                            | Spec: [docs/slices/P0-08.md](docs/slices/P0-08.md). The lane sends against the mail catcher of the tests; no provider account is used (P0-08b)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P0-08b Email on staging     | todo   |                                                                                                                                                                                                     |                                                                 | Needs P0-08, P0-07, I-19                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P0-09 Queue                 | done   | two builders, two testers, integrator, two fixers, three reviewers, orchestrator                                                                                                                    | `fe180c1`, `ef7958a`                                            | Spec: [docs/slices/P0-09.md](docs/slices/P0-09.md). The resolver of a person's actor came with P0-02c (`f3217b1`). One proposal for the owner is in the specification (Left open, 7): a limit on the time the image library may spend on one variant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P0-10 Security base         | done   | builder, three testers, four reviewers, orchestrator                                                                                                                                                | `a859b46`, `f30fa41`, `6a0efe5`, `c3ef41e`                      | Spec: [docs/slices/P0-10.md](docs/slices/P0-10.md), in three parts. Part A: the server each service runs, which refuses a path not in normal form before the framework reads it and sets the base headers; one content policy for each answer, the framework's hashes with what the deployment loads; the origin check in the guard and in the public site; the client's address, the token bucket and the request id. Part B: the audit writer, the record of reads, the counters of limits. Part C: the keys and the helpers of sensitive data. Gate 7 by four reviewers that did not write it, and what was changed for it, is in the spec's "After the review". From P1-10: `form-action` lists the payment provider's host for the pages of the public site (since `a859b46`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Phase 1 — Public site, season, applications

| Slice                                                          | Status | Built by                                                                                                                                                                                                                                                                                                                                                                 | Commit                                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-01 Season engine and editor                                 | done   | orchestrator, drafter, builders, test writers, reviewers; part 2: two builders, two test writers, a translator, two second readers, a browser-test writer with a design critic, four reviewers, three fixers, two mutation-check writers, three test writers after them                                                                                                  | `5d7e09a`, `a715b34`, `cdeeeff`, `8e6b60c`            | Spec: [docs/slices/P1-01.md](docs/slices/P1-01.md), in two parts. Part 1: the migration `0016_season.sql` (regions and the region scope of an assignment, the season's rules held by the database for every role, its history, costs, contacts and words, the start instant and the due state, the public views); the states, variables and remaining time in `packages/core/src/season`; `packages/season` (store, changes of state with the hero and the feature, the readiness check, the auto-advance, the public reading); the worker's job; variables in the public blocks. Part 2: the editor in `app` (the seasons, a season's page, its state, the feature, the hero's upload and preview, the regions screen) over `staff.ts`; `noindex` on every answer of `app`                                                                                                                                                                                                                                                                                                                                                  |
| P1-02 Roles                                                    | done   | orchestrator, four builders, seven testers, integrator, translator, two readers, six reviewers, two fixers, two writers of mutation checks                                                                                                                                                                                                                               | `3812742`, `c547006`, `03fff79`, `2f03e29`            | Spec: [docs/slices/P1-02.md](docs/slices/P1-02.md), in two parts. Part 1 is built: the rules of an assignment, the functions that grant, change, revoke, activate and list, the migration, the permission `roles.assign`, the context that names its permission. Part 2 is built, reviewed and fixed: the roles screen of the organisation and of a season, the step-up and the recent sign-in, the second-factor page, the activation from it and from the provider's event, the role messages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P1-03 Files and the image pipeline                             | done   | two builders, two testers, integrator, fixer, two reviewers, orchestrator                                                                                                                                                                                                                                                                                                | `f5364e6`, `2e2b729`                                  | Spec: [docs/slices/P1-03.md](docs/slices/P1-03.md). No route yet: the slices that show files add them. Until P0-09 the worker processes images on a timer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P1-04 Page content v1                                          | done   | orchestrator, four builders, four test writers, three test writers after the mutation checks, two integrators, four reviewers, five fixers                                                                                                                                                                                                                               | `e295df9`, `0d2b168`                                  | Spec: [docs/slices/P1-04.md](docs/slices/P1-04.md), in two parts. Part 1 is built: the block library (ten types, two modes, links, rich text), the tables and the view (`0014_page_content.sql`), drafts and revisions, publishing with its pictures, what the public site reads, the components, the preview page `/preview/blocks`, the route `/files/<name>`, two seeded pages. Part 2 (the editor in `app`, the upload, the preview of a draft) is built, with its mutation checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P1-05 Public shell                                             | done   | orchestrator, design-critic                                                                                                                                                                                                                                                                                                                                              | `aedb7cb`, `bcfc298`, `69e3139`, `0f0cd72`            | Spec: [docs/slices/P1-05.md](docs/slices/P1-05.md). The site has no page of its own yet; `/preview/shell` and `/preview/not-found` show the frame filled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P1-06 Home page (design pass 2)                                | done   | orchestrator, drafter, four builders, four test writers, integrator, two reviewers, fixers, two design critics                                                                                                                                                                                                                                                           | `084e88b`, `7690402`                                  | Spec: [docs/slices/P1-06.md](docs/slices/P1-06.md), one part: the home page needs no session. Built: the workspace `packages/home` (the composition by state, the facts, the countdown, the story, Prepare, the final call), the page `/`, the frame's featured season, the fixture database of the browser tests and the capture command. The hero loop waits for the owner's clip (Open 1); the photograph stands in. Chromium's budgets (decision 22) run in CI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P1-07 About, Mission, Rules & preparation, Get involved, legal | built  | orchestrator, drafter, eleven builders, seven test writers, three browser-test writers, integrators, six reviewers, a second reader of the words, three fixers, three test writers after the mutation checks                                                                                                                                                             | `c981e63`, `6ddd505`, `727161f`                       | Spec: [docs/slices/P1-07.md](docs/slices/P1-07.md), in three parts. Part 1 is built: the six pages (`/about`, `/mission`, `/rules`, `/get-involved`, `/privacy`, `/terms`) from one loader and one frame, the Mission page's season section, the block `rule_cards`, the packing list, the English drafts of the legal texts in `docs/legal`. Part 2 (the editor's card) waits for P1-04 part 2; part 3 (the support letter) follows. The design pass of the new pages (gate 8) is owed Part 3, the support letter on Get involved (migration 0027), is built; its browser test is owed (docs/hardening.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P1-08 Public resources and their admin                         | done   | orchestrator, drafter, eleven builders, seven test writers, three browser-test writers, integrators, six reviewers, a second reader of the words, three fixers, three test writers after the mutation checks; part 2: a builder, a test writer, a translator, two second readers, a browser-test writer with a design critic, two reviewers, a writer of mutation checks | `7ab89f3`, `5ed4690`, `6ddd505`, `1685d90`            | Spec: [docs/slices/P1-08.md](docs/slices/P1-08.md), in two parts. Part 1 is built: the migrations `0017_resources.sql` and `0020_resources_review.sql`, the workspace `packages/resources`, the readiness item, the page `/resources` with its filter. Part 2 is built, reviewed and fixed: the list, a resource and its items, the upload and the private file of `app`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P1-09 Contact page, form and inbox                             | done   | orchestrator, drafter, eleven builders, seven test writers, three browser-test writers, integrators, six reviewers, a second reader of the words, three fixers, three test writers after the mutation checks; part 2: a builder, a test writer, a translator, two second readers, a browser-test writer with a design critic, two reviewers, a writer of mutation checks | `7ab89f3`, `5ed4690`, `6ddd505`, `1685d90`            | Spec: [docs/slices/P1-09.md](docs/slices/P1-09.md), in two parts. Part 1 is built: the migrations `0018_contact.sql` and `0019_contact_readers.sql`, the workspace `packages/contact`, `/contact` and `/contact/location` with their guards and the bot check, the inbox's functions. Part 2 is built, reviewed and fixed: the inbox, a message with its replies and the list of routes in `app`, and `0026_contact_role_reach.sql`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P1-10 Donate and its counter                                   | built  | builder, tester, orchestrator                                                                                                                                                                                                                                                                                                                                            | `53efba4`, `727161f`                                  | Spec: [docs/slices/P1-10.md](docs/slices/P1-10.md). Part 1, the donate action in the frame, is built. Part 2 waits: the counter for P0-02b and a way to derive a country, the donate section for P1-04, P1-06 and P1-07, `form-action` for P0-10 Part 2, the counter behind `/donate` (migration 0028, P-250), is built; its browser tests are owed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| P1-11 Form engine and builder                                  | built  | three builders, three testers, integrator, fixer, two reviewers, orchestrator                                                                                                                                                                                                                                                                                            | `f5364e6`, `6460f13`, `727161f`                       | Spec: [docs/slices/P1-11.md](docs/slices/P1-11.md). Part 1, the engine, is built. Part 2 (the builder's pages, the audit entry on publishing, the first run of the browser script in a browser) waits for P0-02c and P0-10 Part 2, the builder of a season's questions under `/admin/seasons/[season]/questions`, is built; its browser spec is owed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| P1-12 Apply                                                    | built  | orchestrator, drafter, six builders, five test writers, two more builders, integrator, four reviewers, four fixers, three test writers after the mutation checks; part 2: two builders, two test writers, a browser-test writer and design critic, a documents writer, integrator, four reviewers, three fixers, two test writers after the mutation checks              | `11c1035`, `e203ba8`, `229072e`, `2600c6e`, `727161f` | Spec: [docs/slices/P1-12.md](docs/slices/P1-12.md), in three parts. Part 1 is built: the workspace `packages/apply` (the steps and their checks, phones, ages, consents, the form token, the key ring, the application's start, saves, sending and withdrawal, a person for an account, the guardian's link), the queries of the four sealed kinds, a message to a sensitive address in the outbox and the lane, the readiness items, the seed's two applications, and `0024_application_review.sql`. Part 2 is built: the guardian's page `/guardian/[token]` of `app` (the four answers in the request's language, one page for every link that cannot be used, the post's guards, the read recorded) and `app`'s frame `App.astro` for every page of `app`, with `ORG_NAME` and the C3 keys in `app`'s settings. Part 3 (the pages under `/apply`) adds the guardian email's delivery state (ruling 29) Part 3, the pages under `/apply` and `/applications` (migration 0030, rulings 39 to 80), is built; the readings of its changed texts, its mutation checks and browser tests 33 to 38 are owed.                    |
| P1-13 Staff applications                                       | built  |                                                                                                                                                                                                                                                                                                                                                                          | `e3fbdf5`                                             | Needs P1-12, P1-02 Spec: [docs/slices/P1-13.md](docs/slices/P1-13.md). Part 1 (migration 0031, `packages/apply/src/staff`, `packages/sheet`) and part 2 (the screens under `/admin/applications`: the table, one application, the export, the reasons) are built in the control panel. Owed: the tests of access, the reviews, the mutation checks, the seed's five more invented applications, the browser specs (docs/hardening.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P1-14 Transactional templates, daily digest, contact alerts    | built  | orchestrator, drafter, five builders, three test writers, integrator, two reviewers, two fixers                                                                                                                                                                                                                                                                          | `73d9c5a`, `4bd2a66`, `7cd9e81`, `727161f`, `e3fbdf5` | Spec: [docs/slices/P1-14.md](docs/slices/P1-14.md), in four parts. Part 1 is built: the catalogue of thirteen templates with their words in English, Romanian and Spanish, rendering and queuing in the sender's transaction, the overrides and their store, the provider's code emails on the base template, the choice of notices, the staff addresses, the choice of recipients, the digest's and the alert's messages and the planning of alerts. Part 2a after P1-12 (the digest's job), 2b after P1-09 (the alerts' job), 2c after part 2 of P0-02c (the settings page and the template editor). Carried here from P0-05 and P0-06: the provider's verification emails in the platform's design (decision 14) and the theme's values written out in emails (decision 13) Parts 2a and 2b, the daily digest and the alerts of contact messages (migration 0029, P-251), are built; part 2c (the settings page and the template editor) is next. Part 2c is built: `/settings/notifications` and the template editor at the organisation's level and at a season's (ruling 21). Owed: its browser spec and the readings. |
| P1-15 Romanian and Spanish complete; content; redirects        | doing  | orchestrator, drafter, six builders, a writer of the browser test, a writer of the documents, second readers, integrator, five reviewers, five fixers, two re-readers, three writers of mutation scripts                                                                                                                                                                 | `e754296`, `1d4e58b`                                  | Spec: [docs/slices/P1-15.md](docs/slices/P1-15.md), in two parts. Part 1 is built: the ledger of second readings and the tests of the three languages, the content tool (`check`, `load`, `report`) with its invented bundle and `docs/content-bundle.md`, the redirects' table and middleware step, the footer's social links; every Romanian and Spanish text is recorded as read. Not built in part 1: the sign-in pages' Romanian phrases and CSS (decisions 14 and 15), which wait for the owner's word to read the identity provider's published source. Part 2 (the owner's bundle, the run against a real provider, the load into production) waits for I-03, I-09, I-13, I-15, P0-07 and P1-17                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P1-18 The control panel and the one language control           | built  | orchestrator, builders                                                                                                                                                                                                                                                                                                                                                   | `e3fbdf5`                                             | Spec: [docs/slices/P1-18.md](docs/slices/P1-18.md) (P-252, P-253). The shell of 05 §7, brought forward from P2-02. Built: `layouts/Panel.astro`, the manifest `src/panel/nav.ts`, the kit `src/components/panel` (docs/panel.md), the overview and "More", every page under `/admin` moved into it, and one language control in `app` and on the public site. Owed: browser specs at three widths, a review of the side bar against the roles, the readings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P1-19 The application on one page, no account first            | built  | orchestrator, drafter, two builders, three testers, two reviewers, two fixers                                                                                                                                                                                                                                                                                            |                                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P1-22 The clearing out                                         | doing  | orchestrator, builders, a second person for each parcel                                                                                                                                                                                                                                                                                                                  |                                                       | Spec: [docs/slices/P1-22.md](docs/slices/P1-22.md) (P-297). Built: step 2 (the decisions with Undo and migrations 0085 to 0088, Today of the office, the record beside its list, the question before an act, the page editor, what waits on a phone) and the first half of step 7 (Get ready, About us, Donate). Left: the steps the document lists as open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P1-23 The one app                                              | doing  | orchestrator, builders, a second person for each parcel                                                                                                                                                                                                                                                                                                                  |                                                       | Spec: [docs/slices/P1-23.md](docs/slices/P1-23.md) (P-298). Built: step A (light, dark and the device's choice; the one frame and its menu; the door at the root; fields that complete; moving people between teams by dragging and by a menu; Your settings; the header of the site). Left: steps B to F.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P1-24 The secret of the teams                                  | doing  | orchestrator, builders, a second person for each parcel                                                                                                                                                                                                                                                                                                                  |                                                       | Spec: [docs/slices/P1-24.md](docs/slices/P1-24.md) (P-299). The locks of the database are being built.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P1-16 Launch readiness                                         | doing  |                                                                                                                                                                                                                                                                                                                                                                          | Review H7 and its corrections (docs/hardening.md)     | Needs P1-01…P1-15, P0-07, P0-08b, I-20                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P1-17 Production                                               | todo   |                                                                                                                                                                                                                                                                                                                                                                          |                                                       | Needs P1-16, I-05, I-06, I-09; the owner decides                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P1-S1 Testimonials and gallery pages (stretch)                 | doing  | orchestrator, drafter                                                                                                                                                                                                                                                                                                                                                    | `11c1035`                                             | Spec: [docs/slices/P1-S1.md](docs/slices/P1-S1.md), in two parts. Part 1 (the migration `0025_showcase.sql`, the workspace `packages/showcase`, the two public pages, the two blocks of the home page) needs no session; part 2 (the admin screens) waits for part 2 of P0-02c 2026-12-13: the workspace, the two public pages and the admin screens are built with P2-09 (migration 0040, not 0025; P-262); the two blocks of the home page are not built.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P1-S2 Key dates list (stretch)                                 | built  | orchestrator, drafter                                                                                                                                                                                                                                                                                                                                                    | `e754296`, `727161f`                                  | Spec: [docs/slices/P1-S2.md](docs/slices/P1-S2.md), one part: `/calendar` lists the key dates of every public season. Built after part 1 of P1-07. A stretch slice is built when no slice above it in the phase can move (the spec's Conflicts, 8) The page `/calendar` is built; its browser spec is owed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P1-S3 Newsletter box and confirmation (stretch)                | built  | builder, orchestrator                                                                                                                                                                                                                                                                                                                                                    | `11c1035`, `d36cad0`                                  | Spec: [docs/slices/P1-S3.md](docs/slices/P1-S3.md), one part, built after part 1 of P1-09 and part 2 of P1-12, whose frame of `app` its two link pages use. The migration is `0027_newsletter.sql` 2026-12-13: built with migration 0046 on the table the campaigns made (P-268). Owed: docs/hardening.md.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P1-S4 Saved views (stretch)                                    | built  | builder, orchestrator                                                                                                                                                                                                                                                                                                                                                    | `d36cad0`                                             | Needs P1-13 Spec: [docs/slices/P1-S4.md](docs/slices/P1-S4.md). Saved views of the applications table (migration 0046, P-268). Owed: docs/hardening.md.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Phase 2 — Portal and operations

| Slice                                                         | Status | Built by              | Commit    | Notes                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------- | ------ | --------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2-01 People directory, historical import, churches list      | built  | builder, orchestrator | `e60925f` | Needs P1-13 Spec: [docs/slices/P2-01.md](docs/slices/P2-01.md). The directory, a person's page, merging, suspension, the churches and the import command (migration 0032, P-255), with the seed's further invented people and applications. Owed: docs/hardening.md.                                                                                       |
| P2-02 Portal shell, install, dashboard, the applicant's area  | built  | builder, orchestrator | `e60925f` | Needs P1-12 Spec: [docs/slices/P2-02.md](docs/slices/P2-02.md). `layouts/Portal.astro` and its manifest (docs/portal.md), `/home`, `/more`, the account's pages, a person's data requests with `/admin/requests` (migration 0034), the web app manifest, generated icons, the offline page (P-256). Not built: a list of devices. Owed: docs/hardening.md. |
| P2-03 Locations, teams, functions, assignment board           | built  | builder, orchestrator | `e60925f` | Needs P1-13; by 2027-04-01 Spec: [docs/slices/P2-03.md](docs/slices/P2-03.md). Locations, teams, functions, the assignment board by form posts, publishing with its email, a participant's team page (migration 0033). Not built: dragging on the board; the Team tab of the portal. Owed: docs/hardening.md.                                              |
| P2-04 Travel form, contributions, T-shirt summary             | built  | builder, orchestrator | `d615eec` | Needs P2-03, P1-11 Spec: [docs/slices/P2-04.md](docs/slices/P2-04.md). A person's travel form in the portal, staff's arrivals and departures, contributions with their totals by currency, the T-shirt order with its sheet (migration 0035, P-257). Owed: docs/hardening.md.                                                                              |
| P2-05 Resources by level, songs, offline reading              | built  | builder, orchestrator | `d615eec` | Needs P2-02, P1-08 Spec: [docs/slices/P2-05.md](docs/slices/P2-05.md). A level on each resource, songs with lyrics, chords and a recording, set lists, the portal's resources and its offline reading; the Team tab (migration 0036, P-258). Owed: docs/hardening.md.                                                                                      |
| P2-06 Checklists and rules acknowledgement                    | built  | builder, orchestrator | `d615eec` | Needs P2-02 Spec: [docs/slices/P2-06.md](docs/slices/P2-06.md). Checklists and the acknowledgement of the rules from the published Rules page, with staff's progress tab of a season (migration 0037, P-259). Owed: docs/hardening.md.                                                                                                                     |
| P2-07 Events, calendar views, feeds                           | built  | builder, orchestrator | `d615eec` | Needs P2-02, P0-04 Spec: [docs/slices/P2-07.md](docs/slices/P2-07.md). Events with their audiences, the portal's calendar as list and month, a person's private feed, the public calendar's events and file (migration 0038, P-260). Owed: docs/hardening.md.                                                                                              |
| P2-08 Campaigns, starter templates, announcements             | built  | builder, orchestrator | `d615eec` | Needs P1-14, P2-03 Spec: [docs/slices/P2-08.md](docs/slices/P2-08.md). Campaigns from two starters with audiences, preview, test and schedule, announcements on the dashboard, the newsletter notice of a season, the unsubscribe page, the worker's delivery job (migration 0039, P-261). Owed: docs/hardening.md.                                        |
| P2-09 Testimonial submission, gallery, social sync            | built  | builder, orchestrator | `a1fa677` | Needs P1-03, I-07 Spec: [docs/slices/P2-09.md](docs/slices/P2-09.md). A person's testimonial in the portal with its consents, moderation and the gallery in the panel, the public testimonials and gallery pages (P1-S1), the frame of the social sync with a stand-in reader (migration 0040, P-262). Owed: docs/hardening.md.                            |
| P2-10 Full block editor; season clone                         | built  | builder, orchestrator | `a1fa677` | Needs P1-04, P1-01 Spec: [docs/slices/P2-10.md](docs/slices/P2-10.md). A scheduled publication of a page with its worker job, and the clone of a season (migration 0041, P-263). The two teaser blocks are not built. Owed: docs/hardening.md.                                                                                                             |
| P2-11 Delegation, role editor, notification settings          | built  | builder, orchestrator | `a1fa677` | Needs P1-02 Spec: [docs/slices/P2-11.md](docs/slices/P2-11.md). Delegation of a role or of one permission, the role editor, a season's digest switch (migration 0042, P-264). Owed first: a review of access, docs/hardening.md.                                                                                                                           |
| P2-12 In-app notifications and web push                       | built  | builder, orchestrator | `a1fa677` | Needs P2-02 Spec: [docs/slices/P2-12.md](docs/slices/P2-12.md). Notifications with a bell in both layouts, their list and settings, web push with its delivery job (migration 0043, P-265). Not tried on a phone. Owed: docs/hardening.md.                                                                                                                 |
| P2-13 Statistics, audit explorer, system panels, health email | built  | builder, orchestrator | `a1fa677` | Needs P1-13 Spec: [docs/slices/P2-13.md](docs/slices/P2-13.md). Statistics with the season comparison and visits, the audit explorer, the system panels, the probe, the health and statistics emails (migration 0044, P-266). Owed: docs/hardening.md.                                                                                                     |
| P2-14 Chat in the portal                                      | built  | builder, orchestrator | `f7604ef` | Needs P2-02, P2-03, C0; by 2027-04-15 Spec: [docs/slices/P2-14.md](docs/slices/P2-14.md). The Chat tab with the frame, the ticket, the provisioning job, the gates, reset requests and the badge, against a stand-in of the service (migration 0047, P-269). Not run against the real service. Owed: docs/hardening.md.                                    |
| P2-15 The links between the parts (added 2026-12-13)          | built  | builder, orchestrator | `29b15c1` | Spec: [docs/slices/P2-15.md](docs/slices/P2-15.md). An application's team, travel and contribution on its staff page, a leader's read of travel, the dashboard's "Waiting for you", four blocks of the library, limits of the feed and the unsubscribe page, the clone's categories (migration 0056, P-278). Owed: docs/hardening.md.                      |

## Phase 3 — Money, tasks, surveys, offline writing

| Slice                                          | Status | Built by              | Commit    | Notes                                                                                                                                                                                                                                                                       |
| ---------------------------------------------- | ------ | --------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P3-01 Budgets, allocations, advances, expenses | built  | builder, orchestrator | `f7604ef` | Needs P2-03 Spec: [docs/slices/P3-01.md](docs/slices/P3-01.md). Budgets, allocations, advances, categories, expenses and their revisions; a leader's money pages in the portal and the money group of the panel (migration 0048, P-270). Owed: docs/hardening.md.           |
| P3-02 Receipt capture                          | built  | builder, orchestrator | `44ef334` | Needs P3-01, I-04 Spec: [docs/slices/P3-02.md](docs/slices/P3-02.md). The capture card of a new expense in the portal and the panel, photographs as private files, the code's link parsed, a typed reader with a stand-in (migration 0051, P-273). Owed: docs/hardening.md. |
| P3-03 Exchange rates and conversion            | built  | builder, orchestrator | `44ef334` | Needs P3-01 Spec: [docs/slices/P3-03.md](docs/slices/P3-03.md). Rates by day, the job that fetches the bank's, a rate entered by hand, the conversion kept with each revision of an expense (migration 0052, P-274). Owed: docs/hardening.md.                               |
| P3-04 Review, reconciliation, closing, export  | built  | builder, orchestrator | `29b15c1` | Needs P3-01, P3-02, P3-03 Spec: [docs/slices/P3-04.md](docs/slices/P3-04.md). The review queue, a team's reconciliation, the season's close, the summary with contributions as income, the export pack (migration 0053, P-275). Owed: docs/hardening.md.                    |
| P3-05 Tasks                                    | built  | builder, orchestrator | `d36cad0` | Needs P2-03 Spec: [docs/slices/P3-05.md](docs/slices/P3-05.md). A team's tasks in the portal as three columns or a grouped list, "My tasks", a leader's pages, the season's Tasks tab in the panel, the due notices job (migration 0045, P-267). Owed: docs/hardening.md.   |
| P3-06 Offline writing and sync                 | built  | builder, orchestrator | `29b15c1` | Needs P3-01, P3-05, P2-06 Spec: [docs/slices/P3-06.md](docs/slices/P3-06.md). The device's queue of writes in the portal's worker, the server's once-per-key rule, /portal/sync (migration 0054, P-276). Owed: docs/hardening.md.                                           |
| P3-07 Surveys and the leader evaluation        | built  | builder, orchestrator | `f7604ef` | Needs P1-11, P2-03; by 2027-07-10 Spec: [docs/slices/P3-07.md](docs/slices/P3-07.md). Surveys written with the questions builder, sent, answered in the portal, their results and sheet (migration 0049, P-271). Owed: docs/hardening.md.                                   |

## Phase 4 — After the mission

| Slice                                                                          | Status | Built by              | Commit    | Notes                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ------ | --------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P4-01 Thanks state, archive, alumni access                                     | built  | builder, orchestrator | `f7604ef` | Needs P2-02 Spec: [docs/slices/P4-01.md](docs/slices/P4-01.md). The thank-you of a season, the Alumni role at archiving, a past season's page in the portal (migration 0050, P-272). Owed: docs/hardening.md.                                                                                                                                                      |
| P4-02 Data lifecycle                                                           | built  | builder, orchestrator | `29b15c1` | Needs P2-13 Spec: [docs/slices/P4-02.md](docs/slices/P4-02.md). The export of a person's data, the erasure with its page and job, the retention job and its periods, the handling of a request (migration 0055, P-277). The season-wide deletion is not built. Owed first: a review, docs/hardening.md.                                                            |
| P4-03 Season comparison statistics                                             | built  | builder, orchestrator | `a1fa677` | Needs P2-13. The season comparison is a page of the statistics of P2-13 (P-266). Owed: docs/hardening.md.                                                                                                                                                                                                                                                          |
| P4-04 Rehearsal: clone the season for 2028                                     | doing  | orchestrator          |           | Needs P2-10. 2026-12-14: rehearsed on the local harness in WebKit, signed in as the seed's System Admin: the clone page of Summer Camps 2027 came prefilled for 2028, its post made the draft season and led to its page. The owner's own run on staging, and what he then finds missing in the draft, are owed.                                                   |
| P4-05 Camp logistics board                                                     | todo   |                       |           | Only if the owner asks                                                                                                                                                                                                                                                                                                                                             |
| P4-06 The gaps the builders named (added 2026-12-14)                           | built  | builder, orchestrator | `eacd23b` | Spec: [docs/slices/P4-06.md](docs/slices/P4-06.md). The deletion of one season's personal data, the retention of sync rows and of captures never joined, survey reminders by a job, the expense's way to its review, the dashboard's row for refused writes, a Treasurer and a minor in the seed (migration 0057, P-279). Owed first: a review, docs/hardening.md. |
| P4-07 More gaps the builders named (added 2026-12-14)                          | built  | builder, orchestrator | `b06a874` | Spec: [docs/slices/P4-07.md](docs/slices/P4-07.md). Event reminders by a job, subscribing again, a survey's notifications, delegation emails, several gallery pictures in one post, an event told to the subscribers, Alumni at a claim (migration 0058, P-280). Owed: docs/hardening.md.                                                                          |
| P4-08 The owed notices (added 2026-12-14)                                      | built  | builder, orchestrator | `c9c1801` | Spec: [docs/slices/P4-08.md](docs/slices/P4-08.md). The `role.activated` email to whoever granted or delegated a role that becomes active, task notifications that can be muted, Alumni at a merge of an imported record (migration 0059, P-281). Owed: docs/hardening.md.                                                                                         |
| P4-09 Romanian letters in the PDF, the export pack as a job (added 2026-12-14) | built  | builder, orchestrator | `c9c1801` | Spec: [docs/slices/P4-09.md](docs/slices/P4-09.md). The money report embeds Inter, so Romanian and Spanish letters print whole; the export pack of receipt photographs is made by a worker job, with its page in the money group (migration 0060, P-282). Owed: docs/hardening.md.                                                                                 |

## Evidence

### P0-01 Scaffold

Gates 3, 4, 8 and 9 of `08-phases.md` do not apply: the slice has no route with a guard, no user-facing text,
no interface and no list view. Gate 5 applies to pages and the slice has none; the accessibility helper's own
tests run with gate 6.

- 2026-11-25 · `npm ci` in a fresh export of the staged files · exit 0
- 2026-11-25 · `npm run lint` · exit 0
- 2026-11-25 · `npm run format:check` · exit 0
- 2026-11-25 · `npm run check:deps` · exit 0
- 2026-11-25 · `npm run typecheck` · exit 0
- 2026-11-25 · `npm run test:unit` · exit 0 · 24 tests in 7 files
- 2026-11-25 · `npm run build` · exit 0
- 2026-11-25 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 12 tests
- 2026-11-25 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-25 · `git check-ignore private gitdir` · printed both paths
- 2026-11-25 · each built service started with `node .` from a directory holding only its `package.json` and
  `dist`: `web` and `app` answered `/healthz` with 200; `worker` logged `started`, and `stopped` after SIGTERM,
  exit 0
- 2026-11-25 · gate 7, the closed checklist of `04-security-privacy.md` §7, by a reviewer that did not write
  the slice: items 2 and 3 pass; items 4 to 9 not applicable; item 1 is carried to P0-02c (see its row)
- 2026-11-28 · in CI, run 46086882533 on `d28681e`: the three images built, scanned for vulnerabilities, started as a deployment starts them and probed; the browser tests in WebKit and Chromium · every job succeeded
- Could not run on the development machine: `infra/docker/service.Dockerfile`. It has no container runtime;
  the images are built in CI.

### P0-04 Upstream

The work is in two other repositories, committed there and not pushed. Gates 3 to 6, 8 and 9 of `08-phases.md`
do not apply: the slice adds no route, text, page or list view to this repository.

Session helper, commit `84ef8c5` in its repository:

- 2026-11-25 · `npm run typecheck` · exit 0
- 2026-11-25 · `npm test` · exit 0 · 63 tests in 7 files, 12 of them on the PostgreSQL store
- 2026-11-25 · `npm run check:dist` after the commit · exit 0
- 2026-11-25 · the store with its expiry check loosened, then with its retry removed: one test failed each
  time, and all 12 passed again on the committed source

Calendar-file generator, commit `672c840` in its repository:

- 2026-11-25 · `npm run check` · exit 0
- 2026-11-25 · `npm test` · exit 0 · 258 tests in each of three time zones
- 2026-11-25 · `npm run check:ics-package` · exit 0 · the tarball was installed into an empty directory,
  generated a calendar there and type-checked a consumer
- 2026-11-25 · `astro build` of the application · exit 0

Both:

- 2026-11-25 · a closed-checklist review of each change by a reviewer that did not write it, and a second
  reader for every point raised: 7 points held (the store's expiry check, three missing tests, one README
  sentence in each repository, application-only constants in the package) and were changed before the
  commits; 1 did not hold
- Not run: the store against a PostgreSQL server and the `pg` driver. The development machine has no
  PostgreSQL (I-17); the tests use an engine inside the test process.
- 2026-12-05 · the owner's word (D-50, the answer to I-18). Session helper: `npm run typecheck`, `npm test`
  (63 tests) and `npm run check:dist` · exit 0 each; its PostgreSQL store tried against a PostgreSQL 19
  server with the `pg` driver (load, expiry, upsert, prune, per-user drop, forty saves at once, a missing
  table, an identifier out of form) · every case as expected; `84ef8c5` pushed and tagged `v0.3.0`
- 2026-12-05 · session helper `3e721d8`, tagged `v0.3.1` with the owner's second word: `getSession` also
  gives the moment a session signed in, which part 2 of P0-02c compares the second factor with. Its test
  failed before the change and again with the change replaced by the moment of the read · typecheck, 63
  tests and `check:dist` · exit 0 each
- 2026-12-05 · calendar-file generator: `npm run check` (0 errors), `npm test` (258 tests) and the tarball
  check · exit 0 each; the package directory split and tagged `ics-generator-v1.0.0`; installed from that
  tag into an empty directory, where it exports the two generators
- 2026-12-05 · design system: its contrast check · exit 0; `6f6754b` tagged `v0.5.0` (the version and the
  changelog date, the source of the second release candidate); its configuration package `57d0247` tagged
  `v0.5.0`, tracking it
- 2026-12-08 · session helper `3495d6e`, tagged `v0.4.0` with the owner's word: a fresh sign-in
  (`prompt=login`, `max_age=0`), `acr_values`, and `authenticatedAt`, `acr` and `amr` on the session, for
  the step-up of P1-02 part 2 · its CI on the tag · success
- 2026-12-11 · session helper `1f22f17`, tagged `v0.4.1` with the owner's word: `sanitizeReturnTo` also
  replaces with `/` a `returnTo` holding a backslash or a control character (U+0000–U+001F, U+007F). P1-02's
  access review found `/auth/sign-in?returnTo=/%09/evil.example` leading to `evil.example` after a sign-in.
  Its two new tests failed on `v0.4.0` · typecheck, 81 tests and the build · exit 0 each; its CI on `main`
  and on the tag · success. `apps/app` and `tests/e2e` take `v0.4.1` from the commit that adds this line

### P0-05 Identity

Gates 3, 4, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text to translate, no page and
no list view. Gate 5 applies to pages and the slice has none.

- 2026-11-25 · `npm run lint` · exit 0
- 2026-11-25 · `npm run format:check` · exit 0
- 2026-11-25 · `npm run check:deps` · exit 0
- 2026-11-25 · `npm run typecheck` · exit 0
- 2026-11-25 · `npm run test:unit` · exit 0 · 128 tests in 15 files
- 2026-11-25 · `npm run build` · exit 0
- 2026-11-25 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 14 tests
- 2026-11-25 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-25 · the bundled script, started with `node .` from a directory holding only its `package.json`
  and `dist`, against the stand-in: `--dry-run` sent 0 writes; the first run sent 6 and exited 0; the second
  sent 0 and reported every resource unchanged; an unknown argument and an empty environment each exited 2
- 2026-11-25 · gate 7, the closed checklist of `04-security-privacy.md` §7, by a reviewer that did not write
  the slice, with two further reviewers (secrets and reconciliation; specification and plan) and a second
  reader for every point raised: 18 points held and were changed before the commit, 8 did not hold. A second
  round over the changed code found the ten changes in place and raised 3 more points, all changed.
- Not run: the script against a real identity provider. None exists for this deployment before P0-07, and
  the owner's other instance serves other applications.
- 2026-11-28 · in CI, run 46086882533 on `d28681e`: the three images built, scanned for vulnerabilities, started as a deployment starts them and probed; the browser tests in WebKit and Chromium · every job succeeded

### P0-06 Design pass 1

Part 1, the concepts. They are instance material and are not in this repository.

- 2026-11-25 · `npm run lint` · exit 0
- 2026-11-25 · `npm run format:check` · exit 0
- 2026-11-25 · `npm run check:deps` · exit 0
- 2026-11-25 · `npm run typecheck` · exit 0
- 2026-11-25 · `npm run test:unit` · exit 0 · 128 tests in 15 files
- 2026-11-25 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 21 tests,
  7 of them on the screenshot tool
- 2026-11-25 · `node tools/screenshots.ts` against a page served on this machine · exit 0 · 12 files, the
  first viewport and the whole page at each of the six review widths
- 2026-11-25 · the orange of the existing logo read from its file: `#f8981d`; white on it 2.21:1, ink
  `#1d1d1f` on it 7.61:1
- 2026-11-25 · 714 photographs viewed on 21 contact sheets; 38 proposed to the owner
- 2026-11-25 · three concepts built as static pages outside the repository, each by a builder that did not
  see the others
- 2026-11-25 · each concept loaded in WebKit at 375×667 in English and Romanian: the apply action inside the
  first viewport and 52 to 54 px high in all six loads; 0 requests to other hosts; no sideways scroll; no
  script error
- 2026-11-25 · two review rounds by a reviewer that built none of them, on screenshots at the six review
  widths (moving, reduced motion, Romanian), with one round of changes between: the ranking was the same
  both times, and the second round left 5, 5 and 6 points open on the three concepts, which go to the owner
- Not done: the hero video. The development machine has no tool that cuts video; the concepts use a
  photograph.

Part 2, the theme. Gates 3, 4, 6 and 9 of `08-phases.md` do not apply: the slice adds no route, no text to
translate, no page and no list view. Gates 5 and 8 apply to pages and interfaces, and the theme holds values
and no component.

- 2026-11-26 · `npm run lint` · exit 0
- 2026-11-26 · `npm run lint:theme` · exit 0 · no finding
- 2026-11-26 · `npm run format:check` · exit 0
- 2026-11-26 · `npm run check:deps` · exit 0
- 2026-11-26 · `npm run check:contrast` · exit 0 · 125 combinations: the lowest of the 94 for text 4.62:1,
  the lowest of the 31 for a mark or a line 3.27:1
- 2026-11-26 · `npm run typecheck` · exit 0
- 2026-11-26 · `npm run test:unit` · exit 0 · 390 tests in 22 files
- 2026-11-26 · `npm run build` · exit 0
- 2026-11-26 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 21 tests
- 2026-11-26 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-26 · `npm ci`, `npm run check` and `npm run build` in a fresh export of the staged files · exit 0
  each
- 2026-11-25 · the same text set in the system font and in Inter, in WebKit: with the weight axis alone,
  display text at 40 to 96 px set 5 to 9% wider than the system font; with the optical-size axis, 99 to 102%
- 2026-11-25 · the cut font loaded in WebKit: no character of a sample of the three languages fell back to
  another font; the ten figures had one advance under `tabular-nums`; the third concept at 375×667 kept its
  English headline on two lines and its apply action inside the first viewport in English and Romanian,
  with no sideways scroll
- 2026-11-26 · sample prose in the three languages, in both fonts, at the body and the small size, in
  WebKit: in a column of 27 em, 50 to 59 characters to a line on average and 64 in the longest line; in a
  column of 65ch, 84 to 94
- 2026-11-26 · the font face with its range, in WebKit: with the system font first the file was not
  requested, for Latin text or for text holding another script and an emoji; with the served font first it
  was requested once
- 2026-11-26 · 38 deliberate breakages of the theme, the token reader, the contrast list, the font script
  and the lint rule, most of them in a fresh export: each made at least one test fail, and the tests passed
  again on the unchanged source
- 2026-11-26 · gate 7 and the review of the slice, by reviewers that did not write it, with a second reader
  for every point raised. Round one (theme against the plan, the tools, the records including the checklist
  of `04-security-privacy.md` §7): 24 points, 19 held. Round two, over the changes: 15 points, 15 held; the
  lint rule was then rewritten to parse style sheets. A last pass over the rewritten rule and the theme: 7
  points, 6 held. All 40 were changed before the commit; the 6 that did not hold were preferences or cases
  already recorded
- Not run: the theme in a page of an application. No application imports it yet; that and the first check
  of the computed tokens in a browser are P1-05's.
- Not run: the font face in Chromium or Firefox, where a browser may walk the font list for a character the
  system font lacks. The development machine has WebKit only; the range in the font face is what keeps the
  file from being fetched for such a character.
- 2026-11-28 · in CI, run 46086882533 on `d28681e`: the three images built, scanned for vulnerabilities, started as a deployment starts them and probed; the browser tests in WebKit and Chromium · every job succeeded
- 2026-11-28 · found while P1-11's package was set up: nothing type-checked the components of `packages/ui`,
  since `tsc` reads no `.astro` file and `astro check` ran in the two services only. `astro check` now runs
  in `packages/ui` too. It found one error, in `Button.astro`: one element took the attributes of a link
  or of a button. The button now tells the two apart by the address in its types and draws one element for
  each

### P1-05 Public shell

Gates 3 and 9 of `08-phases.md` do not apply: the slice adds no route with a guard (the public site's
routes enter the manifest with P0-02c) and no list view.

- 2026-11-28 · `npm run check` · exit 0 · 510 unit tests in 30 files; 125 contrast combinations, none below
  its minimum
- 2026-11-28 · `npm run build` · exit 0
- 2026-11-28 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 118 tests
- 2026-11-28 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-28 · `npm ci`, `npm run check`, `npm run build` and the browser tests in a fresh export of commit
  `0f0cd72`, on other ports · exit 0 each · 510 and 118 tests
- 2026-11-28 · 30 deliberate breakages of the frame in that export (the middleware, the head, the bar, the
  language switch, the preview pages, the cookie, the resolver, the theme's two additions), in three batches;
  two that a batch could not tell apart were run again alone: each made at least one test fail
- 2026-11-26 · the Romanian and Spanish words read by a second reader each: no change in Romanian, one in
  Spanish (`shell.donate`), made
- 2026-11-26 · gate 7 and the review of the slice, round one, by a reviewer that did not write it, with the
  points of `04-security-privacy.md` §7 that apply in its checklist and a second reader for every point: 8
  points, 7 held and were changed
- 2026-11-26 and 2026-11-28 · round two, over the changes: 8 points. Its second reader did not run (a usage
  limit); each point was reproduced in the main loop instead. 7 were changed; the eighth, redirects the
  adapter writes from a path on its own account, is carried to P0-10
- 2026-11-26 · gate 8: screenshots at the six review widths, moving, with reduced motion and in the three
  languages, checked against `05-design.md` §9 by a critic that built none of it. Round one: 12 points, all
  changed. Round two: 10 of the 12 settled on the images, and 4 new points, all changed
- Not looked at by a critic: what was changed after round two (the language list of the bar, the edge of the
  last control, the outline of the current language). The two rounds of `05-design.md` §8 are spent; the
  browser tests measure these points
- Not checked: the safe areas on a phone with a notch; the blur of the glass, which WebKit's screenshots do
  not draw
- 2026-11-28 · in CI, run 46086882533 on `d28681e`: the three images built, scanned for vulnerabilities, started as a deployment starts them and probed; the browser tests in WebKit and Chromium · every job succeeded

### P1-10 Donate and its counter

Part 1. Gates 3, 4 and 9 of `08-phases.md` do not apply: no route with a guard, no new text, no list view.

- 2026-11-28 · `npm run check` · exit 0 · 514 unit tests in 31 files
- 2026-11-28 · `npm run build` · exit 0
- 2026-11-28 · `npm run test -w @platform/e2e` (WebKit, iPhone 14 viewport, one worker) · exit 0 · 151 tests
- 2026-11-28 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-26 · the donate form of the organisation's present site read from its front page: a post to the
  provider's `cgi-bin/webscr` with `cmd=_s-xclick` and a hosted button id, beside the provider's image button
  and a one-pixel image
- 2026-11-28 · built by a builder and a test writer working at once from the specification, then brought
  together by an integrator, which changed four tests that named the menu button in English on Romanian and
  Spanish pages
- 2026-11-28 · gate 7, the points of `04-security-privacy.md` §7 that apply, by a reviewer that wrote none
  of it: no point raised. A second reviewer, against the specification: 3 points; 2 held (two tests that
  could not fail) and were changed; the third named files of another slice
- Gate 8, not run on screenshots by a critic: the action takes the classes of the link it stands for, and a
  browser test compares its font, colour, height and padding with the links beside it. The bar, the open
  menu and the language list were looked at once in the main loop
- Not run: the form against the provider. The tests stop the request before it leaves the machine; that the
  provider accepts this form for this button is read from the present site, which carries it
- 2026-11-28 · in CI, run 46086882533 on `d28681e`: the three images built, scanned for vulnerabilities, started as a deployment starts them and probed; the browser tests in WebKit and Chromium · every job succeeded

### P0-03a Local database

Gates 3 to 6, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text, no page and no list
view.

- 2026-11-28 · `brew install postgresql@19` · exit 0 · PostgreSQL 19.0
- 2026-11-28 · `npm run db:setup` from nothing · exit 0 · a cluster at
  `/opt/homebrew/var/mission-platform-postgres`, the server on `127.0.0.1:5440`, the role `migrator` (it may
  log in and nothing more) and the database `platform` that it owns (UTF-8, the built-in `C.UTF-8` locale)
- 2026-11-28 · `npm run check`, which now ends with the integration tests · exit 0 · 556 unit tests in 33
  files; 12 integration tests in 2 files against the local server
- 2026-11-28 · `npm run build` · exit 0
- 2026-11-28 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-28 · `node --env-file=.env packages/db/src/cli.ts migrate` · exit 0; without the address · exit 1;
  with an unknown command · exit 2
- 2026-11-28 · the tests were written from the acceptance list by a tester that did not see the
  implementation. Two were changed afterwards: the attributes of `migrator`, after the role lost the right
  to create roles (P-47), and an address without a host, which is compared as text because the URL standard
  does not read it
- 2026-11-28 · gate 7 by a reviewer that did not write the slice, on its first commit: 8 points, all held
  and were changed in the commit after it. `reset` looked at the migration address and dropped through the
  superuser's; the two directory settings reached a shell with more than a path allows; a migration with a
  `COMMIT` of its own was not caught; `.env` was narrowed after the password was written; two tests could
  not fail (the password in an error, the creation of a role); three sentences said how the code behaves
  instead of what was changed, one of them in the commit message, which was written again
- 2026-11-28 · after those changes, on the tree that also holds P0-02a: `npm run check` · exit 0 · 583 unit
  tests in 34 files; 44 integration tests in 8 files
- Not run: the runner bundled into an image, and the bootstrap on a server (P0-07); the PostgreSQL service
  in CI (P0-03b)

### P0-02a Schema base

Gates 3 to 6, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text, no page and no list
view.

- 2026-11-28 · `npm run db:reset` · exit 0 · the four migrations applied to a new database
- 2026-11-28 · `npm run check` · exit 0 · 583 unit tests in 34 files; 44 integration tests in 8 files
  against the local server
- 2026-11-28 · `npm run build` · exit 0
- 2026-11-28 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-11-28 · the tests of the roles, the record tables, the context and the three tables were written from
  the acceptance list by two test writers that did not see the implementation. One of them found a gap
  before the migration was first committed: a season's name without English was let in, since a check that
  is null passes. Changed in the tests afterwards: rows that lacked a required column, a parameter used as
  two types, and updates that named the identity column, which the server refuses before it looks at a
  right or runs a trigger
- 2026-11-28 · gate 7 by a reviewer that did not write the slice, on its first commit: 8 points. 7 were
  changed: the triggers of the record tables fire always; a context is written whole, refuses a connection
  that is in a transaction and takes one connection out of a pool; a function names its sibling with its
  schema; a translated text is checked whole; bounds on keys, lists, fields and filters; the specification
  names the index and the length checks, and the commit message was written again. 1 was not: what `PUBLIC`
  keeps on languages and types, with the reason in the specification
- 2026-11-28 · a second reviewer tried to get past the rules on a database of its own, as each role: 8
  points. 5 were changed: a context belongs to the transaction that wrote it; a record's actor is its
  context's and a service names no actor, time or number; no role creates large objects; no role of the
  platform is let into `postgres` and `template1`. 3 are recorded in the specification as what row security
  here does not do (code that runs its own SQL as `app_rw` can write any context) or as accepted (row counts
  in statistics, a held cursor)
- 2026-11-28 · after both reviews: `npm run check` · exit 0 · 589 unit tests in 35 files; 64 integration
  tests in 9 files · `npm run build` · exit 0 · `npm audit --audit-level=high` · exit 0
- 2026-11-28 · in CI, run 46086497708 on `70286da`: the check job with its PostgreSQL service, the
  bootstrap, the migrations and the 64 integration tests · succeeded (the three image jobs of that run
  failed at `npm ci`; `d28681e` gave the build stage a compiler, and run 46086882533 on it succeeded whole)
- Not run: the policies against a session of a service (P0-02c brings the session and builds the context);
  the roles on a server (P0-07)

### P0-03b Seed and CI database

Gates 3 to 6, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text, no page and no list
view.

- 2026-11-28 · `npm run db:setup` on the development machine · exit 0 · the database marked `development`;
  `person 8 inserted`, `season 1 inserted`, `role_assignment 4 inserted`; run again, 0 of each
- 2026-11-28 · the builder and the test writer worked from the contract at the same time, neither seeing the
  other's work; an integrator brought the two together
- 2026-11-28 · gate 7 by a reviewer that did not write the slice: 3 points, all changed. The first was that
  the check "this address leads to this machine" read the first `host` parameter of an address while the
  driver connects to the last, so an address could pass it and lead elsewhere; addresses are now read with
  the driver's own reader (P-67)
- 2026-11-28 · found in the main loop before the first commit: two test files that call the bootstrap
  failed one run in two with "tuple concurrently updated" (P-68); the CI cluster and the local one had
  different locales (P-69); the seeded season was open for registration before its opening date; the tool's
  unit tests sat in the package
- 2026-11-28 · a second review of those changes, by two reviewers: one tried the local-only check against
  the driver with a client that sends nothing and found no address that passes it and leads elsewhere; 6
  points between them, all changed. A refused reset had already dropped the database; the seed's guard left
  the record tables out; an error carried the address it could not take apart; the bootstrap's lock ended
  before its last step; two tests could fail only in CI; an address naming a missing certificate file was
  refused in misleading words
- 2026-11-28 · each change of the second round taken out in turn (the reset's checks, the records in the
  guard, the bootstrap's lock): the test written for it failed, and passed again with the change back
- 2026-11-28 · `npm run test:integration` three times in a row after the lock · exit 0 each time · 98 tests
  in 11 files
- 2026-11-28 · `npm run check` · exit 0 · 698 unit tests in 39 files; 98 integration tests in 11 files
- 2026-11-28 · `npm run build` · exit 0 · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities
  reported
- 2026-11-28 · in CI, run 46107117181 on `ac2fa4f`: every job succeeded. The check job bootstraps with the
  mark `ci`, migrates, seeds and runs the integration tests, on a cluster with its image's locale and with
  the superuser reached over TCP with a password
- Not run: the seed on staging (P0-07)

### P0-02b Permissions

Gates 4, 5, 8 and 9 of `08-phases.md` do not apply: the slice adds no text, no page and no list view. Gate 3
(the route manifest test and the route-by-role matrix test) is P0-02c's; this slice gives it the harness.

- 2026-11-28 · the tables of `docs/plan/03-data-and-permissions.md` §4 and §5 are read by a test as they are
  written and compared with the code: the 11 roles, who staff are, who can grant what, and the 363 cells of
  the matrix with their words
- 2026-11-28 · gate 7 and a review of fidelity to the plan by two reviewers that did not write the slice,
  one of them trying the decisions with scripts and a database of its own: 17 points. Neither found an
  actor, a permission and a target for which `authorize` allowed what the matrix refuses. Three changed the
  design: a context of a transaction could not tell a limited way from a plain one (P-111); a role held in
  a team or a region did not reach what the plan gives it of a season (P-110); a row whose moment could not
  be read counted (P-112). The rest are in the specification's "After the review"
- 2026-11-28 · a test written for one of those changes failed: the trigger that was to keep a role's kinds
  of scope did not see the assignments when the owner of the tables asked, since row security hides them.
  The rule is a foreign key (P-106)
- 2026-11-28 · 42 changes taken out of the code and the migration one at a time, in two rounds: a test
  failed for each, and passed again with the change back
- 2026-11-28 · in CI, run 46111978043 on `6460f13`: every job succeeded (the check job with its PostgreSQL service; the browser tests in WebKit and Chromium; the three images built, scanned and started, the worker's with `sharp` encoding AVIF and WebP in it)
- Not run: `authorize` behind a route and a session (P0-02c); a policy of a real table that holds a
  condition (the first table with one, P1-12 or P1-09)

### P1-03 Files and the image pipeline

Gates 3 to 5, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text, no page and no list
view.

- 2026-11-28 · two builders and two test writers worked from the contract at the same time, none seeing
  another's work; an integrator settled their disagreements against the contract
- 2026-11-28 · gate 7 and a contract review by two reviewers that did not write the slice: 11 points. 10
  were ruled and carried out by a fixer, each with a test that was seen to fail without the change: a
  failing run removed variants after letting go of the row; an image that could not be processed stood
  first in the work list for good; a header above the library's own pixel limit ended `decode`; the decoded
  format was not held to the accepted one; a publication that failed half way left public copies; an upload
  inside a caller's transaction; temporary files left for good; a key's type. 1 is accepted with its reason
  (links planted inside a store's own directory)
- 2026-11-28 · in CI, run 46111978043 on `6460f13`: every job succeeded (the check job with its PostgreSQL service; the browser tests in WebKit and Chromium; the three images built, scanned and started, the worker's with `sharp` encoding AVIF and WebP in it)
- Not run on the development machine: the container image (no container runtime); it is built, scanned and
  started in CI, where the worker's image imports `sharp` and encodes AVIF and WebP
- Not run: an upload from a browser, and from an iPhone (P1-04); the stores on a server's volumes (P0-07)

### P1-11 Form engine and builder (part 1)

Gate 3 does not apply to part 1: it adds no route. Gate 8 (the critic's pass on screenshots) waits for the
first page that draws the fields: the builder's preview of part 2, or the application (P1-12).

- 2026-11-28 · three builders and three test writers worked from the contract at the same time, none
  seeing another's work; an integrator settled every disagreement in a test, none in the code
- 2026-11-28 · gate 7 and a contract review by two reviewers that did not write the slice: 9 points, all
  ruled and carried out by a fixer, each with a test that was seen to fail without the change. The payload
  went past the framework's escaping, through a helper that marks a text as markup: it is an attribute now.
  A message written when a field is left was not announced; an error that belongs to no question was drawn
  nowhere; a date field let the browser's own check speak first; the patch of an update was an open record
- 2026-11-28 · the lead reversed one of its own rulings before the build: a text that begins a tag is
  refused, since APL-12 says "no HTML accepted" (P-91)
- 2026-11-28 · in CI, run 46111978043 on `6460f13`: every job succeeded (the check job with its PostgreSQL service; the browser tests in WebKit and Chromium; the three images built, scanned and started, the worker's with `sharp` encoding AVIF and WebP in it)
- Not run: the browser script in a browser. Its tests run it against a stand-in document; its first run in
  a browser is part 2's browser test

### The gates of the three, together

- 2026-11-28 · on one tree holding P0-02b, P1-03 and P1-11 part 1: `npm run check` · exit 0 · 1766 unit
  tests in 63 files; 325 integration tests in 20 files · `npm run build` · exit 0 ·
  `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported · the browser tests in WebKit · 151
  passed
- 2026-11-28 · the three were then split into a commit each by their files; the trees between them were
  not gated one by one
- 2026-11-28 · `npm run lint` ended with "JavaScript heap out of memory" on the development machine (8 GB),
  where Node's own limit is about 2 GB; the script gives it 4 GB (`70519d8`)

### P0-09 Queue

Gates 3, 4, 5, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no text, no page and no list
view.

- 2026-11-28 · built from the contract by two builders and two test writers at the same time, none seeing
  another's work, and brought together by an integrator, with the gates of their own directories only
- 2026-11-28 · gate 7 by two reviewers that wrote none of it: 11 points, 4 of them medium. All were ruled
  on (the specification's "After the review"; P-124 to P-128). One ruling was changed before it was carried
  out: an idle-in-transaction limit of 60 seconds on a handler's connection would have ended the session
  under a large image, since image processing holds a row locked while it encodes; the limit of a handler's
  connection is its job's lease
- 2026-11-28 · tried on the local server, with a script that is not in the repository: a connection taken
  from a pool, ended by the server at its idle-in-transaction limit while nothing listened to it, ended the
  Node process with an uncaught exception; with a listener the next statement on it was refused and the
  process went on
- 2026-11-28 · a fixer carried the rulings out; a reader that wrote none of it checked the result against a
  closed list of twelve points and found six (two tests that could not fail, the rest low); a second fixer
  carried those out. Both fixers report, for each ruling, the change taken out once and a test failing
  without it
- 2026-11-28 · in CI, run 46129111802 on `fe180c1` (the contract) and run 46135672868 on `f3217b1` (the
  queue and the routes): every job succeeded, the worker's image started with no database among them
- Not run: an overrun of `run` from end to end with a real handler (its parts are: the loop's overrun
  under a lease of 10 seconds, the function that waits for a signal or an overrun, `run` with a queue the
  test gives, and `main` started as a process for its two other ways out); the worker under a restart
  policy (P0-07); a person's job queued by a route (no route queues one yet)

### P0-02c Routes (part 1)

Gates 4, 5, 8 and 9 of `08-phases.md` do not apply: the slice adds no text, no page and no list view.

- 2026-11-28 · gate 3: the manifest test fails for a file under the pages without an entry and for an
  entry without a file, in `app` and in `web`; the route matrix runs the guard for every entry, each of the
  6 methods, the 18 personas and the two targets (216 comparisons over the manifest, which holds one
  route, and 1512 over a fixture with every kind of guard), against an outcome computed from the guard's
  kind and `expectedAccess`, which knows nothing of `authorize`
- 2026-11-28 · the code is the lead's; the tests were written from the contract by three test writers that
  did not see the code. With them, 3 of the 347 tests of the three workspaces failed at first, each by a
  fault of its own; the support function of the matrix also held the rule on the second factor as the
  contract had it before it was made narrower, and was brought in step
- 2026-11-28 · 76 changes taken out of the code one at a time: a test failed for 74, after the tests that
  were missing were added; the other two each take out one of two checks that guard the same thing
- 2026-11-28 · the migration of the account lookup was tried on a throwaway database as each role before
  it entered the tree: `app_rw` finds a person by an account; `web_ro` and `worker_rw` are refused the
  function; `migrator` reads `person` and can neither change nor add a row
- 2026-11-28 · gate 7 by two readers that wrote none of it. The reader of access and security named no
  breach over ten points, and one note; the reader of the contract and the tests found five points (two
  tests that could not fail, three low). All are ruled in (the specification's "After the review")
- 2026-11-28 · in the browser tests the built `app` answers 404 with the guard's own body for an address
  that is no route, and 405 with `Allow` for a method its health route does not name
- 2026-11-28 · in CI, run 46135672868 on `f3217b1`: every job succeeded (the check job with its PostgreSQL
  service; the browser tests in WebKit and Chromium; the three images)
- Not run: the guard behind a session (part 2 brings the session); a region or a team as a parameter of a
  route (they have no table yet, P-52)

### The gates of the queue and the routes, together

- 2026-11-28 · on one tree holding P0-09 and part 1 of P0-02c: `npm run check` · exit 0 · 1974 unit tests
  in 71 files; 501 integration tests in 26 files · `npm run build` · exit 0 ·
  `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported · the browser tests in WebKit · 155
  passed
- 2026-11-28 · the queue was committed first, from the same tree, with its own files and its own part of
  three files both slices changed; the tree between the two commits was not gated by itself

### P0-08 Email

Gates 3, 8 and 9 of `08-phases.md` do not apply: the slice adds no route, no page and no list view.

- 2026-11-28 · the migration was tried on a throwaway database as each role and context before it entered
  the tree: who may queue, what the lane and bounce handling read and change, the content emptied at a final
  state, the queuer's column after a person is deleted
- 2026-11-28 · built from the contract by four builders and four test writers, none seeing another's work,
  and brought together by an integrator that changed only tests. The 5-hour limit and then a loss of the
  network stopped the workflow twice; it was resumed each time and its finished work kept
- 2026-11-28 · gate 7 by two reviewers that wrote none of it. Security: 2 points, one high (the address
  rule let two spellings name one mailbox, past the suppression list and the limit per address) and one
  medium (two lanes at once counted the budget and the limit without each other). Contract and tests: 5
  points. All ruled on (the specification's "After the review"; P-152, P-153); the lead changed the
  migration's rule, a fixer the code and the tests, and reports for each ruling the change taken out once
  and a test failing without it
- Not run: delivery through a provider (P0-08b, I-19); STARTTLS required towards a host other than the
  loopback address, and the `tls` and `timeout` forms of an error, against a real server (the catcher listens
  on the loopback address only); `stop()` closing the lock's connection after its 8 seconds; the template in
  mail clients, in light and dark (P1-14)

### P0-10 Security base (part B, and the first step of part A)

- 2026-11-28 · part B is the lead's code; its tests were written from the contract by a test writer that
  did not see it (95 tests; one failed at first: a filter may hold a whole number as its digits, ruled in).
  33 changes taken out of the code and the migration one at a time: a test failed for each
- 2026-11-28 · the counters' migration was tried on a throwaway database before it entered the tree: one
  statement adds a hit and gives the count, the past window's row goes, two hits at once count two, the
  public site's role is refused
- 2026-11-28 · the helpers of part A were written by a builder and their tests by a test writer that did
  not see them (486 tests, 4 failed at first and were changed by the lead: an origin written with the slash
  that ends it is taken and written without it; the control characters U+0080 to U+009F are refused when
  they come escaped). 49 changes taken out one at a time: a test failed for 48, after the tests that were
  missing were added; the other one is refused by a second rule as well
- 2026-11-28 · the first whole run of the browser tests failed: the header policy held `default-src
'self'`, and a browser enforces every policy an answer carries, so the public site's scripts were refused.
  The header now holds only what a meta policy cannot carry and where a form may post (P-155); the loading
  directives wait for the framework's hash policy
- Not run when this part was committed: gate 7 by a reviewer that did not write it; the path rule and the
  base headers in the served services (see the second step of part A below); the origin check behind a
  served route that takes a write (the sign-out, part 2 of P0-02c)

### The gates of the email and of the security base's first parts, together

- 2026-11-28 · on one tree holding P0-08 and what is built of P0-10: `npm run check` · exit 0 · 2805 unit
  tests in 86 files; 624 integration tests in 32 files · `npm run build` · exit 0 ·
  `npm audit --audit-level=high` · exit 0 · the browser tests in WebKit · 159 passed
- 2026-11-28 · the email slice was committed first, from the same tree, with its own files and its own part
  of two files both changed; the tree between the two commits was not gated by itself
- 2026-11-28 · in CI, run 46165911829 on `a859b46`: every job succeeded (the check job with its PostgreSQL
  service; the browser tests in WebKit and Chromium; the three images, the worker's with the mail lane off
  and `app`'s with its origin). Run 46136162466 on `0966c18`, which held the email's contract, succeeded too

### P0-10 Security base (part C: the keys and the helpers of sensitive data)

- 2026-11-28 · part C is the lead's code (08: the C3 helpers are changed only by whoever leads the build).
  Its tests were written from the contract by a test writer that did not see it: 22 unit tests and 33
  integration tests, none failing at their first run
- 2026-11-28 · 30 changes taken out of the code and the migration one at a time. A test failed for 28
  after the lead added 9 integration tests (a ring loaded under another master key, a kind whose key was
  retired and not replaced, a wrapped key copied to another row, a key retired and changed in one
  statement). The other two are the kind in a seal's binding and the kind check of a key: each refuses
  what the other refuses
- 2026-11-28 · the keys' migration was tried on a throwaway database before it entered the tree: 21 cases
  (the rights of each role, the refusals of the guard trigger, one active key for a kind)
- 2026-11-28 · `npm run check` · exit 0 · 2827 unit tests in 88 files; 671 integration tests in 33 files ·
  `npm run build` · exit 0. The browser tests were not rerun: only `packages/db` changed
- 2026-11-28 · in CI, run 46167569991 on `f30fa41`: every job succeeded
- Not run: the helpers against the five tables of 03 §2, which arrive with P1-12 (the tests make a table
  of their own); a service reading the master key from its settings (P1-12)

### P0-10 Security base (the second step of part A: the server, the base headers, one policy)

- 2026-11-28 · both built services, started with `node .` through the server that wraps the adapter:
  `curl --path-as-is` with eleven paths out of normal form · 400 from each, no `Location`; the base headers
  on a page, a file of the build, the probe and the robots file; `Strict-Transport-Security` from `app`
  started with an https origin, and none with an http one; a second start on a taken port wrote
  `server error` with `EADDRINUSE` and ended
- 2026-11-28 · tried with the installed framework before deciding where a source known at run time is
  added: a directive added through `context.csp` from the middleware was in the header of 0 of 3 answers;
  added from a component of the page, in 3 of 3, on a page where nothing waits before that component. The
  middleware therefore writes the page's policy from the framework's header (P-164)
- 2026-11-28 · `pagePolicy` is the lead's code. Its tests were written from the contract by a test writer
  that did not see it: 80 tests, one failing at first (a directive the framework's text names twice came
  out twice; ruled: the first is kept, as a browser reads it). 28 changes taken out one at a time: a test
  failed for each after the lead added tests for the two that were missed (a statistics origin out of form
  given to `policyHeader`; an empty part of the input)
- 2026-11-28 · the browser tests of this step, 24 in `security-base.spec.ts`, in WebKit · 24 passed at
  their first run. Among them: a script written into a page, a handler attribute and a `style` attribute
  are each refused and reported; the statistics script loads from its origin and sends to it, and is
  refused on a site that counts nothing; twenty paths out of normal form answer 400 from `web`, from `web`
  without the preview pages and from `app`
- 2026-11-28 · `npm run check` · exit 0 · 2913 unit tests in 89 files; 671 integration tests in 33 files ·
  `npm run build` · exit 0 · the browser tests in WebKit · 178 passed · `npm audit --audit-level=high` ·
  exit 0. The first run of the check stopped at the lint (an array type in the new test file); the build
  and the browser tests ran on that tree, which differs from the committed one by that type alone
- Not run: the base headers over HTTPS in a browser (the browser tests reach the services over HTTP; CI's
  image step reads `Strict-Transport-Security` from an image started with an https origin); a page of `app`
  under its policy (`app` has no page until part 2 of P0-02c); the chat frame and the post of the sign-in
  form under the policy (P2-14, part 2 of P0-02c)
- 2026-11-28 · in CI, run 46170887583 on `6a0efe5`: every job succeeded (the browser tests in WebKit and
  Chromium; the images of `web` and `app` started with an https origin: the start line, the header that
  binds to HTTPS, and 400 for a path sent as written)

### P0-10 Security base (gate 7, and what was changed for it)

- 2026-11-28 · four reviewers that did not write the slice, each with a closed list and the right to run
  the tests and to start a built service: the edge; records and counters; sensitive data; the contract and
  the tests of part A. Seventeen points: seven of middle weight, ten low, none high
- 2026-11-28 · fifteen changed, each with a test that failed before the change; one left as it is, with a
  line in the guide (a number, a date or a key that is a person's datum is not told apart by its form);
  one said in the contract of the ring of keys and carried to P1-12. The rulings are in the spec, "After
  the review"; decisions P-165 to P-167, and P-162 amended
- 2026-11-28 · the nineteen changes made for the review were taken out of the code again one at a time: a
  test failed for each
- 2026-11-29 · `npm run check` · exit 0 · 2977 unit tests in 89 files; 672 integration tests in
  33 files · `npm run build` · exit 0 · the browser tests in WebKit · 178 passed ·
  `npm audit --audit-level=high` · exit 0. Two runs of the check stopped before this one: at the lint (two
  lines of the new tests) and at the formatting of a specification not part of this commit; the build and
  the browser tests ran on the tree of the first, which differs from the committed one by those lines
- Not run: the reviewers did not run the browser tests (the lead did); the reverse proxy's own rules,
  which do not exist yet (P0-07), were not read against the path rule; the wiping of memory that was
  only passing through is not seen by a test (a test sees that no key and no plain value is left in the
  memory small buffers share)

### P1-02 Roles (part 1)

- 2026-11-29 · the migration was tried on a throwaway database before it entered the tree: 58 statements
  as the staff application, the worker, the owner and a superuser, under a granter's context for the
  organisation and for a season, a context made for another permission, one without a purpose, a person's
  own and two system contexts. One thing was changed for it: the context of the provider's event reads the
  assignments that are not revoked, since the database checks a changed row against what its context may
  read
- 2026-11-29 · the rules (`assignments.ts`) are the lead's code. Their tests were written from the contract
  by a test writer that did not see it: 132 tests, none failing at their first run. The tests of the
  database itself, by a second writer: 138, none failing at their first run. The tests of the functions,
  by a third, beside the builder who wrote them: 97, one disagreeing with the code (an id in capitals),
  ruled for the code (P-112)
- 2026-11-29 · two reviewers that did not write it, each with a closed list: eight points, two of middle
  weight, six low. All changed, each with a test that failed before the change (tests 27 to 34 of the
  spec; `roles-review.integration.test.ts`, 22 tests). Four of the blind tests were corrected by the
  rulings, each with a note of why
- 2026-11-29 · 73 changes taken out of the rules, the functions and the migration one at a time: a test
  failed for 70 once a test of the rights was added; the other three are a second layer over what a
  policy already refuses (the spec names them)
- 2026-11-29 · `npm run check` · exit 0 · 3116 unit tests in 90 files; 929 integration tests in
  37 files · `npm run build` · exit 0 · the browser tests in WebKit · 178 passed ·
  `npm audit --audit-level=high` · exit 0
- Not run: part 2 (no route calls these functions yet); the provider's event and the answer about a second
  factor (part 2 of P0-02c reads them); a grant racing a revocation on two connections beyond the tests of
  two revocations at once and of the lock; Chromium (CI)

### P1-02 Roles (part 2: the roles screen, the step-up, the activation)

- 2026-12-08 to 2026-12-11 · on part 2 of P0-02c and the session helper's v0.4.0 (P0-04): three builders,
  two test writers who did not see the code (the roles screen; the step-up and the second-factor page), a
  writer of the browser test, a translator and a second reader for each of Romanian and Spanish. The lead
  wrote the manifest's rows, the guard's recent sign-in, `src/step-up.ts`, the session's three fields and
  the middleware's changes
- 2026-12-11 · four reviewers with closed lists (access, activation, views, security): seventeen points,
  one high: after a sign-in, `?returnTo=/%09/evil.example` led the browser to another host (ruling 27),
  closed in `app` and in the helper's v0.4.1, which staging took in `b696f6c`. Five of medium weight.
  Rulings 28 to 43 and P-244; two fixers, and the lead for rulings 31 and 42, each change with a test seen
  to fail before it
- 2026-12-11 · the browser test of ruling 36, run by the lead · passes; with the waiting mark's wrap taken
  out, the Spanish mark at 375 ends at 358 px where its item ends at 338, and the test fails
- 2026-12-11 · `npm run lint`, `lint:theme`, `format:check`, `check:deps`, `check:contrast`, `typecheck` ·
  exit 0 each · 7541 unit tests in 199 files; 2444 integration tests in 107 files · `npm run build` · exit
  0 · `npm run i18n:unread` · exit 0 · `npm audit --audit-level=high` · exit 0 · the browser tests in
  WebKit · 264 passed, 4 skipped; then 167 passed
- 2026-12-12 · 145 rules of part 2 taken out one at a time: a test failed for 133; tests were added for the
  twelve others, each seen to fail with its rule out, and for five behaviours beside them; none stands
- 2026-12-12 · on a copy of `03fff79` with those tests: 400 unit tests of `app`, 32 integration tests of the
  step-up and the second factor, `eslint`, `typecheck` · exit 0 each
- Not run: Chromium (CI); the provider's factor list and its event
  on staging, where the one account admitted, the owner's, holds a role that waits for nothing

### P1-04 Page content (part 1)

- 2026-11-29 · the contract by the lead (`e295df9`): the migration `0014_page_content.sql`, tried on a
  throwaway database first as the staff application, the public site, the owner and a superuser; the
  workspace `packages/content` with its limits and its errors
- 2026-11-29 · built in two halves by three builders and a builder of the interface, with tests written
  from the contract by four writers who did not see the code: 790 unit and 172 integration tests for the
  library and the store; the components, the site's route and the preview page with their own (1003
  tests of the package, 91 of the site, 34 in the browser at the integrator's run)
- 2026-11-29 · first review, two reviewers with closed lists: thirteen points, none high (rulings 1 to 8
  of the spec); each changed with a test that failed before it
- 2026-11-29 · 181 rules taken out of the slice one at a time: a test failed for 131. Tests were added for
  the rest by the lead and three writers; the tables, the store and the public read gained a file each
- 2026-11-29 · second review, of what the lead had changed: twenty points, none high (rulings 15 to 28);
  four fixers, each change with a test seen to fail first. Then 198 rules taken out: a test fails for
  192; the six that stand are second layers, each named in the spec
- 2026-11-29 · `npm run db:seed` twice on the local database: two pages and two revisions, then none
- 2026-11-29 · `npm run check` · exit 0 · 4725 unit tests in 100 files; 1192 integration tests in 45
  files · `npm run build` · exit 0 · the browser tests in WebKit · 213 passed, 1 failed: the donate
  button in the menu sheet measured 56.00006 px against 56 while the sheet moved (a test of P1-10, made
  to wait for the motion in the commit before this one; the donate tests then three times · 99 passed)
  · `npm audit --audit-level=high` · exit 0
- 2026-11-29 · after the gates, the screen before the commit named two words of invented texts that the
  instance notes hold; the Romanian sentences of the seed and the preview page and a first name were
  changed. Run again: the seed's tests (52 passed), the build of `web`, the browser tests of the blocks
  and the files (36 passed)
- Not run: part 2 (no route of `app` calls the store yet); the framework's answer to a page's 404 or 500
  without a body (ruling 21 is decided by unit tests; no page answers so yet); a picture of a page drawn
  on the public site from the database (the page files of P1-06 and P1-07 do it; the browser tests serve
  a published file and draw it in a page); Chromium (CI)

### P1-14 Transactional templates, daily digest, contact alerts (part 1)

- 2026-11-29 · the spec from a draft and the lead's rulings (`73d9c5a`); the contract by the lead
  (`4bd2a66`): the migration `0015_notifications.sql`, tried on a throwaway database first as the staff
  application, the worker under each context, the public site and a superuser (one missing right was
  added for it), the context `contact-alert`, the seed's addresses and one choice
- 2026-11-29 · built in two phases by five builders, with tests written from the spec by three writers who
  did not see the code; the integrator's run: 606 unit and 179 of 180 integration tests, the one left a
  blind test the lead corrected (a Coordinator of one season cannot open the organisation's inbox)
- 2026-11-29 · two reviewers with closed lists: twenty points, none high (rulings 1 to 10 of the spec);
  two fixers and the lead changed each with a test that failed before it. The subject of an override
  became nullable in `0015` (no database outside this machine held it)
- 2026-11-29 · 78 rules taken out one at a time: a test failed for 68; tests were added for the rest, and a
  test fails for 76 now; the two that stand are named in the spec
- 2026-11-29 · `npm run check` · exit 0 · 5050 unit tests in 105 files; 1318 integration tests in 50 files
  · `npm run build` · exit 0 · the browser tests in WebKit · 214 passed · `npm audit --audit-level=high` ·
  exit 0. After the gates, tests only were added (the mutation checks): those files run again, 64 passed
- Not run: parts 2a, 2b and 2c (the jobs, the settings page, the editor); the messages in mail clients,
  light and dark (acceptance 39, owed by hand once a staging provider exists, P0-08b); Chromium (CI)

### P1-01 Season engine and editor (part 1)

- 2026-11-29 · the spec from a draft and the lead's rulings (`5d7e09a`); the contract by the lead
  (`a715b34`): the migration `0016_season.sql`, tried on a throwaway database first under each context and
  role, the region scope in the grant rules and in the actor, the seed's regions, costs, words and contact
- 2026-11-29 · built in two phases by six builders, with tests written from the spec by five writers who
  did not see the code; the integrator's run: 283 of 284 unit, 1106 of 1129 content and all 578 integration
  tests, the 24 left being earlier tests that the spec changes (a text holding a variable without a value is
  drawn as missing; the worker holds the season's handler), changed by a fixer
- 2026-11-29 · two reviewers with closed lists: eleven points, three of medium weight (rulings 9 to 22 of
  the spec); three fixers changed each with a test that failed before it
- 2026-11-29 · 124 rules taken out one at a time: a test failed for 121; tests were added for two, and a
  test fails for 123 now; the one that stands is named in the spec. Tests of the store's other writes were
  added after them
- 2026-11-29 · `npm run check` · exit 0 · 5160 unit tests in 113 files; 1532 integration tests in 62 files
  · `npm run test:e2e` (the build, then the browser tests in WebKit) · exit 0 · 214 passed ·
  `npm audit --audit-level=high` · exit 0
- Not run: part 2 (the editor, its routes and messages, the hero upload, browser test 30); the season's job
  in a running worker on its schedule (its handler and schedule are unit-tested, and its rounds run in the
  integration tests against a database); Chromium (CI)

### P1-06 Home page (design pass 2)

Gate 3 of `08-phases.md` does not apply (the page needs no session and the public site's routes hold no
guard); gate 9 does not apply (no list view).

- 2026-11-29 · the spec from a draft and the lead's rulings (`084e88b`)
- 2026-11-29 and 2026-11-30 · built in two phases by four builders, with tests written from the spec by
  four writers who did not see the code; a usage limit stopped the run once and it was resumed where it
  stopped. The integrator's run passed but for one browser test of P1-05 that the slice makes out of date
- 2026-11-30 · two reviewers with closed lists: fourteen points, one of high weight (the home page's browser
  tests could read each other's state in parallel workers), six of medium weight; rulings 1 to 17 of the
  spec, each changed with a test that failed before it where a test can hold it
- 2026-11-30 · the type steps' thresholds measured in WebKit at 320 and 375 pixels, in the system font and
  the served one: 33 code points for the headline, 19 for the scene words, 3 for the day figure
- 2026-11-30 to 2026-12-05 · gate 8, design pass 2: a command captures the page from the fixture (generated
  pictures only) in every state at the six review widths, with reduced motion, in Romanian at its limits,
  in Spanish, and the story at each pin. Two critics who built none of it read each round against
  `05-design.md` §9 and the spec, one the phone widths and one the wide ones. Round one: 19 points, two of
  high weight. Round two: 16 points, one of high weight, which was the capture's own. Rulings 18 to 29;
  the round after them (66 shots) was read by the agent that ran the browser tests and by the lead
- 2026-12-05 · 95 rules taken out one at a time: a test failed for 88; tests were added for six, and a test
  fails for 94 now; the one that stands is named in the spec
- 2026-12-05 · `npm run check` · exit 0 · 5395 unit tests in 132 files; 1539 integration tests in 63 files
  · `npm run test:e2e` (the build, then the browser tests in WebKit: the other specs, then the home page's
  with one worker) · exit 0 · 225 and 58 passed, 4 skipped (the budgets that only Chromium measures)
- 2026-12-05 · `npm audit --audit-level=high` · exit 1 at first: two advisories published since the last
  run, on `cross-spawn` (Windows only) and `minimatch`, both reached through ESLint. `npm audit fix` moved
  the two in the lockfile; the whole check ran again after it · exit 0 · 0 vulnerabilities reported
- 2026-12-05 · in CI, run 47453718879 on `7690402`: the check job and the browser job (WebKit and Chromium,
  the home page's tests and the budgets of decision 22 among them, against the job's database) succeeded;
  the three image jobs stopped at the scan, on packages of the base image whose fixes the build cache had
  not taken. `bd060d3` names the build day in that layer · run 47455321654 on `bd060d3`: every job
  succeeded
- Not run locally: Chromium (it runs in CI, above). Not built: the hero loop, which waits for the owner's
  clip (Open, 1); the photograph stands in, as D-30 allows. Not looked at by a critic: what rulings 19 to
  28 changed, beyond the reading above; the two rounds of `05-design.md` §8 are spent. Not checked: the
  reference phones (I-20), the safe areas on a phone with a notch, a real photograph's crop (P-205: the
  owner's review in pass 3)
- For the owner, from the spec's "Open": the hero loop; a country from the network address; a focal point
  per picture; what the thanks state keeps; announcements and "pray"; the quiet link on a wrapped line at
  320 pixels; the wide hero's least height in `in_mission`

### P1-07, P1-08 and P1-09 (part 1 of each, built together)

Gate 3 of `08-phases.md` does not apply to part 1 (the public site's routes hold no guard; the screens
with guards are the parts 2); gate 9 does not apply (no list view yet).

- 2026-11-29 · the three specifications from drafts and the lead's rulings (`c981e63`, `7ab89f3`); the
  migrations `0017_resources.sql` and `0018_contact.sql`, tried on a throwaway database under each role
  and context first, with the tables in the schema (`5ed4690`)
- 2026-12-05 · built by eleven builders, with tests written from the specifications by seven writers who
  did not see the code, a seed builder and three writers of the browser tests; a usage limit stopped the
  run twice and it was resumed where it stopped. One integrator per slice; the whole-suite run was the
  lead's after the second stop
- 2026-12-05 · two reviewers per slice with closed lists, and a second reader of the Romanian and the
  Spanish: one point of high weight (a Coordinator of one season counted as a reader of the inbox), nine
  of medium weight, sixteen of low weight, eleven points on the words. The rulings are in each
  specification ("After the review: part 1"); three fixers changed each with a test that failed before
  it, where a test can hold it. The migrations `0019_contact_readers.sql` and `0020_resources_review.sql`
  carry the review's rules of the database, each tried on a throwaway database first
- 2026-12-05 · 296 rules of the three slices were taken out one at a time (102, 90 and 104), each with the narrowest
  test command that should fail: a test failed for 274. Three writers added tests for 20 of the others, each
  seen to fail with its rule out; two stand, with their reasons in the specifications ("The mutation
  checks: part 1")
- 2026-12-05 · `npm run check`, each step · exit 0 · 6013 unit tests in 158 files, 1769 integration tests in 75 files · `npm run test:e2e` (the build, then the
  browser tests in WebKit: the specs without the database, then the ones on the seeded database with one
  worker) · exit 0 · 263 passed, then 139 passed and 4 skipped · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- Not run: Chromium (CI). Not built: the parts 2 (the editor's card for rule cards, the resources' admin,
  the inbox's screens), which wait for the session; part 3 of P1-07 (the support letter), which follows.
  Not checked in a browser against the vendor: the bot check's real widget (the browser tests use a
  stand-in; whether the widget needs `connect-src` is read on staging). No design critic read the new
  pages: their design pass is owed (gate 8) and is listed for the next session with the reference widths
- For the owner, from the specifications' "Open": the code of conduct's text and the legal texts' holes
  (I-09); the support letter's format; the resources' samples (I-15); the contact form's eight points; the
  Romanian word for songs ("Cântări" or "Cântece")

### The contract of P1-12 part 1, and the session's table

- 2026-12-05 · `0021_application.sql` and `0022_mail_c3_recipient.sql` written by the lead and tried on a
  throwaway database before any builder started: as the migrator, then under `app_rw` in a person's own
  context, in another person's, with no context, as `web_ro` and as `worker_rw` (about 85 checks, and the
  outbox's four); tried once more on 2026-12-05 over the migrations as committed. The differences from the
  specification's pieces are in "As built: the migrations" of `docs/slices/P1-12.md`
- 2026-12-05 · `0023_app_session.sql` (P0-02c part 2, decision 18) written with them, so that the three
  numbers were settled at once; the numbers of the later migrations moved by one in the specifications of
  P1-15, P1-S3 and P1-S1
- 2026-12-06 · three tests of earlier slices restated for what the contract changes, each in the spec's
  rulings 11, 12 and 14: the sources that name a sealed table, the application's rights on a person's row,
  a truncate of the questions' versions. A row for each new table in the test of the roles
- 2026-12-06 · `npm run check`, each step · exit 0 · 6016 unit tests in 158 files, 1780 integration tests
  in 75 files · `npm run test:e2e` · exit 0 · 263 passed, then 139 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0
- Not built yet: `packages/apply` and everything that reads these tables; the session of `app`

### P0-07 Server (part 1: the deployment in this repository)

Gates 3 and 9 of `08-phases.md` do not apply (no route and no list view).

- 2026-12-05 · the specification from a draft and the lead's rulings (`39605a5`)
- 2026-12-06 · built from interfaces the lead fixed for builders and test writers alike: four builders and
  four writers of tests who did not see the code, then two more builders (the `ops` commands, the
  documents) and an integrator. The lead's files: the container file (an entry point, the two directories
  of the file stores), CI (five images, a tool's image run with no command, each service's idle memory,
  the job `compose`), the lint in three parts, the lockfile
- 2026-12-06 · five reviewers with closed lists: twenty-three points, none of high weight, thirteen of
  medium weight; the lead's rulings 10 to 24 in the specification ("After the review: part 1"), four fixers
  changed each with a test that failed before it
- 2026-12-06 · 229 rules taken out one at a time (79, 76 and 74), each with the narrowest test command
  that should fail: a test failed for 193. Three writers added tests for 35 of the others, each seen to
  fail with its rule out; one stands, with its reason in the specification ("The mutation checks: part 1")
- 2026-12-06 · `npm run check`, each step · exit 0 · 6304 unit tests in 164 files, 1805 integration tests in 77 files · `npm run test:e2e` · exit 0 · 263 passed, then 139 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- Not run here: `docker compose config` and the build of the five images (no Docker on this machine; CI's
  jobs `compose` and `images` are their first run), the provisioning script against the shared provider
  (part 2, a dry run shown to the owner first)
- The server of part 2 (D-51): the owner's infrastructure repository sets it up as a machine of its own,
  in commits of that repository; this repository records the server's acceptance when part 2 deploys

### P1-12 Apply (part 1: the data layer and its functions)

Gates 3 and 9 of `08-phases.md` do not apply to part 1 (no route and no list view).

- 2026-12-05 · the specification from a draft and the lead's rulings (`11c1035`); the contract of part 1
  (`0021`, `0022`, the tables in the schema) tried on a throwaway database under each role first (`e203ba8`)
- 2026-12-06 · built by six builders and five writers of tests who did not see the code, then two more
  builders (the functions over the database, the seed) and an integrator; a usage limit stopped the run
  once and it was resumed where it stopped. The lead's migration `0024_application_review.sql`: the
  worker's read of the page tables (the readiness item of decision 29 runs in its automatic move into
  registration) and the refusal of a minor's application inserted as accepted, for every role
- 2026-12-06 · four reviewers with closed lists: twenty-two points, one of high weight (a minor's
  application could be inserted as accepted by a role that passes row security), nine of medium weight;
  the lead's rulings 16 to 29 in the specification, four fixers changed each with a test that failed
  before it
- 2026-12-06 · 232 rules taken out one at a time (77, 73 and 82), each with the narrowest test command
  that should fail: a test failed for 200. Three writers added tests for 31 of the others, each seen to
  fail with its rule out; one stands, with its reason in the specification ("The mutation checks: part 1")
- 2026-12-06 · `npm run check`, each step · exit 0 · 6751 unit tests in 173 files, 2018 integration tests in 89 files · `npm run test:e2e` · exit 0 · 263 passed, then 139 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- Owed: part 3 (the pages under `/apply`, the guardian email's delivery state); the consent texts are
  drafts for the legal review (I-09)

### P1-12 Apply (part 2: the guardian's page and the frame of `app`)

- 2026-12-07 · built by two builders (the frame, the settings and the key ring; the guardian's pages), two
  writers of tests who did not see the code, a writer of the browser test who ran two rounds of a design
  critic on generated screenshots, a writer of the documents and an integrator; the lead added the test
  project `app` for the rendering tests and the build of `app` before the integration tests in CI
- 2026-12-07 · four reviewers with closed lists: nineteen points, none of high weight, four of medium
  weight; the lead's rulings 30 to 38 in the specification, three fixers changed each with a test that
  failed before it
- 2026-12-07 · 130 rules taken out one at a time (68 and 62), each with the narrowest test command that
  should fail: a test failed for 99. Two writers added tests for 30 of the others, each seen to fail with
  its rule out; one stands, with its reason in the specification ("The mutation checks: part 2")
- 2026-12-07 · the browser run ended the public site's process once with `ERR_INVALID_STATE` while it
  served a picture: the media store's stream now holds no file open between two reads (P1-03, "A later
  change", test 46)
- 2026-12-07 · `npm run check`, each step · exit 0 · 7061 unit tests in 184 files, 2050 integration tests
  in 93 files · `npm run test:e2e` · exit 0 · 264 passed, then 149 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported

### P0-07 Server (part 2 begun: the first staging deploy)

- 2026-12-06 · the owner's second server set up by his infrastructure repository as a machine of its own
  (D-51), and the stack of `83c6661` deployed on it with `docker compose` (P-235): the bootstrap marked the
  database `staging`, 23 migrations and 5 data keys, the seed, the six checks of `ops verify` `ok`; through
  the server's reverse proxy with the names pinned to it, both hosts' `/healthz` 200 over HTTPS, HTTP sent
  to HTTPS, the home page 200 with `X-Robots-Tag: noindex, nofollow`, the six content pages 200
- 2026-12-06 · the stack moved to the images of `229072e` by digest: `migrate` applied
  `0024_application_review.sql` (1 applied, 23 before), `ops verify` six `ok`, both `/healthz` and five pages
  200 through the proxy
- 2026-12-06 · the two hosts' records made with the owner's word (A and AAAA, TTL 300); answered by the
  zone's name server and three public resolvers; certificates from the public certificate authority after
  the proxy was restarted to ask again; both `/healthz` 200 from outside over IPv4 and IPv6 with a valid
  certificate, HTTP sent to HTTPS, the home page with `X-Robots-Tag: noindex, nofollow`
- 2026-12-07 · `web`, `worker` and `ops` moved by digest with each commit whose CI passed (`432e59a`, `7eaba1d`,
  `2600c6e`, then `1d4e58b`); `app` stays on the image of `229072e` until the provider's machine-to-machine
  applications exist. For `1d4e58b`: `migrate` applied `0025_content_load.sql` (1 applied, 24 before),
  `ops verify` six `ok`, both `/healthz` 200 from outside over HTTPS, HTTP sent to HTTPS, the home page with
  `X-Robots-Tag: noindex, nofollow`, eight pages 200
- 2026-12-08 · `web`, `worker` and `ops` moved by digest to `f6c6fab` (P1-01 part 2 among it): `migrate` 0
  applied (25 before), `ops verify` six `ok`, both `/healthz` 200 from outside, the home page with
  `X-Robots-Tag: noindex, nofollow`, three pages 200. The season editor is not on staging: it is `app`'s,
  which stays on the image of `229072e` until the provider's machine-to-machine applications exist
- 2026-12-08 to 2026-12-11 · `app` connected to the identity provider (one account admitted, the owner's),
  then all five images moved by digest to `7d73bfe` and to `9d61798`: `migrate` 0 applied (25 before) and
  `ops verify` six `ok` each time
- 2026-12-11 · all five images moved by digest to `b696f6c` (the session helper at v0.4.1, P0-04): `migrate`
  0 applied (25 before), `ops verify` six `ok`, the running `app`, `web` and `worker` on the commit's
  digests. From outside, `/auth/sign-in?returnTo=/%09/evil.example` set the return cookie to
  `/%09/evil.example` before the move and to `/` after it, as did a backslash and a newline; `/admin/seasons`
  was kept; `app`'s `/healthz` and the home page 200
- 2026-12-11 · all five images moved by digest to `c547006` (P1-02 part 2): `migrate` 0 applied (25
  before), `ops verify` six `ok`, the running `app`, `web` and `worker` on the commit's digests. From
  outside: `/admin/roles` and `/account/second-factor` 303 to the sign-in, `/auth/failed` 200, every answer
  with `Cache-Control: no-store`; `/auth/step-up` with a `returnTo` of another host 303 to itself without
  it, and with `/admin/roles` 302 to the provider asking `prompt=login consent`, `max_age=0` and
  `acr_values=urn:logto:acr:mfa`
- Waiting: the switch of the public host; the identity provider's dry run; the deploy as an application of
  the platform-as-a-service

### P0-02c Routes (part 2: the session)

- 2026-12-05 · the contract of part 2 and the lead's rulings (`39605a5`); the table `0023_app_session.sql`
  (`e203ba8`)
- 2026-12-07 · built by three builders and three writers of tests who did not see the code, then a writer of
  the browser tests and an integrator; a dropped network connection stopped two agents once and the run was
  resumed. Four tests of earlier slices restated for the new routes (the seed's accounts, `/auth/sign-in`, the
  callback's redirects, app's `form-action`)
- 2026-12-07 · four reviewers with closed lists: seventeen points, none of high weight, seven of medium
  weight; the lead's rulings 8 to 13, three fixers changed each with a test that failed before it
- 2026-12-07 · 158 rules taken out one at a time (78 and 80): a test failed for 140; tests added for 17 of the
  others; one stands, with its reason in the specification
- 2026-12-07 · `npm run check`, each step · exit 0 · 6949 unit tests in 182 files, 2036 integration tests in 92 files · `npm run test:e2e` · exit 0 · 264 passed, then 144 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0
- Not run here: Chromium (CI). Staging's `app` stays on the image of `229072e` until the owner creates the
  provider's machine-to-machine applications and approves the shared mode's dry run

### P1-15 Romanian and Spanish complete; content; redirects (part 1)

- 2026-12-07 · the lead's contract (`0025_content_load.sql`, the schema's classes, the seed's redirects and
  guard, the workspace `apps/content-load`, the exports of `@platform/core/redirects` and
  `@platform/i18n/review`, the project `web-integration`), then built by six builders, a writer of the
  browser test, a writer of the documents and an integrator; the Romanian and Spanish texts read by second
  readers who did not write them (eight corrections, read again)
- 2026-12-07 · five reviewers with closed lists: thirty-three points, two of high weight (a finding line could
  hold a key the owner typed), seventeen of medium weight; the lead's rulings 9 to 29 in the specification.
  A usage limit stopped the first round of fixes before any file changed; it was run again in batches from
  the owner's second account. Five fixers changed each with a test that failed before it; two re-readers
  recorded the 29 texts the fixes changed
- 2026-12-07 · 253 rules taken out one at a time (82, 74 and 97), each with the narrowest test command that
  should fail: a test failed for 245; the lead added tests for the eight others, each seen to fail with its
  rule out
- 2026-12-07 · `npm run check`, each step · exit 0 · 7285 unit tests in 191 files, 2194 integration tests in
  99 files · `npm run i18n:unread` · every text read · `npm run test:e2e` · exit 0 · 264 passed, then 152
  passed and 4 skipped · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- Not run here: Chromium (CI). Not built: decisions 14 and 15 (the provider's Romanian phrases and the
  sign-in pages' CSS), which wait for the owner's word to read the provider's published source

### P1-01 Season engine and editor (part 2: the editor in `app`)

- 2026-12-07 · the contract of part 2 and the lead's rulings 24 to 32 (`b7225b0`); the lead's `staff.ts`,
  the manifest's eight rows with their guards in the route matrix, the middleware's 303 after an action
- 2026-12-07 · built in four batches of one or two at a time: two builders, two writers of tests who did not see the code, a translator and two second
  readers, a writer of the browser test with a design critic; the lead's rulings 33 to 40 after the build
- 2026-12-07 and 2026-12-08 · four reviewers with closed lists (access, security, the hero, the views):
  eighteen points, one of high weight (the regions screen's add form overwrote a region whose key it was
  given; three reviewers named it), seven of medium weight; with the design critic's nine points, the lead's
  rulings 41 to 49. Three fixers changed each with a test that failed before it; the texts the fixes changed
  were translated and read again by second readers
- 2026-12-08 · 205 rules taken out one at a time (127 of the editor, 78 of the hero), each with the narrowest
  test command that should fail; tests were added for the rules the first scripts found no test for, each
  seen to fail with its rule out; a test fails for 203 now; the two that stand are named in the
  specification
- 2026-12-08 · `npm run check`, each step · exit 0 · 7394 unit tests in 195 files, 2293 integration tests in
  102 files · `npm run i18n:unread` · every text read · `npm run test:e2e` · exit 0 · 264 passed, then 154
  passed and 4 skipped · `npm audit --audit-level=high` · exit 0 · 0 vulnerabilities reported
- 2026-12-08 · in CI, run 48015518656 on `8e6b60c`: the check job, the compose file and the five images
  succeeded; the browser job failed on one test of P1-15 in Chromium (the footer's links to the networks),
  as on `b7225b0`: Chromium drew its error page for a navigation the test aborts, and the test's next
  navigation of the same page was overtaken by it. The test follows each link from a page of its own since
- Not run here: Chromium (CI). Staging's `app` stays on the image of `229072e` until the owner creates the
  provider's machine-to-machine applications, so the editor is not on staging yet

### P1-04 Page content (part 2: the editor in `app`)

- 2026-12-08 · the contract of part 2 and the lead's rulings 28 to 40 (`f6c6fab`); rulings 41 to 44 after
  the build (`22bfd3a`)
- 2026-12-08 · built in batches of one or two agents: two builders, two writers of tests who did not see the
  code, a translator and two second readers, a writer of the browser test with a design critic
- 2026-12-08 and 2026-12-09 · four reviewers with closed lists: twelve points, none of high weight, five of
  medium weight; the design critic's seven, one of high weight; the lead's rulings 45 to 53, three fixers
  changed each with a test that failed before it
- 2026-12-09 · `npm run check`, each step · exit 0 but one unit test of `packages/media`, which found a real
  fault of the file store (a chunk handed over before its file was closed), fixed alone in `2c4149a`; then
  7440 unit tests in 196 files three times · 2398 integration tests in 104 files · `npm run i18n:unread` ·
  every text read · `npm run test:e2e` · exit 0 · 264 passed, then 156 passed and 4 skipped ·
  `npm audit --audit-level=high` · exit 0
- 2026-12-11 · 195 rules taken out one at a time (104 of the editor, 91 of the upload, the preview, the history
  and the private files); tests were added for the rules the first runs found unheld; a test fails for 188
  now; the seven that stand are named in the specification · then `npm run check`, each step · exit 0 · 7465
  unit tests in 196 files, 2409 integration tests in 104 files · every text read · `npm run test:e2e` ·
  exit 0 · 264 passed, then 157 passed and 4 skipped · `npm audit --audit-level=high` · exit 0
- Not run here: Chromium (CI)

### P1-08 and P1-09 (part 2 of each, built together: the resources' administration and the inbox in `app`)

- 2026-12-12 · the contracts of both parts and the lead's rulings (P1-08 17 to 26, P1-09 24 to 34); the lead's
  rows of the manifest, `asStaffHolding`, the upload of a PDF, the settings of the emails, the seed's messages
- 2026-12-12 · one builder and one writer of tests who did not see the code for each slice, a translator, two
  second readers, two writers of browser tests with a design critic. The writer of the inbox's tests found
  that a Treasurer who also coordinates one season read every message addressed to the role `coordinator`:
  `0026_contact_role_reach.sql` closes it, and the recipients of the alerts follow the same rule
- 2026-12-12 · three reviewers with closed lists: twenty points on the inbox and the views, none of high
  weight, ten of medium (a failed reply could be sent twice; a stale assignment drew the one posted, so that
  one more press undid a colleague's); six rules of the resources without a test. The lead's rulings are in
  both specifications
- 2026-12-12 · 115 rules taken out one at a time (50 and 65), each with the narrowest test command that should
  fail; a test fails for each, five of them added by the lead
- 2026-12-12 · the theme draws boxes and radio buttons for every form of the platform (P1-09 ruling 43)
- 2026-12-12 · `npm run check`, each step · exit 0 (the linter after one comparison in a test was written
  another way) · 7794 unit tests, 2547 integration tests · `npm run i18n:unread` · every text read ·
  `npm run test:e2e` · exit 0 · 264 passed, then 176 passed and 4 skipped · `npm audit --audit-level=high` ·
  exit 0
- Not run here: Chromium (CI)

### The landing of 2026-12-12: P1-11 part 2, P1-12 part 3, P1-07 part 3, P1-S2, P1-10 part 2, P1-14 parts 2a and 2b

Commits `727161f` and `f8d55ab`. From this landing on, parts are built first and hardened after (P-254); what
each of these parts owes is in [docs/hardening.md](docs/hardening.md).

- 2026-12-12, on the tree of `727161f`: `npm run format:check`, `lint`, `lint:theme`, `check:deps`,
  `check:contrast`, `typecheck` exit 0; `npm run test:unit` 8225 passed, 1 skipped (the gate of the texts'
  second reading, which runs with `TEXTS_READ_GATE=1`; `npm run i18n:unread` listed 89 texts); the builds of
  `app`, `web` and `content-load` exit 0; `npm run test:integration` 3030 passed and 2 failed
  (`form-builder.integration`, tests 37 and 44/48: the build had moved the script two pages share into a file of
  its own), then 39 of 39 in that file once the test followed the import; `npm audit --audit-level=high` exit 0.
  The browser run was left to CI.
- CI run 49015325686 on `727161f`: every job passed but the browser tests, 8 failed of 546: four assertions
  of `shell.spec.ts`, in both browsers, that listed the site's pages without Calendar.
- 2026-12-13, `f8d55ab`: `shell.spec.ts`, `pages.spec.ts` and `seo.spec.ts` in WebKit on this machine, 167
  passed. CI run 49035422928 passed; staging was brought to its five images, the migrations 0027 to 0030
  ran there, and the stack's `verify` printed `ok` for its six checks.
- Asked of staging afterwards, from the server: the public site answered 200 at `/`, `/calendar` (its
  heading "Calendar"), `/sitemap.xml` and `/get-involved`, and 404 to a post at `/donate` (this deployment has
  no donate button set); `app` answered 200 at `/healthz` and sent `/apply`, `/applications` and `/admin` to
  the sign-in. The worker logged `notices off` and `mail lane off`: its mail lane waits for P0-08b.
- Mutation checks run before the order changed: the questions builder 82 of 82 caught; the four small parts
  78 of 80, the two others each a second guard of a rule another guard already holds (the default privileges
  of migration 0001; the season filter of the digest's message).

### The landing of 2026-12-13: P1-18, P1-13, P1-14 part 2c

Built by builders alone (P-254); what these parts owe, with the rules their builders named for later tests, is
in [docs/hardening.md](docs/hardening.md).

- 2026-12-13, on the tree of `e3fbdf5`: `npm run format:check`, `lint`, `lint:theme`, `check:deps`,
  `check:contrast`, `typecheck` exit 0; `npm run test:unit` 8522 passed, 1 skipped (the gate of the texts'
  second reading); the builds of `app`, `web` and `content-load` exit 0; `npm run test:integration` 3438
  passed; `npm audit --audit-level=high` exit 0; `npm run test:e2e` (WebKit) 273 passed, then 176 passed and
  4 skipped.
- What the builders saw when they used the screens, signed in as the seed's people in WebKit without script,
  is in their reports; no browser spec holds it yet. The staff screens were drawn with 56 invented
  applications in a scratch database: the seed holds one sent application until P2-01 adds five.
- CI run 49044345179 on `e3fbdf5`: every job passed but the browser tests, where one test of 546 failed, in
  Chromium: the seasons list of the control panel was 5 px wider than a window of 768 px.
- `0a48792` (the kit's table box takes the scroll beside the rail): CI run 49046506654 passed; staging was
  brought to its five images, migration 0031 ran there, and `verify` printed `ok` for its six checks. Asked
  of staging afterwards, from the server: `app` answered 200 at `/healthz` and sent `/admin`,
  `/admin/applications`, `/admin/more`, `/admin/email-templates` and `/settings/notifications` to the
  sign-in; the public site's home answered 200 with one language control; the app's log of the five minutes
  held no error line.

### The landing of 2026-12-13: P2-01, P2-02, P2-03

- 2026-12-13, on the tree of `e60925f`: `npm run format:check`, `lint`, `lint:theme`, `check:deps`,
  `check:contrast`, `typecheck` and the three builds exit 0. `npm run test:unit` 8562 passed and 1 failed,
  `npm run test:integration` 3442 passed and 4 failed, `npm run test:e2e` one failed: each of the six held
  the seed as it was before these parts (its counts, the stand-in provider's accounts, a table the backup
  role's test did not fill, one role waiting on the roles screen). Brought to the seed as it is, the files
  were run again: `tools/db/seed-local.test.ts` 27 passed, `tools/db/seed-local.integration.test.ts` 7
  passed, `packages/db/test/roles.integration.test.ts` passed, and `npm run test:e2e` (WebKit) 273 passed,
  then 176 passed and 4 skipped.
- CI run 49051747048 on `e60925f` passed; staging was brought to its five images, the migrations 0032 to
  0034 ran there, and `verify` printed `ok` for its six checks. Asked of staging afterwards, from the server:
  `app` sent `/home`, `/more`, `/admin/people` and `/admin/requests` to the sign-in and answered 200 at
  `/manifest.webmanifest` and `/offline`. Whether staging's database holds the seed's new rows was not read:
  an update runs the migrations, not the seed.

### The landing of 2026-12-13: P2-04 to P2-08

- 2026-12-13, on the tree of `d615eec`: `npm run format:check`, `lint`, `check:deps`, `check:contrast`,
  `typecheck` and the three builds exit 0; `npm run test:unit` 8610 passed and 1 skipped; `npm audit` found
  nothing. `npm run lint:theme` named seven pixel values in the campaign styles and the unsubscribe page;
  written in rem, it exits 0. `npm run test:integration` 3454 passed and 6 failed, in three files that held
  the seed and the tables as they were before these parts (the seed tool's counts, the fill of the backup
  role's test, the count of seeded resources); brought to the new tables, those files and
  `packages/season/test/tables.integration.test.ts` were run again: 36 passed.
- `npm run test:e2e` (WebKit): 273 passed, then 173 passed, 4 skipped and 3 failed, all three the width
  test of the resource editor: its fixture did not keep a song's rows when it emptied the resources, and it
  measured the radio buttons of the new level choice instead of their rows. With both brought to the new
  page, `specs/resource-editor.spec.ts` was run again in WebKit (4 passed) and, with
  `specs/season-editor.spec.ts`, in Chrome (4 passed, 2 skipped).
- The commit screen found the Romanian word the instance's rules exclude in two T-shirt texts; both were
  reworded before the commit.
- CI run 49070623587 on `d615eec` passed; staging was brought to its five images, the migrations 0035 to
  0039 ran there, and `verify` printed `ok` for its six checks. Asked of staging afterwards, from inside
  its containers: `app` sent `/home`, `/travel`, `/checklists`, `/calendar`, `/portal/resources`,
  `/admin/travel`, `/admin/contributions`, `/admin/events`, `/admin/campaigns` and `/admin/newsletter` to
  the sign-in, answered 200 at `/events.ics` and 404 at `/unsubscribe` and `/feeds/` with an unknown token;
  `web` answered 200 at `/`, `/calendar` and `/resources`; the logs of the three services held no error
  line in the ten minutes after the start. Staging's database holds the demo rows it had before 2026-12-12:
  the seed refuses a database with rows it did not write (contact messages sent there), and a reset waits
  for the owner's word.
- Looked at afterwards in WebKit at 390 px, signed in as the seed's team leader, on a build of the merged
  tree: `/home`, `/more`, `/checklists`, `/calendar`, `/travel`, `/portal/resources` and `/portal/team`
  answered 200. Three things seen there were changed in `3eb667c`: "More" left out the calendar, which
  no tab leads to (it lists every page of the side bar without a tab); the home page led to no other page on
  a phone (it draws the same lists under the season); the link back was cut to a few letters beside a long
  title (it keeps the width of its words). `npm run test:integration` on that tree: 3460 passed.
- CI run 49073108703 on `3eb667c` passed; staging was brought to its five images and `verify` printed `ok`
  for its six checks. Asked of staging afterwards, from inside its container: `app` sent `/home`, `/more`
  and `/calendar` to the sign-in and answered 200 at `/events.ics`; the logs of the three services held no
  error line in the ten minutes after the start.
- 2026-12-13, staging reset on the owner's word ("Yes, reset staging"), by the steps of docs/deployment.md:
  a dump of the platform's database (77 tables of data) and an archive of each files volume were kept on
  the server; the deployment was stopped and its three volumes removed; the same commit, `3eb667c`, was
  brought up (`bootstrap` and `migrate` ended with code 0, five data keys added); the seed wrote its rows
  (26 people, 19 applications, 3 teams, 8 events, 4 campaigns, 8 resources); the owner's account, which
  had been linked by hand to the seeded System Admin before the reset, was linked to it again; `verify`
  printed `ok` for its six checks. The contact message and the one stored file a tester left there are in
  the dump and the archive, and no longer in staging.

### The landing of 2026-12-13: P2-09 to P2-13

- 2026-12-13, on the merged tree before `a1fa677`: `npm run format:check`, `lint`, `lint:theme`,
  `check:deps`, `check:contrast`, `typecheck` and the three builds exit 0; `npm run test:unit` 8664 passed
  and 1 skipped; `npm audit` found nothing. `npm run test:integration` 3454 passed and 2 failed, with one
  file that did not load: the owner's read of the outbox (0044), the worker's new right on `media_asset`
  (0040) and a web test that wrote a draft beside the seed's scheduled one. With the two migrations and the
  test changed as the commit says, those files and `packages/db/test` were run again: 32 files passed.
- The owner's order of that day: nothing waits for a test run. `a1fa677` was pushed while
  `npm run test:e2e` still ran; it ended with 266 passed and 7 failed, all seven lists of the public site's
  pages without Testimonials and Gallery, and its second pass did not run. With the lists brought to the
  pages, the three specs were run again in WebKit: 112 passed.
- CI run 49095116420 on `965b9f0` passed and staging was brought to its five images (`verify` printed `ok`
  for its six checks); the second pass of the browser tests, run locally on that tree, ended with 176 passed
  and 4 skipped.

### The landing of 2026-12-13: P3-05, P1-S3, P1-S4

- Merged and committed as `d36cad0` under the order of the day (nothing waits for a test run): on the
  merged tree `npm run typecheck`, `lint:theme` and `format:check` exit 0; nothing else was run before the
  push. The two builders had been cut by the usage limit and began again on the same tree.
- CI run 49118660022 on `d36cad0`: lint, types, unit and integration tests passed and the five images
  were built; the browser tests failed in one test, in both browsers: the sitemap's list of pages without
  `/newsletter`, the page of the newsletter box. The list is brought to it in `0442232`.
- CI run on `0442232` passed and staging was brought to its five images (`verify` printed `ok`).

### The landing of 2026-12-13: P2-14, P3-01, P3-07, P4-01

- Merged over the tasks and the newsletter box, which had landed since these four began: fourteen shared
  files (routes, the worker's jobs, the seed and its tests) held additions of both sides and keep both.
  On the merged tree `npm run typecheck`, `lint:theme` and `format:check` exit 0; the unit tests of
  `packages/db` and `apps/worker` (526 passed) and the integration tests of `packages/db/test` and
  `tools/db` (849 passed) were run; nothing else before the push of `f7604ef`.
- CI run 49122687548 on `f7604ef` passed in full and staging was brought to its five images (`verify`
  printed `ok`).

### The landing of 2026-12-13: P3-02, P3-03

- Merged without a conflict and committed as `44ef334`: on the merged tree `npm run typecheck`,
  `lint:theme` and `format:check` exit 0; the unit tests of `packages/db`, `packages/season` and
  `apps/worker` (565 passed) and the integration tests of `packages/db/test` and `tools/db` (854 passed)
  were run; nothing else before the push.
- CI on `44ef334` passed and staging was brought to its five images (`verify` printed `ok`).

### The landing of 2026-12-13: P3-04, P3-06, P4-02, P2-15

- Merged without a conflict. With no builder left to launch, the whole suites were run on the merged tree
  before the push: `npm run typecheck`, `lint`, `lint:theme` and `format:check` exit 0; `npm run test:unit`
  8838 passed and 1 skipped; `npm run test:integration` 3504 passed and 1 failed at first, then five in
  all once the failing page was named: the public `/testimonials` answered 500 (0055's owner policies
  called functions the site's role could not run), an `exports.people` context read a person with only a
  draft (0055's policy on `person`), and three tests listed policies or previewed the home page as they
  were before 0055 and the new blocks. With 0055 changed as `29b15c1` says, the tests brought to the
  policies, and a voice's season and place drawn as parts of a line, the suites of `apps/web`,
  `packages/db/test` and the four test files were run again: all passed. The browser tests were not run
  locally.
- CI run 49156691723 on `29b15c1`: lint, types, unit and integration tests passed and the five images were
  built; the browser tests failed in `home.spec.ts` alone, on the home page's new blocks: the voices were
  a list that scrolls sideways on a phone and takes no focus (seven accessibility tests), and the resources
  teaser's links carried the season filter, where a link of the home page carries no parameter but the
  language (one test). The voices are stacked on a phone and the links lead to the resources page without
  a filter, in `bdf9d9d`; `specs/home.spec.ts` was then run in WebKit: 56 passed.
- CI run 49159169793 on `bdf9d9d` passed in full (lint, types, unit and integration tests, the browser
  tests in both browsers, the five images) and staging was brought to its images; the migrations 0053 to
  0056 ran there and `verify` printed `ok` for its six checks; the logs of the three services held no
  error line in the fifteen minutes after the start.
- The seed was then run on staging by hand and refused (`foreign-rows role_assignment`): a role was
  granted there after the reset of that morning. Staging holds the demo rows of that reset (26 people,
  19 applications, 3 teams, 8 events, 4 campaigns) and none of the parts built since (no task, expense,
  survey, testimonial or notification). Loading them takes a reset, which waits for the owner's word.

### Where the build stands on 2026-12-13

Every slice of [docs/plan/08-phases.md](docs/plan/08-phases.md) that needs nothing from the owner is
built and on staging, under the order of 2026-12-12 (build first, harden after). Not built: part 2 of
P1-15 (the owner's content), P1-16 and P1-17 (launch readiness and the hardening listed in
[docs/hardening.md](docs/hardening.md)), the rehearsal P4-04, P4-05 (only if the owner asks), and
the chat track, which is another repository's. The season-wide deletion of ADM-04 came with P4-06 on
2026-12-14.

### The landing of 2026-12-14: P4-06

- Merged without a conflict. On the merged tree, before the push of `eacd23b`: `npm run typecheck`,
  `lint`, `lint:theme`, `format:check` and `npm run build` exit 0; `npm run test:unit` 8842 passed and 1
  skipped; `npm run test:e2e` (WebKit) 273 passed, then 176 passed and 4 skipped;
  `npm run test:integration` 3504 passed and 3 failed, each a test that counted on a database without a
  Treasurer of the seed's own; brought to the seed, their two files were run again: 75 passed.
- CI run 49186569614 on `eacd23b` passed in full and staging was brought to its five images; the
  migration 0057 ran there and `verify` printed `ok` for its six checks.
- 2026-12-14, two things tried that the builders had not: (1) the reader of the daily rates
  (`packages/season/src/finance/source.ts`, `parseDailyRates`) was run on one day of the bank's public
  feed, fetched by hand: its form is the one the parser assumes, and it gave the day and the rates of the
  three currencies the platform keeps. The worker's job has still not run against that address, and no
  deployment has `FX_RATES_URL` set. (2) The rehearsal of P4-04 above, on the local harness.

### The landing of 2026-12-14: P4-07

- Merged without a conflict and committed as `b06a874` with the week's usage near its limit: on the
  merged tree `npm run typecheck`, `lint:theme` and `format:check` exit 0; the unit tests of
  `packages/db`, `email`, `season`, `i18n` and `apps/worker` (1574 passed, 1 skipped) and the integration
  tests of `packages/db/test`, `tools/db`, `packages/email` and `packages/season` (1262 passed) were run.
  The app's integration tests and the browser tests were not run before the push.
- CI run 49195337495 on `b06a874` passed in full and staging was brought to its five images; the
  migration 0058 ran there and `verify` printed `ok` for its six checks.

### The landing of 2026-12-14: P4-08 and P4-09

- Two builders side by side on a copy of `main` at `b06a874` (the owner's order of 2026-12-12: builders
  only). Each built in a copy of its own and used its screens in WebKit: the granter's `role.activated`
  mail queued once after a step-up activated a waiting Editor role; a muted `task_due` wrote no
  notification; a merge of an imported record gave its person the Alumni role of 2025; the money report
  in Romanian read back with ă, ș, ț and î; a pack of four receipt photographs, one missing, made by the
  worker and downloaded with its index.
- Merged without a conflict; on the merged tree `npm run typecheck`, `format:check` and `lint:theme`
  exit 0. The unit, integration and browser tests of the merged tree were not run before the push.
- CI run 49252038233 on `c9c1801` passed in full and staging was brought to its five images; the
  migrations 0059 and 0060 ran there (58 before) and `verify` printed `ok` for its six checks. From
  outside, `/admin/money/export/packs` and `/admin/people` 303 to the sign-in.
- After it (`37cc746`): the label of a list on a person's page ("Records merged into this person") was
  drawn by the staff editors' `.se-page h2` as a page heading; the panel's list label rule takes two
  classes since.

### Hardening and the design pass of 2026-12-14

- `07a7ee8` (hardening review H1, access core: a delegation is not its role in the grant table; a role's
  permissions cannot drop one a role it grants still holds; rulings in docs/hardening.md, P-283). CI run
  49303919701 failed in `packages/db/test/actor.integration.test.ts`: its expected assignments lacked
  the new `delegated` field. `bb0f587` adds it; that file passed locally (32 tests); CI run 49361404291 on
  it passed and staging was brought to `bb0f587` the same evening.
- The public site against concept C (P-284): the owner's photographs were loaded into the local database
  only, from a private bundle; a ui-builder and a critic compared local WebKit captures with the
  concept's captures over two rounds (8, then 5, differences of high or medium weight left), and the
  lead added the pinned scene frame's height and one word size per story. What the critic left open:
  the contribution with no detected region (P1-06 decision 10, the owner's call), the Romanian
  wordmark, the pause control of the countdown (WCAG 2.2.2), the wide bar's Menu button, the phone menu
  glyph's size, and no primary action on /about and /mission. Donate and "Get notified" draw only with
  their deployment settings; staging has neither the photographs nor the concept's words until the
  owner says the bundle may be loaded there.
- The owner, 2026-12-14: a way from the public site to the control panel. `000a20f` adds a sign-in link
  (bar, phone menu, footer) to the portal's home in app, and sets the hero's sentence inside its panel
  (CI run 49377153970 on `b0221c7` had failed the contact page's 16 px lead). CI run 49386453401 on
  `000a20f` failed three browser tests that read the menu's and the footer's links as the site's pages
  alone; the next commit moves the sign-in outside those lists.
- The owner, 2026-12-14: "yes to photos on staging". The organisation's bundle (14 photographs, one
  season as a draft, the home, about, mission and get-involved pages) was loaded on staging
  with `apps/content-load` run inside the app container as the System Admin linked to the owner's
  account: the dry run and the load each ended 0 (created: 3 regions, 1 season, 4 pages); `report` listed
  missing ro/es texts in seeded resources only. A dump of the database was taken on the server before it.

### 2026-12-18: the roles spec after the invitations

- CI on `61265ab` failed in one browser test of the roles screen, which still read a grant to an unknown
  account as refused; since `61265ab` such an address is invited. The spec reads the invitation, and
  posts an address the outbox does not take without the form's own check to read the server's refusal.
  Run locally before the push of `67a4aee`: `specs/roles.spec.ts` in WebKit and in Chrome, 4 passed
  each.

### Hardening, 2026-12-18: the fixes of H1; the reviews H2, H3 and H4

- H1's fixes (`e4bbef8`: 0062 to 0065 and the app): every gate was run on a copy of the tree before the
  push: `format:check`, `lint`, `lint:theme`, `check:deps`, `check:contrast`, `typecheck` and `build` exit
  0; `test:unit` 9007 passed and 1 skipped; `test:integration` 3563 passed; the browser tests in WebKit 273
  passed, then 176 passed. `npm audit` could not reach the registry from that machine. CI run 50399655803
  passed; staging was brought to its images, 0062 to 0065 ran there and `verify` printed `ok`.
- H2 and H3: seven read-only reviews, 22 findings (2 high); their fixes are 0066 to 0068 and the app, in
  `86e574e`. H4: eight reviews, 23 findings (1 high), ruled in docs/hardening.md and not yet fixed.
- H2 and H3's fixes (`86e574e`): every gate on a copy of the tree before the push: `format:check`, `lint`,
  `lint:theme`, `check:deps`, `check:contrast`, `typecheck` and `build` exit 0; `test:unit` 9037 passed and
  1 skipped; `test:integration` 3609 passed; the browser tests in WebKit 273 passed, then 176 passed. CI
  passed; staging was brought to its images, 0066 to 0068 ran there and `verify` printed `ok`.
- H4's fixes are 0069 to 0071 and the app, in `d58ba3b`, after two rounds of fixers and verifiers.
  Every gate on a copy of the tree before the push: `format:check`, `lint`, `lint:theme`, `check:deps`,
  `check:contrast`, `typecheck` and `build` exit 0; `test:unit` 9117 passed and 1 skipped;
  `test:integration` 3672 passed; the browser tests in WebKit 273 passed, then 176 passed. `npm audit`
  could not reach the registry from that machine. CI passed; staging was brought to its images, 0069 to
  0071 ran there and `verify` printed `ok`.

### Hardening, 2026-12-19: the review H5 and its fixes; the first tests written from the rules

- H5: eleven read-only reviews (resources and songs, checklists, events and feeds, receipt capture, exchange
  rates, the newsletter box and saved views, the two waves of gaps, the export pack, the portal's shell,
  scheduled publication and the season clone): 20 findings (4 high, 8 medium, 8 low); three parts came back
  with none. Ruled in docs/hardening.md, decision P-288.
- Its fixes are 0072 and 0073 and the app, in `fb4ca6b`, after a second round on what the verifiers
  found. The erasure of a person who had ever made a calendar feed link failed on the guard of feed tokens,
  and took the run's other erasures with it; 0072 lets the retention run delete, and a test now carries out
  the erasure of a person and of a season that have a row in every table that names them.
- Tests written from the sentences of "The rules their builders named", by testers who did not build the
  parts, each seen to fail with its rule taken out: P2-11, P2-14, P4-02, P4-06 and P1-13 part 2, fifteen
  files named `rules-*`. No test showed the code doing other than its sentence; two sentences were out of
  date and were reworded. Seven rules wait for tests through the built app or an application's fixture.
- 332 scratch databases that earlier test runs had left in the local cluster were dropped.

### 2026-12-19: the invitation to a role, its owed parts (P1-S5)

- The roles screen lists the open invitations with their masked addresses, cancels one and sends one again
  (0074: an HMAC of the address under a key of the app, and the invitation a resend ended). Its rules and
  choices are in docs/slices/P1-S5.md, its rule lines in docs/hardening.md.
- Accepting an invitation had failed in a browser since `61265ab`: the page's referrer policy was
  `no-referrer`, so the browser sent `Origin: null` on the page's own POST and the origin check answered 403. The earlier test called the handler directly and did not see it. The policy is `origin`; the new
  browser spec `invitation.spec.ts` walks the whole path (invite, the link opened signed out, sign-in,
  accept, the role waiting for its second factor, the used link, a cancelled link).
- Cancelling now asks the right to grant the invitation's role in its place; before, the row's policy alone
  let a season's granter cancel an invitation to a role they could not grant.
- The browser harness reads `E2E_PORT_OFFSET`, `E2E_HOME_DATABASE` and `TMPDIR`, so that two runs on one
  machine do not meet.
- `fb4ca6b` and `11923cb`, before the push: every gate on a copy of the tree: `format:check`, `lint`,
  `lint:theme`, `check:deps`, `check:contrast`, `typecheck` and `build` exit 0; `test:integration` 3858
  passed; the browser tests in WebKit 273 passed, then 177 passed. `test:unit` failed there in one test, the
  seed's list of the stand-in's accounts without a person, which the new account of the invitation's spec
  was missing from; with the list corrected the unit project passed in the tree, 9333 passed and 1 skipped.
  `npm audit` could not reach the registry from that machine.
- CI run 50455299170 on `11923cb`: every test job passed, WebKit and Chromium included; the image jobs of
  `app` and `worker` failed at the registry's push ("unknown blob") and passed when those two jobs were run
  again. Staging was brought to its images, 0072 to 0074 ran there and `verify` printed `ok`.

### Hardening, 2026-12-19 to 2026-12-23: the review H6 and its fixes

- H6: five read-only reviews (the pages moved into the panel, the notices and the template editor, the
  invitation to a role, every opening made for a system value, everything that reaches a suspended person): 24
  findings (6 high). Ruled in docs/hardening.md, decision P-290.
- Its fixes are 0075 to 0078 and the app, in `61a5dc9`, after a second round on what the verifiers found.
  `ctx_system()` gives a value only in a session of a role that runs that context; a suspended person is left
  out of every list, notice and push, and is granted and invited to nothing; an invitation is accepted by the
  invited address alone; an address verified by a link gives way to the provider's, and opens no row kept by
  address.
- `61a5dc9`, before the push: on a copy of the tree `format:check`, `lint:theme`, `check:deps`,
  `check:contrast`, `typecheck` and `build` exit 0; `test:unit` 9379 passed and 1 skipped; `test:integration`
  3911 passed; the browser tests in WebKit 273 passed, then 177 passed. `lint` failed there on four lines of two
  new test files; with them corrected `lint` exits 0 and the two files pass in the tree. `npm audit` could not
  reach the registry from that machine.

### 2026-12-23: the tests of the rules of twenty-one more parts; the second reading of the texts

- Tests written from the sentences of the rules, by testers who did not build the parts, each seen to fail
  with its rule taken out: 396 rules of twenty-one parts, 76 files. One showed a fault, the longest
  announcement, corrected with 0079. What is owed is in docs/hardening.md.
- The Romanian and Spanish texts of the interface were read by a second, native reader, all but the
  application's, which its new form replaces: 706 corrections in Romanian and 891 in Spanish, and 37 English
  texts made clearer. The readings are recorded in `packages/i18n/reviewed.json`.
- `fb00eda` pins the releases of three packages beneath `svgo` that are outside the advisories of that day;
  CI passed on it (one image's push was run again), staging was brought to its images, 0075 to 0078 ran there
  and `verify` printed `ok`.
- `d0a49ef` (the tests of the rules, 0079, the texts), before the push: on a copy of the tree `format:check`,
  `lint`, `lint:theme`, `check:deps`, `check:contrast`, `typecheck` and `build` exit 0; `test:unit` 9808 passed, 1
  skipped, and one ended at its five seconds on a busy machine, which has a longer limit now and passes;
  `test:integration` 4748 passed and 8 failed, all of one file that asked the digest's figures in the app's
  session, which 0075 refuses: they ask in the worker's now, 42 passed; the browser tests in WebKit 273 passed,
  then all of the second pass in three runs. `npm audit` could not reach the registry from that machine.

### 2026-12-23: what production needs (P1-20), the handbook

- `ops first-admin`, `ops backup`, `ops restore` and their services, the settings `server.yml` did not pass, a
  runbook of the first production deploy, and docs/handbook.md. A verifier restored copies on a scratch
  database and found eight faults, corrected in the same slice; a copy of 2,500 files was restored by two runs
  at once, one of which is refused. No image was built on that machine: CI builds the image of `ops` and starts
  the two programs in it.
- `84397ac` (P1-20), before the push: `lint`, `lint:theme` and `typecheck` exit 0, `test:unit` 9887 passed and 1
  skipped, `test:integration` 4803 passed. CI passed, the image of `ops` with PostgreSQL's programs included;
  staging was brought to its images and to the compose file of that commit, and `verify` printed `ok`.
- On staging, 2026-12-23: `backup` wrote a copy in 21 seconds (28 people, 19 applications, 3 seasons, 290
  files, 36 MB) and `restore --check` restored it into a scratch database with the same counts. No timer runs it
  there yet.

### 2026-12-23: loose ends of the reviews (0080)

- Someone whose staff role waits for the second step is told so when the panel refuses them, with the way there
  and back; their verified address is recorded. `ops backup` records the end of each copy, and the panel and the
  health email read it. A person without an account can be suspended. A verifier found seven faults, corrected in
  the same slice (P-293).
- `b58fcb3`, before the push: `format:check`, `lint`, `lint:theme`, `check:deps`, `check:contrast`, `typecheck` and
  `build` exit 0, `test:unit` 9895 passed and 1 skipped, `test:integration` 4849 passed. The browser tests ran in
  CI, which passed; staging was brought to it and `verify` printed `ok`.

### 2026-12-24: the application on one page, with no account first (P1-19, 0081)

- `/apply/<season>` opens to anyone, draws the whole form on one page and stores nothing until it is sent. A code
  mailed to the address proves it; with it the person is found or made, without an account, and the application is
  sent. For a day the browser holds a pass that opens that person's applications and nothing else; an account is
  tied later by its verified address or with one button. The steps of P1-12 are gone. Two reviewers, one of
  security and one of the screens, found 34 faults, corrected in the same slice (docs/slices/P1-19.md, "Rulings
  after the two reviews").
- Merged with 0080: the address of a suspended record without an account gets neither an account nor a pass. The
  device's draft no longer holds the church, the children's details or whom someone would serve with; the
  sentence beside it names what is left out.
- The time CI gives lint, types, unit and integration tests went from 15 to 40 minutes: the run of `5a9753d` was
  cut off at 15.

### 2026-12-24: every screen looked at again, with less text and fewer steps (0082)

- Eight parcels, each built, looked at in a browser by someone else and corrected: the public pages, the public
  forms, the portal's home and account, the portal's team, tasks and travel, money, and the panel's desk, seasons
  and content. Then four ends between the parcels: the frames, the desk, the page editor, and the words and dates.
  The public home page keeps the design the owner chose; its facts show the contribution of one region at a time,
  and its countdown counts days alone until the mission is near.
- What changed for a reader: one main button on a page; the reason for a question behind an "i"; chips, tiles and
  steppers where a list or a text field stood; long records as closed parts that say what they hold; the panel's
  overview counts what waits, each count leading to its list; System says first what is wrong; an expense starts
  with the photograph of its receipt; every screen measured at 200 % text on a phone.
- A proposal of a place asks one question where it asked two (0082). The page editor holds the date of a step, the
  picture of the donation block and the contact of a person. Days and hours are written the British way in English.
- Merged with 0080 and P1-19 by hand: the page of the second step, the person's page and System's backups, which
  keep the rules of 0080 in the new look.
- Two readers went through the merged screens for rules that had been lost. Corrected: Enter on a ticked row of the
  applications pressed the first status of the phone's sheet and would have moved every ticked application; a new
  travel form had "Same place as arrival" ticked, so a place of departure nobody gave was stored; a team's second
  leader was asked to confirm the cash handed to the first; a season's coordinator got links to editors that refuse
  them.
- CI refused the commit of P1-19 on one browser test: on a phone of 360 px in Romanian, in the site's own font, the
  first question lay 25 px under the bar. The top of the form is tighter below 384 px, and the test measures in that
  font on every machine.
- Checks on this tree: format, lint, theme, dependencies, contrast, types and build; 10,340 unit tests; 4,845
  integration tests before the corrections above, and the file that covers them after; the browser tests in WebKit
  (466 passed) and Chromium (390 passed), where the four specs that asked for the old screens were rewritten and run
  again in Chromium.
- CI refused `2064288` at the theme's lint: the tighter top of the form names a width in pixels, which now states its
  reason. That check had not been run again after the change.
- `tests/e2e/specs/applications.spec.ts`: Enter on a ticked row sends nothing, and the menu with its button moves the
  row without an email; the filters' sheet of a phone keeps its close button when the screen widens (it lay over the
  list as a row with no way to close it); a view saved, opened, renamed and removed. With the undrawn first button
  taken out of the page, the first of the three fails.

### 2026-12-24: staging, and the reading of receipts (P3-02, P-294)

- `ad08635` passed CI and is on staging, its database at 0082: the application on one page and the new look.
- A photographed receipt can be read by Cloudflare Workers AI, behind `RECEIPT_READER`, which is empty by default:
  the form comes back at once, the worker asks the service in a lane of its own, and the fields the person has not
  touched are filled when the answer is there (0083; `docs/slices/P3-02.md`, "The reading service").
- The service gets a copy of the photograph without its metadata, once, at most 30 times a day and 10 a person. Its
  raw answer is not kept beyond the ten fields.
- Not done: no real receipt was read (I-04). Turning it on waits for the owner's word on P-294, since the provider
  does not promise to process in the EU (P-12), and for the privacy notice to name it.
- `tests/e2e/specs/receipts.spec.ts`: what is read fills the form and leaves what the person typed; a reading that
  gave nothing says so. No worker runs beside the browser tests: the test ends the reading through the worker's own
  functions of the database.

### 2026-12-24: link previews and the Share popup (P1-21), the review of every view, the new frames (P1-22, step 1)

- P1-21: the worker draws pictures of the season on the home page, in four styles, three languages and three formats,
  and a card for link previews (0084, a job of its own). Every public page names its preview's picture and
  description. A Share button on the home page and on the Mission page opens a popup with the link, the pictures and
  their style, language and format; `/share` is the same without a script. A season has a place. Staff choose up to
  three photographs already on the site (decision P-295). A second reader corrected 13 faults in the database, the
  drawing and the staff's part.
- The consent to photographs, a young person's and a guardian's, names social networks and says that a copy cannot be
  taken back. A new text is a new version: who agreed to the older one has not agreed to this.
- The owner asked for a review of every view and for its corrections. Eight reviewers read the photographs of every
  page, as each role, on a phone and at a desk: 123 findings, 53 of them high. The structure that answers them is
  docs/slices/P1-22.md (decision P-296), and the owner answered its eight questions (P-297).
- Repairs that any structure needs: a decline, a withdrawal, a season's state, an announcement and the publishing of
  teams ask first, with the number of people and of emails; the panel follows the saved language; the buttons in
  emails lead to the person's application; the guardian's page says what is agreed to and what the season is; one
  figure for each amount of money; home says one thing to somebody who waits.
- Step 1 of the structure: the panel has seven places with their tabs, a season button and one "Also here"; the
  portal has at most five places, chosen by who the person is, a Receipt button and My trip, the steps of the season
  on a line; the shared parts of a record, of a list of people and of a dated line; a request for data cannot be
  closed while its work is undone; the history of changes is written in sentences.
- Not done: no page uses the new record and list yet (step 2). Search is not drawn until its page exists. A round of
  pictures was measured on a Mac alone, not under the worker's memory limit.

### 2026-12-25 to 2026-12-27: the one app (P1-23), the secret of the teams (P1-24), steps A to D5

- Home, People, Calendar, Teams, Materials, Messages and Money stand behind one menu, drawn from what each person may do;
  the settings of a season and of oneself are apart from it. The addresses of before lead on in one step, after their own
  guard.
- A team, its village and who leads it are a secret of its people until the office opens it (0087 to 0096): in pages,
  emails, calendar links, notifications, searches and files. The opening is set for an hour or pressed, and is shown
  piece by piece; the participants and the leaders are told apart or together.
- Teams are arranged by hand or proposed, and a board moves several people at once.
- Money, messages and materials are one place each (0097 to 0099).
- On staging at `c54f9f6`, its database at 0099.

### 2027-01-02: a leader's day, the calendar, the settings of a season, All people (0100 to 0102)

- 0100: "How was today?" for a team and a day, the numbers of a team for its own leader while the mission lasts, and the
  health answers of the team for its leader, each opening written in the record of reads.
- 0101: the programme of a day, written for all the teams, for some of them or taken from another day; a leader changes
  the day of their own team alone.
- 0102: everybody over the years in one list, and the invitation to a season, one a person and a season.
- The dates, the ages and the price of a season are one form with one save, drawn along a line of the year.
- Numbering: the three migrations were 0100, 0101 and 0103 while they were written; a gap is refused by the reader of the
  migrations, so the last took 0102.
- Not done: the settings of the organisation (step D6), the pages that manage the website, the browser tests of a
  leader's day on a phone without a signal.

### 2027-01-02: the settings of the organisation (0103 to 0105)

- One place, `/settings`, with a list beside it: access, places, churches, contact subjects, automatic emails, personal
  data, history, the server. The categories and the exchange rates stand with the money. The addresses of before lead on.
- 0103: who writes an exchange rate. A context made for a permission its person holds only under a condition counted as a
  holder's; such a context names no permission any more (docs/hardening.md).
- 0104: work that ended failed is put back in the queue from the page of the server.
- 0105: one history of the changes and the reads, narrowed by who, by day, by thing and by whom it is about; a request
  for a correction of one's data.
- Not done: the way for a person to ask for that correction, the pages that manage the website, the words no page uses
  any more.

### 2027-01-02: what the reviews of the one app left (0106)

- 0106: a person asks for a correction of their data on their own page, in their own words, which are kept while the
  request is open and emptied when it is closed; they withdraw it there. The words of an automatic email that name a
  village or a leader still secret are asked about before they are saved.
- The emails of an archived season are read only.
- Twelve colours tell the teams apart, and from the thirteenth a second mark.
- More than a hundred people ticked at once are told so before the press; a name of a team that is taken leads to that
  team; a file dropped on the strip of the materials is taken while its form for a link is open.
- No facts joined by dots in the app, its messages and its emails; a test reads the sources.
- All people took the number of its columns from a style attribute, which the policy of the pages leaves out. A test
  refuses any.
- The search of whoever has no Menu on a phone stands beside their picture on every page; it was now over the views and
  now among them.

### 2027-01-02: the days of the mission, and the small faults of a walk through the app

- Today is the day in the season's time zone for the tasks, and the organisation's for the exchange rates, the names of
  exports, the calendar and the texts of the website. It was the server's, in UTC, a day behind for the first hours after
  midnight.
- What a finger presses is 44 points high, a link that stands alone too; the forms' own file field is the app's, in the
  language of the page; choices that read the same have the office's names; a label stands over its field.
- A browser test fails when a page of the two apps reports a refusal of its own policy.
- Text at twice its size on a phone: the name of a sender stands over the day, the button of an empty list and the frame
  of a receipt stay in the window.
- Not done: the previews of the website's pages are wider than a phone at 200 % text; the gallery, the testimonials and
  the page editor still have the browser's own file field; some controls at a desk with a touch screen are 40 points high.

### 2027-01-02: the website, its editor and its public pages (0107, 0108)

- Website of the office: the page stands in the middle as visitors will see it, with its fields beside it. What is typed
  is kept by itself; two people in one part are asked which words stay; a page is published now or on a day; the versions
  are one press away. The opening of Home is written there for each state of a season, and nowhere else: the season's own
  address refuses its words and its picture, since it asks about no name that is still a secret.
- The page in the middle is a document of its own that only our own app may frame, without scripts (docs/hardening.md,
  "The page in our own frame").
- Testimonials and pictures are views of Website. A testimonial whose words, or what stands behind its first name, name a
  village or a team is refused; a picture goes on the site with the consent of whoever can be recognised in it (0108).
- How often a page is opened is counted by day on the server, with no cookie and no address kept (0107).
- The public site: Home in its new order and about five screens of a phone at most in Romanian and English, five
  questions, a person with their region and a way to write to them, and the button of the bar out of the way of the last
  one of the page.
- A village beside a person is asked about again before a page is published or given its hour: a version of last year may
  name a place that joined the list since.
- Facts are separated by commas on the website too, in the calendar file and in the preview of a link.
- Not done: Home in Spanish with every part filled is 5.2 screens of a phone; the pictures of a page and of the opening
  are uploaded in their editors and not chosen from the library, and no consent is written down for them; a list of
  pictures or testimonials stops at 500.

### 2027-01-02: every text read once in three languages

- Every text was read side by side in English, Romanian and Spanish, and 1,006 changed: one thing has one name on every
  page (materials, applications, the place of a team, who a parent or guardian is), words of computer people are gone
  (record, second factor, void, suppressed), the sentence speaks to one person, and a button says what happens.
- "Team Leader" and "System Admin" are written "Team leader" and "System admin" on the pages; the plan keeps its names.
- Not done: the texts nothing asks for any more are still in the three files.

### 2027-01-02: the security review before the launch (H7)

- Six readers went through the routes, the files, the public forms, the accounts, the secrets and the erasures as they
  are now; a second reader tried to refute each finding. Sixteen stood, none of them high. `docs/hardening.md`, "Hardening
  review H7", says what was at fault, what changed, the test of each and what is left.
- What a person notices: "Sign out of all" asks for the password again on every device, and ends the notices there; a
  parent's no is not put aside by writing another address; an applicant's own address is not written to as the parent's;
  a stand-in rests while the person who gave the role is suspended; the page asks before the words of a picture name a
  village.
- Migrations 0109 to 0112. At the deploy of a server behind a network, the cache of `/files/` is cleared once
  (`docs/deployment.md`).
- Not done: the large uploads of everybody share one room of 27 MiB, because the server's memory plan has no more.
