# Architecture

## 1. Shape

One repository with npm workspaces. Three services of its own, a chat service consumed as packages, and the
identity provider share one PostgreSQL server.

| Service | What it is | Rules |
|---|---|---|
| `web` | The public site. Astro on the Node adapter. | No sessions and no session cookie. Its database role reads published content and calls three insert functions (contact message, newsletter request, anonymous counter). It can reach no personal data. Responses are cacheable. |
| `app` | Applications, portal and administration. Astro on the Node adapter. | Holds sessions. Every authorisation decision for the platform is made here. Pushes live notifications to open pages over server-sent events. |
| `worker` | Background jobs. | Email delivery, digests, campaigns, newsletter, social sync, exchange rates, image processing, the pictures of a season that people share, exports, scheduled season changes, retention, the health report. The queue lives in PostgreSQL; there is no Redis. |
| `chat` | The chat service on its own origin. | Its client, interface, WebSocket gateway and database. Built from packages published by the chat's own repository. See [06-chat.md](06-chat.md) §3.1. |
| `postgres` | PostgreSQL. | Separate databases for the platform, chat, the identity provider and analytics, each with its own roles. |
| `idp` | Logto, self-hosted. | An instance dedicated to this deployment (section 4). |
| `analytics` | Umami. | Cookie-less page and event statistics. |

Two separations are deliberate. `web` is apart from `app` because the public site is the surface anyone can
attack: a flaw there must not reach applicants' data, and a deploy or failure of the portal must not take the
public site down. `chat` is apart from `app`, on another origin, because the place where message keys live must
not share a page with staff-written content and uploads.

```
apps/web        public site
apps/app        applications, portal, administration
apps/worker     jobs
packages/db     Drizzle schema, SQL migrations (roles, row security, records), seed with invented data
packages/core   domain logic: seasons, permissions, money, people, consent
packages/forms  form definitions, validation, rendering
packages/i18n   dictionaries (en base, ro, es) and locale resolution
packages/email  templates and the mailer
packages/ui     instance theme and shared Astro components
infra/          container files, compose files, CI workflows, the environment template
tests/e2e       browser tests
docs/           this plan, later the living documentation
```

## 2. Stack rules

- Astro, TypeScript, Tailwind and GSAP at their newest releases; Node at the newest LTS. Where a tool blocks a
  new major, use the newest version that tool accepts for that tool only and write down why and when to revisit.
- PostgreSQL with Drizzle ORM. Zod at every input boundary.
- No client framework in `web` or `app`: interactive pieces are Astro components with plain TypeScript. React
  exists only inside the chat client, a separate application on its own origin. *(A-02)*
- Code shared with the owner's other repositories arrives as versioned packages, never as copies: the Logto
  session helper, the design system and its web config, the calendar-file generator (pinned by git tag), and
  the chat packages (from the package registry, under names that do not identify their origin). A change one of
  them needs is made in its own repository first, released, then consumed here (section 14).
- The repository must stay forkable: a fresh clone with the seed runs as a demo organisation with invented data.
- English is the base language of keys, code and documentation.
- Comments, commit messages and documentation describe what was changed and why. They never assert that
  something works or was verified.

## 3. Request handling

- Authorisation is centralised: one `authorize(actor, permission, scope)` in `packages/core`, one guard per
  route. A route manifest lists every route of `app` with its guard; a test fails the build when a route is
  missing from it, and a matrix test calls every route as every role and compares with the expected status.
- Cross-site request forgery: Astro's built-in origin check is replaced by a middleware that compares the
  `Origin` (or `Referer`) host with the forwarded host and the configured public origin, because behind the
  reverse proxy the built-in check rejected legitimate posts in the owner's earlier projects.
- Long-lived connections (server-sent events in `app`, the WebSocket in `chat`) are opened only for an exact
  `Origin` match. The WebSocket additionally needs a single-use ticket.
- Redirect logic lives in middleware, never in a page's frontmatter (the Astro checker skips a top-level
  `return`, so mistakes there ship unnoticed).
- Content Security Policy: Astro's hash-based policy for scripts and styles, plus response headers for the
  directives a meta policy cannot carry (`frame-ancestors`, `form-action`, `base-uri`). `form-action` allows the
  PayPal host on pages with the donate button. `app` allows the chat origin as a frame. No inline `style`
  attributes.
- Rate limits at three levels: the reverse proxy (per address, on sign-in and form routes), an in-process token
  bucket (per address and per account), and counters in PostgreSQL for limits that must survive restarts.
- The session cookie is host-only on the `app` host (`__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`).
  The public site sets two functional cookies, each when somebody chooses and for one year: `lang`, the language,
  and `appearance`, the word `light` or `dark`. `app` sets an `appearance` of its own; without one the colours
  follow the device ([P1-23](../slices/P1-23.md), section 6). It also sets `keys`, the word `off`, for one year,
  while somebody has its shortcuts of one key turned off. All are host-only, `HttpOnly` and `SameSite=Lax`.

