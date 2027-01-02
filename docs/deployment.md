# Deployment

How the platform runs on a server: the stack, the settings a deployment gives, the first deploy step by
step, later deploys, the seed, the checks after a deploy, the copies and their restore, memory, the
content-delivery network, and production's first deploy. The contract behind this document is
[slices/P0-07.md](slices/P0-07.md), and [slices/P1-20.md](slices/P1-20.md) for the copies and production's
first System Admin; the reasons behind the choices are recorded there and as `P-nn` rows in [plan/09-decisions.md](plan/09-decisions.md).

Who looks after the platform, when, and what to do when something is wrong: [handbook.md](handbook.md).

This document names no real host, domain or account. It speaks of:

- **the public host**, where the public site (`web`) answers;
- **the application's host**, a second host of one level beside it, where the application (`app`) answers;
- **the preview host**, a third host of one level that the public site uses during the first deploy only,
  before it takes the public host;
- **the shared identity provider**, an identity provider that other applications of the same owner use too;
- **the content-delivery network**, which proxies both hosts once the domain's zone is there;
- **the registry**, where CI pushes the images;
- **the owner**, the person who answers for the server and the deployment, and whose word some steps wait
  for.

Examples end in `example.org`, and the deployment's name in examples is `mission-platform-example`.

## What a deployment is

A deployment is one compose file, `infra/compose/server.yml`, run with the environment of that deployment.
The server's platform-as-a-service holds the file and its environment (on staging, a compose application of
its own, with the file given as raw text) and runs `docker compose` with them. The file names no host, no
domain, no address and no secret: everything that differs between deployments is a variable, and the
variables written `${NAME:?}` stop the file from starting without a value. `infra/compose/server.env.example`
lists every variable with a value that holds no secret.

### The stack

