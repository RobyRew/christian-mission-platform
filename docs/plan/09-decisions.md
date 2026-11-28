# Decisions

From the planning interview of 2026-11-25. Sources: **B** the owner's brief, **R1** his first round of answers,
**N** a note he added mid-session, **R2** his second round of answers. A default he left untouched counts as his
decision. The plan was then reviewed through five lenses and revised; choices that review added are in the A
and P tables.

## D — decided by the owner

| Id | Decision | Source |
|---|---|---|
| D-01 | Built from scratch. The earlier site code is not reused. | B |
| D-02 | Plan first, then build in gated phases from this plan, with no limit on effort until it is complete. | B, R1, R2 |
| D-03 | A new server hosts everything. | N |
| D-04 | One repository: an Astro public site, an Astro application, and Logto, on one PostgreSQL server. | R1 |
| D-05 | Logto is the identity provider. Whoever verifies an email becomes a Logto user. The "Powered by Logto" mark is hidden the way the owner's existing instance hides it. | R1, R2 |
| D-06 | Staging on `kingdomskids.robyrew.com` (with `app.` and `auth.`), then production on `kingdomskids.org` (with `app.` and `auth.`). Real users only on the final domain. | B, R1 |
| D-07 | The repository lives in the owner's account, is public, and is named `christian-mission-platform`. The earlier collaborator has no part in it. | R2 |
| D-08 | English, Romanian and Spanish. No locale in paths; the browser's language decides; a `?lang=` parameter switches. | B, R1 |
| D-09 | Everything hangs off a Season with states; announcement and thank-you are states. Seasons can overlap. Past seasons are archived and stay readable to staff and to those who took part; future ones can be drafted. | B, R1 |
| D-10 | 2027: the new site is live in early February 2027 and registration opens that day (his first placeholder was 1 January) and closes on 31 May. Training day and start 15 July; ten days; evaluation 25 July. The countdown runs to 15 July. | R1, R2 |
| D-11 | Roles: System Admin, Director, Coordinator, Treasurer, Regional Coordinator, Editor, Team Leader, Missionary, Alumni, Applicant; visitors have no role. The System Admin has everything; the Director is above everyone organisationally. Roles are fixed, yet a System Admin can change them and add more, and can never remove their own. There is a second System Admin. | B, R1, R2 |
| D-12 | A team is a location in a season: 8–14 people with two leaders and sometimes an assistant leader. 90–200 people apply per season. Region of origin is a second grouping. Coordinators and Directors assign people to teams. | R1 |
| D-13 | Application: email and code first, then the form. Fixed core fields plus per-season questions. The old form's fields stay, with country, emergency contact, medical needs, languages, photo consent and code of conduct added. The pastor's details are stored, not used to contact him. Rules and checklists are usable by people who have applied, not only by those accepted. | B, R1 |
| D-14 | The form asks for age. Someone under 18 can still send it and staff evaluate, speaking with the parents; guardian name and phone or email are then mandatory. | R1, N, R2 |
| D-15 | Statuses: submitted, in review, accepted, waitlisted, declined, withdrawn, each with an automatic, editable email. No hard quota. The Coordinator decides by default and can delegate that for a time or for good. | R1, R2 |
| D-16 | Medical and allergy details are visible to Coordinator, Director and the person's team leaders, during the season only. | R2 |
| D-17 | After acceptance: a travel form. The application has a free-text "I would like to serve with…". | R2 |
| D-18 | Contributions are tracked in the administration, with no online payment; Treasurer and Coordinator mark paid or scholarship. | R1, R2 |
| D-19 | Newsletter: an optional checkbox on the form and a public box. It carries notices of seasons and events only. Publishing one offers a notification that can be switched off. | N, R2 |
| D-20 | Data is kept. Top administrators may delete after 24 months, with a ZIP export first. | R1 |
| D-21 | Earlier participants exist in a workbook and are imported to prefill returning people. | R2 |
| D-22 | Chat is required by July 2027 and extends the owner's existing chat technology (the harder of two routes offered). The product never names that technology. | B, R1, R2 |
| D-23 | Chat is end-to-end encrypted, and "staff can see everything" excludes messages. A one-to-one chat with a minor is unencrypted and monitored; group chats with minors stay encrypted. | R1 |
| D-24 | One-to-one chat is allowed within a team, with one's leaders, and with coordinators, administrators and directors. | R2 |
| D-25 | Channels per season: one per team, one for leaders with coordination, and read-only announcements to everyone in the season with a checkbox to email them too. | R2 |
| D-26 | Losing every device and the recovery phrase loses the history. An administrator can restore access; the old messages stay lost. | R2 |
| D-27 | Attachments: compressed photographs and voice notes; no video. | R2 |
| D-28 | After a season its chats stay usable and turn read-only after 12 months; a message in the chat says so when the season ends. | R2 |
| D-29 | Supervised chats can be read by Director, Coordinator, administrator and the team leader; each access is logged. | R2 |
| D-30 | Public site: a short video hero with a photograph fallback; striking motion only in the hero; light theme only. | R2 |
| D-31 | Design: detailed, modern and professional in the way Apple's pages are; elegant, refined, minimal; one theme across the whole platform; considered two or three times. | R2 |
| D-32 | Finance: a season budget, allocations to teams, expenses from a catalogue of about ten types, cash handed to leaders in advance, four currencies, filters and exports with chosen columns and formats. Receipts by code or reading are always editable; expenses can also be typed by hand. | R1 |
| D-33 | Director and Coordinator set and allocate the budget; the Treasurer records cash. Base currency US dollars, each expense at the National Bank of Moldova's rate of its day. The leader submits, the Treasurer reviews, the Coordinator closes. The ten proposed categories stand. The export should be "something nice". | R2 |
| D-34 | Tasks are simple but well presented. | R1 |
| D-35 | A leader evaluation at the end of the camp: about 20 questions, named, with notes per day, sent by email and in the app, readable per person and per team. | R1 |
| D-36 | Installable and usable offline as far as possible. | R1 |
| D-37 | Pages are edited with pre-designed blocks, with draft, preview and history. A season can be set up for the next year without a developer. | B, R1 |
| D-38 | Songs have lyrics and audio, well presented, with optional video. | R2 |
| D-39 | Resources from 2022 onwards are imported into archived seasons. | R2 |
| D-40 | Emails go in each recipient's language, from `missions@` the organisation's domain, with replies to the Coordinator. | R2 |
| D-41 | Staging data is always invented. | R2 |
| D-42 | Also asked for in the brief: a contact page with faces and a form protected against spam and bots; a donate button on the main page with anonymous click statistics; testimonials; a gallery joined with the social accounts, where hovering a picture enlarges it and shows caption and likes; public resources with season tags; packing list and missionary support letter; an events calendar with restricted events; a rules and preparation page with checklists; staff notification settings and a daily digest; emails to administrators with health, monitoring and statistics; system panels; sharing by link; email campaigns to all accepted or to chosen teams, in the spirit of the organisation's welcome and final-logistics emails. | B |
| D-43 | Photographs of the children at the camps: consent exists and the organisation sets no restriction. | R1 |
| D-44 | The direction of the design is the third concept of design pass 1: a warm, very light canvas; the apply action as an orange pill with dark text; photographs in large rounded frames; very large words for the story scenes. He chose it over the two concepts the reviewer ranked above it. | Build session of 2026-11-25 |
| D-45 | The application keeps the fields of the organisation's present form, as APL-04 lists them, and is prefilled for someone who signs in with an email known from an earlier year (APL-20, D-21). It also asks, optionally, for a location the person would prefer. | Owner, in the build session of 2026-11-28 |
| D-46 | The public site has a form to propose a location for a mission, with or beside the contact form: a contact, the location, the site there, the aim and the reason. | Owner, in the build session of 2026-11-28 |

