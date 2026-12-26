# Product

## 1. Purpose

A web platform for a Christian missions organisation that runs seasonal mission trips. It has three faces:

1. a public site that invites people to take part and shows what the organisation does;
2. an application process that is safe against abuse and pleasant on a phone;
3. a private portal where accepted participants and staff prepare, coordinate, talk and account for money.

It replaces a WordPress site whose pages were cloned by hand every year and went stale. The organising idea is
the **Season**: dates, costs, form, teams, content and conversations all hang off one season record, so a new year
is a cloned season with new dates, not a new set of pages.

The code is organisation-neutral. Name, logo, colours, texts, photos, people and domains are instance
configuration or database content, never source code. A fresh clone must run as a working demo with invented
data.

Priorities, in order: mobile first (iPhone Safari is the primary target), security and privacy, content that
cannot go stale, a refined and consistent visual language, modular code.

## 2. Actors

| Actor | Who |
|---|---|
| Visitor | Anyone not signed in. Reads public pages; submits the contact form, the newsletter box and, after verifying an email, an application. |
| Applicant | Has verified an email and started or sent an application. Sees that application, the rules and the checklists. |
| Missionary | Accepted for a season. Uses the portal for that season. |
| Alumni | Took part in a past season. Keeps read access to it and can submit testimonials. |
| Team Leader | Leads one team in one season: members, tasks, the team's money. |
| Editor | Maintains public content. Sees no personal data beyond what an author attached to a testimonial. |
| Regional Coordinator | Looks after participants from one region. |
| Treasurer | Reviews money across teams. Does not manage people. |
| Coordinator | Runs a season: applications, teams, content, messages, funds. |
| Director | Everything organisational. |
| System Admin | Everything, plus the technical panels. Access to personal data is logged like anyone else's. |

A requirement names the roles that normally act. The System Admin can always act too, and so can the Director
in everything organisational. Roles, scopes, who can grant what, and the permission matrix are in
[03-data-and-permissions.md](03-data-and-permissions.md).

## 3. Seasons — SEA

- **SEA-01** A season has a slug, a translatable name, a kind (mission, event, training; v1 implements mission), a
  time zone, a featured flag, and these dates: registration opens, registration closes, training day, start, end,
  evaluation day. It also carries the training venue, its address and the hour; a contact person per region;
  the cost per region (amount, currency, note); and its hero media.
- **SEA-02** States: draft → announced → registration open → preparation → in mission → thanks → archived. A change
  is made by an authorised person, or automatically when its date arrives (auto-advance can be switched off per
  season). Every change is audited.
- **SEA-03** Several seasons can exist and overlap. One season is featured on the home page; the others are listed.
- **SEA-04** A date, weekday, venue, contact or cost is typed once, in the season, and referenced through
  variables in pages and emails. No page or template contains a literal year, date, place or price.
- **SEA-05** Readiness check before a change that exposes content: the screen lists what is missing (dates, a
  published form, untranslated blocks, untagged resources, a template that resolves to nothing).
- **SEA-06** Clone: a new draft season from an existing one, copying what belongs to the season: the form
  definition, checklists, page blocks, costs, its email-template overrides, its set list, its teams as empty
  shells on the same locations, and which expense categories it hides. Never people, applications, money or
  messages. Locations, expense categories and default email templates belong to the organisation and are shared,
  not copied.
- **SEA-07** Archive: an archived season leaves the public site except content explicitly kept public (resources,
  testimonials, gallery). Its private area stays readable to staff and to the people who took part in it.
- **SEA-08** Announcement and thank-you are states, not hand-made pages. "Announced" shows the dates; "thanks"
  shows the thank-you content until staff move on or the next season is announced.
- **SEA-09** A countdown on the home page runs to the season's start instant. The remaining time is the same
  everywhere; the date shown uses the visitor's time zone.
- **SEA-10** Draft seasons can be prepared ahead (dates, places, preparation days) without being visible.

## 4. Public site — PUB

- **PUB-01** The home page is built to convert on a phone: the apply action is visible without scrolling and
  repeated at the end. The season's state decides the hero text, the main action and which sections show.