| Service         | Kind                            | What it does                                                                                                                                                                                |
| --------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`            | lasting                         | PostgreSQL 19, from the same image digest as CI's PostgreSQL service. Its data is the volume `<deployment>-pg-data`. It is on the internal network only.                                    |
| `bootstrap`     | one-shot, at every deploy       | Makes sure of the roles and their passwords, the database, the mark (`staging`, or none for production) and the removal of `PUBLIC`'s rights, under an advisory lock. Idempotent.           |
| `migrate`       | one-shot, at every deploy       | Applies the migrations bundled in the `ops` image, then adds any missing data key of sensitive data when a master key is set.                                                               |
| `web`           | lasting                         | The public site, on the public host. Reads the public file store read-only.                                                                                                                 |
| `app`           | lasting                         | The application, on the application's host. Reads and writes both file stores.                                                                                                              |
| `worker`        | lasting                         | The job queue and, from P0-08b, the mail lane. Reads and writes both file stores (the public one: [P1-21](slices/P1-21.md)). Started again by the engine when it ends (P-126).              |
| `seed`          | one-shot, profile `seed`        | Writes the demo organisation of invented people. Run by hand, once, and after a reset; never a step of a deploy.                                                                            |
| `verify`        | one-shot, profile `verify`      | A read-only check of the roles, the mark and the migration ledger, one line per check, `ok` or `failed`.                                                                                    |
| `first-admin`   | one-shot, profile `first-admin` | Makes production's first System Admin, or one beside the old when the only one is gone. Run by hand with its own words.                                                                     |
| `backup`        | one-shot, profile `backup`      | Makes one copy of the database and the files in the volume `<deployment>-backups` and removes the copies past their time. Run by the server's timer.                                        |
| `restore`       | one-shot, profile `restore`     | Puts a copy into an empty database and empty stores, or rehearses it in a scratch database (`--check`). Run by hand with its own words.                                                     |
| `idp-provision` | one-shot, profile `idp`         | Configures the identity provider through its Management API (P0-05). On the shared identity provider it runs with `IDP_INSTANCE=shared`, which writes no instance-wide field unless listed. |

`web`, `app` and `worker` start only after `migrate` has ended with code 0, and `migrate` only after
`bootstrap` has. Neither one-shot step has a health check: each learns that the database is ready by
retrying its first connection every 2 seconds for at most 60 seconds. No service of the file has a health
check and none publishes a port on the host. The reverse proxy (Traefik) reaches `web` and `app` on the
existing network it reaches applications on (the edge network); everything else talks over the deployment's
internal network, which has no way out. `idp-provision` is on the edge network alone, since the identity
provider is reached from outside.

Every service runs with `no-new-privileges`; every service built from this repository runs as the image's
user `node` on a read-only root file system, with every capability dropped and an init process. The routes
of `web` and `app` are labels of the file: on each host an HTTPS router with the server's ACME resolver, an
HTTP router that redirects to HTTPS through the server's `redirect-to-https@file` middleware, a response
header `X-Robots-Tag` from `PROXY_ROBOTS_TAG`, and a second router with a limit per address for the routes
that take a form (`POST` on the public host) or a sign-in (`/auth/sign-in`, `/auth/callback` and `POST` on
the application's host). The platform-as-a-service's own domain feature is not used.

### The five images, by digest

CI builds five images from `infra/docker/service.Dockerfile`, scans them, starts each as a deployment would
and, on a push to `main`, pushes them to the registry and writes their digests into the run's summary:

| Image           | Workspace            | Used by                                                                      |
| --------------- | -------------------- | ---------------------------------------------------------------------------- |
| `web`           | `apps/web`           | `web`                                                                        |
| `app`           | `apps/app`           | `app`                                                                        |
| `worker`        | `apps/worker`        | `worker`                                                                     |
| `ops`           | `apps/ops`           | `bootstrap`, `migrate`, `seed`, `verify`, `first-admin`, `backup`, `restore` |
| `idp-provision` | `apps/idp-provision` | `idp-provision`                                                              |

A deployment names each image as `ghcr.io/<repository>/<service>@sha256:<digest>`, never by a tag, in the
variables `WEB_IMAGE`, `APP_IMAGE`, `WORKER_IMAGE`, `OPS_IMAGE` and `IDP_PROVISION_IMAGE`. All five images
of one deployment come from the same commit. Images are never built on the server.

The images create the two file stores' directories, `/var/lib/platform/files/private` and
`/var/lib/platform/files/public`, owned by `node`, so that an empty named volume mounted there starts with
that owner; `/var/lib/platform/backups`, where the copies are written, is made the same way. The compose file
sets `FILES_PRIVATE_DIR`, `FILES_PUBLIC_DIR` and `BACKUP_DIR` to those mount points itself; they are not
settings of a deployment. The image of `ops` alone holds PostgreSQL's `pg_dump` and `pg_restore`, of the
major version of the database's image; the two versions move together.

### The one-shot services

`ops` has seven commands. Each exits 0 when done, 1 when it refused or failed, and 2 on a usage error or a
setting it cannot use. An error names a setting or a kind and a code, never a value, an address, a password
or a key.

- `bootstrap --wait <seconds>` reads the superuser's address, the migrator's, the four service addresses,
  `PLATFORM_DB_ENVIRONMENT` and `PLATFORM_DB_HOST` (set to `db` by the file). An address whose host is not
  `PLATFORM_DB_HOST`, whose port differs from the superuser's, or whose database differs from the
  migrator's is refused before anything is sent. With `staging` it writes the mark `staging`; with
  `production` it writes no mark and refuses a database that already carries one, so a staging database is
  never promoted to production. A role's password changed in the deployment's environment reaches the
  cluster at the next deploy.
- `migrate --keys --wait <seconds>` applies the migrations in the image's `dist/migrations`, then, with a
  master key set, adds any missing data key. Without `C3_MASTER_KEY` it says `no master key: keys skipped`
  and exits 0.
- `seed` writes the demo organisation through the superuser's address for the platform's database, and
  prints the counts it wrote. The seed writes only to a database marked `development`, `ci` or `staging`,
  and stops when the database holds rows it did not write.
- `verify` checks, as each role and with no value printed: the stored mark equals `PLATFORM_DB_ENVIRONMENT`
  (or is absent for production); the ledger equals the bundled migrations; `web_ro` is refused `select` on
  `person`; `app_rw` and `worker_rw` do not bypass row security and `backup_ro` does; no role of the
  platform may connect to `postgres` or `template1`; `PUBLIC` cannot execute `lo_create`.
- `first-admin --account <id> --given-name <name> --family-name <name>` writes a person for that account of the
  sign-in service, the role of System Admin, waiting for the second factor as any staff role does, and an
  audit entry of the system `instance`, in one transaction. It refuses when someone holds the role or waits for
  it, when the deployment is not production or the database carries a mark, and when the account has a person.
  With `--admin-gone <reason>` (`left`, `lost_access`, `unreachable` or `wrong_account`) it adds one beside the
  old: the reason ends the action of the audit entry (`role_assignment.grant.admin_lost_access`), an email is
  queued to every other System Admin and every Director with a verified address, and an account that has a
  person keeps them when the names given are theirs. It is also the form for a person the platform knows when
  nobody has the role any more, as after the erasure of the only System Admin's data. It refuses when nobody
  has ever held the role.
- `backup`, `restore --check <copy>` and `restore <copy>`: see [Copies](#copies-and-their-restore).

On the server each is run from the directory where the platform-as-a-service keeps the compose file and its
environment, with the deployment's project name, for example `docker compose --profile verify run --rm
verify`.

## The settings a deployment gives

The variables of `infra/compose/server.env.example`, grouped as that file groups them. "Required" means the
file is written `${NAME:?}` and stops without a value; the others are optional settings of the code, and an
empty value is read as unset. Every secret is generated once, kept in the deployment's encrypted secret
store outside any repository, and set in the deployment's environment; it is written nowhere else.
Passwords are 32 random bytes as printable ASCII without spaces (P-47).

### The deployment

| Variable       | What it is for                                                                                      | Where its value comes from                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `DEPLOYMENT`   | Required. The name the volumes, the internal network and the proxy's routers and middlewares carry. | Chosen once per deployment; the server's backups and probes match on it, so it does not change. |
| `EDGE_NETWORK` | Required. The existing network the reverse proxy reaches applications on.                           | The server: the network its reverse proxy is attached to.                                       |
| `TLS_RESOLVER` | Required. The reverse proxy's ACME resolver that issues the hosts' certificates.                    | The server: the resolver's name in the reverse proxy's settings.                                |
| `WEB_HOST`     | Required. The host of the public site.                                                              | The preview host during the first deploy, then the public host (runbook steps 8 and 13).        |
| `APP_HOST`     | Required. The host of the application.                                                              | The application's host.                                                                         |

### Images

| Variable              | What it is for                             | Where its value comes from                                              |
| --------------------- | ------------------------------------------ | ----------------------------------------------------------------------- |
| `OPS_IMAGE`           | Required. The image of the one-shot steps. | The summary of the CI run of the commit to deploy: the digest of `ops`. |
| `WEB_IMAGE`           | Required. The public site's image.         | The same run: the digest of `web`.                                      |
| `APP_IMAGE`           | Required. The application's image.         | The same run: the digest of `app`.                                      |
| `WORKER_IMAGE`        | Required. The worker's image.              | The same run: the digest of `worker`.                                   |
| `IDP_PROVISION_IMAGE` | Required. The provisioning script's image. | The same run: the digest of `idp-provision`.                            |

### The reverse proxy

| Variable                  | What it is for                                                                                     | Where its value comes from                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `PROXY_ROBOTS_TAG`        | The `X-Robots-Tag` header the proxy adds to every answer of both hosts.                            | `noindex, nofollow` on staging; empty in production, which removes the header.                                              |
| `PROXY_FORMS_PER_MINUTE`  | Posts a minute per address on the public site's form routes, `/donate` left out. 10 when unset.    | The abuse tests of the first deploy (acceptance 15 and 16 of the slice).                                                    |
| `PROXY_FORMS_BURST`       | The burst of that limit. 5 when unset.                                                             | The same tests.                                                                                                             |
| `PROXY_SIGNIN_PER_MINUTE` | Requests a minute per address on the application's sign-in routes and posts. 20 when unset.        | The same tests.                                                                                                             |
| `PROXY_IP_DEPTH`          | Which entry of `X-Forwarded-For` the proxy's limits count. 0 when unset: the connection's address. | `0` while the hosts are not proxied by the content-delivery network, `1` once they are. The abuse tests decide both values. |

### The database

| Variable                  | What it is for                                                                      | Where its value comes from                                                         |
| ------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `DB_SUPERUSER_PASSWORD`   | Required. The superuser's password, given to the database image at its first start. | Generated; the secret store. `DATABASE_ADMIN_URL` carries the same one.            |
| `DATABASE_ADMIN_URL`      | Required. The superuser's address, read by `bootstrap`, `seed` and `verify`.        | Built from the superuser's password; host `db`, port 5432, database `postgres`.    |
| `DATABASE_MIGRATOR_URL`   | Required. The address of `migrator`, the role that owns the schema.                 | Built from its generated password; host `db`, database `platform`.                 |
| `DATABASE_WEB_URL`        | Required. The address of `web_ro`, as `web` connects.                               | The same, with its own generated password.                                         |
| `DATABASE_APP_URL`        | Required. The address of `app_rw`, as `app` connects.                               | The same, with its own generated password.                                         |
| `DATABASE_WORKER_URL`     | Required. The address of `worker_rw`, as the worker connects.                       | The same, with its own generated password.                                         |
| `DATABASE_BACKUP_URL`     | Required. The address of `backup_ro`, as `backup` connects.                         | The same, with its own generated password.                                         |
| `PLATFORM_DB_ENVIRONMENT` | Required. The mark the bootstrap writes and `verify` expects.                       | `staging` on staging; `production` on the production server, which writes no mark. |

Every address names the host `db`, the service's name on the internal network; the bootstrap refuses one
that does not. `PLATFORM_DB_HOST` is written in the file as `db` and is not a setting of a deployment.

### The keys of sensitive data

| Variable           | What it is for                                                                                       | Where its value comes from                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `C3_MASTER_KEY`    | The master key that seals the data keys. Empty: `migrate` skips the keys. `app` reads it from P1-12. | Generated once; its only lasting copy is the secret store. A lost master key leaves every sealed row closed. |
| `C3_MASTER_KEY_ID` | The id of that key.                                                                                  | Chosen with the key; the secret store.                                                                       |

### Shared by the services

| Variable     | What it is for                                                        | Where its value comes from             |
| ------------ | --------------------------------------------------------------------- | -------------------------------------- |
| `WEB_ORIGIN` | Required. The public site's origin.                                   | `https://` and the host in `WEB_HOST`. |
| `APP_ORIGIN` | Required. The application's origin.                                   | `https://` and the application's host. |
| `ORG_NAME`   | Required. The organisation's name, as the pages and messages show it. | The organisation.                      |
| `LOG_LEVEL`  | The lowest level written to the log. `info` when unset.               | `info` on staging.                     |

