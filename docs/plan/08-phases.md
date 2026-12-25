# Phases

Dates are targets set on 2026-11-25. The fixed points are the owner's: the new site is live in early February
2027 and registration opens with it; the mission starts on 2027-07-15; chat and the leader evaluation must be
in people's hands before then.

A slice is one user-visible capability with its migration, server logic, interface, translations and tests. It
owns named directories, so two slices built at the same time never touch the same files. Shared files (the
schema entry point, the route manifest, the permission catalogue) are changed only by whoever leads the build.

**Order.** A slice starts when every slice in its **Needs** column is done. Phases group slices and carry
dates; they are not locks: a slice of a later phase may start as soon as its Needs are met. What waits is
production: every production deploy needs the owner's go, and the launch and each later phase's first
production deploy also need the full gate set at the end of this file.

**Waiting.** A slice built against a local stand-in for something not yet released (an upstream package, a
provider account) is marked `waiting`. `waiting` satisfies Needs for building and local gates. It does not
satisfy P0-07's first staging deploy, P1-16 or P1-17.

**Tracks.** Two run side by side: the platform (this repository) and chat (the chat repository,
[06-chat.md](06-chat.md) §5).

## Phase 0 — Foundations · 2026-11-26 → 2026-12-13

| Slice | Outcome | Needs |
|---|---|---|
| P0-01 Scaffold | Workspaces, toolchain, lint and format rules, licence files, the test runner with external hosts blocked, CI workflows, the environment template, the progress file. | — |
| P0-03a Local database | PostgreSQL on the development machine; the migration runner. | P0-01, I-17 |
| P0-02a Schema base | Database roles, the row-security scaffold and context helper, the record tables, `person`, `season`, `role_assignment`. | P0-03a |
| P0-03b Seed and CI database | Seed with an invented organisation, season, people and content; the PostgreSQL service in CI. | P0-02a |
| P0-02b Permissions | The permission catalogue, the grant table and the matrix as code, with a harness that later slices add routes to. | P0-02a |
| P0-02c Routes | The route manifest, the guard, the manifest test. | P0-02b |
| P0-04 Upstream | PostgreSQL session store in the Logto helper; the calendar-file generator packaged; a release of the design system to pin. Each in its own repository; `waiting` until released. | P0-01; releases need I-18 |
| P0-05 Identity | Provisioning script for the identity provider; the fake provider wired into tests. | P0-01 |
| P0-06 Design pass 1 | Tokens and three home-page concepts with real photographs. **Owner picks by 2026-12-10**, or the build proceeds as [05-design.md](05-design.md) §8 says. | P0-01 |
| P0-07 Server | The new server provisioned; the compose stack; staging hosts and certificates; backups and probes; the first staging deploy. | I-12, I-14, P0-04 released |
| P0-08 Email | Mailer, outbox, worker lane, bounce handling and the base template, against a local mail catcher. | P0-03b |
| P0-08b Email on staging | The provider account wired in; the staging domain's mail records. | P0-08, P0-07, I-19 |
| P0-09 Queue | The PostgreSQL job queue chosen and written up as a decision. | P0-03b |
| P0-10 Security base | Headers and content policy, origin-check middleware, rate-limit primitives, the audit writer, the C3 helpers (one per kind). | P0-02c |

## Phase 1 — Public site, season, applications · 2026-12-14 → 2027-01-31 · launch 2027-02-01…07