- **PUB-02** Pages: Home, About (vision, what we do, people), Mission (the featured season: dates, costs by
  region, how to take part, questions), Resources, Rules & preparation, Calendar, Testimonials, Gallery, Get
  involved & donate, Contact, Privacy, Terms.
- **PUB-03** Authorised staff edit pages through a block editor: a fixed library of designed blocks (hero,
  countdown, facts strip, story scenes, numbers, steps, testimonials, gallery, resources teaser, events teaser,
  donate band, questions, call to action, rich text, people grid). A block cannot break the layout. Each has
  translatable fields. Draft, preview, publish, schedule, history with restore.
- **PUB-04** Resources: public lessons, songs, planning documents and games, filtered by season tag. A new
  season's material appears because it is tagged, never because a page was copied.
- **PUB-05** Rules & preparation: permitted and not permitted conduct, dress, preparation, what to bring, shown as
  visual do/don't cards. The public page is for reading. In the application, the same lists are interactive for
  anyone who has applied or been accepted (state kept per person and season).
- **PUB-06** Calendar: public events (regional meetings, trainings, deadlines) in month and list views, with
  `.ics` download and a feed calendars can subscribe to.
- **PUB-07** Testimonials: published testimonials with optional photo and season. The village somebody was in is not
  shown (P-299).
- **PUB-08** Gallery: the organisation's uploads together with posts synced from its own Instagram account and
  Facebook page, rendered in the site's own markup from local copies of the images. No third-party embeds or
  trackers. A filter separates the organisation's own pictures, Instagram and Facebook. On pointer devices a
  picture grows slightly on hover and reveals its caption and its like and comment counts (when the source
  provides them); opening it shows it large.
- **PUB-09** Donate: a donate action on the home page, in the navigation of every public page, and a donate
  section. It posts to the organisation's PayPal hosted button from a button in the platform's own style. "Other
  ways to give" is an editable block. Clicks are counted by day, country and referrer, never by person.
- **PUB-10** Contact: people cards (photo, name, public role, region) and a form routed to the chosen person or
  role. No email address or phone number appears in the markup. The form is protected by an invisible bot
  challenge, a honeypot and a minimum fill time, limits per network address, and server-side validation.
- **PUB-11** Newsletter box in the footer, protected like the contact form; a subscription counts only after
  the address is confirmed by link, and confirmation emails to one address are capped.
- **PUB-12** Languages: English (base), Romanian, Spanish. No locale segment in any path. Resolution order: the
  `?lang=` parameter, then the language cookie, then the browser's list (the first of Romanian or Spanish found
  anywhere in it, otherwise English). The switcher sets the cookie. Every page declares `hreflang` alternates
  built with `?lang=`.
- **PUB-13** A visitor can do nothing except read public pages and send the contact, location-proposal,
  newsletter and (after email verification) application forms.
- **PUB-14** Social preview images, a sitemap and structured data for the organisation and its events. A link sent
  in a chat or on a network shows a picture, a title and one line in the language of the page. A Share button on
  the home page opens the season's pictures, drawn by the platform, in four styles, three formats (story, post,
  square) and three languages (P-295).
- **PUB-15** Old WordPress addresses that still receive visits redirect to their new equivalents.
- **PUB-16** Get ready holds the packing list, with the rules, and the missionary support letter, to which Donate
  leads: a template per season and language that a participant downloads to ask for sponsorship. Both are also in
  the portal.
- **PUB-17** Propose a location: a form, reached from the contact page, with which anyone can suggest a place
  for a mission: who proposes it and how to reach them, the place (country, region, town or village), the site
  there (a school, a church, a yard), what a mission would aim at there, and why. It is protected like the
  contact form (PUB-10) and arrives in the inbox as a message of its own kind (COM-07), from which staff can
  open a location in the catalogue. *(D-46)*

## 5. Applications — APL

- **APL-01** Applying starts from the season's main action and opens the form, on one page, with no account and
  no sign-in. On sending, a six-digit code goes to the email that was typed; with the code the person and the
  application are made and sent in one go, and the Applicant role for the season is granted. An applicant comes
  back with a new code, or with an account they open when they want one; the portal needs one after acceptance.
  *(P-291)*
- **APL-02** No screen reveals whether an email address has applied before. That is visible only after the code
  or a sign-in.