### `web`

| Variable                                      | What it is for                                                                                                                                                               | Where its value comes from                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `TURNSTILE_SITE_KEY`                          | The bot check's site key of the public site's forms and of the application's form, which `app` serves. Both keys or neither. A key of the deployment's own lists both hosts. | The vendor's published test keys on staging, or keys of the deployment's own vendor account.                                           |
| `TURNSTILE_SECRET_KEY`                        | The bot check's secret key.                                                                                                                                                  | The same; a real secret key is kept in the secret store.                                                                               |
| `TURNSTILE_ORIGIN`                            | The origin the bot check's script is loaded from and its answers are asked at. Empty: the vendor's own.                                                                      | Empty; an address of a stand-in in tests.                                                                                              |
| `WEB_FORM_SECRET`                             | The key the form token is signed with. Empty: the forms say they are not available.                                                                                          | Generated (32 random bytes in base64); the secret store.                                                                               |
| `WEB_TRUSTED_PROXIES`                         | The proxies, as addresses and CIDR ranges separated by commas, whose `X-Forwarded-For` names the visitor.                                                                    | The edge network's subnet from the first deploy; the content-delivery network's published ranges added in part 3.                      |
| `WEB_COUNTRY_HEADER`                          | The header in which a proxy of `WEB_TRUSTED_PROXIES` names the visitor's country, for the count of the donate action. Empty: each click counts with no country.              | Empty while the hosts are not proxied by the content-delivery network; then the name of the header that network writes the country in. |
| `WEB_ROBOTS`                                  | `index` lets search engines index the site; anything else hides it.                                                                                                          | Unset on staging; `index` in production.                                                                                               |
| `WEB_PREVIEW`                                 | `on` answers the preview pages.                                                                                                                                              | Empty on every deployment people visit.                                                                                                |
| `DONATE_PAYPAL_BUTTON_ID`                     | The hosted donate button. Empty: no donate action.                                                                                                                           | Empty on staging, so nobody gives real money to a staging page; the organisation's button in production.                               |
| `SOCIAL_INSTAGRAM_URL`, `SOCIAL_FACEBOOK_URL` | The footer's links to the organisation's pages, each an `https` address on the network's own host. Empty: no link.                                                           | The organisation's pages; empty on staging.                                                                                            |
| `ANALYTICS_SCRIPT_URL`                        | The statistics script. Both or neither with the next.                                                                                                                        | Empty on staging; the organisation's statistics service in production.                                                                 |
| `ANALYTICS_WEBSITE_ID`                        | The id the statistics service gave the site.                                                                                                                                 | The same.                                                                                                                              |

### `app`

`app` reads most of these from the slices that read them (P0-02c part 2, P1-12); until then they stay empty.

