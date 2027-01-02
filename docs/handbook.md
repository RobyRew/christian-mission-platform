# Handbook

For whoever runs, looks after or develops this platform when nobody who built it is around.

| You are                                       | Read                                  |
| --------------------------------------------- | ------------------------------------- |
| A coordinator: you use the panel, not servers | 1, 2, the coordinator's lines of 5, 6 |
| The caretaker: you look after the server      | 1 to 6, 9, then deployment.md         |
| A developer: you change the code              | 1, 2, 4, 7, 8, then development.md    |
| Anyone, in trouble                            | 6                                     |

- **Planned** marks what is decided and not there yet. The rest describes the repository in December 2026;
  the newest state is in [PROGRESS.md](../PROGRESS.md).
- Facts of one deployment (server, addresses, accounts, key holders) are **written on the deployment's
  private sheet**, never here. Its empty form is the [appendix](#appendix-the-private-sheet).
- Times of work are estimates. Correct them after your first round.

## Contents

1. [The whole thing in one page](#1-the-whole-thing-in-one-page)
2. [Who does what](#2-who-does-what)
3. [The road to production and after](#3-the-road-to-production-and-after)
4. [How a change reaches people](#4-how-a-change-reaches-people)
5. [The care calendar](#5-the-care-calendar)
6. [When something is wrong](#6-when-something-is-wrong)
7. [Keeping it young](#7-keeping-it-young)
8. [The first day of a new developer](#8-the-first-day-of-a-new-developer)
9. [Handing over](#9-handing-over)
10. [Words](#10-words)

## 1. The whole thing in one page

```mermaid
flowchart LR
  V[People] --> C[Content-delivery network]
  C --> P[Reverse proxy on the server]
  P --> W[web: public site]
  P --> A[app: portal and panel]
  V --> I[Sign-in service]
  A --> I
  W --> D[(Database)]
  A --> D
  K[worker: background jobs] --> D
  A --> F[(Files)]
  K --> F
  W --> F
  K --> M[Mail provider]
  I --> M
  D --> B[Off-site copies]
  F --> B
```

| Part                        | What it does                                                                                   | When it stops                                                  | What goes on                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Website (`web`)             | The public pages. Holds no personal data and nobody signs in there.                            | Visitors see an error.                                         | The app, mail, jobs                                                                                         |
| App (`app`)                 | Applications, the **portal** (participants) and the **control panel** (staff, at `/admin`).    | Nobody can apply, use the portal or edit.                      | The website                                                                                                 |
| Worker (`worker`)           | Background work: mail, pictures, reminders, season dates, deletions.                           | Mail waits, new pictures stay unprepared, seasons do not move. | Pages and forms. Queued work is done later; a daily email it missed is not sent                             |
| Database (`db`, PostgreSQL) | Every text, person, application and expense.                                                   | The website and the app show errors.                           | Nothing useful                                                                                              |
| Sign-in service (Logto)     | Checks who someone is, by a code sent by mail or a passkey. Decides nothing about roles.       | Nobody can sign in; staff already inside may soon be refused.  | The website                                                                                                 |
| Mail provider               | Carries messages to mailboxes.                                                                 | Sign-in codes and notices do not arrive.                       | Everything else; passkeys need no mail. A new application does stop: its address is proven by a mailed code |
| Files                       | Two folders on the server: private and public.                                                 | Pictures and documents are missing, uploads fail.              | Texts                                                                                                       |
| Content-delivery network    | Stands in front of the server and passes visitors on. On staging; production's is **planned**. | Both addresses are unreachable.                                | The server, behind it                                                                                       |
| Reverse proxy (Traefik)     | The server's door: sends each address to its part and holds the certificates.                  | Both addresses are unreachable.                                | Jobs and mail                                                                                               |

One file describes the server's parts: [infra/compose/server.yml](../infra/compose/server.yml). The chat is a
separate service of another repository: **planned**.

## 2. Who does what

| Role            | Does                                                                   | Must know                                           | Never                                                                                                                |
| --------------- | ---------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Coordinator** | Texts, seasons, people, teams, money, data requests: all in the panel. | The panel; who the caretaker is; section 6.         | Share an account. Mail an export of people. Archive a season to see what happens.                                    |
| **Caretaker**   | Server, updates, copies, addresses, mail and sign-in accounts.         | A terminal, Docker, [deployment.md](deployment.md). | Delete a volume outside the steps of a restore. Put a secret in the repository or a chat. Edit the database by hand. |
| **Developer**   | Code, tests, dependencies.                                             | [development.md](development.md), section 8.        | Use real people's data on a laptop or on staging.                                                                    |

Above them stands **the owner**: the person or board that answers for the platform and says yes to a
production deploy, a purchase, a change of address or a deletion of real data.

One person may hold two roles, but two people always hold the panel's **System Admin** role, and two can
open the store of secrets. The panel refuses to revoke the role of the last System Admin; it stops neither
their leaving nor the erasure of their data, which ends the role as well.

Staff need a second factor (an authenticator app or a passkey) before a staff role opens anything. What each
role may do: [plan/03-data-and-permissions.md](plan/03-data-and-permissions.md) §5.

## 3. The road to production and after

Target dates are in [plan/08-phases.md](plan/08-phases.md). A stage ends when its "done" is true, not when
its date comes.

| Stage                          | What happens                                                                                                                                                                                             | Done means                                                                                                           | Who decides                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **1. Staging** (today)         | A rehearsal server with invented people. The reviews and tests of [hardening.md](hardening.md) go on. Its mail goes out through a small relay.                                                           | Nothing that guards people's data is left in hardening.md.                                                           | Owner                            |
| **2. Ready to launch**         | Privacy notice, terms (drafts: [legal/](legal/README.md)), guardian consent and code of conduct reviewed. Romanian and Spanish read by a second person. Applying tried on a real phone. A copy restored. | Texts published; `npm run i18n:unread` lists nothing; the restore is on the sheet.                                   | Owner, with a legal adviser      |
| **3. First production deploy** | The organisation's own server and sign-in service, a fresh database, mail records, copies; then the switch of the address.                                                                               | The checks of deployment.md pass from outside; the old site is off and its mailboxes still receive.                  | Owner, by an explicit yes        |
| **4. The first season live**   | From the first application to the thanks.                                                                                                                                                                | The season is archived, its money closed, what went wrong written down.                                              | Coordinator                      |
| **5. The first quiet year**    | The care calendar runs without the builders.                                                                                                                                                             | Twelve monthly rounds, four restores and a handover rehearsal are on the sheet; a season opened without a developer. | Owner, on the caretaker's report |

Production starts empty: no account or record of staging is carried over. From an empty server to the first
sign-in, step by step, its first System Admin included:
[deployment.md](deployment.md#the-first-production-deploy).

## 4. How a change reaches people

### A text or a photograph: the panel, no deploy

1. Panel → **Content → Pages** (or Resources, Events, Gallery). Edit the draft in every language.
2. **Preview**, then publish now or at a chosen moment.
3. Look at the public page. Earlier versions are in the page's **History**.

### A photograph in the pictures people share

The Share button of the site offers pictures of the season on the home page, drawn from its name, dates and
place. Without a photograph they are waves, a colour and night. To use photographs, up to three:

1. The photograph is on the site already: the season's hero picture, or a picture somebody added and published in
   **Website → Pictures**. No other is offered.
2. Everyone in it agreed to photographs on social networks, which the consent names since 2026-12-24, and a child's
   parents did in writing. The platform does not ask or keep this: the person who chooses knows it. What the library
   asks before it publishes a picture is the consent to the site alone. Whoever answered the earlier words agreed to the
   website and our communications only.
3. Panel → **Seasons** → the season → **Pictures to share** → **Choose a photograph** → **Use**. The first one chosen is
   also the picture of the link previews. The worker draws them over the next minutes; the row says how many are there.
4. To take one back: **Remove** there, or take it off the site in **Website → Pictures**. The site stops showing its
   pictures at once; an edge cache may hold a file for up to an hour. A copy somebody already sent stays where it was
   sent.

The season's **Place**, beside its name, is written in those pictures: a town or a region, never a camp's address.

### What a link shows when somebody pastes it

A chat or a network shows a title, a line and a picture for a link of the site. Its language is the link's:

| The link                                                                      | Its preview                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------- |
| Taken from **Share**, or with `?lang=ro`, `?lang=es` or `?lang=en` at its end | In that language                                  |
| Copied from the address bar without `?lang=`                                  | Mostly in English, whatever the reader was seeing |

To send a page in one language, take the link from Share, or change the language on the page first and copy the
address it gives.

A network keeps what it read for a while: half an hour at Discord, about a week at X, for WhatsApp it is not
published. After a change of the name, the dates or the pictures, ask it to read the page again with its maker's own tool:

- **Facebook**: Sharing Debugger, "Scrape Again".
- **LinkedIn**: Post Inspector.
- **Telegram**: send the link to `@WebpageBot`.
- **Discord**: Embed Debugger, in its developer portal.

### Code

| Step          | What happens                                                                                                                                                  | Stops when                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1. Edit       | The developer changes it and runs `npm run check`.                                                                                                            | Any check fails                    |
| 2. CI         | A push to `main` starts [ci.yml](../.github/workflows/ci.yml): checks, browser tests, five **images** (sealed packages of the program), a vulnerability scan. | Any job is red                     |
| 3. Digests    | The run's summary shows each image's **digest**, its exact fingerprint.                                                                                       | A digest is missing                |
| 4. Staging    | A copy (`backup`), the five digests into the deployment's settings, the deploy. By hand today; a timer that does it is **planned**.                           | A one-shot step ends with an error |
| 5. Checks     | The list in [deployment.md](deployment.md#the-checks-after-a-deploy).                                                                                         | Any line is not `ok`               |
| 6. Production | The same digests, after a copy and the owner's yes.                                                                                                           | No yes                             |

By hand, in the deployment's directory on the server (written on the private sheet), after changing
`WEB_IMAGE`, `APP_IMAGE`, `WORKER_IMAGE`, `OPS_IMAGE` and `IDP_PROVISION_IMAGE`:

```sh
docker compose --profile backup run --rm backup
docker compose pull
docker compose up --detach
docker compose logs bootstrap migrate
docker compose --profile verify run --rm verify
```

The first line is run before the settings change, so that the version that wrote the data copies it. If a
hosting panel holds the compose file, its deploy button replaces the next two.

### Going back

1. Look in `packages/db/migrations`: did the new version add a **migration** (a numbered change of the
   database's shape)?
2. **No:** put back the five earlier digests and the compose file of that commit, and deploy.
3. **Yes:** the earlier `migrate` step refuses a database that has moved ahead, and the services wait for it.
   Call the developer. The usual way is forward, with a small fix. The other is
   [restoring the copy](deployment.md#on-the-server-that-is-still-there) taken before the deploy, which loses
   everything written since: the owner decides.

## 5. The care calendar

### What happens by itself

The worker's jobs ([kinds.ts](../apps/worker/src/queue/kinds.ts)). Times are UTC and ignore summer time.
**M**: only with the mail settings (`MAIL_SMTP_HOST`).

| When         | Job                                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every 5 s    | Sends waiting mail (M)                                                                                                                                               |
| Every 30 s   | Prepares pictures; draws the season's pictures to share; sends newsletter confirmations (M); sends push notifications (*)                                            |
| Every minute | Publishes scheduled pages; carries out erasures; alerts staff of contact messages (M); sends campaigns (M); sends delegation notices (M); keeps the chat's lists (*) |
| Every 5 min  | Moves seasons whose dates have come; tests both addresses and their certificates (M)                                                                                 |
| Every 15 min | Reminds of tasks and of events                                                                                                                                       |
| Every hour   | Reminds of surveys (M); removes expired packs of receipt photographs; copies social posts (its real reader is **planned**)                                           |
| 03:00        | Retention: deletes data past its period                                                                                                                              |
| 06:00        | Digest of new applications to staff (M)                                                                                                                              |
| 06:30        | Health email to each System Admin, daily or on Mondays (M)                                                                                                           |
| Monday 07:00 | Statistics email to those who chose it (M)                                                                                                                           |
| 11:00        | Exchange rates (*)                                                                                                                                                   |

A receipt is read a few seconds after it is photographed, when a reading service is on (`RECEIPT_READER`).

(\*) Only with their own settings ([deployment.md](deployment.md#worker)): `PUSH_VAPID_…`, `CHAT_…`,
`FX_RATES_URL`. Without the last, rates are entered by hand.

The server's own setup, outside this repository, runs the copy each night (`backup`, which keeps 30 daily and 12
monthly ones), sends the copies elsewhere, encrypted, and does the probes and the renewal of certificates.
What a copy is, and what the server must do with it:
[deployment.md](deployment.md#copies-and-their-restore). What runs on yours is on the sheet.

### What a person does

| When                      | Who                    | What                                                                                                                                                                                                                      | Time   | If skipped                                                   |
| ------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------ |
| **Week**                  | Coordinator            | Inbox, applications, data requests                                                                                                                                                                                        | 30 min | People wait for an answer they are owed                      |
|                           | Caretaker              | The health email, or panel → **System**: addresses, certificates, failed jobs, mail                                                                                                                                       | 10 min | A small fault becomes a dead site                            |
|                           | Caretaker              | Date and size of last night's copy, where the copies are kept (panel → **System** → Backups)                                                                                                                              | 5 min  | You learn there is no copy on the day you need it            |
| **Month**                 | Caretaker              | System updates, a restart, the checks of deployment.md; free disk; mail used against the limit                                                                                                                            | 1 h    | Known holes stay open; a full disk stops everything          |
|                           | Developer              | Dependencies (section 7), even when nothing else changes                                                                                                                                                                  | 2 h    | Images keep old system packages; no scan runs without a push |
| **Quarter**               | Caretaker              | Rehearse the newest copy, `docker compose --profile restore run --rm restore restore --check <copy>`: one line, with the counts. Once a year, one brought back from where the copies are sent. Note the date on the sheet | 30 min | The copies are a hope, not a fact                            |
|                           | System Admin           | Take roles from who has left; count the System Admins                                                                                                                                                                     | 20 min | Someone who left still reads personal data                   |
| **Year**                  | Owner                  | Bills and expiry dates: domain, server, mail, copies                                                                                                                                                                      | 1 h    | The domain runs out; site and mail go with it                |
|                           | Owner                  | Legal texts reread; seasons past 24 months (panel → **Data lifecycle**)                                                                                                                                                   | 2 h    | Data is kept with no reason                                  |
|                           | All                    | The sheet read together, a handover rehearsed (section 9), major versions planned (section 7)                                                                                                                             | 3 h    | One absence stops everything                                 |
| **Before a season opens** | Coordinator            | Last season → **Clone**; then dates, costs, questions, words in each language. Its **State** page lists what is missing. An invented application on staging, from a phone                                                 | 1 day  | Registration is refused, or shows last year's facts          |
|                           | Caretaker              | A restore, free disk, mail limit; no major update that month                                                                                                                                                              | 3 h    | Trouble on the busiest day                                   |
| **After it closes**       | Coordinator            | Decide open applications; surveys; thanks                                                                                                                                                                                 | 1 day  | People are left without an answer                            |
|                           | Treasurer, Coordinator | Review expenses, reconcile, close, export                                                                                                                                                                                 | 1 day  | Receipts cannot be explained a year later                    |
|                           | Coordinator            | **Last:** archive the season. It deletes medical, guardian and pastor details, for good                                                                                                                                   | 10 min | Sensitive data stays longer than promised                    |

## 6. When something is wrong

Write down the time and what you see before you touch anything. A coordinator calls the caretaker first, then
the second person on the sheet.

- **May wait until morning:** a wrong text, a missing picture, mail an hour late.
- **May not wait:** a leak, a stolen device, a site that is down while registration is open.

Commands run on the server, in the deployment's directory.

### The site does not open

- **Tell:** try a phone without Wi-Fi. Then add `/healthz` to the address: `"service":"web"` means the
  website runs.
- **First:** `docker compose ps`, then `docker compose logs --tail 100 web`.
- **Next:** only `web` is down: `docker compose restart web`. All is up: the reverse proxy, the domain's
  records. Nothing answers: is the server on, its bill paid, its disk full?
- **Whom:** the coordinator; the owner after an hour.

### The app does not open

- **Tell:** `/healthz` on the app's address, expecting `"service":"app"`.
- **First:** `docker compose logs --tail 100 app`. A missing or malformed setting stops every answer; the log
  names the setting, never its value.
- **Next:** undo the last change of settings; restart `app`; look at `db`.
- **Whom:** the coordinator.

### Nobody can sign in

- **Tell:** one person only? Check the address typed, the spam folder, their second factor.
- **First:** everyone: open the sign-in service's own address. If codes do not arrive, go to the next recipe.
- **Next:** compare `IDP_ENDPOINT`, `IDP_APP_ID` and `IDP_APP_SECRET` with the store of secrets. If only staff
  are refused, `IDP_READER_APP_ID` and its secret: the app reads second factors through them.
- **Whom:** the coordinator, who tells applicants another way.

### Mail does not arrive

- **Tell:** panel → **System** → Email. Sign-in codes are not in that list: the sign-in service sends them.
- **First:** `docker compose logs --tail 200 worker`. `mail lane off`: the mail settings are missing.
  `mail budget reached`: the day's limit is used.
- **Next:** at the mail provider: unpaid, blocked, a domain record changed? A message is given up after six
  tries, about five hours.
- **Whom:** the coordinator, before another campaign goes out.

### The disk is full

- **Tell:** `df -h`. Uploads and the database fail first.
- **First:** `docker image prune` removes images nobody uses; they can be pulled again.
- **Next:** old logs, then a larger disk. The copies take the most: some 42 times one of them, in the volume whose
  name ends in `-backups`. Remove none by hand before the off-site ones are seen to be there, and never the
  newest. **Never** remove volumes to gain room (`docker volume prune`): they are the database, the files and the
  copies. Only a restore removes three of them, by [its own steps](deployment.md#on-the-server-that-is-still-there).
- **Whom:** the owner, if it costs money.

### The certificate has run out

- **Tell:** the browser warns. The panel shows a fault from 14 days before.
- **First:** check that both names lead to this server; only then can the reverse proxy get a new one.
- **Next:** restart the reverse proxy, so that it asks again, and read its log.
- **Whom:** the coordinator. Nobody should click past the warning.

### An update broke something

- **Tell:** it began after a deploy. Panel → **System** shows the latest migration and its time.
- **First:** no more deploys; follow [Going back](#going-back).
- **Next:** the developer writes a test that shows the fault, then the fix.
- **Whom:** the coordinator, the developer.

### The server is lost

- **Tell:** the provider confirms it, or nobody has reached it for hours.
- **First:** delete nothing. Open the sheet and the store of secrets. Without `C3_MASTER_KEY`, medical,
  guardian and pastor details stay closed for ever.
- **Next:**
  1. A new server with Docker and a reverse proxy.
  2. The compose file and digests that were running, the environment from the store of secrets. Start `db`,
     then `bootstrap`: roles and an empty database.
  3. Bring the newest copy back from where the copies are sent, decrypt it, and put it back with `restore`,
     before `web`, `app` and `worker` start: [the steps, one by one](deployment.md#restoring-for-real).
  4. Deploy, `verify`, point the domain's records to the new server, check from outside.
  5. **Repeat every erasure carried out since that copy**, from the sheet's list.
- **Whom:** the owner at once; the coordinator tells people what is gone since the last copy.

### The only System Admin is gone

- **Tell:** nobody sees **System** in the panel. A Director cannot grant that role.
- **First:** ask the person to sign in once more and grant the role to two others.
- **Next:** if they cannot, the owner names someone in writing, who signs in once at the app. The caretaker reads
  their account's id in the sign-in service's administration and runs, on the server:

  ```sh
  docker compose --profile first-admin run --rm first-admin \
    first-admin --account <account id> --given-name <name> --family-name <family name> --admin-gone left
  ```

  The reason is one of `left` (also: has died, or their data was erased), `lost_access`, `unreachable` and
  `wrong_account`. Someone already known to the platform, a Director for example, keeps their own person: write
  the names as they stand in **People**. The role waits until they open `/account/second-factor` on the app's
  address, add an authenticator app or a passkey, and come back to that page signed in with it; it then lists
  the role as active. Until then the panel turns them away, or shows only what their other roles open. The
  audit trail says that the server did it and why, and every other System Admin and Director with an address gets
  an email. The new System Admin then revokes the old role under **Roles**, if it still stands, and gives the role
  to a second person the same day.

- **Whom:** the owner. Never borrow the old account.

### Someone asks for their data, or for its removal

- **Tell:** panel → **Data requests** (people ask in the portal, under their data), a message or a letter.
  Make sure it is that person.
- **First:** note the day it arrived.
- **Next:** a copy: **Prepare the export**. A removal: a Director or a System Admin confirms the erasure; it is
  carried out within a minute, for good. It ends the person's roles: the only System Admin gives theirs to
  another first. Then the caretaker removes the account at the sign-in service, which the erasure does not touch,
  and notes the date on the sheet. Copies lose the data as they rotate out, within 12 months in production's plan.
- **Whom:** the person, when done; the privacy contact.

### A laptop or a key is stolen, or data has leaked

- **Tell:** someone says so, or panel → **Opened or exported** shows reads nobody can explain.
- **First, within the hour:** a person's device: they press **Sign out of all** in the portal, under their
  sessions, from another device. Every device, theirs too, is then asked for the password again, and none is told of
  their notices until they turn that on again. If whoever has the device may know the password, a new password first.
  If they cannot do it at once, a System Admin suspends their account in **People**. A server or provider key:
  remove it where it opens a door.
- **Next:** keep the logs; write what leaked, whose, from when to when; then:

| Leaked                     | Do                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `APP_SESSION_SECRET`       | A new value; everyone is signed out. Who pressed **Sign out of all** lately does it again  |
| A database role's password | A new value in its address; the next deploy sets it. The superuser's: call the developer   |
| The receipt reader's token | New in Cloudflare (Workers AI only), then in the settings; empty `RECEIPT_READER` stops it |
| A mail or bot-check key    | New at the provider, then in the settings                                                  |
| `C3_MASTER_KEY`            | Do not swap it: a new key does not open what the old one sealed. Call the developer        |
| A copy, or a dump          | Everyone in it is affected; the sealed answers are not, unless `C3_MASTER_KEY` went too    |

- **Whom:** the owner and the legal adviser **the same day**: they know whom the law says to tell, and by
  when. Minors and health details are in this data.

## 7. Keeping it young

### Every month

1. `npm outdated` lists what is behind; `npm update` moves within the allowed ranges.
2. `npm audit --audit-level=high`, `npm run check`, then `npm run test:e2e`.
3. By hand, as npm does not see them: the packages pinned to a git tag (`docs/dependencies.md`), the image
   digests in `infra/docker/service.Dockerfile`, and PostgreSQL's in `infra/compose/server.yml` and twice in
   `.github/workflows/ci.yml`; the actions in `ci.yml`.
4. Push, let CI pass, look at staging for a day, then production.

### New major versions

One at a time, on staging first, never close to a season.

| What            | Where it is named                                                                                         | Mind                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node            | `.nvmrc`, `engines` in `package.json`, `@types/node`, `NODE_IMAGE` in `service.Dockerfile`                | Move to long-term-support versions only.                                                                                                                                                                 |
| PostgreSQL      | `server.yml`, `ci.yml`, `tools/db/local.ts`, the client's package in `service.Dockerfile`                 | A new major does not open the old one's data folder: `backup`, then [the steps](deployment.md#on-the-server-that-is-still-there), which keep the volume of the copies. Minor versions need none of this. |
| Astro           | `astro` and `@astrojs/node`, together in `apps/web` and `apps/app`, and the packages that hold components | Read its upgrade guide. TypeScript is installed twice on purpose ([development.md](development.md#typescript-versions)).                                                                                 |
| Sign-in service | Its own installation, not this repository; on the sheet                                                   | Dump its database first. Then `docker compose --profile idp run --rm idp-provision --dry-run` shows what differs, and writes nothing.                                                                    |

### Is a part still maintained?

Worry when two are true: no release for a year; security reports unanswered; it refuses the current Node or
Astro; its page says archived. [dependencies.md](dependencies.md) says where it is used and why.

### What can be replaced

| Part                                             | Effort                                                                        |
| ------------------------------------------------ | ----------------------------------------------------------------------------- |
| Mail provider, statistics service, donate button | Settings only (and domain records for mail)                                   |
| Server, hosting panel, content-delivery network  | No code: same compose file, new settings                                      |
| File storage                                     | One interface in `packages/media`; a driver for remote storage is **planned** |
| Bot check                                        | A little code, and the sign-in service's settings                             |
| Sign-in service, database, Astro                 | A project of its own                                                          |

## 8. The first day of a new developer

You need Git, Node 26 with npm, PostgreSQL 19 (`brew install postgresql@19` on a Mac; elsewhere set
`PLATFORM_PGBIN` to the folder of its programs) and 8 GB of memory.

```sh
git clone <address of the repository> platform
cd platform
npm ci
npm run db:setup
WEB_ORIGIN=http://localhost:4321 APP_ORIGIN=http://localhost:4322 ORG_NAME="Example Missions" \
  node --env-file=.env --run dev:web
```

`db:setup` makes a database of invented people. Open `http://localhost:4321`.

1. In `packages/i18n/src/messages/en.ts`, change `'nav.getInvolved'` to `'Join in'`. Reload: the menu shows it.
2. Put it back. Run `npm run check`: it takes several minutes and needs the database (`npm run db:start`).
3. The app needs a sign-in service; the browser tests start it with a stand-in. Install their browser once
   (`npx playwright install webkit`, in `tests/e2e`), then run `npm run test:e2e`.

| Looking for                        | Go to                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| Public pages                       | `apps/web/src/pages`                                                                    |
| Portal and panel                   | `apps/app/src/pages`; how to add a screen: [portal.md](portal.md), [panel.md](panel.md) |
| Who may open what                  | `apps/app/src/routes.ts`                                                                |
| Jobs                               | `apps/worker/src`                                                                       |
| Words in three languages           | `packages/i18n/src/messages`                                                            |
| The database's shape               | `packages/db/migrations`                                                                |
| Colours and sizes                  | `packages/ui`                                                                           |
| Server steps                       | `apps/ops`, `infra`                                                                     |
| Loading texts and pictures in bulk | [content-bundle.md](content-bundle.md)                                                  |
| Why it is like this                | [plan/09-decisions.md](plan/09-decisions.md); each part's `docs/slices` file            |

**The rules of the house**

1. No name, address, photograph or secret of a real organisation enters the repository.
2. Invented people only, everywhere but production.
3. Every route has a guard in `routes.ts`.
4. Every input is checked again on the server.
5. No personal data in logs, addresses or subject lines.
6. An applied migration is never edited; add a new one.
7. Every text exists in English, Romanian and Spanish.
8. A new package comes with its row in `docs/dependencies.md`, saying why.
9. `npm run check` before every push; red CI is fixed first.
10. Comments say what was done and why, never that it works.

## 9. Handing over

Do it while both people are there. The old access ends last.

- [ ] The private sheet read aloud together and corrected
- [ ] Every account of the sheet in the new person's name, never a shared password, with new second factors
- [ ] The new person's own key opens the server; the old one is removed and refused
- [ ] The store of secrets opened by the new person; `C3_MASTER_KEY` and the key of the copies seen to be there
- [ ] A copy restored, a deploy to staging and a way back, all done by the new person, the old one watching
- [ ] Panel roles granted to the new person and taken from the old
- [ ] For a developer: a fresh clone, `npm run check`, one small change through CI
- [ ] Date and names on the sheet; the coordinator told

**When there was no handover**, change nothing before this list is done:

1. Find who pays: invoices name the domain, server and mail companies.
2. The domain first: whoever holds it can rebuild the rest. The owner asks each company for access in writing.
3. Enter the server through its provider's console and add your key. `docker compose ls` lists what runs.
4. Find a copy of the data and `C3_MASTER_KEY`; put both in a second safe place.
5. Fill in a new sheet as you learn. Then remove the old access and change the secrets, all but
   `C3_MASTER_KEY`.
6. The code needs nobody's permission: its licence is Apache-2.0.

## 10. Words

| Word          | Meaning                                                                 |
| ------------- | ----------------------------------------------------------------------- |
| Certificate   | What lets a browser trust the address (`https`)                         |
| CI            | The checks that run by themselves at each push                          |
| Compose file  | The list of the parts a server runs, and how                            |
| Container     | A running part, closed off from the others; Docker runs them            |
| Deploy        | Putting a version into use on a server                                  |
| Digest        | The exact fingerprint of an image                                       |
| DNS record    | The entry that says which server a name leads to                        |
| Copy          | One directory with the database, the files and a list of what they held |
| Image         | A sealed package of a program, from which a container starts            |
| Migration     | A numbered change of the database's shape                               |
| Passkey       | Signing in with a device's fingerprint, face or PIN                     |
| Portal, panel | The participants' side of the app; the staff's side                     |
| Production    | The real platform with real people                                      |
| Reverse proxy | The server's door, which sends each address to its part                 |
| Second factor | A second proof when signing in                                          |
| Staging       | The rehearsal platform, with invented people                            |
| Volume        | The server's lasting storage of a container                             |

## Appendix: the private sheet

Copy it out of the repository, fill it in, and keep it where two people reach it without the server. It says
**where** a secret is, never the secret.

```text
THE PRIVATE SHEET OF ______________________      Last read together: ____-__-__

PEOPLE (name, phone, second channel)
  Owner:                          Coordinator:
  Caretaker:                      Second caretaker:
  Developer:                      Legal adviser:
  Privacy contact:                System Admins (two or more):

ADDRESSES
  Website:                        App:
  Sign-in service:                Chat:
  Staging:                        Statistics:

ACCOUNTS (company, account's mailbox, who pays, renewal date, who holds access)
  Domain:                         DNS:
  Server, production:             Server, staging:
  Content-delivery network:       Mail:
  Off-site copies:                Bot check:
  Code repository and images:     Donations:
  Social networks:

THE SERVER
  Place, size, system:            How to enter; whose keys:
  Deployment's directory/panel:   DEPLOYMENT name:
  Reverse proxy, how to restart:  Sign-in service, version, how to update:
  Repository of the server's setup:
  Settings that differ from server.env.example, and why:

SECRETS
  Where the store is:             Who opens it (two or more):
  Where C3_MASTER_KEY has its second copy:

COPIES
  What, when, where, how long kept:
  How to see last night's copy:
  Where the key that opens them is (two people or more):
  Where they are sent, and how to bring one back:
  Restores tried (date, who, how long, what was missing):

RUNNING
  Version in production (commit, date, by whom):
  Things running outside the repository (probes, timers, reports):
  Mail limit a day and a month:
  Erasures carried out (date, request, account removed at sign-in: yes/no):
  Rounds done: weekly / monthly / quarterly / yearly:
  Incidents (date, what, what changed after):
  Handovers (date, from, to):
```