- **APL-03** Nothing is kept on the server before the email is proven. What is typed is kept in the browser of
  the device, without the health answers, the children and what is said of other people. *(P-291)*
- **APL-04** Core fields, fixed and typed: given name, family name, verified email (locked), phone, date of
  birth, country of residence, city, postal address (optional), church, pastor's name and contact, service in
  church or community, experience with children, earlier mission trips, preferred ways to help during the trip
  (multiple choice), ways to help before it (multiple choice), languages spoken, T-shirt size and fit, emergency
  contact (name, relationship, phone), medical needs, allergies and diet, "I would like to serve with…" (free
  text), a preferred location (optional: one of the season's locations once the season lists them, a short
  text until then; a wish for the assignment, which binds nobody; D-45), accompanying dependents (APL-09),
  guardian (APL-08), consents (APL-10). The T-shirt, the emergency contact and the health answers move out of the
  form and are asked after acceptance *(P-297; docs/slices/P1-22.md, parcels 6E and 4G)*.
- **APL-05** Per-season extra questions come from the season's form definition: short text, long text, single
  choice, multiple choice, number, date, yes/no, rating, file. A published definition is immutable; editing it
  creates a new version, and every response records the version it answered.
- **APL-06** Every input has the right type, input mode, autocomplete token and label, so browsers fill it
  correctly. Phone has a country selector and is stored in E.164. Church is free text with suggestions from the
  known-churches list after two characters; there is no closed list to pick from.
- **APL-07** Country of residence is stored as an ISO code. Its default comes from the phone prefix or a coarse
  IP lookup (country only; the address is not stored) and the applicant can change it. Region derives from
  country and drives filters, the regional coordinator's scope and the expected contribution.
- **APL-08** Age is computed at the season's start date. Someone under 18 can still submit; guardian name,
  relationship and phone or email are then required, and the application carries a "minor" flag for review.
  A guardian's consent is then recorded: the guardian confirms through a link sent to their email, or staff
  record a consent given by phone or on paper. A minor's application can be reviewed without it but not
  accepted. *(A-24)*
- **APL-09** Accompanying dependents (children travelling with a participant): name, age, T-shirt size. They
  count in headcounts and orders and have no account. *(A-03)*
- **APL-10** Consents: privacy notice and code of conduct (both required), photo and media consent (yes or no),
  newsletter (optional, not pre-ticked). Each is stored with its time and the version of the text shown. The
  photo consent names the website, social networks and the organisation's communications *(P-297)*.
- **APL-11** One application per person and season, enforced by the database. Sending is idempotent: a retry or a
  double tap never creates a second one.
- **APL-12** Abuse controls: a verified email before anything is stored; a bot check when a code is asked for; a
  honeypot and a minimum fill time; limits on codes per mailbox, per network address and in all; server-side validation and length limits on
  every field; no HTML accepted.
- **APL-13** Statuses: draft, submitted, in review, accepted, waitlisted, declined, withdrawn. No hard quota. Each
  change records who made it and when, and sends the status email from an editable, translated template; the
  sender can suppress the email for a single change.
- **APL-14** The applicant sees what was sent and its status, can edit until review starts, and can withdraw.
- **APL-15** Staff table: filters (season, status, region, country, church, age band, team, flags, text),
  sortable columns, column chooser, saved views, inline edit with audit, bulk actions (status, team, email). The
  whole view state lives in the URL, so a link reproduces the view for anyone holding the same permission.
- **APL-16** Detail view: every answer, the history, internal notes, contribution, team, documents.
- **APL-17** Export of the current view or a selection to XLSX and CSV (both open in Excel and Numbers) with
  chosen columns. Cells are neutralised against formula injection. Each export is logged and requires recent
  re-authentication.
- **APL-18** After acceptance: a travel and logistics form (arrival, departure, how the person reaches the meeting
  point, special situations).
- **APL-19** Contribution per participant: expected amount and currency from the season's cost for the person's
  region; state pending, paid, scholarship or waived, set by Treasurer or Coordinator. No online payment.
- **APL-20** Returning people: profile and last application prefill the form. Staff see a person's seasons.
- **APL-21** A System Admin can import historical participant lists from a spreadsheet. The import creates person
  records without accounts; a later sign-in with the same verified email links to them.