| Variable                  | What it is for                                                                                                                                                                                  | Where its value comes from                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `IDP_ENDPOINT`            | The identity provider's origin.                                                                                                                                                                 | The shared identity provider's origin on staging; the deployment's own provider in production.                    |
| `CHAT_ORIGIN`             | The chat service's origin, which `app` shows in a frame and the worker calls. Empty: the Chat tab says that the chat is not available yet.                                                      | Empty until the chat service is deployed; set with the next, since the worker does not start with one of the two. |
| `CHAT_SERVICE_SECRET`     | The credential both services carry in their calls: 32 to 256 letters, digits and `. _ ~ + / = -`. Both or neither with the one above. Read by the worker too.                                   | Generated; the secret store, and the chat service's own settings.                                                 |
| `RECEIPT_READER`          | The service outside this server that reads a photographed receipt: `cloudflare`. Empty or `none`: the person types the fields. Read by the worker too, with the two settings listed there.      | Empty until the owner turns it on ([P3-02](slices/P3-02.md), "The reading service").                              |
| `PUSH_VAPID_PUBLIC_KEY`   | The public key of web push, given to the browser that subscribes. Empty: no push. Read by the worker too, with its pair.                                                                        | The key pair, made once (below the worker's table).                                                               |
| `MAIL_REPLY_TO`           | The organisation's mailbox for replies.                                                                                                                                                         | The organisation.                                                                                                 |
| `APP_TRUSTED_PROXIES`     | As `WEB_TRUSTED_PROXIES`, for `app`'s sign-in limit (P0-02c part 2).                                                                                                                            | The same values as `WEB_TRUSTED_PROXIES`.                                                                         |
| `APP_SIGNIN_ALLOWED_SUBS` | The identity provider's ids of the accounts the deployment admits, separated by commas. Unset: every account is admitted.                                                                       | On staging, the ids of the invented test accounts and of the owner's own account; unset in production.            |
| `SITE_COOKIE_DOMAIN`      | The domain `app` and the public site share, for a cookie of one word that tells the site's header somebody is signed in. Empty: "Sign in" to everybody. Out of form, `app` does not start.      | The longest domain both hosts end with.                                                                           |
| `APP_SESSION_SECRET`      | The session's secret, at least 32 characters.                                                                                                                                                   | Generated; the secret store.                                                                                      |
| `IDP_APP_ID`              | The application's id at the identity provider.                                                                                                                                                  | The provisioning script's credentials file (runbook step 18).                                                     |
| `IDP_APP_SECRET`          | The application's secret.                                                                                                                                                                       | The same file; then the secret store.                                                                             |
| `IDP_WEBHOOK_SIGNING_KEY` | The key the provider signs its webhook events with.                                                                                                                                             | The same file; then the secret store.                                                                             |
| `IDP_READER_APP_ID`       | The application `app` reads an account's second factors through, another than the script's.                                                                                                     | An application made at the identity provider for that reading (P0-02c part 2).                                    |
| `IDP_READER_APP_SECRET`   | Its secret.                                                                                                                                                                                     | The same; the secret store.                                                                                       |
| `IDP_MANAGEMENT_ENDPOINT` | The Management API's origin when it differs from `IDP_ENDPOINT`. Empty: `IDP_ENDPOINT`.                                                                                                         | Empty unless the provider is reached at another address from the server.                                          |
| `APP_FORM_SECRET`         | The key `app`'s form tokens are signed with (P1-12).                                                                                                                                            | Generated; the secret store.                                                                                      |
| `RATE_COUNTER_SECRET`     | The key the counters of the database's rate limits are keyed with (P1-12).                                                                                                                      | Generated; the secret store.                                                                                      |
| `MAIL_ADDRESS_SECRET`     | The key a guardian's address is counted by in the outbox, 32 bytes in base64. Without it, `APP_FORM_SECRET` or `RATE_COUNTER_SECRET`, the pages of applying answer 503. Read by the worker too. | Generated; the secret store.                                                                                      |

`IDP_MANAGEMENT_RESOURCE`, listed under `idp-provision`, is read by `app` too.

### `worker`

| Variable                               | What it is for                                                                                                                                                                                             | Where its value comes from                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `APP_ORIGIN`                           | Required, shared by the services. The links of the two staff notices lie on it.                                                                                                                            | As above.                                                      |
| `WEB_ORIGIN`                           | Required, shared by the services. With `APP_ORIGIN`, the origins a notice's link may point to.                                                                                                             | As above.                                                      |
| `MAIL_REPLY_TO`                        | The organisation's mailbox for replies, read with the notices' settings; neither notice carries it.                                                                                                        | The value `app` has.                                           |
| `MAIL_SMTP_HOST`                       | The mail relay. Empty: the mail lane is off, the outbox keeps its rows `queued`, and the jobs that write to people by email do not run (the worker logs `mail lane off` and `notices off`).                | The mail provider; empty until the deployment sends mail.      |
| `MAIL_FROM`                            | The sender's address; its name is `ORG_NAME`. Required once `MAIL_SMTP_HOST` is set.                                                                                                                       | An address of a domain whose mail records name the provider.   |
| `MAIL_SMTP_PORT`, `MAIL_SMTP_SECURE`   | The relay's port (587 when unset) and whether the connection begins encrypted (`true`) or becomes so (`false`, when unset).                                                                                | The mail provider.                                             |
| `MAIL_SMTP_USER`, `MAIL_SMTP_PASSWORD` | The relay's login. Both or neither.                                                                                                                                                                        | The mail provider; the secret store.                           |
| `MAIL_DAILY_CAP`                       | Messages a day the provider allows. Empty: no limit is counted.                                                                                                                                            | The provider's plan.                                           |
| `MAIL_SIGNIN_RESERVE`                  | Of that limit, the messages left for the sign-in service's codes, which go through the same provider. 20 when unset; it must stay under the limit.                                                         | Unset, or more where many people sign in.                      |
| `MAIL_RATE_PER_MINUTE`                 | Messages a minute, spread evenly. 60 when unset.                                                                                                                                                           | The provider's plan.                                           |
| `PUSH_VAPID_PRIVATE_KEY`               | The private key of web push, which signs each push. The worker's alone. All three of web push or none: the worker does not start with some of them.                                                        | The key pair; the secret store.                                |
| `PUSH_VAPID_SUBJECT`                   | A `mailto:` or `https:` address the browsers' push services may write to about this server.                                                                                                                | The caretaker's mailbox.                                       |
| `FX_RATES_URL`                         | The central bank's daily list of exchange rates, over `https`, with `{date}` where the day goes (written `23.12.2026`). Empty: the job does not run and a Treasurer enters rates by hand.                  | The bank's page for developers.                                |
| `RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID` | The id of the Cloudflare account whose Workers AI reads the receipts: 32 hexadecimal digits. Needed while `RECEIPT_READER` is `cloudflare`, when the worker does not start without it; not read otherwise. | The account's overview page.                                   |
| `RECEIPT_READER_CLOUDFLARE_TOKEN`      | A token of that account whose only permissions are Workers AI: Read and Edit. The worker's alone. Needed and read as the one above.                                                                        | Made by the owner in the account; kept with the other secrets. |
| `QUEUE_POLL_SECONDS`                   | Seconds between looks at the job queue when no job is due. 5 when unset.                                                                                                                                   | Unset.                                                         |

The pictures of a season need no setting of their own: the job reads `ORG_NAME` and `WEB_ORIGIN`, which it writes in
them, and both file stores. A round begins every 30 seconds, and one with nothing to draw ends after a few reads. A
change of either setting draws every picture again. A worker without one of the four logs `season pictures off`.

`MAIL_ADDRESS_SECRET`, `CHAT_ORIGIN`, `CHAT_SERVICE_SECRET`, `RECEIPT_READER` and `PUSH_VAPID_PUBLIC_KEY` are listed
under `app` and given to the worker by the same variable. The key pair of web push is made once and kept: a new pair ends
every subscription. With Node, on the caretaker's own machine:

```sh
node -e "const k = require('node:crypto').createECDH('prime256v1'); k.generateKeys(); console.log('PUSH_VAPID_PUBLIC_KEY=' + k.getPublicKey('base64url')); console.log('PUSH_VAPID_PRIVATE_KEY=' + k.getPrivateKey('base64url').padStart(43, 'A'));"
```

### `idp-provision`

These settings carry empty defaults in the file, so that a deploy does not need the provisioning
credentials; the script refuses a missing one itself when it runs. Two are required at every deploy all
the same, because the file fills in the variables of every service, a profiled one included: the tool's
image (`IDP_PROVISION_IMAGE`, with the other four) and `IDP_OUT_DIR`.

| Variable                                                                                                                        | What it is for                                                                                                                                                       | Where its value comes from                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `IDP_INSTANCE`                                                                                                                  | `own` (the default): the provider is the deployment's own. `shared`: the script owns its application and webhook and writes an instance-wide field only when listed. | `shared` on the shared identity provider; `own` in production.                                                                                   |
| `IDP_OUT_DIR`                                                                                                                   | Required. The server's directory the credentials file is written into, bound at `/out`.                                                                              | A directory of the server owned by uid 1000 (the image's user `node`), mode 700, made before the first run.                                      |
| `IDP_MANAGEMENT_APP_ID`, `IDP_MANAGEMENT_APP_SECRET`                                                                            | The machine-to-machine application the script signs in as.                                                                                                           | Made by the owner in the provider's console (runbook step 17); the secret store.                                                                 |
| `IDP_MANAGEMENT_RESOURCE`                                                                                                       | The Management API's resource indicator. Empty: the self-hosted provider's value.                                                                                    | Empty on a self-hosted provider.                                                                                                                 |
| `IDP_LOGO_URL`, `IDP_PRIMARY_COLOR`, `IDP_HIDE_PROVIDER_MARK`                                                                   | The sign-in pages' logo, accent colour and the provider's mark.                                                                                                      | Optional and unused with `IDP_INSTANCE=shared`; the organisation's in production.                                                                |
| `IDP_SMTP_HOST`, `IDP_SMTP_PORT`, `IDP_SMTP_SECURE`, `IDP_SMTP_USER`, `IDP_SMTP_PASSWORD`, `IDP_MAIL_FROM`, `IDP_MAIL_REPLY_TO` | The provider's email connector for its codes.                                                                                                                        | Optional and unused with `IDP_INSTANCE=shared`, where the shared provider keeps its own connector; the deployment's mail provider in production. |
| `IDP_TURNSTILE_SITE_KEY`, `IDP_TURNSTILE_SECRET_KEY`                                                                            | The bot check of the sign-in pages.                                                                                                                                  | Optional and unused with `IDP_INSTANCE=shared`; the deployment's own keys in production.                                                         |

The file writes `IDP_CREDENTIALS_FILE` itself, as `/out/idp-credentials`.

## The first deploy

The steps run in this order. A step marked **Waits for the owner's word** shows the owner what it will do
and waits for his yes, each time; a yes for one step is not a yes for the next. Every step that makes or
removes a DNS record, runs the identity provider's script for real, switches the public host, makes registry
packages public or turns the deployer on is such a step. Each check is read before the next step begins.

1. **Read the server's facts**, read-only; nothing is changed. Memory (`free -m`, `MemAvailable` and
   `SUnreclaim` from `/proc/meminfo`, swap in use, `docker stats --no-stream`, seven days of the server's
   memory history) and the disk free under Docker's data directory. Which application of the
   platform-as-a-service holds the public host today, its image, status and data mounts, and whether an
   automatic deploy restarts it. The platform-as-a-service's version and the fields its API takes for a raw
   compose application. Whether the reverse proxy reads plain containers' labels on the edge network, the
   resolver's name, that `redirect-to-https@file` exists, the edge network's subnet and the proxy's address
   on it. The shared identity provider's image, its sign-in experience, connectors, bot check, webhooks and
   applications, read with read-only calls, and its API description for the fields the script merges. DNS:
   where the zone is, the public host's present records, whether the server has an IPv6 address. That the
   intrusion blocking reads the proxy's access log, that the off-site backup repository has room, and the
   minutes of the existing dumps. The server's open ports as seen from outside, the baseline of the port
   check.