| Slice | Requirements | Needs |
|---|---|---|
| P1-01 Season engine and editor | SEA-01…05, 07 (public part), 08, 09, 10 | P0-02c, P0-10 |
| P1-02 Roles: seeded roles, grant and revoke, invariants, the second-factor rule | ADM-01, 02 (core) | P0-02b, P0-05 |
| P1-03 Files and the image pipeline | — | P0-02a |
| P1-04 Page content v1: block storage and an editor for the launch blocks | PUB-03 (draft, preview, publish, history) | P1-03 |
| P1-05 Public shell: layout, navigation, footer, language, SEO, analytics | PUB-12, 13, 14 | P0-06 |
| P1-06 Home page (design pass 2) | PUB-01, SEA-09 | P1-01, P1-04, P1-05 |
| P1-07 About, Mission, Rules & preparation (reading), Get involved, legal pages | PUB-02, 05, 16 | P1-04, P1-05 |
| P1-08 Public resources and their admin | PUB-04 | P1-01, P1-03 |
| P1-09 Contact page, form and inbox; the form to propose a location | PUB-10, PUB-17, COM-07 | P1-05, P0-08, P1-02 |
| P1-10 Donate and its counter | PUB-09 | P1-05 |
| P1-11 Form engine and the builder for per-season questions | APL-05 | P0-02a |
| P1-12 Apply: sign-in, draft, core form, consents, minors and guardian consent, dependents, submit, the applicant's page | APL-01…04, 06…12, 14 | P1-11, P1-01, P0-05, P0-08, P0-10 |
| P1-13 Staff applications: table, detail, notes, status emails, exports | APL-13, 15…17, ADM-07 | P1-12, P1-02 |
| P1-14 Transactional templates, daily digest, contact alerts | COM-01, 03, 06, 08 | P0-08 |
| P1-15 Romanian and Spanish complete; content loaded (2027 texts, people, archived seasons 2022–2026 with their resources); redirects from old addresses | I18N-01…03, PUB-15 | P1-06, P1-07, P1-08 |
| P1-18 The control panel's shell (side bar, tab bar on phones, trail, tabs, overview) and the one language control; brought forward from P2-02 (P-253) | 05 §7 | P1-02 |
| P1-16 Launch readiness: security review, design pass 3, budgets, restore drill, runbook | — | P1-01…P1-15, P0-07, P0-08b, I-20 |
| P1-17 Production: hosts, databases, identity provider, mail records, backups; cut-over from the old site without interrupting its mailboxes | — | P1-16, I-05, I-06, I-09. **Owner decides go.** |

Stretch slices: built before launch only if the slices above are done, otherwise first in phase 2.

| Slice | Requirements | Needs |
|---|---|---|
| P1-S1 Testimonials and gallery pages (reading; uploads only) | PUB-07, 08 (without sync) | P1-04 |
| P1-S2 Key dates list from the season | PUB-06 (list only) | P1-01 |
| P1-S3 Newsletter box and confirmation | PUB-11 | P1-14 |
| P1-S4 Saved views | APL-15 (saved views) | P1-13 |
| P1-S5 A role invitation by email | The owner's request of 2026-12-15 (P-289) | P1-02, P1-14 |
| P1-20 What production needs: the first System Admin, copies and their restore | P0-07's remainder; the owner's request of 2026-12-23 | P0-07, P1-02 |
| P1-21 Link previews, the season's pictures and the Share popup | The owner's request of 2026-12-24; extends PUB-14 | P1-06, P1-S1 |
| P1-22 One queue, seven places: the structure of the panel, the portal and the site | The owner's request of 2026-12-24 (P-296) | P1-18, P1-21 |
| P1-23 One app, one door: one frame for everybody, light and dark, moving people | The owner's request of 2026-12-24 (P-298) | P1-22, steps 1 and 2 |
| P1-24 The team is a secret until it is opened, and a calendar that keeps itself | The owner's request of 2026-12-24 (P-299) | P1-23, step A |

At launch the home page hides the sections whose pages do not exist yet ([05-design.md](05-design.md) §5).

**If the launch date is at risk on 2027-01-17**, the build proposes cuts to the owner in this order *(A-30)*:
the stretch slices; the import of archived seasons (keeping the 2027 material); the block editor's history and
scheduling (keeping draft and publish); spreadsheet export (keeping CSV); Spanish, to follow within two weeks.
Never cut: the security gates, the application flow, status emails, contact, donate. A cut the owner accepts is
recorded as a decision: the cut requirement ids leave their slice, the translation gate covers only the
languages kept, and Needs refer to the slice as reduced.

## Phase 2 — Portal and operations · 2027-02-08 → 2027-04-15