- **APL-22** The known-churches list is maintained by staff, who merge spelling variants into one entry.
  Suggestions come only from that list.

## 6. Teams — TEA

- **TEA-01** A location catalogue is reused across seasons. A team is a location in a season with a name, the
  expected number of children, its age groups and its leaders.
- **TEA-02** Each member has a function: leader, assistant leader, teacher, helper or other. Staff can set an
  experience level (1–3) on a person. *(A-22: what an assistant leader may do; I-11: meaning of the levels)*
- **TEA-03** Assignment board for Coordinator and Director: accepted people are placed into teams. The board shows
  per team the counts by function, ages, languages, experience levels and "serve with" wishes. Assignments stay
  private until published; publishing notifies the people concerned.
- **TEA-04** Views per season: assigned and unassigned people, the roster of each team, the list of each region.
- **TEA-05** Team page for members: roster with functions, leaders' contact, the team's external photo-album link
  for that season, tasks, team chat, team documents.
- **TEA-06** A member whose function is leader receives the Team Leader role for that team and season
  automatically, and loses it when the function changes; likewise assistant leader and the Assistant Leader
  role. A Team Leader role becomes active once the person has a second factor on their account.
- **TEA-07** T-shirt order summary by size and fit per season, exportable.

## 7. Portal — POR

- **POR-01** Season dashboard: countdown, status, next steps, announcements, upcoming events.
- **POR-02** Resources by access level: public, missionaries, leaders. Lessons and verses (documents per
  language), songs, planning, games.
- **POR-03** Songs: title, lyrics per language, optional chords, an audio file, an optional video link. Each
  season has an ordered set list. The song page reads well on a phone, plays audio, and keeps lyrics and audio
  available offline.
- **POR-04** Checklists (preparation, packing) with per-person state, for applicants as well as accepted
  participants. Reading the rules is acknowledged once per rules version and recorded.
- **POR-05** Calendar: the events a person may see (public, season, region, team, role), plus a personal feed
  with a secret link the person can revoke.
- **POR-06** Profile, language, notification settings, devices and sessions, a request to export or delete one's
  data.
- **POR-07** Seasons a person took part in stay readable after archiving: resources, team page, stored chat
  history.
- **POR-08** Missionaries and alumni can submit a testimonial (text, optional photo, season, place). Staff
  approve, edit or decline before publication, and can add testimonials themselves.
- **POR-09** The portal installs to the home screen and works offline (section 14).

## 8. Communications — COM

- **COM-01** Transactional emails: sign-in code (sent by the identity provider), application received, status
  changed, assignment published, task assigned, contact reply, survey invitation, account notices.
- **COM-02** Campaigns by authorised staff. Audience: any combination of season, status, teams, regions, roles or
  hand-picked people ("all accepted", "the Visoca team", "these two teams"). Content per language with a fallback
  the author picks. Variables: name, season dates and weekdays, the cost for the recipient's region, links.
  Preview per language, test send, schedule. Files are linked, not attached.
- **COM-03** Email templates share the platform's visual language, render in the common mail clients in light and
  dark, and stay below Gmail's clipping size.
- **COM-04** Newsletter: subscribers come from the application checkbox and the public box. Publishing a season
  announcement or a public event offers "notify subscribers", ticked by default and clearable. Every message has
  one-click unsubscribe.
- **COM-05** Announcements: a read-only channel to everyone in a season, written by Coordinator or Director and
  shown on the dashboard and inside the chat interface. Each announcement can also go out by email (a checkbox).
- **COM-06** Staff notification settings: an immediate email for contact messages addressed to them; a daily
  digest of new applications per season; each type can be switched off.
- **COM-07** Contact inbox: messages with status (new, open, closed), an assignee, replies sent from the panel and
  kept as a thread, spam marking.
- **COM-08** Delivery runs through a queue with priorities (sign-in and transactional before digests, campaigns
  and newsletters), throttling, retries, and bounce and complaint handling that feeds a suppression list.
- **COM-09** In-app notifications and web push for a new chat message, a task assigned or due, an announcement,
  a status change, an event reminder. Each type can be muted.
- **COM-10** An optional weekly statistics email for Director and Coordinator: applications by status and
  region, visits, donate clicks. Aggregates only.