## 4. Identity

- A Logto instance of its own, at `auth.<domain>`, with its database on the shared PostgreSQL server. Sign-in
  methods, languages, bot check and branding apply to a whole Logto instance, so sharing one with unrelated
  applications would change their sign-in too. *(A-21)*
- Sign-in: email plus one-time code. Passkeys can be added by the user afterwards. Social sign-in can be switched
  on later in the console without code changes.
- Bot check (Turnstile), blocklist of disposable email domains, identifier lockout and the built-in limit on
  verification messages are enabled at the identity provider.
- Staff need a second factor. The platform checks it, because the provider does not know who is staff: a staff
  permission is refused unless the account has a second factor enrolled, and the provider challenges enrolled
  accounts at every sign-in. The platform keeps the answer per account, compares it with the moment the
  session signed in, and asks again after the provider's webhook
  ([03](03-data-and-permissions.md) §4). Sensitive actions (exports, role changes, deletions) also need a
  recent sign-in.
- Authentication is the identity provider's job; authorisation is not. Roles, scopes and delegation live in the
  platform database, so they can be scoped to seasons and teams, audited and cloned. The provider's own role and
  organisation features are not used.
- The instance is configured by an idempotent provisioning script through the Management API: applications
  (registered as first-party), sign-in experience, languages (en, ro, es), terms and privacy links, bot check,
  blocklist, the SMTP connector and its localised templates, webhooks (user deleted, suspended, data updated).
  Nothing is configured by hand in the console, so a rebuilt instance or a move to another domain is one run.
- The "Powered by Logto" mark is hidden the way the owner's existing instance does it (the `hide_logto_branding`
  setting of the sign-in experience), applied by the provisioning script. *(D-05; note in 09-decisions.md)*
- Passkeys are bound to the provider's domain. Real users are created only on the final domain; staging runs
  with invented accounts.
- Sessions use the owner's Logto helper package with its PostgreSQL session store (released at v0.3.1, D-50; the platform takes v0.4.1 since 2026-12-11).
- A person record exists for every human; an account is linked to it by the provider's user id. An imported
  person without an account is linked when someone signs in with the same verified email.

## 5. Files

- One `BlobStore` interface. Default driver: a directory on a named volume. An S3-compatible driver exists for
  later growth. Nothing depends on which one is active.
- Private by default. A private file is served only by an `app` route that checks permission, with
  `Content-Disposition`, the stored content type and `nosniff`. Published public assets are copied to a public
  prefix with content-hashed names, and a cache keeps one for an hour, so that a file taken off the site leaves a
  network in front of it within the hour (until 2027-01-02 it was a year).
- Uploads: size limits per kind, type decided from the file's first bytes against an allowlist, a SHA-256 of the
  content, images re-encoded (EXIF and location removed) into responsive AVIF and WebP by the worker. Video is
  linked, not hosted, except the short home-page loop, which is a prepared asset.
- The pictures of the season on the home page (its link preview, story, post and square, in each style and language)
  are JPEG files the worker draws into the public store, named by the digest of their bytes. Their rows are
  written before their files; which of them a visitor may see is asked of a view at each request, and they are
  cached for an hour, so that a photograph taken off the site takes its pictures with it
  *(docs/slices/P1-21.md)*.

## 6. Email

- One `Mailer` with SMTP and HTTP drivers; the provider is configuration. The identity provider sends its codes
  through the same provider over SMTP.
- An outbox table and a worker lane with priorities: sign-in and transactional first, then digests, then
  campaigns and newsletters. Throttling, retries with backoff, a daily budget guard that keeps capacity for
  sign-in codes when the provider has a daily cap.
- Bounces and complaints arrive by webhook and feed a suppression list. Campaign and newsletter messages carry
  `List-Unsubscribe` headers and a one-click link.
- Provider facts read on 2026-11-25: Resend's free plan allows custom domains and SMTP but 100 messages a day
  and 3,000 a month; its Pro plan has no daily cap. Brevo's free plan allows 300 a day. Amazon SES charges cents
  per thousand. The sending domain needs SPF, DKIM and DMARC records. *(I-05, I-06)*

## 7. Jobs

A PostgreSQL-backed queue with scheduled jobs. Jobs are idempotent. A job that acts for a person runs under
that person's access context; one with no person behind it runs under a named system context
([03](03-data-and-permissions.md) §3). Schedules: exchange rates daily, social sync hourly in season, season
auto-advance every few minutes, digests daily, token refresh for the social accounts weekly, retention daily,
the health report.

## 8. Live updates