| Slice | Requirements | Needs |
|---|---|---|
| P2-01 People directory, historical import, churches list | APL-20…22, ADM-03 | P1-13 |
| P2-02 Portal shell, install, dashboard, the applicant's area | POR-01, 06, 09, OFF-01 | P1-12 |
| P2-03 Locations, teams, functions, assignment board, publishing — **by 2027-04-01** | TEA-01…06 | P1-13 |
| P2-04 Travel form, contributions, T-shirt summary | APL-18, 19, TEA-07 | P2-03, P1-11 |
| P2-05 Resources by level, songs, offline reading | POR-02, 03, OFF-02 | P2-02, P1-08 |
| P2-06 Checklists and rules acknowledgement | POR-04, PUB-05 | P2-02 |
| P2-07 Events, calendar views, feeds | PUB-06, POR-05 | P2-02, P0-04 |
| P2-08 Campaigns, starter templates, announcements, newsletter triggers | COM-02, 04, 05, 11 | P1-14, P2-03 |
| P2-09 Testimonial submission and moderation; gallery; social sync | PUB-07, 08, POR-08 | P1-03, I-07 |
| P2-10 Full block editor; season clone | PUB-03, SEA-06 | P1-04, P1-01 |
| P2-11 Delegation, role editor, notification settings | ADM-01, 02, COM-06 | P1-02 |
| P2-12 In-app notifications and web push | COM-09, OFF-04 | P2-02 |
| P2-13 Statistics, audit explorer, system panels, health email, weekly statistics email | ADM-05, 06, 07, SYS-01…03, COM-10 | P1-13 |
| P2-14 Chat in the portal: the frame, tickets, roster provisioning, consent gate, badges — **by 2027-04-15** | CHT-11 (platform side) | P2-02, P2-03, C0 |

## Phase 3 — Money, tasks, surveys, offline writing · 2027-04-01 → 2027-06-30

| Slice | Requirements | Needs |
|---|---|---|
| P3-01 Budgets, allocations, advances, categories, expenses, revisions | FIN-01…06, 09, 10 | P2-03 |
| P3-02 Receipt capture: photograph, code decoding, reading service | FIN-07 | P3-01, I-04 |
| P3-03 Exchange rates and conversion | FIN-08 | P3-01 |
| P3-04 Review, reconciliation, closing, the export pack | FIN-11…13, 15, ADM-07 | P3-01, P3-02, P3-03 |
| P3-05 Tasks | TSK-01…03 | P2-03 |
| P3-06 Offline writing and sync | OFF-03, FIN-14 | P3-01, P3-05, P2-06 |
| P3-07 Surveys and the leader evaluation — **by 2027-07-10** | SUR-01…03 | P1-11, P2-03 |

## Chat track · from the day staging exists → 2027-06-20

In the chat repository. Each step needs the one listed before it, plus what its row names.

| Step | Target | Requirements | Also needs |
|---|---|---|---|
| C0 Packaged as the sibling service | 2027-02-07 | CHT-03, 07, 08 (once-only delivery) | P0-07 |
| C1 Identity keys and signed device lists | 2027-02-21 | — | |
| C2 Secure backup, rotation | 2027-02-28 | CHT-04 (part) | |
| C3 Vault, escrow, taking over a leaf | 2027-03-21 | CHT-04 for one device | |
| C4 Conversations from assignments, policed group changes | 2027-04-18 | CHT-01, 02, 11 | P2-03, P2-14 |
| Smoke test of the whole path on staging, then a pilot with one team | 2027-05-01 | — | P2-14 |
| C6 Web push | 2027-05-09 | CHT-08 | P2-12 |
| C7 Supervised conversations and the supervisors' console | 2027-05-16 | CHT-05 | |
| C5 Several devices at once | 2027-05-30 | CHT-04 in full | |
| **Checkpoint: the owner chooses to ship with or without C5** | 2027-06-01 | — | |
| C8 Announcements feed inside chat | 2027-06-06 | CHT-06 | P2-08 |
| C9 Verified reports, the 12-month rule, reset, device approval | 2027-06-20 | CHT-09, 10, 12 | |