**On D-05.** Logto's documentation, read on 2026-11-25, lists hiding the mark among the features a self-hosted
Pro licence unlocks. The owner's instance hides it through the sign-in experience setting, and the platform
applies the same setting. If a Logto release stops honouring it without a licence, the choice returns to the
owner.

**Found on 2026-11-25, while building P0-05.** The provider refuses the setting on a self-hosted instance
without a licence: version 1.40.1 rejects it outside the vendor's cloud, and version 1.46.0 accepts it only
when an installed licence grants it and masks it on read otherwise (the provider's source at both tags). The
owner's existing instance answers `hideLogtoBranding: false` at its public settings address and carries no
custom CSS. So the premise above does not hold, and the choice returns to the owner *(I-23)*. The
provisioning script asks the provider to hide the mark only when a deployment sets that, shows it otherwise,
writes it last, and reports a refusal as such.

## A — assumed where the owner gave no answer, or added by review (he can veto any)

| Id | Assumption |
|---|---|
| A-01 | Licence Apache-2.0 with a NOTICE file, as on the owner's other projects. |
| A-02 | No client framework in the public site or the application. React only inside the chat client. |
| A-03 | Applications can list accompanying dependents. The 2025 participant list shows children travelling with parents. |
| A-04 | The camp logistics the organisation plans in a workbook (transport, water, train tickets) is not in scope; a board is a candidate for phase 4. |
| A-05 | Reduced-motion preferences are honoured. |
| A-06 | Every surface is light-themed in v1, like the public site. |
| A-07 | Work is committed to `main`. Once the owner has answered I-14 with yes, commits that passed their gates are pushed to the public repository without asking again. Every production deploy waits for his word. |
| A-08 | Contribution tiers for 2027 stay at 300 USD (America), 100 EUR (Spain) and a voluntary amount (Romania, Moldova), editable per season. |
| A-09 | The seed grants roles only to the two System Admins, the Director and the Coordinator. Everyone else is assigned in the panel. |
| A-10 | An expense without a document is allowed with a note and is flagged for review. |
| A-11 | Donate uses the existing PayPal hosted button plus an editable "other ways to give" block. |
| A-12 | The historical import covers the 2023–2025 lists; older sheets are left out. |
| A-13 | The earlier repository's coding rules (function and file length limits, pull requests only, a ban on reduced-motion handling, a proprietary web font) are not inherited. |
| A-14 | Resend carries email in development; the production provider is chosen at I-05. |
| A-15 | The season kind "mission" is implemented; "event" and "training" exist as kinds for later. |
| A-16 | The countdown targets 10:00 Chișinău time on the start date until the organisation gives the hour. |
| A-17 | Social sign-in is off in v1. |
| A-18 | The Regional Coordinator sees applicants of their region without any C3 data. |
| A-19 | The meaning of "experience level" (1–3) is the organisation's; the field is stored and shown, nothing is derived from it. |
| A-20 | A System Admin opens medical, guardian and other C3 data only through a step that records a reason and notifies the Director. D-16 does not name the System Admin; D-11 gives that role everything. |
| A-21 | The identity provider is an instance of its own from staging onward, at the `auth.` host the owner listed, rather than his existing instance: sign-in methods, languages and branding apply to a whole instance. In round 1 he had thought of using the existing one for a while. |
| A-22 | An assistant leader can create and assign tasks in the team and see its roster; no medical details, no money, not in the leaders' conversation. |
| A-23 | The site's own captions do not name a child; synced social posts keep their captions as published. He can drop the first half (D-43). |
| A-24 | A minor's application can be reviewed but not accepted, and chat does not open for the minor, until a guardian's consent is recorded: confirmed by the guardian through an emailed link, or recorded by staff after a call or on paper. This formalises the conversation with the parents of D-14. |
| A-25 | Sensitive data is not kept as long as the rest, which narrows D-20 for it: unsent drafts are deleted 90 days after registration closes; the application's sensitive data (medical, guardian, pastor, notes) of declined or withdrawn applicants 90 days after the season ends, and of participants when the season is archived; supervised conversations 24 months after the season ends. Everything else follows D-20 and D-28. |
| A-26 | Once the owner has approved the first staging deploy, later staging deploys of commits that passed their gates need no further word. Production always does. |
| A-27 | Social posts come through the official interfaces, not a scraper: from a server a scraper is blocked and breaks, and it puts the account at risk. If the official route fails its test, the gallery uses uploads and posts added by pasting their links, and the choice returns to him. |
| A-28 | At launch the public site has: home, about, mission, apply, resources, rules and preparation, get involved and donate, contact, legal. Testimonials, gallery, key dates and the newsletter box are built before launch only if time allows, otherwise first in phase 2; the full calendar and social sync are phase 2. |
| A-29 | "During the season only" in D-16 is read as: Coordinator and Director from the moment an application is sent until the season is archived; team leaders while the season is in preparation or in mission. |
| A-30 | If the launch date is at risk, cuts are proposed to the owner in a fixed order (08-phases.md, phase 1), and the security gates, the application flow, status emails, contact and donate are never cut. |

## P — design choices made while planning

| Id | Choice | Where |
|---|---|---|
| P-01 | Public site and application are separate services with separate database roles. | 02 §1 |
| P-02 | Roles and scopes live in the platform database, not in the identity provider. | 02 §4, 03 §4 |
| P-03 | Granting follows an explicit table; nobody grants to themselves; staff need a second factor. | 03 §4 |
| P-04 | The identity provider is configured by script, never by hand. | 02 §4 |
| P-05 | Forced row security with the actor's scopes set per transaction; named system contexts for jobs. | 03 §3 |
| P-06 | One form engine for applications, surveys, travel details and testimonials. | 01 §5, §9 |
| P-07 | Chat identities: an account identity key and a signed device list; devices outside the list are refused. | 06 §3.2 |
| P-08 | Chat history: a per-person vault, an escrow of each device's group state, and retained traffic, all under a recovery phrase. | 06 §3.3–3.4 |
| P-09 | Group changes travel in the clear to a gateway that enforces a policy; commits are provisional until acknowledged. | 06 §3.5 |
| P-10 | Supervised conversations are not end-to-end encrypted, and say so; group conversations need three members, two of them adults. Announcements live in the platform and are only displayed in chat. | 06 §3.7, 03 §2 |
| P-11 | Reports are checked against a tag signed with each message. A reset waits 24 hours, can be cancelled by the person, and re-entry is an addition made by a leader's own device. | 06 §3.8, §3.10 |
| P-12 | Receipt codes are decoded on the phone; the server never calls the tax authority. One receipt-reading provider processing in the EU; no routing by the user's region. | 07 §2–3 |
| P-13 | The code is organisation-neutral; the first organisation is an instance. Jobs queue in PostgreSQL; files sit on a volume behind an interface. | 01 §1, 02 §5, §7 |
| P-14 | Chat is a service of its own on a fourth host, `chat.`, so that a script injected into the portal cannot reach message keys. | 06 §3.1, 02 §11 |
| P-15 | Each kind of sensitive data has its own table, policy and key. | 03 §1–2 |
| P-16 | The season carries the training venue, hour and regional contacts as variables; two starter campaign templates come from the organisation's own emails. | 01 SEA-01, COM-11 |

Choices made during the build, each with its date and reason.

| Id | Date | Choice | Reason |
|---|---|---|---|
| P-17 | 2026-11-25 | Two TypeScript compilers are installed: `typescript-7` (an alias of `typescript@7`) runs every type check; `typescript` stays at 6. | typescript-eslint 8.74 and `@astrojs/check` 0.9.12 load the compiler's JavaScript API under the name `typescript`, which TypeScript 7 does not ship, and their peer ranges stop at 6. Keeping 6 under that name lets both tools run unpatched. To revisit when both accept 7. *(02 §2)* |
| P-18 | 2026-11-25 | CI workflows live in `.github/workflows/`, not in `infra/`. | GitHub reads workflows only from that directory. `infra/` keeps the container file and the environment template. |
| P-19 | 2026-11-25 | Internal packages are named `@platform/<name>` and export TypeScript source; nothing is compiled before it is imported. Relative imports carry `.ts`; only erasable syntax is used. | One source serves Vite (which compiles it when it builds a service) and Node's own type stripping (which runs the worker and the tools in development), with no build order between packages. |
| P-20 | 2026-11-25 | A workspace is created by the slice that first gives it content. P0-01 creates `apps/web`, `apps/app`, `apps/worker`, `packages/core` and `tests/e2e`. | An empty package would be a placeholder. The workspace globs of the root manifest pick up a new package without a change to shared files. |
| P-21 | 2026-11-25 | Every service with an HTTP listener answers `GET /healthz` with 200 and `{"status":"ok","service":"<name>"}`, uncached. It reports the process only. | The host probes health over HTTP *(02 §12)*; the probe needs one address that is the same on every service. |
| P-22 | 2026-11-25 | `docs/dependencies.md` holds one row per declared dependency, and `npm run check:deps` fails when the manifests and the table differ. | "Dependencies justified one by one" *(04 §2)* is then a gate, not a habit. |
| P-23 | 2026-11-25 | Each service's build bundles every package it imports; an image holds the Node runtime, the service's `package.json` and its `dist`, and no `node_modules`. `npm audit` on the lockfile gates library vulnerabilities; the image scan covers the operating-system layer and the runtime. | Installed for production, the public site's `node_modules` measured 162 MB in 176 packages, nearly all of it build tooling that never runs; the bundled build measured under 1 MB. The image scan then reports only what the image executes. A package that cannot be bundled is named as external and installed by an added stage. |
| P-24 | 2026-11-25 | The calendar-file generator is released from inside the calendar application's repository: the package lives in `packages/ics-generator`, and a release is a tag on the commit that `git subtree split --prefix=packages/ics-generator` produces. | npm installs a git dependency from the root of the tagged commit, and the root of that repository is the application with its own dependencies. The split commit has the package at its root, so the platform can pin it by git tag *(02 §2)* without a registry account and without the application's dependencies. |
| P-25 | 2026-11-25 | The platform pins the design system at its release candidates (`web-config` v0.5.0-rc.1, which brings `ui` v0.5.0-rc.1) until 0.5.0 is published. | The platform needs no change in the design system: an application overrides any token in its own `:root` block and sets `data-theme="light"`. Only the release is owed (I-18), and the candidate tags are public, so a fresh clone can install them. |
| P-26 | 2026-11-25 | The session helper's PostgreSQL store is tested on PGlite, a PostgreSQL engine that runs inside the test process. | The helper's tests then need no database server on a development machine or in its CI. The platform's own integration tests still use a PostgreSQL server *(02 §13)*. |
| P-27 | 2026-11-25 | P0-05 delivers the provisioning script and the stand-in provider in the browser tests. The session, the sign-in, callback and sign-out routes and the webhook receiver of `app` are built in P0-02c, with the guard. | They need the database and the session store, which P0-05 does not have (its Needs name P0-01 only), and the guard is the first code that reads a session. |
| P-28 | 2026-11-25 | The provisioning script is a workspace, `apps/idp-provision`, built and started like a service. | It is then linted, type-checked, tested and bundled by what already exists, and can run from one file anywhere. How a deployment runs it is decided in P0-07. |
| P-29 | 2026-11-25 | The blocklist of disposable email domains is a file in this repository (a snapshot of the public-domain `disposable-email-domains` list), uploaded by the provisioning script as the provider's custom blocklist. | The provider's own list is available on the vendor's cloud only (its API description, version 1.40.1). Custom lists are not gated. Whether the provider accepts a list of this size is tried on the staging instance. *(02 §4)* |
| P-30 | 2026-11-25 | Second factors at the provider: TOTP, passkey and backup codes, policy `NoPrompt`. | The provider cannot know who is staff, so it asks nobody to enrol; the platform asks staff *(03 §4)*. The mandatory policy also needs a licence on a self-hosted instance (source of version 1.46.0). |
| P-31 | 2026-11-25 | In the theme the design system's accent is ink. The organisation's orange is a token of its own, `--mp-brand`, that fills the one main action of a view, and no Tailwind utility is called `accent`. | The design system writes text in its accent (plain buttons, links, badges, set chips) and its own check asks 4.5:1 of the accent on the page; the orange measures 2.1:1 on the canvas. The chosen concept *(D-44)* spends the orange on the apply action only and writes links and selected states in ink. Where 05 says "the accent", it means the orange. |
| P-32 | 2026-11-25 | The theme takes Tailwind's own colours, type sizes, font families, radii, shadows, easings, animations, blurs and perspectives out. The spacing scale, the breakpoints, the container widths, the aspect ratios, the font weights, the line heights and the letter spacings stay. | 05 §2 lets only tokens appear in components. A utility for a colour, a size of type or a shadow outside the theme then produces nothing, instead of waiting for a reviewer to notice it. What stays holds no colour and no pixel value. |
| P-33 | 2026-11-25 | The font for devices without the system font is Inter with its optical-size axis, cut by a script of this repository to one file that holds the letters, figures and marks of English, Romanian and Spanish (58 KB). No italic face. | 05 §2 asks for one self-hosted open variable font, subset for the three languages. Measured in WebKit on 2026-11-25 against the system font: with the weight axis alone, display text sets 5 to 9% wider and the English headline of the chosen concept takes a third line at 375 px; with the optical sizes, display text is within 2% and the headline keeps two lines. The publisher's split files would cost a Romanian page 206 KB. |
| P-34 | 2026-11-25 | The lint rule of 05 §2 is `tools/lint-theme.ts`, a script over the sources of every workspace under `apps` and `packages`. It parses style sheets and reads everything else as text. Besides written-out colours and pixel values it asks every root element for `data-theme="light"`. A value that has to be written out carries a comment with its reason. | One rule covers style sheets, markup, class names and scripts alike, which a CSS linter does not. A value in a style sheet can be laid out in too many ways for a pattern to follow, so those are parsed. Without the attribute, the tokens the instance theme leaves to the design system take their dark values on a device that prefers dark. |
| P-35 | 2026-11-25 | The contrast check computes on the tokens a page ends up with: the installed design system's light theme with the instance's values over it. Its list holds every combination in which one side is a value the theme sets, translucent fills laid over the surface under them. | A pair is only as readable as the two colours that reach the screen; several of them come from the design system and change with its releases, so the check reads the installed files. |
| P-36 | 2026-11-25 | Where the design system has a token for a thing the plan fixes, the theme sets that token: its easings and its first and third durations take the motion values of 05 §3, its control height is 44 px whatever points at it, its radii are those of 05 §2. A token starting with `--mp-` is added only for what the design system lacks. | One system on every surface *(05 §7)*: the design system's own controls then move, round and size with the platform's values. |
| P-37 | 2026-11-26 | The three state colours are darker than the design system's (`#006b3e`, `#895001`, `#b60126`). A field's outline and the track of a switch that is off take a line of their own, `--mp-control-line` `#7c776f`, in place of the separator and the faint fill the design system gives them; when a visitor asks for more contrast the field's outline is the second ink. | WCAG 2.2 AA *(05 §11)*. The design system writes a state over a 14% wash of itself, where its own colours measure 3.9 to 4.5:1 on this theme's surfaces; and a field or an off switch drawn at 1.2 to 1.4:1 cannot be told from the surface, where 3:1 is asked of what identifies a control. Found by the review of the slice. |
| P-38 | 2026-11-26 | The public navigation is a list of the launch pages *(A-28)*, and an entry shows only when its page exists in the build. The apply and donate actions are the site's: one module holds the address of each, and the frame shows them on every page, the error pages included. The menu sheet lists the pages of the site and donate; the legal pages are in the footer. | The shell is built before the pages it links to. A link then never leads nowhere, and a slice that adds a page changes no file of the shell. 05 §9 asks for donate on every public page, and the page for an unknown address is given nothing by a page. |
| P-39 | 2026-11-26 | `/preview/shell` and `/preview/not-found` show the frame with every entry of the navigation and both actions. They fill it only when the setting `WEB_PREVIEW` is `on`; otherwise each page answers itself exactly as an address without a page is answered. | The browser tests and the design review need the whole frame before its pages exist. The same build is tested and deployed; the pages hold invented text. The pages decide, not the middleware: an answer the middleware wrote in their place took the address of the error page and differed from the answer to an unknown address. |
| P-40 | 2026-11-26 | The public site answers `GET` and `HEAD` only; any other method gets 405. A slice that adds a form adds its route to the exceptions. | PUB-13: a visitor can only read, and send the three forms. |
| P-41 | 2026-11-26 | A deployment is indexed by search engines only when `WEB_ROBOTS` is `index`; absent, pages say `noindex, nofollow` and the robots file disallows everything. An error page always says so. | Staging holds invented content and must not be found. A forgotten setting then hides a site instead of exposing one. |
| P-42 | 2026-11-26 | The language cookie is set by the server when it answers a link with `?lang=`, and is `HttpOnly`. The statistics script is loaded with the option that honours a browser's "do not track". | The switch then needs no script, and no script can read the cookie. Statistics are aggregates *(04 §4)*; a visitor who asked not to be counted is not. |
| P-43 | 2026-11-26 | A page declares the address of its route (the route's pattern with its parameters filled in), not the address of the request. The framework's `trailingSlash` setting stays at its default, which answers `/about` and `/about/` alike, and the public site adds no redirect of its own from the path of a request. | The router answers a page with a trailing slash, a doubled slash or an escaped letter too, and each form declared itself canonical. Redirecting them was tried first: with `trailingSlash: 'never'` the file handler of the Node adapter (11.1.14) could be steered, by a path sent as written, to a redirect that names another host. A browser rewrites such a path before sending it, so no link was found that triggers it; the setting was removed all the same. The adapter writes other redirects from a path on its own account; refusing a path that is not in normal form before the adapter sees it is carried to P0-10. The requests and answers observed are in the private notes of the build until the adapter's authors have been told. |
| P-44 | 2026-11-28 | PostgreSQL 19, the newest release: on the development machine from Homebrew, in CI and on the server the same major *(P0-03b, P0-07)*. Locally the project has a cluster of its own, outside the synced documents folder, on the loopback address and port 5440, started and stopped by the repository's scripts. | The plan names no version. Roles belong to a whole cluster and the tests create and drop databases, so the project does not share the cluster Homebrew creates. A database inside a synced folder would be copied while it is written. |
| P-45 | 2026-11-28 | Migrations are SQL files written by hand, `packages/db/migrations/NNNN_<name>.sql`, applied in the order of their numbers by the platform's own runner, each in one transaction with its row in a ledger, and never changed once applied. The runner refuses a ledger and a directory that disagree. Drizzle describes the tables for queries. | Roles, row security, triggers and functions are SQL that a schema generator does not write *(02 §1, 03 §3)*, and the plan asks for a programmatic migrator with no build toolchain in the image *(02 §12)*. |
| P-46 | 2026-11-28 | The driver is `pg`. | The session helper's PostgreSQL store is written for it *(02 §14)*; one driver in each bundle. |
| P-47 | 2026-11-28 | A bootstrap step with the cluster's superuser creates what belongs to a whole cluster: the roles, `migrator` first, and the database. `migrator` may log in and owns the schema, and may create no role; everything inside the database is a migration run as `migrator`. On the development machine and in CI the bootstrap is a script of this repository; on the server it is P0-07's. A role is given its password in the form the server stores it. | 03 §3 has `migrator` own the schema, and something has to create `migrator`. The statement that sets a password then holds the stored form, not the password, whatever the server logs of it. The steps act only on a server of the machine they run on. |
| P-48 | 2026-11-28 | A test that needs a database is an integration test (`*.integration.test.ts`), runs against the local server in databases of its own, and is part of `npm run check`. | 02 §13 puts the integration tests in the local gates; they exercise roles and row security, which need a real server. |
| P-49 | 2026-11-28 | The donate action is the form the organisation's present site carries: a post of `cmd=_s-xclick` and the hosted button's id to `https://www.paypal.com/cgi-bin/webscr`, in the same window, from the platform's own button; the provider's image button and its one-pixel image are left out. In the frame donate is that action itself, not a link to a page. The button id is the setting `DONATE_PAYPAL_BUTTON_ID`; without it the site shows no donate action. | PUB-09 has the donate action post to the hosted button the organisation already has *(02 §10)*, and that button is of the kind this form addresses (read from the present site on 2026-11-26). The platform sends the provider nothing about the visitor *(04 §5)*, and a page requests nothing from the provider before the action is used. |
| P-50 | 2026-11-28 | The roles `web_ro`, `app_rw`, `worker_rw` and `backup_ro` are created by the bootstrap, with their passwords; their rights inside the database are given by migrations. `migrator` creates no role, and the first migration stops with a plain message when a role is missing. | `backup_ro` bypasses row security, which only a superuser can give, and a password belongs to a deployment, not to a file of this repository. The role that owns the schema then needs no right over roles. |
| P-51 | 2026-11-28 | The context of a transaction is a set of settings local to it, named `platform.*` and written with `set_config(name, value, true)`; policies read them through the functions `ctx_person()`, `ctx_system()`, `ctx_permissions()`, `ctx_has()`, `ctx_regions()`, `ctx_seasons()`, `ctx_teams()` and `ctx_reason()`. An empty context matches no row; a value that cannot be read is an error. | 03 §3 has the application set the actor's context at the start of each transaction and has a forgotten filter return nothing. A setting local to the transaction ends with it, so a connection given back to a pool carries nothing over. |
| P-52 | 2026-11-28 | A scope is a type and a column of that type: `role_assignment` has `scope_type` and a foreign key for each kind of scope, with a check that exactly the one of its type is set. `season_id` exists from the start; the columns for a region and a team arrive with their tables. | 03 §2 first wrote one `scope id` for three kinds of id, which no foreign key can hold; 03 §3 asks that foreign keys and checks carry the invariants. |
| P-53 | 2026-11-28 | Every table has a class declared in `packages/db/src/classes.ts`, and a test reads the database against the list: a table without a class fails it, and so does a C2 or C3 table without row security enabled and forced. | 03 §3 asks for forced row security on every table holding C2 or C3 data. The rule is then checked for every table a later slice adds, not remembered. |
| P-54 | 2026-11-28 | `person` and `season` start with the columns whose values the plan settles. T-shirt size and fit, the experience level and the region of a person arrive with the slices that fill them; the costs, the contacts and the hero picture of a season are tables of P1-01. `stat_counter` arrives with the counter that fills it *(P1-10)*. | A column whose values are not decided yet *(I-11)* or whose table does not exist would be a guess to migrate later. A counter is updated, so it is not one of "the two record tables" of 03 §3. |
| P-55 | 2026-11-28 | The seed puts its rows in through the superuser's address, with no context. | The superuser is the only role that writes past forced row security without a policy; a policy or a right made for the seed would exist in production too. |
| P-56 | 2026-11-28 | A database says which environment it is: the bootstrap writes the database setting `platform.environment` (`development`, or `ci` in CI; a server's bootstrap writes `staging`; production writes nothing), and the seed reads the value stored for the whole database and refuses any other or none. | A forgotten step must not hide real people behind a demo. A value a session sees can come from a connection option or from a setting given to one role. |
| P-57 | 2026-11-28 | The seed refuses a database that holds a row of a seeded table it did not write, or a record of something a person outside the seed did, before it writes anything. | A production database marked by mistake still holds real people; one whose people were erased still holds its records. |
| P-58 | 2026-11-28 | `npm run db:seed` acts only on this machine, as the bootstrap and the reset do; the function under it checks only the mark and the foreign rows, so that a server's provisioning can call it with its own address. | P-47; staging is seeded by P0-07. |
| P-59 | 2026-11-28 | Run again, the seed changes nothing: fixed ids, `on conflict do nothing`, one transaction; two runs at once take turns under an advisory lock. A changed seed reaches a database through a reset. | A developer runs `db:setup` more than once; CI and a developer run the same step. |
| P-60 | 2026-11-28 | Until page content exists, the "content" of the seed is the season's text. Each later slice that adds a table adds its invented rows. | 08 asks for seeded content; no table for it exists before P1-04. |
| P-61 | 2026-11-28 | The organisation's name is not in the database: it is the setting `ORG_NAME` of the services. | P-13: the organisation is the deployment. |
| P-62 | 2026-11-28 | The seed is data plus one writer in `packages/db/src/seed/`: rows as constants typed by the Drizzle schema, written through its query builder in the order the foreign keys need. | A row that does not fit its table fails the type check before it reaches a database. |
| P-63 | 2026-11-28 | Eight invented people, all with the family name `Example`; the two accounts of the stand-in identity provider are linked to two of them. | Seeds are invented and must not be taken for anyone real; the browser tests sign in as those two accounts. |
| P-64 | 2026-11-28 | Four role assignments, as A-09 says: two System Admins and the Director in the organisation's scope, the Coordinator in the seeded season's. The seed follows the role keys of P0-02b. | A-09; both scope types have a row. |
| P-65 | 2026-11-28 | CI seeds as a developer does: the job sets `PLATFORM_DB_ENVIRONMENT=ci` and runs `npm run db:seed` after the migrations. | Gate 2: CI runs what a developer runs. |
| P-66 | 2026-11-28 | `npm run db:setup` ends with the seed; `npm run db:reset` leaves the database marked and without rows. | 02 §2: a fresh clone with the seed runs as a demo. |
| P-67 | 2026-11-28 | An address of a database is read as the driver reads it, with the driver's own reader: where it leads, which database it names, which password it carries. An address that names no host is not local. A step checks the address it connects to. | The check of P-47 read the first `host` parameter and the driver connects to the last: an address could pass the check and lead elsewhere. Found by the review of P0-03b. |
| P-68 | 2026-11-28 | Two bootstraps on one cluster take turns under an advisory lock, from the first statement to the last. A reset asks for everything its bootstrap refuses before it drops the database. | Both change the cluster's roles, and the server refuses the second writer of a row; the integration tests run their files side by side. |
| P-69 | 2026-11-28 | A database of the platform is created with its locale named: UTF-8 and the built-in locale `C.UTF-8`, for the platform's database and for every database of a test. A list sorted as a language sorts it names that collation where it is sorted. | The CI service's cluster has its image's locale and the local cluster the built-in one: a database that took its cluster's locale sorted differently in the two. |

## I — inputs owed by the owner

| Id | Input | Needed by |
|---|---|---|
| I-01 | The logo as a vector file. | 2026-12-10 |
| I-02 | Confirmation of the orange and the hand mark; two or three sites he likes. | 2026-12-10 |
| I-03 | Full-resolution originals of the chosen photographs. | 2027-01-10 |
| I-04 | Five to ten photographs of real receipts from different shops. | 2027-03-15 |
| I-05 | The production email provider and who owns the account. | 2027-01-17 |
| I-06 | Who controls the organisation's DNS, and which mailboxes on its domain are in use. | 2027-01-17 |
| I-07 | Whether the Instagram account is a professional one, who administers the Facebook page, and access to create the app. | 2027-02-15 |
| I-08 | Roles for the remaining staff. | 2027-01-10 |
| I-09 | The data controller's legal identity, a privacy contact, and review of the privacy notice, terms, guardian consent text and code of conduct. | 2027-01-17 |
| I-10 | The 2027 locations; whether other kinds of season are expected. | 2027-03-01 |
| I-11 | What experience levels 1–3 mean. | 2027-03-01 |
| I-12 | Purchase of the server and DNS records for the staging hosts. | 2026-12-05 |
| I-13 | The text for "other ways to give". | 2027-01-17 |
| I-14 | Standing permission to create the public repository and to push commits that passed their gates. | First session |
| I-15 | The resource samples he meant to attach in the earlier conversation. | 2027-01-10 |
| I-16 | The photo-album link of each team. | 2027-03-01 |
| I-17 | Approval to install PostgreSQL on the development machine. | First session |
| I-18 | Approval to release the three upstream packages (session helper, calendar-file generator, design system) once their changes pass their own checks. | 2026-12-10 |
| I-19 | A staging email provider account and its DNS records. | 2026-12-13 |
| I-20 | His own check of the apply path on an iPhone, on staging. | 2027-01-24 |
| I-21 | Standing permission, in the chat repository, to push commits that passed their gates and to release its packages under neutral names. | First session |
| I-22 | Whether the build's local tool settings may be committed to this public repository. Until he answers they stay out of it, excluded in the local git metadata. | 2026-12-10 |
| I-23 | The provider's mark on the sign-in pages: buy the vendor's self-hosted licence that allows hiding it, or keep the mark. | 2027-01-17 |
| I-24 | Keys for the bot check (a Turnstile site key and secret from a Cloudflare account) for production. Staging can run on the vendor's published test keys. | 2027-01-17 |