`app` pushes in-app notifications and badge counts to open pages over server-sent events. Chat has its own
WebSocket on the chat origin. Background delivery to a closed app is web push.

## 9. Installable portal

Manifest and service worker on the `app` host: a precached shell, runtime caching for resources marked
"available offline", background sync queues for the writes listed in OFF-03, and web push. The public site has
no service worker. The chat frame keeps its own offline store on its own origin.

## 10. Integrations

| Integration | Approach |
|---|---|
| Instagram and Facebook | The official interfaces with the organisation's own accounts and tokens, under the access level that needs no app review for accounts the app's administrators own. A scheduled job copies posts and images into the platform. Long-lived tokens are refreshed before they expire and a failure raises an alert. These access facts come from search results on 2026-11-25, not from the provider's pages, which could not be opened; a test with a real app precedes the slice. If that test fails the gallery runs on uploads plus posts added by pasting their links, and the choice returns to the owner. *(A-27, I-07)* |
| PayPal | The hosted donate button the organisation already has, behind a button in the platform's own style. The button id is instance configuration. |
| Exchange rates | The National Bank of Moldova's daily official rates as XML (`bnm.md/en/official_exchange_rates?get_xml=1&date=DD.MM.YYYY`, fetched without a key on 2026-11-25). |
| Receipt codes | Decoded on the phone; details in [07-finance.md](07-finance.md). The server never calls the tax authority's site. |
| Receipt reading | One provider behind an interface, processing in the EU; chosen in phase 3 on real receipts. The one built is off, and does not promise the EU (P-294). |
| Photo albums | A link per team and season to the external album. No interface or embed was found for the service in use on 2026-11-25. |
| Calendars | `.ics` files and feeds generated by the owner's calendar-file generator, published as a package. |

## 11. Environments

| Environment | Hosts | Data |
|---|---|---|
| Local | `localhost` ports | Invented data. A fake identity provider from the session helper's testing module. |
| Staging | `kingdomskids.robyrew.com`, and `app.`, `auth.`, `chat.` under it | Invented data only. Never real people. |
| Production | `kingdomskids.org`, and `app.`, `auth.`, `chat.` under it | Real data. Created fresh at launch: no account, passkey or record is carried over from staging. |

Hosts are configuration; nothing in the code names them. The `chat.` host is an addition to the three the owner
listed. *(P-14)*

## 12. Deployment and operations

- Server: one machine in an EU region with at least 4 vCPU, 8 GB of memory and 80 GB of SSD, enough for all
  services of staging and production side by side at this scale. Images are never built on it.
- Containers built in CI, scanned, pushed to a registry and deployed by digest. Images run as non-root with a
  read-only root file system. The database is on an internal network.
- Migrations run as a one-shot step before the new `app` starts, using a programmatic migrator (no build
  toolchain in the runtime image).
- Health is probed from the host over HTTP. Containers carry no exec-based health checks.
- Every stateful service has a named volume. Before each production deploy a database dump is taken.
- Backups: nightly dumps of every database and the file volumes, encrypted, to off-site storage, kept as 30
  daily and 12 monthly copies. Erased data therefore leaves the backups within 12 months. A restore drill is
  part of each phase gate. Write-ahead-log archiving is switched on during the registration window.
- Logs are structured JSON with a request id and without personal data. Job failures, bounce spikes and sign-in
  anomalies raise alerts and appear in the health email.
- A deploy is confirmed by the running image digest and container age, not by the deploy tool's status.

## 13. Local development and continuous integration

- The development machine has no container runtime and no PostgreSQL (measured 2026-11-25). Local work uses a
  PostgreSQL installed with the system package manager *(I-17)*; integration tests need a real PostgreSQL
  because they exercise roles and row security.
- Local gate set, run before every commit: lint, type checks, unit tests, integration tests against the local
  PostgreSQL, browser tests on a phone viewport in WebKit with external hosts blocked.
- CI-only gates: image build, vulnerability scan, the Chromium browser run. They exist from the first push
  *(I-14)*; until then they are recorded as not yet run and are backfilled when CI first runs.

## 14. Upstream prerequisites

| Package | Needed change | Used by |
|---|---|---|
| Logto session helper | A PostgreSQL session store. | `app` sessions. |
| Calendar app | Publish the calendar-file generator (pure functions with recurrence and time-zone support) as a package. | Calendar feeds and downloads. |
| Design system and web config | A release the platform can pin; brand tokens overridden by the instance theme. | Every interface. |
| Chat packages | Packaging under neutral names, then the work of [06-chat.md](06-chat.md) §5. | Chat. |

Each change is made and released in its own repository. Until a release is published, the platform builds
against a local package tarball of it, and the slice that depends on it is marked as waiting for the release.
The repository is pushed, and staging deployed, only once the packages it names can be fetched by anyone.