- **COM-11** Two starter campaign templates in the three languages, written from the organisation's own welcome
  and final-logistics emails and built on season variables: dates, costs by region, the training venue and hour,
  the regional contacts, links to lessons, songs and planning.

## 9. Surveys — SUR

- **SUR-01** The form engine also serves surveys. The leader evaluation, given to team leaders as the camp
  ends, has about 20 questions (ratings, choices, text) plus optional notes per mission day, which a leader can
  fill in day by day. Answers are named, not anonymous.
- **SUR-02** A survey is sent by email and shown in the portal to its audience (for example the team leaders of
  one season), with reminders.
- **SUR-03** Results per respondent, per team and per question, with rating summaries and export.

## 10. Tasks — TSK

- **TSK-01** Per team: title, description, assignees, due date, state (to do, doing, done), checklist items, an
  optional attachment.
- **TSK-02** Team leaders create and assign within their team; coordinators in any team; assignees update state.
  "My tasks" gathers a person's tasks across teams.
- **TSK-03** Presentation: one list at every width, in three groups, Late, This week and Later, with what is done
  folded under its number. A late task says by how many days, and one that is begun says so in a word. A task
  given to several teams is one line for whoever gave it, which says how many of them have done it; each team keeps
  its own state and its own people. A new task is one sheet: what, for whom, by when. Updates made offline sync later.

## 11. Money and chat

Requirements `FIN-nn` are in [07-finance.md](07-finance.md); `CHT-nn` in [06-chat.md](06-chat.md).

## 12. Administration — ADM

- **ADM-01** Roles screen: grant a role to a person in a scope, with an optional end date. Holders can delegate
  what they hold, for a period or permanently. Full history.
- **ADM-02** A System Admin can edit which permissions a role has and add roles. A System Admin cannot remove
  their own System Admin assignment; the last System Admin cannot be removed; the System Admin role's own
  permission set is fixed.
- **ADM-03** People directory: person records, merging duplicates, linking imported records, suspending accounts.
- **ADM-04** Data lifecycle: records are kept. A Director or System Admin can delete the personal data of one
  season once 24 months have passed since it ended. The action first produces a ZIP export (data and files), then
  deletes; both steps are audited and no other season is touched. Sensitive data follows the shorter periods of
  [04-security-privacy.md](04-security-privacy.md) §4.7. Individual export and erasure on request.
- **ADM-05** Audit explorer: who did what and when. A separate log records reads and exports of personal data.
- **ADM-06** Statistics: applications by status, region, country, age band and time; season comparison; donate
  clicks; visits. Aggregated, never per person.
- **ADM-07** Sharing: every staff view is a URL that reproduces it for people with the permission. There are no
  public links to private data.

## 13. System administration — SYS

- **SYS-01** Panels for System Admins: storage by user and by kind, email volume and bounces, active accounts by
  country, queue and job health, errors, backups, versions. Aggregated; no message or form content.
- **SYS-02** A health email (daily or weekly) to System Admins: uptime, failed jobs, bounces, storage, backups,
  certificate expiry, sign-in anomalies.
- **SYS-03** A System Admin's access to personal data is logged like anyone else's.

## 14. Offline and install — OFF

- **OFF-01** The portal installs to the home screen (manifest, icons, splash) and starts without a connection.
- **OFF-02** Offline reading: resources marked "available offline" (documents, lyrics, audio), rules, checklists,
  calendar, team roster, cached chat history.
- **OFF-03** Offline writing with later sync: checklist ticks, task updates, expenses with receipt photos, chat
  messages.
- **OFF-04** Web push. On iPhone it needs the portal installed to the home screen; the interface says so.

## 15. Languages — I18N

- **I18N-01** English is the base for keys and content; Romanian and Spanish are complete. A missing translation
  shows the English text and a marker in the admin.
- **I18N-02** An email goes out in the recipient's language, with the author's chosen fallback.
- **I18N-03** Dates, numbers and money follow the locale. Time zones are always explicit.

## 16. Not in v1

Online payments. Several organisations in one deployment. Native apps. Hosting video files (links only). Reading
social accounts the organisation does not own. Machine translation. A task board beyond three states. A camp
logistics board (transport plan, water calculator) — a candidate for phase 4, found in the organisation's
planning workbook *(A-04)*.