2. **Release gate.** Every package the lockfile names can be fetched by anyone. _Check:_ `npm ci` from a
   clean clone, and CI green on that commit. The image's build stage keeps its compiler while the session
   helper is installed from its repository's tag; read the container file's comment when the helper's
   source changes.
3. **The commit to deploy** is pushed and its CI run is green. _Check:_ the run's summary holds five digests
   and three memory figures.
4. **Registry access. Waits for the owner's word.** Show the five packages of the repository at the
   registry and the change that makes them public (the repository is public and the images hold no secret).
   After the change, _check:_ the server pulls one image by digest without credentials.
5. **Memory gate** (see [Memory](#memory)). When it is not met, show the owner the figures; the first
   deploy waits.
6. **Secrets.** In the deployment's encrypted secret store: the superuser's password, the five role
   passwords, `C3_MASTER_KEY` and its id, `WEB_FORM_SECRET`, and later the session secret (P0-02c part 2)
   and the counters' secret (P1-12). Each is 32 random bytes; nothing of them is written anywhere but the
   deployment's environment.
7. **DNS. Waits for the owner's word.** Show every record to be made, with its type, name, value and time
   to live: the application's host and the preview host (A, and AAAA when the server has an IPv6 address),
   neither proxied by the content-delivery network. After his yes, the records are made. _Check:_ each name
   resolves to the server from two outside resolvers.
8. **The compose application.** In the platform-as-a-service, a compose application named after
   `DEPLOYMENT` in a project of its own, with `infra/compose/server.yml` of the commit as raw text; its
   environment from the secret store and the deployment's values, with `WEB_HOST` set to the preview host;
   `IDP_OUT_DIR` made on the server, owned by uid 1000, mode 700. _Check:_ the environment holds every
   variable of `server.env.example`; nothing is deployed yet.
9. **First deploy. Waits for the owner's word.** Show the commit, the five digests, the CI run and the memory
   figures. After his yes, deploy. _Check:_ the logs of `bootstrap` and `migrate` show exit 0, the mark
   `staging`, the count of migrations applied and the keys added or skipped; the running image ids equal the
   digests; the four lasting services are up; `verify` prints only `ok`. _Check from outside:_ the outside
   probes of [The checks after a deploy](#the-checks-after-a-deploy) on the preview host and the
   application's host.
10. **Seed.** `docker compose --profile seed run --rm seed` in the compose application's directory.
    _Check:_ the counts of the first run (8 people, 1 season, 4 assignments, 2 pages); run again, 0 of each.
11. **The server-side pieces**, kept in the server's own infrastructure repository: the site probe's entries
    for both hosts (expecting `"service":"web"` and `"service":"app"`, never restarting the platform), the
    container probe of the worker and the database, the timer of `backup` and the job that takes the copies
    off the server ([Copies](#copies-and-their-restore)), the weekly report's entry, and the deployer,
    switched off. _Check:_ the site probe passes for the hosts that have a route; `backup` run once by the
    timer's own command exits 0, the off-site storage holds its directory, and `restore --check` of that
    directory, brought back from there and put [in the place of the server's own](#the-rehearsal-each-quarter),
    exits 0.
12. **Pause the automatic deploy** of the site the public host shows today. _Check:_ the poller's log no
    longer names it.
13. **The switch. Waits for the owner's word.** Show the time, the steps and the undo. After his yes: record
    the present application's domains, port, status and image in the operator's private notes; remove its
    domain; stop it (not delete it); set `WEB_HOST` to the public host and deploy. _Check from outside:_ the
    public host answers `/healthz` with `"service":"web"` over a valid certificate, `/` answers 200 with
    `noindex`, and the HTTP address redirects to HTTPS. The gap between removing the old domain and the new
    router is under a minute.
14. **Remove the preview host. Waits for the owner's word.** Its route went with the change of `WEB_HOST`.
    Show the record to be removed (it was in the list of step 7). After his yes, it is removed, with its
    probe entry. _Check:_ the name no longer resolves.
15. **Probe and report entries for the switch.** The previous site's probe entry and data-mount entry are
    removed; the platform's stay. _Check:_ the next probe run and a preview of the weekly report show no
    missing site and no missing mount.
16. **Outside probes and abuse tests**: the checks of [The checks after a deploy](#the-checks-after-a-deploy)
    from outside, the abuse tests and the restore drill.
17. **Identity provider, dry run.** The owner makes, in the provider's console, a machine-to-machine
    application with Management API access for the platform; its id and secret go into the secret store and
    the environment. Then `docker compose --profile idp run --rm idp-provision --dry-run` with
    `IDP_INSTANCE=shared`. **Waits for the owner's word:** show him the report, resource by resource and
    field by field, each marked `owned` or `instance-wide`, with what each instance-wide field would change
    for his other applications; he names the fields he approves. _Check:_ the run sent no write (the
    provider's audit log or the script's count).
18. **Identity provider, real run. Waits for the owner's word.** Show the run to be made, with exactly the
    fields he approved in `--instance-wide <names>` and the owned resources it writes. After his yes, run.
    _Check:_ exit 0; a second run reports every resource unchanged; the credentials file holds the three
    values, none of them `null`: the application's id, its secret and the webhook's signing key. On the
    provider's version 1.46.0 and later the secret is the application's secret named `platform-app`, which
    the first run makes (the report's `application-secret` line, `created`) and later runs take again;
    a secret made by hand under another name stays valid until it is removed in the console. The values go
    into the environment (`IDP_APP_ID`, `IDP_APP_SECRET`, `IDP_WEBHOOK_SIGNING_KEY`) and the secret store,
    and the file is then deleted.
19. **Sign-in opens** when the session of P0-02c part 2 is built and deployed, and not before: with the
    invented test accounts and `APP_SIGNIN_ALLOWED_SUBS` set to their ids and the owner's own account's id.
    Until this step the deployment is the public site, the worker and the application's health answer.
20. **Switch the deployer on. Waits for the owner's word.** Show the change and what the deployer's dry run
    would deploy. After his yes, apply. _Check:_ a commit that changes only documentation and passes CI is
    deployed within 10 minutes and mailed.

**Undo of the switch**, at any time after step 13: set `WEB_HOST` back to the preview host while its record
exists, and afterwards to a placeholder host that has no record (no record is made for the undo), and
deploy; give the previous site's application its domain again and start it; restore its automatic deploy;
put its probe and mount entries back. The platform's database and volumes are untouched by the undo.

## Later deploys

Once the owner has approved the first deploy and the switching on of the deployer, a later staging deploy of
a commit that passed its gates needs no further word. Production deploys always do.

Later deploys are pulled by the server, not pushed by CI. A timer of the server (every 5 minutes) asks the
public Actions API for the newest successful run of `ci.yml` on `main`, with `If-None-Match`; a run's
success covers every job (`check`, `browser`, `images`, `compose`). For a newer commit it resolves the five
images of that commit to digests at the registry without credentials, takes `infra/compose/server.yml` of
that commit, runs `backup`, writes the file and the five image variables into the compose
application through the platform-as-a-service's API on the loopback address, deploys, waits for a final
status, compares the running containers' image ids with the digests, probes both hosts' `/healthz`, and mails
the outcome. On a failed probe it deploys the previous file and digests again and mails that it did.

It never deploys a commit older than the deployed one and never retries a commit that failed. By hand, its
`--dry-run` prints what it would deploy, and `--commit <sha>` deploys one commit, which is how a rollback to
an older commit is made. No secret of the server goes to GitHub.

## The seed and a reset of staging

The seed is run by hand, once after the first deploy and again after a reset; it is never a step of a
deploy. It refuses a database that holds rows it did not write, and testers on staging write such rows, so
as a step of every deploy it would stop every deploy after the first tester's row.

```sh
docker compose --profile seed run --rm seed
```

It prints the counts it wrote: 8 people, 1 season, 4 assignments and 2 pages on a fresh database, 0 of each
on a second run.

A reset gives staging a fresh database. It permanently deletes what testers wrote there, so it **waits for
the owner's word**:

1. Take a copy: `docker compose --profile backup run --rm backup`.
2. Stop the deployment, then remove its volumes `<deployment>-pg-data`, `<deployment>-files-private` and
   `<deployment>-files-public`, so that no stored file outlives its row.
3. Deploy the same commit again: `bootstrap` makes the roles, the database and the mark; `migrate` applies
   every migration and adds the data keys under the same master key.
4. Run the seed. _Check:_ its first-run counts, then `verify` prints only `ok`.

## The checks after a deploy

On the server, after every deploy:

- **The one-shot steps.** `docker compose logs bootstrap migrate`: both ended with code 0; the log names the
  mark, the count of migrations applied and the keys added or skipped. No line holds an address, a password
  or a key.
- **Digests and age.** For each service, the running container's image id
  (`docker inspect --format '{{.Image}}' <container>`) equals the id of the image the deploy named
  (`docker image inspect --format '{{.Id}}' <image@digest>`), and its start time is after the deploy began.
  A deploy is read from these, not from the platform-as-a-service's status.
- **The stack's shape.** `docker inspect` of the deployment's containers: `web`, `app` and `worker` run as a
  user other than root, with a read-only root and the memory limits of the file; `db` is attached to the
  internal network only; no container publishes a port; the restart policy is `unless-stopped`; no container
  has a health check.
- **The roles.** `docker compose --profile verify run --rm verify` prints one `ok` line per check and exits 0.
- **The probes.** The server's site probe reads `/healthz` of both hosts through the reverse proxy and
  expects `"service":"web"` and `"service":"app"` in the body; its container probe reads the worker's and the
  database's state (running, not ended by the memory limit, restarts not growing).

From a machine outside the server and outside the owner's private network:

- Both hosts answer `/healthz` with their service's name over HTTPS with a valid certificate, and their HTTP
  address answers a redirect to HTTPS.
- Answers carry `Strict-Transport-Security`, `X-Content-Type-Options`, `Content-Security-Policy` and, on
  staging, `X-Robots-Tag: noindex, nofollow`; `/robots.txt` of the public host disallows everything and a page
  of the public site carries `noindex`.
- A port scan of the server's address shows the same open ports as the baseline; a TCP connection to 5432 is
  refused or dropped.

The abuse tests, each with its positive control, are acceptance 14 to 18 of
[slices/P0-07.md](slices/P0-07.md): the path form `//x/%2e%2e/`, the proxy's limits, forged forwarding
headers, a foreign `Origin` and the intrusion blocking. The restore drill is `restore --check` of a copy brought
back from the off-site storage (below).

## Copies and their restore

A copy is one directory of the volume `<deployment>-backups`, named by the UTC moment it was begun:

```text
20261223T031500Z/
  database.dump           the database, pg_dump's custom format, taken as backup_ro
  files-private/          the private store, file by file
  files-private.sha256    the sum of each of its files, as sha256sum --check reads it
  files-public/           the public store
  files-public.sha256
  manifest.json           moment, last migration, commit, mark, counts, size and SHA-256 of each part
```

The manifest is written last and the directory is renamed into place, so **a directory without a manifest, or
one whose name begins with a dot, is no copy**.

A copy does **not** hold `C3_MASTER_KEY` or any other secret of the deployment. Without that key the medical,
guardian and pastor details in the copy stay closed for good: the store of secrets is part of every restore.
Nor does it hold the database of the sign-in service or of the chat, which the server copies as it copies its
other services.

### Every night, and before every production deploy

```sh
docker compose --profile backup run --rm backup
```

A timer of the server runs it in the compose application's directory, once a night, and mails the caretaker
whenever it does not exit 0; the deployer runs it before it writes a new file. It prints the copy's name and
counts, how many copies were kept and removed, and what no copy holds. It stops without touching anything
when another run holds the lock, or when the disk has no room for twice the last copy (for the first one, twice
the database and the stores). How it ended is recorded for the panel's **System** page and the health email,
which warn when the last good copy is older than 36 hours or the latest failed.

It then keeps the newest copy of each of the last 30 days and of each of the last 12 months, every copy of the
last 24 hours, and the newest whatever its age. Erased data has left the copies within 12 months. Each copy is
whole, so the volume grows to some 42 times one copy: compare that with the free disk after the first week.

### Off the server

A copy on the disk of the server it copies is lost with it. Taking the copies elsewhere is the server's own
work, in its infrastructure repository. After each `backup` that exits 0 it must:

1. Read the volume's directory, `docker volume inspect --format '{{.Mountpoint}}' <deployment>-backups`, as
   root and read-only, and take only the directories that hold a `manifest.json` and whose name begins with no
   dot.
2. Encrypt before anything leaves the server, with a key that is kept in the store of secrets and with a second
   person, never on the server alone: the dump holds everybody's personal data in the clear, all but the
   sealed answers.
3. Send to storage of another company or place, with credentials that can add and not delete, so that whoever
   takes the server does not take the copies too.
4. Keep no more there than 30 daily and 12 monthly copies: the privacy notice says that erased data leaves the
   copies within 12 months, and that counts there as well. The removal is the storage's own rule or is made
   from another machine, and reaches the versions the storage keeps of what was deleted.
5. Say when it fails, and when the newest copy there is older than two days.

### The rehearsal, each quarter

```sh
docker compose --profile restore run --rm restore restore --check 20261223T031500Z
```

It checks every sum, restores the dump into a scratch database on the same server that no role of the platform
may enter, compares its counts with the manifest's, drops it and prints one line. The site stays up; the
database's disk needs room for a second database meanwhile. A run that was cut short leaves a database named
`restore_check_…`, which the next run drops.

Once a year, and for the first launch, rehearse with a copy that was brought back from the off-site storage and
decrypted. **First move the server's own directory of that name out of the volume**: `cp -R` onto a directory
that is there puts the new one inside it, and the command would read the server's own. Then put the one that
was brought back in its place, owned by uid 1000, and give the command its name. Afterwards remove it and move
the server's own back. The command refuses a directory that holds anything beside the six parts of a copy.

### Restoring for real

Into a new, empty database and empty stores only; the command refuses anything else, a copy of another
environment, and one of a later version than the image.

#### On the server that is still there

To go back behind a migration, or on to a new major version of PostgreSQL. **Waits for the owner's word**: going
back loses everything written since the copy, and the volumes removed at step 5 are gone for good. The site is
down from step 1 to the end.

1. With the images and the compose file that are running still in place: `docker compose stop web app worker`,
   and, if the database still answers, `docker compose --profile backup run --rm backup`. _Check:_ exit 0. For a
   new major version this is the copy to be restored; for a way back it is what was written since.
2. `docker compose --profile restore run --rm restore restore --check <copy>`, with the copy to be restored, and
   see that same copy in the off-site storage. _Check:_ it exits 0, and the copy is there. Without both, stop
   here.
3. `docker compose down`, never with `--volumes`, which would take the copies too.
4. Put in place the compose file and the image digests of the version to return to, or of the new one. The
   secrets stay as they are, `C3_MASTER_KEY` above all.
5. Remove three volumes, these and no other:

   ```sh
   docker volume rm <deployment>-pg-data <deployment>-files-private <deployment>-files-public
   ```

   **Never remove `<deployment>-backups`**: it holds the copies. _Check:_ `docker volume ls` still lists it, and
   none of the three.

6. Go on at step 2 of the steps below.

#### The steps

On a new server, with the environment from the store of secrets and the image digests that were running:

1. Make the volume, `docker volume create <deployment>-backups`, and put the copy's directory into it; the
   volume's own directory and everything in it belong to uid 1000.
2. `docker compose up --detach db`, then `docker compose run --rm bootstrap`: the roles and an empty database.
   _Check:_ it ends with `bootstrap done`.
3. `docker compose --profile restore run --rm restore restore <copy>`. _Check:_ exit 0, and the counts it prints
   are the manifest's. One runs at a time: after a lost connection the first may still be running, which
   `docker ps` shows, and a second answers `another restore is running`.

   A run that fails before the dump is in leaves the database and the stores empty, and may be run again. A
   run that says the counts differ has filled both, and so has one after which the next says that the database
   is not empty; one that was killed may have left files in the stores. After any of these run
   `docker compose down`, remove the three volumes named above, and begin again at step 2, once
   `restore --check` has passed the copy.

4. `docker compose run --rm migrate`, then `docker compose --profile verify run --rm verify`. _Check:_ every
   line is `ok`.
5. Before the worker starts, look at what waited at the moment of the copy, the messages and then the jobs of
   the queue:

   ```sh
   docker compose exec db psql --username postgres --dbname platform \
     --command "select kind, count(*) from email_outbox where state = 'queued' group by kind"
   docker compose exec db psql --username postgres --dbname platform \
     --command "select kind, state, count(*) from job where state in ('pending', 'running') group by kind, state"
   ```

   The messages go out and the jobs run when the worker starts, though some had been sent or done already,
   after the copy was taken. Whether they may is the owner's decision. If he says yes, go on. If he says no,
   leave `MAIL_SMTP_HOST` and the three `PUSH_VAPID_…` settings empty at step 6, so that no email and no
   push leaves the server: the messages stay queued, new ones wait behind them, and the jobs that write to
   nobody run, the drawing of a season's pictures that the copy lacks among them. Then call the developer,
   who removes with the owner what must not go out before the settings are put back.

6. `docker compose up --detach`, and the checks after a deploy.
7. Repeat, from the list on the private sheet, every erasure carried out since the copy's moment.

## Memory

The limits fit a server of 2 GB that runs other services. Each Node heap is held under its container's
limit by `NODE_OPTIONS`, which the file sets:

| Service                     | Limit   | Heap    | Notes                                                             |
| --------------------------- | ------- | ------- | ----------------------------------------------------------------- |
| `db`                        | 192 MiB | —       | Shared buffers 32 MB, 40 connections.                             |
| `web`                       | 160 MiB | 96 MiB  |                                                                   |
| `app`                       | 192 MiB | 128 MiB | Uploads are outside the heap; large ones share a room of 27 MiB.  |
| `worker`                    | 256 MiB | 128 MiB | The image library's memory is outside the heap; its cache is off. |
| `backup`, `restore`         | 192 MiB | 96 MiB  | PostgreSQL's program runs beside Node in the same container.      |
| each other one-shot service | 128 MiB | —       |                                                                   |

The four lasting services may hold at most 800 MiB together; CI's compose check fails a file whose limits
pass it. Idle use on the server was not measured when the limits were set.

Before the first deploy:

1. The idle memory of `web`, `app` and `worker` on the commit to deploy, from its CI run's summary.
2. On the server, read-only: `free -m`, `MemAvailable` and `SUnreclaim` from `/proc/meminfo`, swap in use,
   `docker stats --no-stream` of every container, and the peak of the server's memory history over the last
   seven days.
3. The gate: the first deploy goes ahead when the seven-day minimum of available memory, less twice the sum
   of the three CI figures and less 64 MiB for PostgreSQL, stays above 300 MiB. When it is not met, the
   figures are shown to the owner with what could be stopped, and the first deploy waits.
4. After one hour and after 24 hours: `docker stats` of the four lasting services, `OOMKilled` and
   `RestartCount` of each, swap in use against step 2, and `SUnreclaim` against the server's recorded
   baseline.

A worker ended by its limit is started again, and its job returns through its lease, then ends `dead` after
its attempts. A very large image may need more than the worker's 256 MiB; P1-04, the first slice with an
upload route, measures it.

What failed among the pictures of a season is kept in the worker's memory alone. One whose drawing takes the worker
past its limit is therefore begun again after each start, and the emails and every other job stop with it: when
`OOMKilled` comes back within a minute of a start, remove the photograph chosen last, in the season's part "Pictures
to share".

## Behind a content-delivery network

Until a deployment's records are proxied by the content-delivery network, they point at the server directly,
`PROXY_IP_DEPTH` is `0`, and the trusted proxies are the edge network's subnet. Staging's were switched on
24 December 2026, by the steps below; production's are not. The three values stay in the deployment's `.env`: a
deploy replaces the digests in it and nothing else.

1. **Waits for the owner's word.** Show both records to be switched to proxied, and the zone's settings as
   read (the origin's certificate mode, bot settings, cache rules). Nothing is changed before his yes.
2. Set `WEB_TRUSTED_PROXIES` and `APP_TRUSTED_PROXIES` to the edge network's subnet plus the network's
   published ranges, as the server's inventory lists them, and `PROXY_IP_DEPTH=1`. The network's rule leaves
   exactly the visitor in `X-Forwarded-For`, and the reverse proxy keeps that header from the network's ranges
   only; the platform reads the rightmost entry that lies in no trusted range.
3. Proxy both records. A cache rule bypasses the cache for the application's host; the public site keeps the
   network's default, which caches no HTML. It does keep the files of `/files/` by their extension, for as long as
   their own header says: an hour. No rule of the network may keep them longer, since a photograph or a PDF taken off
   the site is readable at its address until the network lets its copy go.
   **Clear once.** Until 2027-01-02 that header said a year. On a deployment that stood behind the network before the
   release that says an hour, staging among them, clear the network's cache of the public host's `/files/` once after
   that release is out (by that prefix, or the whole cache of the zone where the network has no clearing by prefix):
   what it took in before keeps its year otherwise. _Check:_ the next answer for one file is no hit and carries
   `max-age=3600`. A deployment proxied after that release has nothing to clear. A browser that took a file in before
   keeps its own copy; nothing here reaches it.
4. The origin keeps its own certificates, which the network checks in its strict mode. Origin pulls carry
   the network's client certificate; when the server requires that certificate, the platform's routers are
   covered by the reverse proxy's default TLS option with no change to the compose file.
5. Repeat the outside probes and abuse tests through the network. _Check also:_ direct connections to the
   server's address with either host fail the handshake once the client certificate is required; the
   proxy's limits count two outside addresses apart; the cache status of the application's host is never a
   hit.
6. When the network's ranges change, the trusted proxies change with the server's inventory, by hand.
7. With `PROXY_IP_DEPTH=1`, visitors who reach the server's address directly share one limit of the proxy's, until
   the client certificate of step 4 is required.

Behind the network, the server's intrusion blocking no longer bans visitors, whose connections come from the
network's addresses; the network's own rules take that place.

## What production adds

Production runs the same compose file and the same images on the organisation's own server, with other
settings. Nothing built for staging has to be undone. It adds:

- The server's own infrastructure: the probes, the timer of `backup` and the encrypted copies elsewhere
  ([Copies](#copies-and-their-restore)), the deploy step (production deploys wait for the owner's word, so the
  deployer runs there with `--commit` only), and write-ahead-log archiving in the months registration is open.
- An identity provider of its own, provisioned with `IDP_INSTANCE=own`, with its own bot check keys, mark
  setting and SMTP connector. No account, passkey or record of staging is carried over.
- `APP_SIGNIN_ALLOWED_SUBS` unset, `PROXY_ROBOTS_TAG` empty, `WEB_ROBOTS=index`, the statistics settings, the mail
  relay, and, as each is ready, web push, the exchange rates and the chat.
- A database bootstrapped with `PLATFORM_DB_ENVIRONMENT=production`, which writes no mark, and its first
  System Admin made by `first-admin`, never by the seed; everyone after them is given a role in the panel.
- The mail records and the cut-over of P1-17.

### The first production deploy

From an empty server to the first sign-in. The steps run in this order, each check is read before the next step
begins, and a step marked **Waits for the owner's word** shows the owner what it will do first. The commands
run in the compose application's directory, with the deployment's project name.

1. **The commit.** One that has run on staging for a week, its CI green. _Check:_ the run's summary holds five
   digests; the list of [hardening.md](hardening.md) holds nothing open that guards people's data; the owner has
   approved the legal texts.
2. **The server.** Docker with its compose plugin, a reverse proxy with an ACME resolver, a middleware
   `redirect-to-https@file` and a network for applications, a firewall, updates that install themselves, and
   the caretaker's own key. _Check from outside:_ only the ports of the proxy and of the administration answer.
3. **Room.** _Check:_ the gate of [Memory](#memory) on this server, and free disk of 50 times what the database
   and the files of a season are expected to take: the copies on the server are 42 of them.
4. **Secrets**, new ones, none of staging's: those of step 6 of the first deploy, `APP_SESSION_SECRET`,
   `APP_FORM_SECRET`, `RATE_COUNTER_SECRET`, `MAIL_ADDRESS_SECRET`, the web push pair and the key of the off-site
   copies. _Check:_ a second person opens the store and finds `C3_MASTER_KEY` and its id there.
5. **DNS and mail records. Waits for the owner's word.** The application's host, the sign-in service's host and
   the preview host lead to the server; the public host stays with the old site until step 14. The sending
   domain gets the mail provider's records. _Check:_ each name resolves from two outside resolvers, the
   provider says the domain is verified, and the old mailboxes still receive.
6. **The sign-in service**, installed by the server's own setup, with a database of its own and that database in
   the server's copies. _Check:_ its address answers over a valid certificate, and its administration does not
   answer from outside.
7. **The compose application**: `infra/compose/server.yml` of the commit, the five digests, the settings of
   production (above), but the preview host in `WEB_HOST` and `WEB_ORIGIN`, `noindex, nofollow` in
   `PROXY_ROBOTS_TAG` and `WEB_ROBOTS` empty until step 14; `IDP_OUT_DIR` made for uid 1000, mode 700.
   _Check:_ `docker compose config --quiet` exits 0, and `PLATFORM_DB_ENVIRONMENT` is `production`.
8. **Provision the sign-in service. Waits for the owner's word**, who first makes the application the script
   signs in as (step 17 of the first deploy).

   ```sh
   docker compose --profile idp run --rm idp-provision --dry-run
   docker compose --profile idp run --rm idp-provision
   ```

   The application's id, its secret and the webhook's key go from the credentials file into the environment and
   the secret store, and the file is deleted; the id and the secret of the application that reads second
   factors (`IDP_READER_APP_ID`, `IDP_READER_APP_SECRET`) go there as well. _Check:_ a second dry run reports
   every resource unchanged, and none of the values is empty.

9. **Deploy. Waits for the owner's word.** `docker compose pull`, `docker compose up --detach`. _Check:_ the log
   of `bootstrap` says `mark none`; that of `migrate` counts the migrations and one key for each kind of sealed
   answer, and does not say `no master key`; `docker compose --profile verify run --rm verify` prints only
   `ok`; the worker's log says neither `mail lane off` nor `notices off`.
10. **The first copy, and its rehearsal**, before the database holds anyone. `backup`, then `restore --check` of
    the name it printed; then the server's timer and the job that takes the copies off the server. _Check:_ both
    exit 0, and the copy is brought back from the off-site storage, decrypted, put
    [in the place of the server's own](#the-rehearsal-each-quarter), which holds the same name, and passes
    `restore --check` again.
11. **The first account.** The person who will be the first System Admin opens `/auth/sign-in` on the
    application's host and signs in once, with their own address. They have an account and no person yet, so
    the portal has nothing of theirs to show. The caretaker reads the account's id in the sign-in service's
    administration, on that user's page. _Check:_ the address on that page is the one the person says is theirs,
    read to each other by voice.
12. **The first System Admin. Waits for the owner's word**, who names the person in writing.

    ```sh
    docker compose --profile first-admin run --rm first-admin \
      first-admin --account <account id> --given-name <name> --family-name <family name>
    ```

    _Check:_ it exits 0 and says the role waits; run again, it refuses and says that someone waits for it.

13. **The first sign-in of staff.** The person opens `/account/second-factor` on the application's host, adds an
    authenticator app or a passkey, comes back to that page signed in with it (it lists the role as active), and
    then opens `/admin`. In this order: while the role waits, `/admin` answers that the account has no access
    and does not ask for a second factor. _Check:_ the panel opens for them; **Audit trail** shows
    the entry `role_assignment.grant.first_admin` by the system `instance` and then the activation. They
    invite a second person to the role the same day (**Roles**): two hold it from here on.
14. **The switch. Waits for the owner's word.** Before it, the texts, the season and the pictures are in the
    panel and the preview host shows them. Then steps 13 to 16 of [The first deploy](#the-first-deploy): the
    public host in `WEB_HOST` and `WEB_ORIGIN`, with `WEB_ROBOTS=index` and `PROXY_ROBOTS_TAG` empty, the preview
    host's removal, the probes, the checks and the abuse tests from outside; and `idp-provision` once more,
    since it writes the public site's origin at the sign-in service. _Check:_
    `/` of the public host answers without `noindex`, `/robots.txt` allows it, and the old mailboxes still
    receive.
15. **The first night.** _Check, the next morning:_ the copy of the night is on the server and in the off-site
    storage; the health email has come to the second System Admin; the figures of [Memory](#memory), step 4, are
    on the private sheet with the versions that run. The platform keeps an address of whoever accepted an
    invitation or applied, so the first System Admin, who did neither, gets no email from it yet.

When the only System Admin is gone, the same command with `--admin-gone <reason>` is the way back: the handbook's
[recipe](handbook.md#the-only-system-admin-is-gone).