Before C9 exists, a reset is a maintenance command run by a System Admin under the same rules.

## Phase 4 — After the mission · 2027-07-26 → 2027-09-30

| Slice | Requirements | Needs |
|---|---|---|
| P4-01 Thanks state, archive, alumni access | SEA-07 (private part), POR-07 | P2-02 |
| P4-02 Data lifecycle: retention jobs, export, deletion, individual requests | ADM-04 | P2-13 |
| P4-03 Season comparison statistics | ADM-06 | P2-13 |
| P4-04 Rehearsal: clone the season for 2028 without a developer | SEA-06 | P2-10 |
| P4-05 Camp logistics board | Only if the owner asks *(A-04)* | — |

The retention rules for sensitive data ([04](04-security-privacy.md) §4.7) must be running before the 2027
season is archived.

## Gates

Every slice, before it is marked done:

1. Type check and lint with zero warnings.
2. Unit tests, and integration tests against PostgreSQL, for the slice.
3. The route manifest test and the route-by-role matrix test.
4. Every new translation key present in English, Romanian and Spanish.
5. Accessibility checks on the pages it changed.
6. A browser test of its main path on a phone viewport in WebKit.
7. The closed-checklist review of [04-security-privacy.md](04-security-privacy.md) §7 by a reviewer that did
   not write the slice.
8. For interface slices: the checklist of [05-design.md](05-design.md) §9 on screenshots at every review width.
9. Every staff list view introduced keeps its state in the URL (ADM-07).
10. Documentation brought in step, and a progress entry recording the commands run, their results and the
    commit.

Gates 1–10 run on the development machine; a gate that does not apply to a slice is recorded as not
applicable. Image build, vulnerability scan and the Chromium run happen in CI and exist from the first push;
until then they are recorded as not yet run and backfilled when CI first runs.

Before each production step (the launch, and the first production deploy of each later phase): the whole
browser suite, a pass over the security file, the performance budgets, a restore drill (against the local
database until the server exists), a design review, and a demonstration to the owner on staging.

## Checks that need the owner's hands

| Check | Latest | Needs |
|---|---|---|
| The apply path on a real iPhone: steps and time from the home page to the first form screen *(I-20)* | 2027-01-24 | Staging |
| Web push on an installed iPhone app | Before P2-12 is done | Staging |
| A real token for the organisation's social accounts | Before P2-09 | I-07 |
| Decoding receipt codes in iPhone Safari, on real receipts | Before P3-02 | I-04 |

## What is needed from the owner, and when

| By | What |
|---|---|
| First session | Standing permission to create the public repository and push commits that passed their gates *(I-14)*; approval to install PostgreSQL on the development machine *(I-17)*; whether staging deploys of such commits need his word each time *(A-26)*; the same standing permission for the chat repository and its packages *(I-21)*. |
| 2026-12-05 | The server bought; DNS records for the staging hosts *(I-12)*. |
| 2026-12-10 | Logo, brand confirmation, reference sites *(I-01, I-02)*; the design direction; approval to release the upstream packages *(I-18)*. |
| 2026-12-13 | A staging email provider account and its DNS records *(I-19)*. |
| 2027-01-10 | Roles for the remaining staff *(I-08)*; originals of the chosen photographs *(I-03)*; the resource samples *(I-15)*; the launch page set if he wants more than A-28. |
| 2027-01-17 | The production email provider *(I-05)*; who controls DNS and which mailboxes are in use *(I-06)*; legal texts *(I-09)*; the "other ways to give" text *(I-13)*. |
| 2027-01-24 | His iPhone check of the apply path *(I-20)*. |
| Launch | The go decision. |
| 2027-02-15 | Access to the social accounts *(I-07)*. |
| 2027-03-01 | The 2027 locations, the meaning of experience levels, each team's album link *(I-10, I-11, I-16)*. |
| 2027-03-15 | Real receipts *(I-04)*. |
| 2027-06-01 | The chat checkpoint. |
| Each time | A production deploy; a release in another repository beyond I-18; any deletion of real data; any purchase; any DNS or mail record. |
