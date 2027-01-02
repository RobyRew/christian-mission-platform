# Development

How this repository is set up and how its checks are run. The reasons behind the choices are recorded as
`P-nn` rows in [plan/09-decisions.md](plan/09-decisions.md).

## Requirements

- Node 26, the version in `.nvmrc`. `engine-strict` is set, so an older Node stops `npm ci`.
- npm, as shipped with Node.
- For the browser tests, WebKit as Playwright packages it: `npx playwright install webkit`, run once from
  `tests/e2e`.

## Workspaces

npm workspaces: `apps/*`, `packages/*` and `tests/e2e`. A workspace is created by the slice that first gives
it content, so the list grows with the build _(P-20)_.

Internal packages are named `@platform/<name>`, are private, and export TypeScript source through the
`exports` field of their `package.json`. Nothing is compiled before it is imported: Vite compiles the source
when it builds a service, and Node strips the types when it runs a file directly _(P-19)_. Two rules follow
from that:

- a relative import carries its `.ts` extension (the `no-restricted-imports` rule in `eslint.config.js`);
- only syntax that can be erased is used: no `enum`, no `namespace`, no constructor parameter properties
  (`erasableSyntaxOnly` in every `tsconfig`).

## TypeScript versions

Two compilers are installed _(P-17)_:

| Package        | Version | Used by                                                                                  |
| -------------- | ------- | ---------------------------------------------------------------------------------------- |
| `typescript-7` | 7       | Every type check: `node node_modules/typescript-7/bin/tsc -p <project>`.                 |
| `typescript`   | 6       | typescript-eslint and Astro's checker, which load the compiler's JavaScript API by name. |

To revisit when typescript-eslint and `@astrojs/check` accept TypeScript 7: `typescript` then becomes 7 and the
alias is removed.

## Gates on the development machine

`npm run check` runs every command of the table except the last, in the order of its script. Each can be run
alone.

| Command                    | What it checks                                                                                                                                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`             | ESLint with type-aware rules, zero warnings allowed. The script gives Node a heap of 4 GB: the rules hold the types of every project at once, which is more than Node allows itself on a machine with 8 GB of memory.                                       |
| `npm run lint:theme`       | No colour or pixel value is written out in a source outside the theme, and every root element carries the choice of light or dark. See [The theme](#the-theme).                                                                                             |
| `npm run format:check`     | Prettier. `npm run format` rewrites. The planning set under `docs/plan` keeps its own layout. `private/` and `gitdir/` are left out of the walk itself, not only of the result.                                                                             |
| `npm run check:deps`       | Every declared dependency has a row in [dependencies.md](dependencies.md), and every row has a dependency.                                                                                                                                                  |
| `npm run check:contrast`   | Every listed combination of text and background reaches its contrast in light and in dark, computed from the tokens a page ends up with. It names the set that falls short.                                                                                 |
| `npm run typecheck`        | Per project: `astro sync`, TypeScript 7's `tsc`, then `astro check` for the Astro services and for the packages that hold components (`packages/ui`, `packages/forms`): `tsc` reads no `.astro` file.                                                       |
| `npm run test:unit`        | Vitest: every `*.test.ts` under `apps`, `packages` and `tools`, the integration tests aside. The tests of `packages/forms`, `packages/content`, `packages/home` and the rendering tests of `apps/web` run as projects of their own, under Astro's settings. |
| `npm run test:integration` | Vitest: every `*.integration.test.ts`, against the local PostgreSQL. See [The local database](#the-local-database).                                                                                                                                         |
| `npm run test:e2e`         | Builds the services, starts them, and runs the browser tests in WebKit on a phone viewport.                                                                                                                                                                 |

A file under `src/pages` of an Astro service is a route, so a service's unit tests live in its `test`
directory.

The rendering tests of the public site are the project `web` of the root `vitest.config.ts`
(`apps/web/vitest.config.ts`, built with Astro's `getViteConfig`, as the projects of `packages/forms`,
`packages/content` and `packages/home` are): the files `apps/web/test/**/*.render.test.ts`, which draw the
site's Astro components with the container API, and which the project `unit` leaves out. The gate
`npm run test:unit` runs it with the others; alone, `npx vitest run --project web`.
`apps/web/test/support/locals.ts` gives a component the locals of a request
(`testLocals(locale, { path, settings })`, with `testSettings(extra)` for invented settings), and
`apps/web/test/astro.d.ts` types the import of a component. `apps/web/test/mission-none.render.test.ts` is
an example.

`app`'s rendering tests are the project `app` (`apps/app/vitest.config.ts`, the same settings): the files
`apps/app/test/**/*.render.test.ts`, which draw its pages, the guardian's page among them; alone,
`npx vitest run --project app`. `apps/app/test/guardian.integration.test.ts` runs `app`'s built server,
so `npm run build -w @platform/app -w @platform/web` comes before `npm run test:integration` (the public
site's redirects are tested the same way). The site's rendering tests that read a database
(`apps/web/test/*.render.integration.test.ts`) are the project `web-integration` of
`vitest.integration.config.ts` (`apps/web/vitest.integration.config.ts`); alone,
`npx vitest run --config vitest.integration.config.ts --project web-integration`.

## Browser tests

`tests/e2e/playwright.config.ts` starts the built `web` and `app` on `127.0.0.1:4401` and `:4402`, the
stand-in identity provider on `:4403`, the stand-in of the bot check on `:4409`, and runs the specs under
`tests/e2e/specs`. The public site is started six times from the same build (`tests/e2e/support/servers.ts`
names each origin), each with none of the settings of the database and the forms unless it is given them:
on `:4401` as a deployment under test (hidden from search engines, with the preview pages and a public file
store, no database and no form, so its form pages say the form is not available), on `:4404` as one that is
indexed, counts its visits and has a donate action, on `:4406` as one that is indexed and has the preview
pages (the content pages' state without a revision is read there), on `:4407` with nothing a deployment may
leave out, on `:4408` as the one with the database and the forms (below), and on `:4410` as one whose
database cannot be reached: `DATABASE_WEB_URL` names a port where nothing listens
(`UNREACHABLE_DATABASE_URL`), so each read fails at once and the tests of a failed read are run there.

- **The instance with the database and the forms** (`WEB_HOME_ORIGIN`, `:4408`). The global setup
  (`tests/e2e/support/home-fixture.ts`) makes the database `e2e_home` on the local PostgreSQL, migrates and
  seeds it, publishes generated pictures (gradients and shapes drawn with sharp, never a photograph) as the
  season's hero and the story's pictures, and drops it after the run; this instance reads it as `web_ro`,
  with a public file store of its own. A browser run therefore needs the local database running and
  `.env` (`npm run db:setup`), as the integration tests do. Its functions set the featured season's state,
  its words, the Romanian at its limits and back. Every test that reads the seeded database reads it here:
  the home page's, the content pages', the resources' and the contact forms'. It is also the only instance
  with the forms: the bot check's published test keys (`BOT_CHECK`), `TURNSTILE_ORIGIN` at the stand-in, a
  form secret made for the tests (`FORM_SECRET`, with which a test may sign a token) and the loopback
  address as a trusted proxy (`TRUSTED_PROXY`).
- **The stand-in of the bot check** (`tests/e2e/support/bot-check.ts`) answers the two paths of the vendor
  the site uses: `GET /turnstile/v0/api.js`, a script in place of the invisible widget, which a moment
  after a widget is drawn writes its token into `cf-turnstile-response` and calls the widget's callback;
  and `POST /turnstile/v0/siteverify`, which passes the token `BOT_CHECK.passToken` and refuses any other,
  a request with another secret, or one that carries the visitor's address. A test sets another token in
  `window.__botCheckToken` before the page's scripts run (`page.addInitScript`); `BOT_CHECK.slowToken` is
  answered after 6 seconds, past the 5 the site waits.
- **A client per test.** Every test connects from the loopback address, and the forms allow five posts an
  hour per client in one bucket that empties only when the instance restarts. A test that posts names a
  client of its own in `X-Forwarded-For` with `clientHeaders(n)` of `servers.ts` (an address of
  203.0.113.0/24, `n` from 1 to 254), which the instance counts since it trusts the loopback address; tests
  that should share a limit pass the same number.
- **The tag `@home`** (`HOME_TAG`) marks every test that uses the instance with the database: they change
  one database and share one limit per client there, so the script `test` of `tests/e2e/package.json` runs
  them in an invocation of their own with one worker (`--grep @home --workers=1`), after the others
  (`--grep-invert @home`). Each spec puts the state it reads in place in a `beforeAll`,
  whatever an earlier spec left (docs/slices/P1-06.md, ruling 3).

- **The public file store of the first instance** is a directory under the system's temporary directory.
  `tests/e2e/support/public-store.ts` writes one picture of four invented pixels into it through the
  store itself, once, before the first test (`globalSetup`), and exports its name and bytes for the specs.
- **External hosts are blocked.** A spec imports `test` and `expect` from `tests/e2e/support/fixtures.ts`,
  never from `@playwright/test`. The fixture aborts every request and closes every WebSocket whose target
  is not one of the local servers, and lists what it stopped in `blockedRequests`. A page that depends
  on another host must therefore behave without it, and a test can assert what it tried to reach.
- **Accessibility.** `a11yViolations(page)` from `tests/e2e/support/a11y.ts` runs axe-core against WCAG 2.2
  AA and returns the violations; a spec expects an empty list.
- **Screenshots for a design review.** `npm run screenshots --workspace @platform/e2e -- --out <directory>
  <address>...` writes the first viewport and the whole page of each address at the six review widths of
  `plan/05-design.md` §10, in WebKit. With `--reduced-motion` the pages are loaded as for a visitor who
  asked the system for less motion. An address must be on this machine, and requests to other hosts are
  aborted as in the tests.
  The capture does not draw the blur of the glass material (seen on 2026-11-26: the style was computed and
  a browser drew it): a bar or a sheet shows more of what is behind it in a screenshot than on a screen.
- **Screenshots of the home page.** `npm run home-shots --workspace @platform/e2e -- --out <directory>`,
  after `npm run build`, prepares the home page's database, starts the fifth instance against it and
  captures every state, the reduced motion, the Romanian at its limits, the Spanish and the day at camp with each
  of its scenes chosen; it stops the server and drops the database at the end (docs/slices/P1-06.md, decision 24).
- **Projects.** `webkit-phone` is the gate on the development machine. `chromium-phone` runs in CI only.
- **One worker locally.** On the development machine a WebKit instance needed 15 to 25 seconds for its first
  connection to a local server (measured 2026-11-25), so the configuration uses one worker there and a
  60-second test timeout. CI uses Playwright's default.

## The theme

`packages/ui` holds the values every interface takes its look from: the owner's design system with this
instance's values over it (`plan/05-design.md` §2 and §3). The slice specification
[slices/P0-06.md](slices/P0-06.md) lists the values.

**Using it.** A service's style sheet imports Tailwind and then the theme, and its root layout carries the choice of
light or dark that its middleware read (`Astro.locals.appearance`; docs/slices/P1-23.md, section 6). Without a choice
there is no attribute, and the device decides:

```css
@import 'tailwindcss';
@import '@platform/ui/theme.css';
```

```astro
<html lang="en" data-theme={Astro.locals.appearance}></html>
```

**Light and dark.** `packages/ui/src/tokens.css` holds both sets of colours under the same names. The dark one stands
twice, for `data-theme="dark"` and for a device that asks for dark where nobody chose, both for a screen alone, so a
page is printed in light; a test compares the two. The choice is the cookie `appearance` with the word `light` or
`dark` (`packages/ui/src/appearance.ts`), which both middlewares set or take away when they answer a link with
`?appearance=light`, `dark` or `device`. `components/ThemeColour.astro` writes the colour of the browser's own bars.
The widget of the bot check is told a choice by `data-theme`, and the offline page, kept without a cookie, by the service
worker (`asChosen` in `apps/app/src/portal/worker.ts`).
What stands on a photograph, or shows a picture that is light in itself, carries `data-theme="light"` on its own
element and keeps the light set on a dark page. A shadow is mixed from `--mp-shade` and never from the ink, which is
nearly white in the dark set.

**The words to build with.**

| For                   | Utilities                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surfaces              | `bg-ground` (the canvas), `bg-ground-2` (bands, wells), `bg-panel` (cards, sheets, fields)                                                                                                                       |
| Text                  | `text-ink`, `text-ink-2`, `text-ink-3`                                                                                                                                                                           |
| The main action       | `rw-btn rw-btn--primary rw-btn--lg`: the design system's filled button, which this theme gives the orange, at its large size (52 px). Or `bg-brand` with `text-on-brand`. Once in a view, never as a text colour |
| Another filled action | `bg-ink` with `text-ground`                                                                                                                                                                                      |
| Lines                 | `border-hair`, `border-hair-soft`                                                                                                                                                                                |
| Input controls        | the design system's `rw-field` and `rw-switch`, whose outline and off track this theme draws at 3:1                                                                                                              |
| States                | `text-ok`, `text-warn`, `text-danger`                                                                                                                                                                            |
| Type                  | `text-display`, `text-scene`, `text-title`, `text-heading`, `text-body`, `text-small`; `tabular-nums`                                                                                                            |
| Space                 | the spacing scale (`p-4` is 16 px); `px-gutter`, `py-section`, `h-bar` (the navigation bar), `min-h-target`                                                                                                      |
| Widths                | `max-w-content` (1200 px); `max-w-measure` on running text (27 em: 50 to 59 characters to a line on average)                                                                                                     |
| Shape                 | `rounded-ctl`, `rounded-card`, `rounded-media`, `rounded-full` for a pill                                                                                                                                        |
| Depth                 | `shadow-e1` to `shadow-e4`, under floating elements only                                                                                                                                                         |
| Motion                | `ease-interface`, `ease-entrance`; `duration-feedback`, `duration-interface`, `duration-hero`                                                                                                                    |
| Focus                 | `outline-focus`                                                                                                                                                                                                  |

No utility is called `accent`: the plan gives that name to the orange and the design system to the colour
of active things, which in this theme is ink _(P-31)_. Tailwind's own colours, type sizes, font families,
radii, shadows, easings, animations, blurs and perspectives are taken out, so `bg-red-500` or `text-xl`
produce nothing; its spacing scale, breakpoints, container widths and aspect ratios stay _(P-32)_.

A script takes the motion values from `@platform/ui/motion`: a curve as its four numbers, a time in seconds,
each in the designed form and in the form for a visitor who asked for less motion.

**The lint rule.** `npm run lint:theme` rejects a colour or a pixel value written out in any source file
under `apps` or `packages`, tests left out. The values live in `packages/ui/src/tokens.css`. A style sheet —
a `.css` file, a `<style>` element, a `style` attribute — is parsed, so a value is found in any property
and any layout; markup, class names and scripts are read as text. Where a value has to be written out — an
email, a setting the identity provider takes as a hex colour — a comment gives the reason. A marker without
a reason is itself reported, and so is an end without a start:

```css
width: 37.5rem; /* theme-lint-allow: <reason>, for this line */
```

```ts
// theme-lint-allow: <reason>, for the next line, when the comment is alone on its line
// theme-lint-allow-start: <reason>, for every line up to and including the end marker
// theme-lint-allow-end
```

In markup and scripts the rule takes `#` and three, four, six or eight of 0-9 and a-f for a colour, so a
comment such as "see #123" is reported: reword it. It does not find a colour name in a script unless the
name is the value of a property of colour (`color: 'red'`) or stands in the brackets of a Tailwind class.

**The contrast check.** `npm run check:contrast` prints the ratio of every combination in
`packages/ui/src/contrast-pairs.ts`, first for light and then for dark. A component that puts a text colour on a background not listed there
adds the combination to the list in the same change.

**The served font.** `npm run cut:font -w @platform/ui` writes `packages/ui/src/fonts/inter-en-ro-es.woff2`
from the `inter-ui` package. The characters and the layout features it keeps are listed in
`packages/ui/scripts/cut-font.ts`. A test cuts the font again and compares the bytes, so after a change to
the list, or an update of `inter-ui` or `subset-font`, the script is run and the file committed with it.

## The public site's frame

`apps/web/src/layouts/Site.astro` is the frame of every public page: the head, the skip link, the
navigation, the page and the footer ([slices/P1-05.md](slices/P1-05.md)). A page is written inside it:

```astro
---
import Site from '../layouts/Site.astro';
---

<Site title="About" description="Who we are and what we do.">
  <section class="frame pt-section">…</section>
</Site>
```

- **Language.** The middleware resolves the language of each request (the `?lang=` parameter, the `lang`
  cookie, then the browser's list) and gives it to the page as `Astro.locals.locale`. Words come from
  `@platform/i18n`: `translator(locale)` gives a function from a key to the text. A new key is added to
  `packages/i18n/src/messages/en.ts`, and the type checker then asks for it in the other two languages.
- **Navigation.** `apps/web/src/navigation.ts` names the pages of the bar, the menu and the footer: Get ready, About us
  and Donate, then the legal pages for the footer alone ([slices/P1-22.md](slices/P1-22.md), section 2). An entry
  appears while its page has something to show (`src/shown-pages.ts`), which decides for the sitemap too. A page that
  stands in none of the three needs its file alone.
- **The season's button.** `frameActionOf` of `apps/web/src/home.ts` gives the bar and the menu the button of the
  season's days: Apply while registration is open, "Get notified" before and after it, "See how it went" once the
  season is over; none where the bar says it already (Donate, the sign-in) or on the page it leads to. The address of
  apply is in `apps/web/src/site-actions.ts`. (Not `src/actions.ts`: the framework reads a file of that name as its
  own.) The menu draws it with the season's name, days and place (`MenuSeason.astro`).
- **An address that leads on.** `apps/web/src/moved.ts` lists the pages that became a part of another one (`/mission`,
  `/testimonials`, `/calendar`, `/resources`, `/contact`, `/contact/location`), with what each address keeps of what it
  was asked for. Their files answer a 301 (`leadOn`), written from that list alone. `/calendar` and `/resources` lead on
  without an anchor, because the browser carries the one of an old link over (`#event-<id>`, `#resource-<id>`); Get
  ready then opens at the part its address asks for. `PAGE_PATHS` leaves them out, so no menu and no sitemap has them.
  The addresses under `/calendar/` that answer a calendar file stand.
- **Settings.** `SiteSettings.astro` holds the two choices of a visitor, the language and light or dark, in the bar,
  at the foot of the menu and in the footer ([slices/P1-23.md](slices/P1-23.md), section 5). Each row is a link to
  the page one is on with `?lang=` or `?appearance=` alone, and the middleware sets the cookie when it answers it.
- **Whoever is signed in.** The middleware reads the one word the app leaves in the cookie `signed-in`
  (`src/signed-in.ts`) into `Astro.locals.signedIn`: with `yes` or `edit` the frame draws "Open the app" where "Sign
  in" stood, and with `edit` "Edit this page" on a page that has an editor. The word opens nothing, and the site asks
  nobody whether it is true. A page drawn for it leaves with `Cache-Control: private`, unless the page says something
  of its own about caches.
- **The donate action.** `GiveButton.astro` of `packages/content` is a form that posts the two fields of the
  organisation's hosted button to the site's own `/donate`, from one button in the platform's style, with no
  script ([slices/P1-10.md](slices/P1-10.md)). It stands in the head of the page Donate and in a donate band. The route (`apps/web/src/pages/donate.ts`) answers 307 to
  PayPal, so the browser sends the same post there, and counts the click beside its answer, which waits for
  nothing of it; a failed count is the log line `donate count failed`. `GET /donate` leads to
  `/get-involved`, and without the setting both are 404. `packages/core/src/donate.ts` gives the form's
  address, its fields and the provider's address. The layout takes the button id from the setting
  `DONATE_PAYPAL_BUTTON_ID`; without it the site has no donate action. The button is outlined, or filled with
  ink (`ink`) on the page whose one action it is:

  ```astro
  {settings.donate && (
    <GiveButton
      locale={locale}
      buttonId={settings.donate.paypalButtonId}
      from={cameFrom(Astro.request, Astro.url, settings.origin)}
      ink
    />
  )}
  ```

  "Donate" everywhere else is a link to that page (`giveHref`): in the bar, the menu and the footer it is
  `apps/web/src/components/Donate.astro`, whose `look` gives it the classes of the links beside it
  (`apps/web/src/components/looks.ts`).

  What is counted (`apps/web/src/donate.ts`) is one more in `stat_counter` for the day in UTC, the country
  and the host of the other site the visitor came from: `visitFrom` reads that host from the `Referer` of the
  page, the link to Donate carries it in its address, `cameFrom` reads it there, and the form carries it in its
  own. A click on a later page of the visit counts without one. One address counts at most 20
  clicks at once and 20 more over an hour, held in memory; past it the visitor is passed on and not counted.

- **The visits of a page** (`apps/web/src/page-visits.ts`, migration 0107) are counted by the server once it has answered
  one of its own pages to a browser: one more in `page_visit` for the day in UTC and the page, through the function
  `count_page_visit`, and nothing of the visitor. A page that was fetched ahead, a program that names itself, a test address
  and everything but a 200 are left out; one address counts at most 30 at once and one more every ten seconds, held in
  memory. `page_visit_figures` answers them to `app` for whoever holds `statistics.visits`.

- **A page's own address.** `Astro.locals.path` is the path of the route that answers, `/about` also when
  the request was for `/about/`. The head builds the canonical address and the alternates on it, and the
  navigation marks the current page by it; `Astro.url.pathname` is the request's and is not used for either.
- **The pill of the bar.** A page that shows the season's action itself, whichever it is, marks that element with
  `data-apply-anchor` in its first screen and with `data-apply-end` further down; the bar hides its pill while one of
  them is on screen, and with the first also before its script has run. The `pill-hidden:` variant in
  `apps/web/src/styles/site.css` styles the bar in that state.
- **Methods.** The site answers `GET` and `HEAD`, and `POST` on the two addresses of the forms, `/contact` and
  `/contact/location` (see [Contact and the inbox](#contact-and-the-inbox)), and on `/donate`. The
  middleware reads each route's methods from `apps/web/src/routes.ts`; a slice that adds a form names `POST`
  there.
- **The preview pages.** `/preview/shell` shows the frame with every entry of the navigation and both
  actions (`?long` gives it a long name), and `/preview/not-found` the page for an unknown address in that
  frame. Their donate action carries the invented button id `PREVIEWBUTTON1`, whatever the settings say.
  They fill the frame when the service is started with `WEB_PREVIEW=on`, as the browser tests do, and are
  not found otherwise.
- **A path sent as written.** `rawGet` of `tests/e2e/support/raw-request.ts` sends a path without the
  rewriting a browser or the test runner applies to it, for tests of what the server does with such a path.
- **`frame`** is the column every band of a page sits in: the content width, centred, with the gutter or
  the screen's safe area at each side.

To look at it: `npm run build -w @platform/web`, then from `apps/web`
`WEB_ORIGIN=http://127.0.0.1:4321 ORG_NAME="Example Missions" WEB_PREVIEW=on node .` and open
`http://127.0.0.1:4321/preview/shell`.

## The frame of app

`apps/app/src/layouts/App.astro` is the frame of the pages of `app` that somebody opens outside their own places: the
application, an invitation, the guardian's pages ([slices/P1-12.md](slices/P1-12.md), part 2), the newsletter's
confirmation, and the page without a connection. Every other page stands in `layouts/One.astro`
([panel.md](panel.md), [portal.md](portal.md)). A page is written inside `App`, with its own `h1`:

```astro
---
import App from '../layouts/App.astro';
---

<App title={t('account.title')} locale={locale} handle={session.handle}>
  <h1>{t('account.title')}</h1>
</App>
```

- **What it draws.** The instance theme's tokens of `packages/ui` with the choice of light or dark on the root
  element, the link that skips to the main region, a bar with the mark and the language switch, the main
  region (`#main`), and a footer with the legal links of the public site and a line of the year and the
  organisation's name. It serves the platform's font as the public site does (`@platform/ui/fonts.css`,
  the file copied into `app`'s own assets, so `font-src 'self'` allows it); the page of a refused sign-in
  keeps the system font stack. It writes `noindex`, draws no heading and loads no script. Its rules are in
  `src/layouts/frame.css`, theme tokens only; the defaults of the main region's headings and paragraphs are
  written under `:where()`, so a page's own rules win over them.
- **What it shows** is made once by `frameOf` (`src/layouts/frame.ts`) from the page's language and the
  settings: the mark is `ORG_NAME` and leads to the public site's home page; the legal links are the
  public site's privacy and terms pages (`LEGAL_PATHS` of `@platform/core/identity`). Both carry `?lang=`
  of the page's language, so the public site opens in the language the reader was reading. The words are
  the keys `app.frame.*`, and the legal links are named as the public site's footer names them
  (`nav.privacy`, `nav.terms`).
- **Its props.** `title` and `locale`; `handle`, on a page behind a session, names the signed-in account
  in the bar beside a sign-out form that posts to `/auth/sign-out` (the handle is shown, never trusted);
  `languages` (true unless given) offers the switch, links to the same page with `?lang=` of each language.
  A page whose language the reader cannot change leaves it out.
- **The page the session writes itself.** The refusal of an account the deployment does not list is
  answered by the session's callback, not by a page of the framework: `doorDocument` of
  `src/components/door/document.ts` writes the card of the door, and its one style element holds the tokens and
  `door.css`, allowed by its hash. `frameDocument` of `src/layouts/frame.ts` writes this frame for the answer of a
  file sent without a script (`src/components/apply-file/answer.ts`).

To look at it: start `app` as [Signing in on a development machine](#routes) says, and open `/apply`.

## The local database

The platform's database is PostgreSQL 19 ([slices/P0-03a.md](slices/P0-03a.md)). On a development machine
the repository keeps a cluster of its own, apart from any other PostgreSQL on the machine: on the loopback
address, port 5440, with its data outside the synced documents folder. Install PostgreSQL once
(`brew install postgresql@19`), then:

| Command                    | What it does                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run db:setup`         | From nothing to the demo: `init`, `start`, `bootstrap`, `migrate`, `seed`.                          |
| `npm run db:start`         | Starts the server. It is not started at login.                                                      |
| `npm run db:stop`          | Stops it.                                                                                           |
| `npm run db:status`        | Says whether it runs, where its data is and on which port.                                          |
| `npm run db:migrate`       | Applies the migrations that are not applied yet.                                                    |
| `npm run db:reset`         | Drops the database, creates it again and migrates, with no rows. Only on this machine.              |
| `npm run db:seed`          | Fills the database with the invented demo organisation. Only on this machine.                       |
| `npm run test:integration` | Runs the tests that need the database (`*.integration.test.ts`), each file in databases of its own. |

`db:init` writes the addresses into `.env` (ignored by git, readable by its owner only) with a generated
password; `PLATFORM_PGDATA`, `PLATFORM_PGBIN` and `PLATFORM_PGPORT` move the data, the programs and the port.

- **Migrations** are SQL files in `packages/db/migrations`, named `NNNN_<name>.sql` and numbered without a
  gap. The runner (`packages/db/src/migrate.ts`) applies each once, in a transaction of its own, and records
  it in the table `schema_migration`. An applied file is never changed: a change is a new file. The runner
  stops when the ledger and the directory disagree.
- **Who creates what.** The bootstrap, run with the cluster's superuser, creates the roles (`migrator`,
  `web_ro`, `app_rw`, `worker_rw`, `backup_ro`) and the database; everything inside the database is a
  migration, run as `migrator`. The bootstrap and `db:reset` act only on a server of this machine.
- **For whom a transaction acts.** A query on personal data reads nothing unless its transaction says for
  whom it acts ([slices/P0-02a.md](slices/P0-02a.md)): `withContext(client, { actor }, work)` of
  `packages/db/src/context.ts` begins a transaction, writes the context, runs `work` and commits. The
  policies of the database read the context through the `ctx_` functions.
- **A new table** is created by a migration, described in `packages/db/src/schema.ts`, and given its class
  in `packages/db/src/classes.ts`; a table of class C2 or C3 has row security enabled and forced in the
  migration that creates it. Tests fail on a table that misses one of the three.
- **The demo organisation** ([slices/P0-03b.md](slices/P0-03b.md)) is written by `npm run db:seed` from
  `packages/db/src/seed/data.ts`: eight invented people, all with the family name Example, one season
  (Summer Camps 2027) and four role assignments, two System Admins and the Director in the organisation and
  the Coordinator in the season. Ana Example and Sam Example sign in through the stand-in identity provider
  (`user-ana`, `user-sam`); the other six have no account. The organisation's name is the setting `ORG_NAME`
  of the services, not a row. Every row has a fixed id and is inserted only when its id is not there, in one
  transaction, so a second run writes nothing; a changed seed reaches the database through `db:reset` and
  `db:seed`. `db:reset` leaves the database without rows.
- **The seed's two guards.** It writes only to a database whose stored mark `platform.environment` is
  `development`, `ci` or `staging`. The bootstrap writes the mark on every run from `PLATFORM_DB_ENVIRONMENT`
  (`development` when unset, `ci` in CI). And it stops before writing anything when `person`, `season` or
  `role_assignment` holds a row whose id is not one of the seed's, or when a record table holds a record
  of something a person outside the seed did. A database that was used with other people is therefore
  reset before it is seeded again: `npm run db:reset`, then `npm run db:seed`. The rows go in through the
  superuser's address, with no context, since no other role writes past forced row security.
- **An address is read as the driver reads it** (`packages/db/src/address.ts`): the steps that act as the
  superuser refuse an address whose host, as `pg` would take it, is not the loopback address or a socket
  directory. A `host` parameter of the query counts before the host of the address, the last of several
  counts, and an address without a host is refused.
- **A database is created with its locale named** (`packages/db/src/database.ts`): UTF-8 and the built-in
  locale `C.UTF-8`, so that text compares the same here and in CI. Two bootstraps at once take turns.
- **A test that needs the database** is named `*.integration.test.ts` and takes its database from
  `packages/db/test/support/database.ts`. `npm run check` runs these tests after the unit tests, so the
  server has to be running: `npm run db:start`. `migratedDatabase` copies a prepared database (`prepared_…`, one for each
  state of the files of the migrations, the last six kept) in place of applying the migrations for every file of tests.

## Files and images

The platform keeps files through `packages/media` (`@platform/media`, [slices/P1-03.md](slices/P1-03.md)).

- **Two stores**, each behind the one `BlobStore` interface of `src/store.ts` and each on a directory of its
  own, so that a deployment gives them separate volumes. The private store (`FILES_PRIVATE_DIR`) holds every
  original, as uploaded and with its metadata, and the variants of images; it is never mounted in `web`. The
  public store (`FILES_PUBLIC_DIR`) holds the published copies and nothing else; `web` mounts it read-only.
  The driver is a directory: the bytes of a key at `<root>/<key>`, its content type at `<root>/.types/<key>`,
  written to a temporary file and renamed into place. `test/store-contract.ts` holds the tests any driver
  has to pass.
- **Keys** are checked against a pattern before they reach the disk: lower-case letters, digits and hyphens,
  segments joined by `/`, one extension at the end, at most 200 characters. Private keys are
  `<asset id>/original` and `<asset id>/<width>.<avif|webp>`; a public key is the first 32 hexadecimal
  characters of the SHA-256 of the copied bytes and the extension.
- **Kinds and limits** are constants of `src/kinds.ts`, not settings. A file's kind is decided from its first
  32 bytes, never from what the browser declares: `image` (JPEG, PNG, WebP, AVIF; at most 25 MiB and
  50 000 000 pixels) and `pdf` (at most 20 MiB). SVG, GIF and HEIC are refused on purpose. A new kind is an
  entry added by the slice that needs it. `acceptUpload` stores the original with its SHA-256 and adds a
  `media_asset` row: an image `pending`, a PDF `ready`. Two uploads of one file are two assets.
- **Variants.** The worker re-encodes each pending image into AVIF (quality 50) and WebP (quality 75) at
  the widths 320, 640, 960, 1290, 1920 and 2560 that are not above the source (a source under 320 gets its
  own width), upright, in sRGB, from the first frame, with no metadata written, and records each variant's
  size in bytes. An image whose header declares more than the pixel limit, or that does not decode, ends
  `failed` with no variant. The worker looks for pending images in a `media-processing` job, which its
  schedule queues every 30 seconds (see [Jobs](#jobs)); each job takes up to ten images, one after another.
  `DATABASE_WORKER_URL` and `FILES_PRIVATE_DIR` together turn it on.
- **Publishing and withdrawing.** `publishAsset` copies a ready image's variants (never its original), or a
  PDF's file, into the public store under names made from their content and marks the asset public;
  `withdrawAsset` marks it private and removes each public copy no other public asset names, since two
  assets of one file share their copies. Both, and `deleteAsset`, change the public store under one advisory
  lock. `withdrawAsset` takes a question, `inUse`, asked first in its own transaction: a caller that
  withdraws a file only when nothing of its own uses it asks there, under a lock of its own, and an answer
  of `true` leaves the asset as it is (page content does, [Page content](#page-content)). `web` reads
  published assets through the view `media_public`, never the table.
- **Routes** come with the slices that serve files (P1-04, P1-13). Each answer carrying a file takes its
  headers from `src/serve.ts`: `privateFileHeaders` for a private file after a permission check in `app`
  (always an attachment, never cached), `publicFileHeaders` for a published copy (cached for an hour; a PDF
  is an attachment). Both set `nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
- **Only the worker imports `@platform/media/process`**, the one module that imports `sharp`, so neither
  `web` nor `app` bundles the image library. The worker's Vite settings name `sharp` as external, and
  `tools/image/natives.ts` copies it, with its prebuilt libvips and what it loads, from the build stage's
  install into the worker's image.

## Forms

The form engine is `packages/forms` (`@platform/forms`, [slices/P1-11.md](slices/P1-11.md)): a season's
extra questions, and later the travel form and the surveys, are described as data and checked and drawn
from that data.

- **What the package holds.** `src/definition.ts` the shape of a definition (`definitionSchema`, nine
  question types, stable keys `q…` and `o…`) with its limits in `src/limits.ts`; `src/validate.ts` the check
  of answers; `src/form-data.ts` the reading of a posted form; `src/split.ts` the split of answers into
  their C2 and C3 parts; `src/format.ts` and `src/messages.ts` an answer and an error in words of a
  language; `src/builder.ts` the builder's changes to a list of questions, as pure functions;
  `src/store.ts` the table `form_definition` in raw SQL, run on a client inside a transaction its caller
  opened; `src/components/` the Astro components `QuestionField`, `FormFields` and `AnswerList`; and
  `src/client.ts` the browser script. The package has no `.` export, so the store is imported by name only
  (`@platform/forms/store`).
- **Two modes of checking.** `validateAnswers(definition, input, mode)` checks, in `draft` mode, the type,
  form and limits of every answer given, and lets a required question stay unanswered, so a draft saves
  incomplete; in `submit` mode it also requires every required question. Both refuse a name the
  definition lacks. The browser runs the same `validateAnswer` on leaving a field and on submitting:
  `client.ts` imports `validate.ts`, which imports nothing of the database and nothing of
  `@platform/i18n`, and the words of the messages reach the page in the payload element that `FormFields`
  draws.
- **What a text is refused for.** Every text, an answer or a label, is turned to NFC, its line breaks to
  `\n`, and trimmed (`normaliseText` of `src/text.ts`). It is refused with `control_character` when it holds
  a control character (a line break is allowed in a long text and a hint only), a character that turns the
  direction of text (U+202A to U+202E, U+2066 to U+2069) or half of a surrogate pair on its own; and with
  `markup` when it holds `<` followed by a letter, `/`, `!` or `?`. `a < b` and `<3` pass. Lengths count
  code points. No component draws a text as markup: none uses `set:html`, and the script writes through
  `textContent`.
- **The builder** of a season's questions (`apps/app`, docs/slices/P1-11.md part 2, rulings 31 to 51) is
  a section of the season's settings (`/season/form`), behind `seasons.manage` for that season, and edits the season's
  `application` form. It lists the versions beside the draft's editor, or beside "Open a draft" without one; a read
  of `/admin/seasons/<id>/questions` leads there. `…/questions/<version>` is a version read only, by its number;
  `…/questions/<version>/preview?lang=` draws it through `FormFields`. Every action is a form of its own
  that posts `action` to `/admin/seasons/<id>/questions`, and for all but `open-draft` the draft's id (`draft`) and its
  `updated_at` in milliseconds (`expected`): `add` (after a `GET` step that chooses the type, `?add=<type>`),
  `update` (one question), `move`, `remove`, `discard` and `publish`. The last two draw a question first and
  act on `confirm=yes`. A field is named by its path in the question (`label.ro`, `options.2.label.es`); an
  option has a hidden key, a place and a box that removes it, and a new row left blank is none. A success
  answers 303 back with `?done=<action>` and the fragment of the question; a refusal draws the page again:
  422 with each fault beside its field and the values posted, 409 for `stale`, `not-a-draft` and an archived
  season (whose questions are read only), 404, 403, and 500 logged by name and code. `form_definition` has
  no row security, so an action compares the draft's season with the one in the address. Publishing
  writes `form_definition.publish` through `recordChange` in the transaction of `publishDraft`. The preview
  is the one staff page with a script; its fields sit in a form of the method `dialog`, which submits
  nowhere. It alone imports `src/styles/site.css`; the other staff pages do not. The
  words are `questions.*`. The files of `src/components/form-builder/`:
  - `form.ts` names, draws and reads the fields of a question; `actions.ts` acts on a post
    (`performPost`); `refusal.ts` turns what an action threw into a status and its faults; `load.ts` reads
    the pages, `paths.ts` holds the addresses, `words.ts` the words for what the engine names by code;
  - `QuestionEditor.astro` is a question's card, with `Settings.astro`, `Options.astro` and `Check.astro`
    in it; `AddQuestion.astro` the two steps of adding one; `VersionList.astro` the versions;
    `QuestionFacts.astro` and `Texts.astro` a question read only; `RefusalLine.astro` the line of a refusal;
    `builder.css` what the staff sheet does not draw.
- **A component in a test** is drawn with Astro's container API: `render(component, props)` of
  `packages/forms/test/support/render.ts` gives the markup as text, and `test/support/markup.ts` reads it
  back into elements, so an assertion does not depend on the order of attributes.
- **The tests of this package run as the project `forms`**: `npx vitest run --project forms`. Its settings
  (`packages/forms/vitest.config.ts`) are built with Astro's `getViteConfig`, since a `.astro` file compiles
  only under them; the root `vitest.config.ts` lists it beside the project `unit`, which leaves
  `packages/forms` out. The store's tests are `*.integration.test.ts` and run with the other integration
  tests.

## Page content

The pages of the public site are made of blocks, kept as data, edited as drafts and published as revisions
through `packages/content` (`@platform/content`, [slices/P1-04.md](slices/P1-04.md)). Part 1 is the
library, the tables and what `web` reads; the editor in `app` is part 2 and waits for the session.

- **What the package holds.** `src/blocks.ts` the eleven block types (the ten of P1-04, `hero`, `facts`,
  `story`, `numbers`, `steps`, `donate`, `questions`, `call_to_action`, `rich_text`, `people`, and
  `rule_cards` of P1-07), the ten page keys (`home`, `about`, `mission`, `resources`, `rules`,
  `calendar`, `get-involved`, `contact`, `privacy`, `terms`; `apply` is `app`'s) and
  `parseBlocks(value, mode)`, with the limits in `src/limits.ts`; `src/links.ts` the one rule for the
  address of a link (`safeHref`); `src/rich-text.ts` the rich text; `src/store.ts` drafts and revisions in
  raw SQL; `src/publish.ts` `publishPage`; `src/public.ts` `readPublishedPage`, what `web` reads;
  `src/components/` the Astro components, `Blocks.astro` and one for each type. The package has no `.`
  export: each module is imported by name (`@platform/content/blocks`).
- **A new block type** is added by the slice that needs it: its name in `BLOCK_TYPES`, its fields with
  their limits, its schema in both modes, its component, and its case in `Blocks.astro`. A slice does not
  widen an existing type for one page. The home page's composition (`packages/home`) has a case for each
  type too, with a default that fails the type check when a type has none, and a test publishes every type
  on `home` (docs/slices/P1-07.md, ruling 6).
- **`rule_cards`** ([slices/P1-07.md](slices/P1-07.md), decision 9) draws do/don't cards: an optional
  `heading` (40), and `cards` 1 to 8 (`RULE_CARDS_COUNT`), each `{ tone, title, items }`. `tone` is one of
  `RULE_TONES`: `do` (permitted conduct), `dont` (not permitted), `bring` (what to bring) and `note` (dress,
  preparation, anything neutral). `title` is required to publish (40); `items` 1 to 15
  (`RULE_ITEMS_COUNT`), each `{ key, text }`, `text` one line of at most 120, required to publish. An
  item's `key` matches `ITEM_KEY` (`i` and ten of `a-z0-9`, made by `newKey('i')`), is kept through every
  later draft and revision, so that the checklists of P2-06 can keep state per item, and is unique across
  the block's cards (`duplicate_key` on the later one); an unknown tone or a key out of form gives `type`.
  `RuleCards.astro` and `RuleCard.astro` draw one card per entry, one column on a phone and two on a wide
  screen: a `do` item marked with a check and a `dont` item with a cross, drawn inline with the paths of
  the design system's icons and hidden from assistive technology, `bring` and `note` with a bullet, and
  the tone said in words before the title (`blocks.ruleCards.<tone>`). The title is an `h2` without a block
  heading and an `h3` under one. An item whose text does not resolve is left out, and so is a card whose
  title does not resolve or that has no item left, and a block with no card left.
- **Two modes of checking**, as in the forms. `parseBlocks(value, 'draft')` checks the type, form and
  limits of what is there and lets a required field stay empty, so a draft saves incomplete;
  `'publish'` also asks for every required field, in English, and for the counts of each list. It gives
  the blocks in the form they are stored, or every fault as `{ block, field, code }`: the block by its
  key, the field by its path, never a text. A text is normalised and refused as a form's is
  (`@platform/forms/text`); lengths count code points, in each language. A page holds at most 30 blocks
  and 229 376 bytes of JSON; a `hero` is only the first block.
- **A link** is an `https:` address without a user name, or a path of the site (`/` and letters, digits
  and `-._~/?#=&%+`). `http:`, `javascript:`, `data:`, `mailto:`, `tel:` and `//host` are refused.
- **Rich text** is kept as its source and parsed into elements, never into markup: a line starting `## `
  or `### ` is a heading, lines starting `- ` or a number and a dot make a list, other lines a paragraph;
  inline `**strong**`, `_emphasis_` and `[text](address)`, which do not nest. Anything else is text, and
  a mark without its partner stays as written. A link whose address `safeHref` refuses fails the block.
  The parser reads a text once, whatever marks it holds (a test measures hostile shapes against a line of
  letters).
- **The tables** (`0014_page_content.sql`, class C1, no row security): `page`, a key that is never renamed
  or removed; `page_revision`, at most one draft for a page and its published revisions, which never
  change; `page_revision_media`, the pictures a revision uses, so that `deleteAsset` answers `in_use`.
  Every write of a draft raises its `version` by one, and a trigger refuses a write that does not. The
  view `page_public` gives each page's published revision of the highest number, the current one, to
  `web_ro`, which reads no table.
- **Drafts** (`src/store.ts`, on a client inside the caller's transaction). `openDraft` gives the page's
  draft, making it from the current revision when there is none; `saveDraft`, `discardDraft` and
  `restoreRevision` take the `expected` version and answer `stale` when another write came first.
  `saveDraft` and `discardDraft` answer `no_draft` on a page without a draft; `restoreRevision` there
  opens one and compares no version. `openDraft` and `restoreRevision` take the lock of the page key
  (`PAGE_LOCK`), so that two calls do not make two drafts. A save rewrites only the rows of
  `page_revision_media` that change: a picture the draft keeps keeps its row, so that its deletion is
  refused as `in_use` and never meets the save in a deadlock.
- **A revision the library has outgrown is still read.** A reading (`getDraft`, `getRevision`,
  `currentRevision`) gives in `blocks` what passes and names the rest in `leftOut`: a draft is read as a
  draft is checked, a published revision block by block as the public site reads it, so the editor sees
  what the site leaves out. `openDraft` and `restoreRevision` also give `notCarried`: the blocks of the
  revision the draft was filled from that it did not carry. Neither list is stored. A block is named by
  its key where the key is in form and by its type where the type is one of the library's, never by
  another text (`storedBlockName`). A save writes what it is given and refuses blocks that fail; a draft
  that still holds a block left out is not published (`invalid`, each block named by its key where the
  key is in form) until it has been saved.
- **Publishing** (`publishPage`, on a connection outside a transaction, since the media library begins
  its own). In order: the draft is read and checked in `publish` mode, and every picture has to be a
  `ready` image; each private picture is made public; one transaction marks the draft published, reading
  its pictures `for share` so that a withdrawal under way is waited for, and calls the caller's `record`;
  then the pictures the page stopped using are withdrawn, unless the current revision of a page uses them.
  Each withdrawal asks that question inside the transaction of `withdrawAsset`, under the advisory lock
  `page_media` taken alone for that transaction, which a mark takes shared: no lock outlives a
  transaction. A failure before the mark leaves the draft a draft and withdraws again what this call made
  public; a picture that undo cannot withdraw is named in a `NotWithdrawnError`, whose `cause` is the
  error that stopped the publication, and is withdrawn by hand. Nothing is thrown after the mark: a
  picture that could not be withdrawn is named in `notWithdrawn`, and a later publication of the page
  withdraws it.
- **What `web` reads.** `pageContent(key)` of `apps/web/src/content.ts` reads `readPublishedPage` on a
  pool of at most four connections made from `DATABASE_WEB_URL`, the address of `web_ro`; without the
  setting every page reads as having no content. Each stored block is parsed on its own: one that no
  longer passes is left out of the page and logged as `content block skipped` with the page, its key and
  its type, once for as long as the process remembers it (500 blocks, more than the pages hold at once),
  not at every visit. A database error is logged by its name and code, never its message, and the page
  is given a `ContentReadError` that carries the page and the code and nothing of the driver's error: the
  framework logs the stack and message of what a page throws.
- **Published files.** `GET /files/<name>` (`apps/web/src/pages/files/[name].ts`) serves a copy from the
  public store, `FILES_PUBLIC_DIR`, with the headers of `publicFileHeaders`; `HEAD` is answered without the
  body. A name that is not 32 hexadecimal characters and `.avif`, `.webp` or `.pdf` is answered 404 before
  the store is touched, and so is every name on a site without the setting. The route reads no table: the
  public store holds published copies only. The answer keeps the file's own policy, with the five
  directives of every answer as a second one (see [Security base](#security-base)).
- **The components** draw a block from its data and write every text through the framework's escaping:
  none uses `set:html`, writes a `style` attribute or uses `define:vars` (`test/sources.test.ts` reads the
  sources for each). `Blocks.astro` takes the blocks, the locale, the map of published images and `src`, which turns
  the name of a copy into its address (`/files/<name>` on the site). A block with nothing to show is left
  out. A picture is a `<picture>` with an AVIF and a WebP `srcset` and the size of its source; only the
  first picture of the first block loads at once. The apply action and the donate form of a block come
  from `actions`; the donate form is the one description of `@platform/core/donate`.
- **The preview page** `/preview/blocks`, answered with `WEB_PREVIEW=on`, shows every block type with
  invented words; `?long` fills every field to its limit with Romanian text. It shows no picture.
- **The seed** writes one published revision of each page but `resources` and `calendar`
  (`packages/db/src/seed/pages.ts`):
  `home` and `about` (P1-04); `mission` with `steps` and `questions` naming `{season.start}` and
  `{season.registration_closes}`, `rules` with a `rich_text` naming `{season.training_day}` and one
  `rule_cards` block holding a card of each tone, `get-involved` with a `donate` band, the
  `rich_text` "other ways to give" and a `call_to_action`, `privacy` and `terms` with two invented
  `rich_text` sections each (P1-07, decision 16); `contact` with an introduction and a people grid (P1-09).
  The words are invented, with Romanian and Spanish in some texts and not in others, and no block has a
  picture. The database package does not know the block library, so `packages/content/test/seed.test.ts`
  checks those rows as a publication would.
- **The content pages** ([slices/P1-07.md](slices/P1-07.md)) are one file each under
  `apps/web/src/pages`, read by one loader, `loadContentPage` of `apps/web/src/content-page.ts`, and drawn by
  one frame, `apps/web/src/components/ContentPage.astro`, inside `Site.astro`:

  | Page      | Path            | Page key       | Name                |
  | --------- | --------------- | -------------- | ------------------- |
  | About     | `/about`        | `about`        | `pages.about.title` |
  | Get ready | `/rules`        | `rules`        | `ready.title`       |
  | Donate    | `/get-involved` | `get-involved` | `shell.donate`      |
  | Privacy   | `/privacy`      | `privacy`      | `nav.privacy`       |
  | Terms     | `/terms`        | `terms`        | `nav.terms`         |

  Each page reads its own key and the featured season, once per request through `featuredFor`. When the
  first block is a `hero` whose headline resolves, the hero carries the `h1`; otherwise the frame writes
  the page's name as the `h1`. The title is `<name> · <organisation>`; the description is the hero's
  sentence when it resolves, else `pages.<key>.description`; the link preview's picture is the hero's
  WebP copy of the greatest width not above 1290 (`PREVIEW_IMAGE_WIDTH`), else none.

- **A page without a published revision** answers 200 in the frame with its name as the `h1`, the
  sentence `pages.empty.text` and the way home, and its head says `noindex, nofollow` (the prop `indexed`
  of `Site.astro` and `Head.astro`) and keeps the canonical address and the alternates. Without
  `DATABASE_WEB_URL` every page is in that state. A `ContentReadError` or a `SeasonReadError` is answered
  with the error page and status 500. What a page shows that no editor wrote counts as content: the dates and the
  materials of Get ready, the button of Donate, the forms of About.
- **What Mission, Testimonials, the key dates and the resources drew** is a part of another page now
  ([slices/P1-22.md](slices/P1-22.md), "Every old address of the site"): the season with its contribution and the
  testimonials on the home page, the dates and the materials on Get ready. The blocks published under the page keys
  `mission`, `calendar` and `resources` stay in the database and in the page editor, and no page draws them but the
  steps of `mission`, which give the days of the season's line their words while the page `rules` has none.
- **The packing list** is the cards of tone `bring` of the page `rules`, with the notes that follow them, and stands
  on Get ready alone, as does the support letter of the featured season (see [Resources](#resources)), to which
  Donate leads.
- **Donate** (`pages/get-involved.astro`, `packages/home/src/pages/giving.ts`; [slices/P1-22.md](slices/P1-22.md), 3.14) keeps
  the address and the page key it had as Get involved. Its head holds the title, one sentence and the button; under
  it, each part with a link of its own at the top: the texts an editor wrote about what a gift does, the other ways
  to give, and the ways to help without money (`WaysIn.astro`). A part whose text is not written is not drawn.
  Without a payment address the other ways come first. Headings inside a part are drawn a level below its name
  (`headingsBelow` of `packages/home/src/pages/parts.ts`).
- **Privacy and Terms** are drawn by `TextPage.astro` and the newsletter by the same `SplitPage.astro`: the title at
  the left, the words beside it. The links to the parts stand under the title; from seven parts on they fold on a
  phone (`FOLDED_FROM` of `PageParts.astro`).
- **Get ready** (`pages/rules.astro`, `apps/web/src/ready.ts`, `components/ready/`;
  [slices/P1-22.md](slices/P1-22.md), 3.14) stands at `/rules` and draws up to five parts, each at its own anchor
  and linked at the top (`PagePart.astro`, `PageParts.astro`); a part with nothing in it is not drawn.
  - `#dates`, "How it goes": the line of the featured season with the sun at today (`seasonLine`,
    `SeasonLine.astro`, the kit's `DatedLine`), from the season's days and the steps an editor wrote on the page
    `rules`, or on `mission` while that one has none. The first step whose day is a variable of a season's date
    gives that day its words; a second one about the same day, and one with a day of its own, stands beside it. The
    season's days as one file are `/calendar/season-<slug>.ics`. Under the line stand the other dates as rows, of a
    long list the soonest six (`firstDates`) with the later ones folded, and the ones gone by folded after them
    (`DatesFold.astro`); or a month: `?view=month`, `?month=YYYY-MM`.
  - `#bring` and `#rules`: the `rule_cards` and the texts of the page `rules`, as lists (`readyBlocks`).
  - `#letter`: the support letter of the featured season (`letterOf`), until the season gives thanks.
  - `#materials`: the published resources, with `?season=`, `?kind=` and `?q=` of the page of the resources; without
    a kind or words the first of each kind, then a link to all of them (`firstMaterials`). A link of one part keeps
    what the address asks of the other.

  A failed reading of the dates or of the materials is said in that part, with a way to try again; a failed reading
  of the page or of the season answers the error page. With nothing to show the page is in the state without a
  revision.

- **The key dates** ([slices/P1-S2.md](slices/P1-S2.md)) are drawn on Get ready with the public events
  (`agendaItems` of `apps/web/src/calendar.ts`, `Agenda.astro`): each row opens on its place, its zone and its
  calendar file (`/calendar/<id>.ics`, a key date with its season in the title), a row names its zone where a reader
  could take its hour for another, the month's grid tints the days of a mission (`missionDays`), and what is earlier
  than today in its zone (`dayIn`) is folded under "Earlier". The day after the mission has one name on the line, in
  the rows and in the file, "Looking back" (`mission.date.evaluationDay`).
- **The variables** of every content page are `seasonValues(factsOf(featured), locale)`, with no region: a
  text resolves `{cost.<region>}` and not `{cost}`, and no contact's name. Without a featured season the
  map is empty and a text holding a variable is left out. The ones an author is expected to use: Rules,
  `{season.training_day}`, `{season.training_venue}`, `{season.training_hour}`, `{season.start}`,
  `{season.end}`; Donate, `{season.name}`, `{cost.<region>}`. The words of the page `contact` take the same values.
- **The legal texts hold no variable**: an unresolved variable leaves a whole rich text out, which would
  empty a section of a legal page. `privacy` and `terms` are page rows made of `rich_text` blocks, one per
  section. Their English drafts are `docs/legal/privacy.en.md` and `docs/legal/terms.en.md`
  ([legal/README.md](legal/README.md)): organisation-neutral, each section starting with `## ` so that it
  is pasted as one block, and what only the organisation can say left as a hole in square brackets. The
  published text is the page's revision, not the file; the seed holds invented legal pages, never the
  drafts. `apps/web/test/legal-drafts.test.ts` reads the drafts for `{`.
- **The page editor** (`apps/app`, docs/slices/P1-04.md part 2, rulings 28 to 53; docs/slices/P1-23.md, section 4) is the
  place Website, behind `content.manage` for the organisation; [panel.md](panel.md), "The pages of the site", says what
  it offers. `/website` lists every page key in the order of the site, with whether a draft waits and how many Romanian
  and Spanish texts are missing from it (from the current revision without one). `/website/<key>` is the page that is
  open. Every action is a form of its own that posts `action` to `/admin/pages/<key>`, and the draft's version as
  `expected`: `save` (the fields of one part, with the mark of that part as `base`), `add` (a type after a part, or
  first), `place` (a part where another stands), `remove`, `discard`, `restore`, `publish` (now, or on a day) and
  `unschedule`. `remove`, `discard`, `publish`, and `restore` over a draft, draw a question first and act on
  `confirm=yes`. The first of them on a page without a draft opens one. A success answers 303 back to Website with
  `?done=<action>`, and with `?left=` for the parts a draft did not carry over. A refusal draws the editor again where it
  was posted: 422 with each fault beside its field, 409 for `stale`, `no_draft`, `not_a_draft`, `not_ready` and for a part
  that somebody else changed meanwhile, 404, 403, and 500 logged by name and code. A version (`expected`) that is no whole
  number is `stale` (409), as in the season editor. `/admin/pages/<key>/save` answers a part that is saved as it is typed
  in JSON, and `/admin/pages/<key>/opening` the words and the picture of a season's opening.
  The editor reads a post within three times `BLOCKS_MAX_BYTES` and 64 KiB more (`PAGE_FORM_MAX_BYTES`),
  not the staff pages' 64 KiB, so that a rich text at its limit in the three languages reaches the store.
  A field is named in the form by its dotted path in the block (`items.2.label.ro`), as `BlockError` names
  it; a field posted twice is read by its first value, and a refused form is drawn again with that value.
  A list draws one empty item while it has room (filled in, it is added) and a box on each stored item
  that removes it; a picture's asset and an item's key come from the draft as read, never from the post.
  A picture field shows "Being prepared", "failed" or a small preview through the private file route, and
  its file input belongs to an upload form of its own (`form=`), posted to `/admin/pages/<key>/upload`.
  Publishing runs `publishPage` on a connection outside a transaction and writes `page.publish` through `recordChange`;
  pictures it could not withdraw are logged by their ids. The editor has one script of its own (`typing.ts`), and every
  form of it posts without that script. What the page editor and the season editor draw or read alike (a field, a text in
  three languages with its markers, the status line, the 500 sentence, `withQuery`, the status of a refusal, `versionOf`,
  `postedValues`, the shared style sheet) lives in `src/components/staff/`, the message prefix (`season` or `content`) a
  parameter of each. The files of `src/components/page-editor/`:
  - `EditorScreen.astro` draws the editor: `PageList.astro` the list, `PageFrame.astro` the page in its frame,
    `PartPanel.astro` the fields of a part, `PartsPanel.astro` the parts in their order, `OpeningPanel.astro` the opening
    of a season, `VersionsPanel.astro` the versions, `Ask.astro` the questions, `Clash.astro` the choice between two texts
    and `RefusalLine.astro` the line of a refusal with its faults, each leading to its control;
  - `fields.ts` describes each block type's fields with their limits, and names a field at fault in words (`locate`);
    `Fields.astro` draws them, `PictureField.astro` a picture's state, description and file input;
  - `form.ts` reads a post of a part's form back into a block (`BlockReader`) and gives a stored block's
    values to draw; `actions.ts` reads the post of each action (`parseAction`) and acts on the draft
    (`performAction`); `post.ts` answers it; `refusal.ts` turns what an action threw into a status and its faults;
  - `load.ts` and `read.ts` read the list and the editor, `canvas-read.ts` and `canvas-cards.ts` the page in the frame,
    `publish.ts` publishes, `schedule.ts` gives it an hour, `upload-picture.ts` writes an uploaded picture into its field
    of the draft, `paths.ts` and `view.ts` hold the addresses, `words.ts` the words drawn for what the content package
    names by code;
  - `editor.css` and `website.css` hold what only the editor draws, and `canvas.css` what stands round the parts in the
    frame, over the site's own style sheet.
- **The tests of this package run as the project `content`**: `npx vitest run --project content`, with
  settings built by Astro's `getViteConfig` as the forms' are. The tests of the store, the publication,
  the tables and the public read are `*.integration.test.ts`.

## Resources

The organisation's lessons, songs, planning documents and games, tagged with seasons and listed on Get ready
(`/rules#materials`), are kept by `packages/resources` (`@platform/resources`, [slices/P1-08.md](slices/P1-08.md)).
Part 1 is the tables, the store, publishing, the public read and the list; part 2 is their administration in
`app`.

- **What the package holds.** `src/input.ts` the kinds, the languages and the Zod schemas of a form;
  `src/limits.ts` the limits; `src/store.ts` the resources, their tags and their order in raw SQL, on a
  client inside the caller's transaction; `src/publish.ts` publishing, withdrawing, the items and deletion,
  on a connection outside a transaction, since the media library begins its own; `src/public.ts`
  `readPublicResources`, what `web` reads; `src/listing.ts` the page's filter and lists as pure functions;
  `src/errors.ts` `ResourceError` and `NotWithdrawnError`. The package has no `.` export.
- **The kinds** are `lesson`, `song`, `planning`, `game` and `support_letter` (`RESOURCE_KINDS`), in that
  order everywhere. A support letter is listed as any other kind, and Get ready draws the first one
  by position tagged with the featured season in a part of its own (`supportLetter` of
  `apps/web/src/resources.ts`), one link per language, the page's first
  ([slices/P1-07.md](slices/P1-07.md), rulings 19 and 20). A
  title is a text per language of at most 120 code points with English required, a description at most 600
  and optional: absent, or blank in every language, it is stored as null, and otherwise needs English.
  Texts pass `normaliseText` as a form's do.
- **Items per language.** `resource_item` holds at most one row per resource and locale (`en`, `ro`, `es`),
  either a PDF of the media library or an address `safeHref` accepts, never both (a check of the table, and
  a trigger refuses an asset that is not a PDF). A file is uploaded with the kind `pdf` only.
- **Tags are seasons**, many to a resource, in `resource_season`; a resource may carry none. A tag of a
  draft season may be set and is never shown: the public views read only tags of seasons out of `draft`.
- **Published means visible, held by the database.** A resource is published (`published_at` set) only
  while it has at least one item and either no tag or a tag of a season out of `draft`. The constraint
  triggers `resource_visible`, `resource_season_visible` and `resource_item_visible` (`0017_resources.sql`,
  deferred to the end of the transaction and enabled always) hold that for every role; since
  `0020_resources_review.sql` the trigger also checks the resource a tag or an item was moved away from,
  and a truncate of `resource_item` or `resource_season` is refused, as it is for `resource`. The
  functions of the store set the deferred triggers to run at once inside the caller's transaction and back
  to deferred, so a caller gets `not_visible`, or `invalid` naming `items`, and not a driver's error at its
  commit. A published resource cannot be deleted (a trigger): it is withdrawn first.
- **Order** is a place within the kind (`position`, unique per kind, deferred): a new resource goes last
  in its kind, a change of kind puts it last in the new one, and `moveResource` swaps it with its
  neighbour. A write that changes the order takes the lock of the order before any row; a write that
  changes no place takes the row alone.
- **Versions and the record.** Every write raises `version` and carries the version read (`stale`
  otherwise), and writes `recordChange` as `resource.<verb>` with the columns that changed; a move writes
  one entry for each of the two rows it swaps.
- **Publishing and the files.** A resource's PDFs are in the public store exactly while it is published.
  `publishResource` reads and checks (`not_found`, `stale`, `not_visible`, `invalid`, `not_ready`), makes
  each PDF public, then in one transaction takes the shared lock of public use, compares the row again,
  reads each PDF `for share` and marks the resource; a failure withdraws again what it made public unless
  another public use names it (`asset_in_public_use`), and names in `NotWithdrawnError` what that undo
  left public. `unpublishResource` clears the mark, then withdraws each PDF under the same question and
  names a failed withdrawal in `notWithdrawn`. `setItem` and `removeItem` follow that order on a published
  resource, and on any resource delete a PDF that no row names any longer (`deleteAsset`, a failure logged
  and not thrown). `asset_in_public_use` answers yes for a PDF of a published resource as well as for a
  page's picture and a season's hero.
- **What `web` reads**: the views `resource_public`, `resource_season_public` (a tag's season by slug,
  name, start and whether it is archived; no id) and `resource_item_public` (a PDF only while its asset is
  public and ready, with its public name and size), as `web_ro`, through `publicResources` of
  `apps/web/src/resources.ts` on the pool the page and season readers share. A failure is logged by its
  name and code and thrown as a `ResourceReadError`, which Get ready says in that part.
- **The list** (`components/resources/`) is the part "Materials" of Get ready, with a filter above it: a row of kinds and
  a control of the season, both links, so it needs no script and every view is an address: `?season=<slug>` or `?season=all`, and
  `?kind=<kind>` or none (`readFilter`), and `?q=<words>` while the season has more than twelve songs, which the
  links of the kinds keep. Without `season` it shows the featured season when a resource
  carries it, else all; an unknown or malformed value counts as absent, and the page never answers 404 for
  a filter. Only resources with something to open count: a published resource with no visible item draws
  no card, offers no season and no kind, and is never the default. Under a season, the resources tagged
  with it; under `all`, every one, those without a tag included. Each resource is a row
  with the icon of its kind: title and description in the visitor's language or English, the description as
  plain text, its items with the visitor's language first, the first opened by the row's title; a PDF links to
  `/files/<name>` with a `download` name made from the title and the language (`downloadName`) and its size
  in decimal kilobytes or megabytes (`sizeLabel`). The canonical address is `/rules` whatever the
  query.
- **The readiness item.** The check `resources` (`packages/season/src/readiness.ts`), a warning before every
  change into a public state, lists `resource_untagged` for each resource, published or not, that carries
  no tag, named by its id. It never blocks.
- **The seed** writes six resources (`packages/db/src/seed/data.ts`): a published lesson and song and an
  unpublished planning document tagged with the featured season, a published game tagged with the archived
  one, a published game without a tag, and the published support letter of the featured season, in English
  and Romanian; their items are links on `example.org`, and no file.
- **The administration** is what the office is drawn at the place Materials (`apps/app/src/pages/materials/`, with
  `apps/app/src/components/resource-editor/`; [panel.md](panel.md), "Materials"), behind `content.manage` for the
  organisation. Its posts are at `apps/app/src/pages/admin/resources/**`, whose GETs lead on to the place. `index.astro`
  posts `move`, `new.astro` takes the strip that adds a material (`add.ts`: a file or a link, a new material or the one
  that misses it) and `setlists.astro` the order of the songs. `[resource]/index.astro` takes `action` and `expected`:
  `save`, `seasons`, `access`, `link.set`, `item.remove`, `publish`, `unpublish` and `delete`. An action done answers 303
  with `?done=<action>`; a refused one draws the page again with its status and the sentence of its code
  (`refusal.ts`). The removal of a PDF and the deletion ask first: without `confirm=yes` their post changes nothing.
  `form.ts` reads the fields and finds their faults with the schemas of `@platform/resources/input`; `actions.ts` parses a
  post, then runs it: the texts, the seasons and a move in one transaction (`asStaff`), everything that moves a file
  through `change.ts` on a connection outside one, which logs the ids of the PDFs a change left public.
- **The upload** (`[resource]/upload.ts`) takes a PDF for one language (`file`, `locale`, `expected`), capped
  at `PDF_UPLOAD_MAX_BYTES` before a byte is read and counted against the person's 30 uploads in ten
  minutes; it stores the file, sets the item, and comes back with `?done=upload` or `?error=upload.<code>`.
  A PDF stored for an item it could not be written to is deleted again. `[resource]/files/[asset].ts`
  answers the PDF of an item of that resource from the private store, published or not, as an attachment
  named as the public page names it.

## Contact and the inbox

The contact form, the form to propose a location and the inbox they write into are `packages/contact`
(`@platform/contact`) and "Write to us" on About us (`/about#write`), whose forms post to `/contact` and
`/contact/location` of `web`; a post is answered at its address, and a visit to either leads to that part
([slices/P1-09.md](slices/P1-09.md)). Part 1 is the tables, the forms, the insert function and the inbox's
functions; part 2 is the inbox's screens in `app`.

- **What the package holds.** `src/fields.ts` the fields of both forms and their checks (`checkMessage`,
  `checkLocation`); `src/submit.ts` what `web` writes and reads (`submitContact`, `readRoutes`);
  `src/inbox.ts` the inbox; `src/routes.ts` the routing list. The package has no `.` export.
- **The two forms.** The one for a message asks a name (1 to 80), an email address in the form of `MAIL_ADDRESS`, a
  route (a choice shown only when more than one route is listed, `general` otherwise) and a message (10 to
  4,000). The one that offers a place (`?subject=place`) asks a name, an address, an optional phone, a country of the
  list in the code, a town, the site there (`school`, `church`, `yard` or `other`, with a description required for
  `other`) and one text about it. A proposal is a `contact_message` of the kind `location`
  with its fields in `location_proposal`. The language of the page is stored for the reply; the network
  address, the user agent and the tokens are not.
- **The guards of a post, in order** (`handleContactPost` of `apps/web/src/forms/post.ts`): the middleware's
  methods and origin check; the body (`application/x-www-form-urlencoded` only, else 415; at most 131,072
  bytes, else 413); the form token (`forms/token.ts`: kind, moment and submission id signed with
  HMAC-SHA256 under `WEB_FORM_SECRET`; one out of form or of the other form, 400); the honeypot `website`
  (filled: the thanks view, nothing stored, a post counted); the fill time (3 seconds to 24 hours, else
  400); the fields (422, each fault under its field and in a summary); the limit per client (one in-process
  `TokenBucket` for both forms, five posts an hour, `forms/limit.ts`; 429 with `Retry-After`); the bot
  check (`forms/bot-check.ts`, 400 when it fails, 503 when the vendor does not answer within 5 seconds);
  the insert (`stored` or `duplicate` both give the thanks view, a failure 503). A refused form is drawn
  again with what was typed and a fresh token, except after a 413 or 415. Nothing typed, no token and no
  address is logged: a refusal is `contact refused` with its reason. No email is sent to the visitor.
- **The settings** (`apps/web/src/settings.ts`, `infra/.env.example`): `TURNSTILE_SITE_KEY` and
  `TURNSTILE_SECRET_KEY`, both or neither; `TURNSTILE_ORIGIN`, the origin of the widget's script and of the
  verification, `https://challenges.cloudflare.com` when empty; `WEB_FORM_SECRET`, 32 bytes in base64
  (`openssl rand -base64 32`); `WEB_TRUSTED_PROXIES`, the proxies whose `X-Forwarded-For` names the client.
  The forms are drawn only when both keys, the form secret and `DATABASE_WEB_URL` are set; otherwise the
  pages say the form is not available and a post answers 503. `infra/.env.example` gives the vendor's
  published test keys, which hold no secret: the site key `1x00000000000000000000BB` (an invisible widget
  that passes) and the secret `1x0000000000000000000000000000000AA` (passes every token). Under a test
  secret the server does not compare the answer's `action` and `hostname`, and logs
  `bot check on test keys` once in a process, at the first use of the forms. The visitor's address is never
  sent to the vendor. About us, the answers of the two addresses and the newsletter's page alone add the vendor's origin
  to `script-src` and `frame-src`, and answer `Cache-Control: no-store`.
- **The function `web` writes with** is `submit_contact_message` (`0018_contact.sql`, replaced in
  `0019_contact_readers.sql`), owned by `migrator`, `security definer`, executable by `web_ro` alone. It
  checks every argument as the tables do and refuses one with SQLSTATE 22023 and a message naming the
  argument, never its value; refuses an unknown route and, for a message, one not listed; gives every
  proposal the route `location`; copies the route's addressee onto the message; and answers `stored`, or
  `duplicate` for a submission id seen before. `web_ro` reads the routes through `contact_route_public`
  (key, label, order; never the addressee) and nothing of the tables.
- **The routes** (`contact_route`) each name one person or one role. Two are built in and never removed:
  `general`, addressed to `coordinator`, which stays listed (the check `contact_route_general` of `0019`;
  `saveRoute` refuses to unlist it with `unlisted`), and `location`, never listed, which every proposal
  takes. `listRoutes`, `saveRoute` and `removeRoute` keep the list; the table has no row security, so
  `saveRoute` and `removeRoute` check in code that the context holds `inbox.manage` plainly. A route's
  person is one `contact_inbox_people()` names, and its role one that holds `inbox.manage` in
  `role_permission` (`addressee` otherwise). The seed adds a third route, `director`. A person of the
  contact page's people block whose `contact` holds the key of a listed route, chosen in the page editor, has a
  button that opens the form with it chosen; a person without one has none.
- **Who reads what.** `contact_message`, `location_proposal` and `contact_reply` are C2 with row security
  forced. A context holding `inbox.manage` plainly reads every message; one holding it under
  `addressed_to_actor` reads the messages addressed to its person, or to a role its person holds by a live
  assignment that itself reaches the organisation (`contact_addressed_to_actor`, as
  `0026_contact_role_reach.sql` writes it). Only such an assignment opens the inbox: a Coordinator of one
  season holds the permission for that season and reads no message, and a Treasurer who also coordinates one
  season reads none addressed to `coordinator`.
  `contact_inbox_people()` names everyone who holds the permission for the organisation, the list an
  addressee and an assignee are chosen from; `contact_message_readers(person, role)` names those who can
  read a message with that addressee.
- **The inbox's functions of part 1** (`src/inbox.ts`, as `app_rw` inside the caller's `withContext`):
  `listMessages(filter)` (status, kind, assignee `me`, `none` or an id, spam, page of 50; an unknown name
  or value is `RecordError('filter')` before any statement; a message marked spam is left out unless
  asked for, and the record always says whether it was), `readMessage`, `setStatus` (`new` to `open` or
  `closed`, `open` to `closed`, `closed` to `open`), `assign` (to a reader of the message only),
  `markSpam` (which also closes), `reply` (a `contact_reply` row and the email `contact.reply` queued with
  `sendTemplate` in one transaction; refused on a closed message or one marked spam), and `inboxPeople`.
  Each change carries the version read and writes one `recordChange`; each list and detail writes one
  `recordAccess`. A refusal is an `InboxError` with its reason (`not_found`, `stale`, `transition`, `spam`,
  `closed`, `assignee`, `body`).
- **The inbox** in `app` ([slices/P1-09.md](slices/P1-09.md), rulings 24 to 34; its addresses and its look are of
  [slices/P1-23.md](slices/P1-23.md), sections 4 and 10, and [panel.md](panel.md), "Messages") has its parts in
  `apps/app/src/components/inbox/`, behind `inbox.manage` for the organisation. Nothing in it needs a script.
  - `/messages` lists 50 messages a page for whoever passes that guard, with its chip and its page in the address
    (`assignee=me`, `status=closed`, `spam=yes`, `page`; `filter.ts`). A value that names nothing is read as absent.
    `/admin/inbox` leads there.
  - `/messages/<id>` shows what was sent, the thread, the reply form and the forms `status`, `assign`, `spam` and
    `place`, which post to `/admin/inbox/<id>` (`actions.ts`, `places.ts`). The list and the message act through
    `asInbox` of `load.ts`: `asStaffHolding` with `addressed_to_actor`; the place is added under `teams.manage`. An
    address that names no id, no message, or one not addressed to the reader is the same 404.
  - `/settings/contact` keeps the routes, there called subjects ([slices/P1-23.md](slices/P1-23.md), section 5), through
    `asStaff`, for those who hold the permission plainly. They post to `/admin/inbox/routes`, whose GET leads there
    (`route-actions.ts`: `add`, `save`, `up`, `down`, `remove`, `restore`). A key is made of the English label
    (`components/lists/key.ts`), and nobody is asked for it or for a position. A removal is made at once and answered with
    the list and its Undo, which posts the subject whole.

  Each form posts `action` and the version read (`expected`) and comes back to the message, or to the routes, with
  `?done=<action>`. A refusal draws the page again with its status (`refusal.ts`): 422 beside a field, 409 for
  what the message or the route no longer allows, 403, 404. The text of a refused reply is kept on the page, a
  stale one and a failure of the outbox (500) included. It is not kept with the 404 of a message that has left
  the reader's reach (ruling 40), nor for a body above `MESSAGE_FORM_MAX_BYTES` or out of form, which is
  refused unread. A failure whose message is newer than the one answered says that the reply may be in the
  thread. Each drawing reads the message once, since every read is recorded. A person `inboxPeople` does not
  name is drawn as a former member of staff. A reply carries the address of `MAIL_REPLY_TO` when it is set
  (`src/mail.ts`).

- **Posting a form on a development machine.** With the local database running and seeded, build the site
  (`npm run build -w @platform/web`), start the stand-in of the bot check from `tests/e2e`
  (`node support/bot-check.ts`, on `127.0.0.1:4409`), then start the site from `apps/web` with the address
  of `web_ro` from `.env` as `DATABASE_WEB_URL`, the published test keys,
  `TURNSTILE_ORIGIN=http://127.0.0.1:4409` and a form secret made with `openssl rand -base64 32`,
  besides `WEB_ORIGIN`, `APP_ORIGIN` and `ORG_NAME`, and open `/about#write` in a browser at `WEB_ORIGIN`.
  Without `TURNSTILE_ORIGIN` the page loads the vendor's own widget, which needs the internet. A post has
  to come from a page of `WEB_ORIGIN` (the origin check) and at least 3 seconds after the page was drawn;
  five posts an hour from one address reach the limit until the process restarts.

## Spreadsheets

A table is written as XLSX or CSV by `packages/sheet` (`@platform/sheet`, [slices/P1-13.md](slices/P1-13.md),
decisions 24 and 25), which has no dependency: `writeXlsx(sheet)` of `./xlsx` and `writeCsv(sheet, { separator })`
of `./csv` take one sheet of typed cells (`./sheet`) and give its bytes. It writes and does not read.

- **A cell is a text, a number or a day by its column, never by its look.** A text that starts as a formula
  does (`startsFormula` of `./formula`) keeps its characters in XLSX, where it is an inline string with the
  mark of a quoted text, and gets one `'` before it in CSV, every phone number among them. No element `<f>` is
  written. Headers pass the same rule. Under the separator `;` a number has a decimal comma, as the programs
  that split on `;` read it.
- **What is refused,** as a `SheetError` with its reason and before a byte is written: a text over 32,767
  characters, more than 1,048,576 rows, a row longer than the columns, a name Excel does not take, a number that
  is not finite, a date that is no day. Half a surrogate pair becomes U+FFFD and a character XML does not allow
  is left out.
- **The header of `xlsx.ts`** lists the six parts of the file and what to know before changing one. To look at a
  file, unzip it: `unzip -p file.xlsx xl/worksheets/sheet1.xml`. How Excel and Numbers open one is tried by hand.
- **The export of applications** is `packages/apply/src/staff/export.ts`, run in a context made for
  `exports.people`: `exportColumns` the columns a view can have (`EXPORT_COLUMNS`, and the season's questions
  when the view names one season), `countExport` the number of rows, `exportRows` the cells. It reads the rows of
  the staff table through the conditions and the order of `list.ts`, over all pages, and of an application only
  the answers its columns name. It holds nothing of class C3: a column that would is not added. It refuses more
  than 5,000 rows, 75 columns or 20 MiB of text, and writes one `data_access_event` of the kind `export` before
  it gives a row.

## Permissions

Who may do what is decided in one place, `packages/core/src/access` ([slices/P0-02b.md](slices/P0-02b.md)).

- **The catalogue** (`catalogue.ts`) names every permission, each belonging to one row of the matrix of
  `plan/03-data-and-permissions.md` §5, and the eleven roles. **The matrix** (`matrix.ts`) says, row by row,
  what each role holds and how: through permissions, as a person's own, or as a member of a team. What a
  built-in role holds is read out of it. A test reads the plan's tables as they are written and compares
  them with the code cell by cell: a change of one without the other fails.
- **A permission a role holds has conditions and a reach.** A condition is a named fact the code that uses
  the permission has to find true (the season's state, a message addressed to the person). The reach says
  how far the permission goes from the scope the role is held in: what lies in it, the whole season of a
  team, or everything.
- **`authorize(actor, permission, target)`** (`authorize.ts`) is what a route's guard asks. It lists every
  way the actor holds the permission for the target, each with its conditions; a way with conditions is a
  yes only once the route has found them true. A staff role counts only in a session with a second factor.
- **The context of a transaction** is made by `contextsFor(actor, permission)`: one for each set of
  conditions the actor holds the permission under. It goes to `withContext` of `packages/db`. A policy reads
  it with `ctx_has('<permission>')`, `ctx_seasons()`, `ctx_regions()` and `ctx_teams()`, and names the
  conditions it holds as their last argument: `ctx_has('inbox.manage', array['addressed_to_actor']) and
addressed_to = ctx_person()`. Asked without, the functions answer a limited context as if it opened
  nothing, so a policy that forgets a condition shows a limited actor no row. No policy reads
  `ctx_permissions()`.
- **To add a permission**: its entry in the catalogue, its place in a cell of the matrix, a migration with
  its rows in `permission` and `role_permission` (a test compares the tables with the code), and the plan's
  table when a row of it changes. A requirement the matrix has no row for gets its permission by a decision
  (P-109).
- **Granting a role** goes through `packages/db/src/roles.ts` and nothing else: `grantRole`,
  `changeAssignmentEnd`, `revokeAssignment`, `activateWaiting`, `listAssignments`
  ([slices/P1-02.md](slices/P1-02.md)). They take one lock, read the granter again as the database has them
  at that moment, decide with the rules of `access/assignments.ts` (who may grant what, nobody on their own
  assignment, one System Admin always left standing without an end, no second assignment of a role in a
  scope) and write the change with its audit entry. A hand-written insert or update as `app_rw` passes by
  those rules: the database holds only that a granter acts within the reach of a context made for
  `roles.assign`, never on their own row, names themselves as granter or revoker and dates a revocation at
  its own moment, and that an assignment is never deleted, never changed in what it is, and never changed
  at all once revoked or ended.
- **A context names the permission it was made for** (`purpose`, written by `contextsFor`). A policy over
  the rows of a season, a region or a team asks for it beside the place:
  `ctx_has('roles.assign') or (ctx_for('roles.assign') and season_id = any (ctx_seasons()))`. Without it a
  context made for anything else its person holds in that season would open the row.
- **A test of who may reach a route** is written with `harness.ts`: `PERSONAS` (a visitor, an account
  without a role, each role in its scope, roles held elsewhere, staff without a second factor) and
  `expectedAccess`, which reads the matrix and knows nothing of `authorize`.
- **Access** (`apps/app/src/pages/settings/access`, and `apps/app/src/pages/season/roles.astro` for one season, both
  from `apps/app/src/components/roles/`; what it looks like is in [panel.md](panel.md); the rules are those of
  [slices/P1-02.md](slices/P1-02.md), part 2, rulings 15 and 17 to 25, 29 and 36 to 41) lists what
  `listAssignments` gives the actor, `?all=1` adding the ended and the revoked. A person (the holder, the granter,
  the revoker) is named by the given and family name `person` holds and by no handle. The posts go to
  `/admin/roles` for the organisation and its regions and to `/admin/seasons/[season]/roles` for a season, each with
  an `action` field: `grant`, `end` and `revoke` with the assignment's `id`, `resend` and `cancel` with that of an
  invitation; a post naming an assignment of another scope than the screen's is 404. Each acts through the functions
  of `packages/db/src/roles.ts` and `invitations.ts` under the actor's context for `roles.assign`, and reads whatever
  else it needs in a transaction under that context (`asStaff`). A grant reads its fields and whether the actor may
  grant that role in that place on this screen before it takes a token of the lookup's limit (30 a granter in ten
  minutes, 429 with `Retry-After`) and asks the provider for the account of the address (`findAccountByEmail` of
  `apps/app/src/factors.ts`: exact, without case; none or more than one is not found, and only the count is logged).
  The address is the one typed, or that of the person chosen while it is proven, or as an import wrote it and nobody
  else proved it (`addressOf` of `actions.ts`). An address nobody here signs in with is invited. A grant whose role
  waits queues `role.waiting` to the address, in a transaction of its own right after the grant's (the functions of
  `roles.ts` begin their own transactions). An end date is a calendar day that stands for the first moment of the
  next day in the season's time zone, or in UTC for the organisation and a region. The sheet of a role holds the day
  the end falls in, in the zone the screen uses now: for an end that is no first moment of a day there (a season
  whose zone changed after the end was set), the day of the moment just before it, so that saving the form moves the
  end to the next midnight of that day. The statuses are ruling 20's: 303 with `?done=` and the id, 422 beside a
  field, then 409, 403, 404 and 500; a post refused with 403, 409 or 422 draws its form again with the values
  posted, a 500 does not. The forms are drawn whatever the age of the sign-in: a post whose sign-in with a second
  factor is over 15 minutes old is held through the step (`apps/app/src/held-form.ts`) and drawn again, to be sent
  once more. No email is put in an address, a log line or a refusal.

## Routes

Every request to `app` passes one guard, chosen by the route it reached ([slices/P0-02c.md](slices/P0-02c.md)).

- **The manifest** (`apps/app/src/routes.ts`) lists every route of `app` under the pattern the router
  matches it by (`/seasons/[season]`), with a guard for each method it answers. A route that is not listed
  answers 404, and a method that is not named 405; `HEAD` takes the guard of `GET`. A test fails when a file
  under `src/pages` has no entry, or an entry no file, and the route matrix test runs every entry as every
  persona of the access harness.
- **Four kinds of guard.** `public` reads no session. `webhook` reads none either: the route checks its
  sender's signature itself. `session` takes any signed-in account, and is the kind of a route that serves
  what is a person's own. `permission` names a key of the catalogue, the target (`organisation`,
  `seasonTarget('season')`, or a function of the route's parameters that passes each id through `normalId`),
  and in `holds` the conditions the route finds true itself: a way held under any other condition counts as
  closed.
- **To add a route**: its file under `src/pages`, and its entry in the manifest, with `page: true` for a
  page a person opens (a read of it without a session is sent to the sign-in). The two tests cover it. A
  route with a parameter of a new kind teaches the matrix test's support (`test/support/expected.ts`) to
  fill it.
- **What a route is handed**: `locals.access`, with the session, the person, the actor and the decision, as
  far as its kind of guard reads them. A `permission` route opens its transactions with
  `contextsFor(access.actor, permission)` and `withContext`; a `session` route with
  `ownContext({ person })`.
- **A refusal** is one word in a JSON body, with its status: `not-found` (404), `method-not-allowed` (405,
  with `Allow`), `unauthenticated` (401), `forbidden` (403), `second-factor` (403: a second factor is all
  that is missing), `identity-provider-unavailable` (503). It names no permission, role or person. A browser is
  drawn a page in its place, with the same status: `/refused` for its read, and the card of the door for its post when
  the session has ended, which says that nothing was saved and comes back to the page of the form (`endedAddress` of
  `src/door.ts`).
- **The door**, `/` (`GET`, `applicant` with `open`; [slices/P1-23.md](slices/P1-23.md), section 2). The
  middleware asks `openDoor` of `src/door.ts` what the address opens and draws it there, with
  `cache-control: no-store`: the page of `/admin` for whoever passes its guard and has a part in the office, the
  page of `/home` for any other session, the application of whoever holds an applicant's pass alone, by the guard
  of `/applications`, and the card of `src/components/door/` for a browser that has none of these. Each guard is
  asked as if its own address had been opened, and the page is handed what that guard gives. A staff role held back
  by the second step has the question of the step first, once a sign-in ("Not now" keeps the moment of the sign-in
  in the cookie `step-later`), then one line of Today. A guard that finds no session sends the browser to
  `/?returnTo=<the address>`, whose card leads to the sign-in with that address. A read of `/home`, `/admin`,
  `/more` and `/admin/more` past its own guard leads to `/` with its parameters, and so does `/applications` for a
  session without a pass, unless its address names a season or the list (`startInstead`). A post to `/home` is
  answered there. A link to somebody's applications therefore asks for the list (`ownApplicationsAddress`). The
  provider returns the browser to `/` after a sign-out, which ends an applicant's pass the browser holds as well
  (`endPass` of `src/pass.ts`), so that the card stands there and not the application of the pass.
- **The word for the site** (`src/site-word.ts`, the same section): with `SITE_COOKIE_DOMAIN` set, the first page a
  session opens sets the cookie `signed-in` for that domain, `edit` for whoever passes the guard of `/website`
  and `yes` for the others, until the session itself ends. `/` asks again. A page that finds no session, the
  sign-out and the callback of a new sign-in take it away.
- **The other routes of the session.**
  `/auth/sign-in` and `/auth/callback` (`GET`, `public`) are the helper's `signIn` and `callback`;
  `/auth/sign-out` (`POST` only, `public`) its `signOut`, behind the guard's origin check and the helper's
  own; `/hooks/idp` (`POST`, `webhook`) the receiver. The four paths come from `IDENTITY_PATHS` of
  `packages/core/src/identity.ts`. `/me` (`GET` and `POST`, `session`) is the person's own settings, with the
  signed-in account's handle and the sign-out form ([portal.md](portal.md), section 3); `/account`, their address
  before, leads there and keeps the post of the language.
- **The session is the session helper's** (`@robyrew/astro-logto` at its tag v0.4.1, decision 18), made
  once per process in `src/session.ts` (`createAuth`). Its cookie is `__Host-sid` on an https origin
  (host-only, `Secure`, `Path=/`) and `sid` on http, `HttpOnly` and `SameSite=Lax` both, for 14 days; a new
  id is given at the sign-in and again after the callback, and a session is revalidated with the provider
  by a refresh grant after 10 minutes. `readSession` reads it into `Session`: the account's id (`sub`),
  `signedInAt` (the moment of the callback that made it, which a refresh does not move), the handle
  (`displayHandle` of the claims: the provider's user name when it passes the shared handle rule, otherwise
  a fallback made from the id) and `verifiedEmail`, only when the provider says the email is verified. An
  account without one signs in all the same. The claims go no further. Access is decided by `sub` alone,
  through `person_of_account`; the handle is shown and never read by a guard, a query or a log line. A
  sign-in and a sign-out write no audit entry (decision 31).
- **Its table is `app_session`** (`packages/db/migrations/0023_app_session.sql`): the helper's five columns
  and two indexes, class C1 without row security, read and written by `app_rw` alone (`backup_ro` reads it
  as it reads everything). The helper's store (`postgresSessionStore`) issues no DDL and runs outside any
  context, on `app`'s one pool (`src/database.ts`, `createPool(DATABASE_APP_URL, 10)`, made at its first
  use, so the probe of `/healthz` opens no connection). A row holds a blob sealed with AES-256-GCM under a
  key drawn from `APP_SESSION_SECRET`, an id that is an HMAC of the cookie's value and a user key that is an
  HMAC of the account's id: nothing in it opens without the secret, and a row sealed under another secret
  is dropped when read. A store that cannot be read is read as signed out (the lead's ruling 5).
- **"Sign out of all" keeps its moment** (`signOutEverywhere` of `createAuth`, `src/signed-out.ts`,
  `0111_signed_out_everywhere.sql`): the rows of the account are deleted, and every session, at the callback and at each
  read, whose `auth_time` is older than that moment or missing is refused. The sign-in service keeps a session of its
  own on each device, which answers a sign-in without the password; the callback then begins another one with
  `prompt=login`, back to the same address. A read that is refused deletes that row alone. The moment is kept under an
  HMAC of the account's id whose key is drawn from `APP_SESSION_SECRET`, for 30 days after it last refused one. It is
  compared by the second, as the service gives `auth_time`, so the clocks of the database and of the service have to
  agree. The suspension of a person keeps the moment too (`endSessions`): the account gives no person while it lasts,
  and a device would otherwise come back without the password once it is lifted.
- **The loaders of a request** (`src/loaders.ts`, decision 24), in order: the session, the person of the
  account (`findPerson`), the actor (`loadActor`, as without a second factor), the second factor. Each runs
  only when the guard reaches it, at most once, and its answer is kept for the request; a `public` or
  `webhook` route reads none. An account no person is linked to has a session without an actor. A read of
  the database that fails is logged by its name and code and answered with an error of the module's own
  with no cause.
- **The second factor is the provider's, asked per account** (`src/factors.ts`, decision 21). A session has
  one when its account had a TOTP or passkey entry at the moment it signed in: the earliest creation time
  among those entries is at or before `signedInAt`. Backup codes alone do not count. The reader asks the
  provider's Management API (`GET /api/users/{id}/mfa-verifications`, the id one encoded path segment) as a
  machine-to-machine application of `app`'s own, with a `client_credentials` token kept until 30 seconds
  before it expires. Answers are kept in the process per account for five minutes, at most 10,000 accounts,
  the oldest first out; an answer of none given before the session signed in is asked again. A 404 is
  none. A refusal, no answer within 5 seconds or another shape is `ProviderUnavailable` (method, path
  pattern and status; never a body or a secret): a kept answer then stands, and without one the guard
  answers 503 `identity-provider-unavailable` where only a second factor would open the way. Only the guard
  asks, and only for an actor holding a staff assignment, so an applicant never causes a call. A factor
  enrolled during a session lifts nothing until the person signs in again; a factor removed takes the mark
  at the next answer.
- **The receiver of the provider's webhook** (`src/receiver.ts`, decision 23) answers 411 to a request
  without `Content-Length` and 413 to one that declares more than 64 KiB, before the body is read; then the
  helper's handler checks the signature (`logto-signature-sha-256`) in constant time (401), refuses an event
  older than 15 minutes (400) and acknowledges a delivery id it handled before in this process without its
  callbacks. `User.Deleted` and a suspension drop every session of the account; those two and
  `User.Data.Updated` forget its second-factor answer. It opens no context.
- **A deployment may admit listed accounts only** (decision 32, `APP_SIGNIN_ALLOWED_SUBS`). Unset, every
  account of the provider is admitted, which is production's setting. When it is set, the helper's
  `resolveUser` refuses an account the list leaves out, so the callback writes no signed-in row, drops the
  sign-in in progress and answers a page of status 403 that says the deployment admits listed accounts
  only, naming neither the account nor the list; the log line carries a count. The session module writes
  that page itself, as the card of the door (`doorDocument`). The code goes one step
  further than the slice's text: `resolveUser` runs at every request and the loaders check the list too,
  so a session made before the list was set is read as none. The receiver reads a signed, current event
  from a copy of the request with the helper's own check and acknowledges one about an account the list
  leaves out with 200, without handing it to the helper: nothing of it is kept, not even its delivery id,
  and no line is written of it.
- **The sign-in has a limit per client address** (`src/limit.ts`, decision 26): one bucket in the process
  for `/auth/sign-in` and `/auth/callback`, 20 tokens and 20 more an hour, at most 10,000 addresses, the
  address read behind `APP_TRUSTED_PROXIES` by `limitKey` of `packages/core/src/http/client-address.ts`;
  a refusal is 429 with `Retry-After`. Each sign-in writes a row that only its expiry removes.
- **What reaches a log** (decision 28, P-185). The logger `app` hands the helper keeps the helper's fixed
  text, reduced to plain characters and 120 of them, and drops the detail the helper hands it with, which
  can quote a driver's message. No line holds an account's id, a handle, an email, a token or a secret.
- **Signing in on a development machine.** `app` signs in through the session helper's stand-in provider
  (`@robyrew/astro-logto/testing`), never through a real one: it signs in whichever of its accounts is
  picked. With the local database running, migrated and seeded, start the stand-ins from `tests/e2e`
  (`node support/fake-idp.ts`): the helper's on `127.0.0.1:4403`, with the invented accounts and
  applications of `FAKE_IDP` in `support/servers.ts`, and the stand-in of the factor list
  (`support/fake-factors.ts`) on `127.0.0.1:4411`, since the helper's answers nothing of second factors
  (decision 29). Build `app` (`npm run build -w @platform/app`) and start it from `apps/app` with
  `HOST=127.0.0.1`, `PORT=4402` and `APP_ORIGIN=http://127.0.0.1:4402` (the browser tests' origin of `app`,
  which the stand-in's webhook is addressed to; over http the cookie is `sid`),
  `IDP_ENDPOINT=http://127.0.0.1:4403`, `IDP_MANAGEMENT_ENDPOINT=http://127.0.0.1:4411`, and from
  `FAKE_IDP` the application's id and secret as `IDP_APP_ID` and `IDP_APP_SECRET`, `webhookSigningKey` as
  `IDP_WEBHOOK_SIGNING_KEY`, the reader's id and secret as `IDP_READER_APP_ID` and
  `IDP_READER_APP_SECRET` and `managementResource` as `IDP_MANAGEMENT_RESOURCE`: the stand-ins accept
  those values only. Add an invented `APP_SESSION_SECRET` (`openssl rand -base64 32`), a `WEB_ORIGIN`, and
  the address of `app_rw` from `.env` as `DATABASE_APP_URL`; then open `/auth/sign-in?returnTo=/me`
  and pick `user-ana`, the seeded System Admin's account. The factor list holds no entry until one is set
  at `PUT /test/entries/{id}` of the stand-in (a JSON array of `{ type, createdAt }`, `type` `Totp`,
  `WebAuthn` or `BackupCode`), so `/admin` answers `second-factor` until a `Totp` or `WebAuthn` entry is set
  and the account signs out and in again, as a real account's enrolment does.
  `APP_SIGNIN_ALLOWED_SUBS=user-ana,user-sam,user-kit` admits the accounts the browser tests admit and
  refuses `user-lee` at the callback. The browser tests sign in the same way, with these values, on the
  seeded database of their run (`tests/e2e/playwright.config.ts`).
- **The guardian's page** ([slices/P1-12.md](slices/P1-12.md), decision 22, part 2). `/guardian/[token]`
  (`GET` and `POST`, `public`) is where a parent or guardian answers the consent a minor's application asks
  for, reached by the link of the email and by no account. `src/pages/guardian/[token].astro` draws what
  `handleGuardian` (`src/components/guardian/handle.ts`) decides, in this order: the middleware holds the
  method and, for a post, the origin (403 `origin`); the token's form (`guardianTokenHash` of
  `@platform/apply/token`: 43 characters of base64url) is checked before anything is read, and a malformed
  one is answered as a link that cannot be used, with no statement sent; then the pool (`appPool`) and the
  key ring (`appKeyRing` of `src/keys.ts`); for a post, the body (`application/x-www-form-urlencoded` only,
  at most 8 KiB, else the form is drawn again with 415 or 413 and a sentence asking for a button again) and
  the limit per address (one bucket in the process, 10 posts and 10 more an hour, the address read behind
  `APP_TRUSTED_PROXIES`; a refusal is 429 with `Retry-After`); then, under the context `guardian-consent`,
  `viewGuardianRequest` and, for a post, `confirmGuardianConsent`, its evidence sealed through the ring's
  `withRing` and `writeSealed`. A `GET` changes nothing, so a mail client that opens the link does not
  consent.
  - **What it shows.** The applicant's given name and the season's name, and four answers: processing
    and rules, two boxes a consent needs, and photographs and chat, yes or no, neither chosen in advance.
    Before them stand the days, the town, the training and the contribution of the season, read from what the
    public site shows (`components/guardian/season.ts`), and the way to write to the team. The
    words of each answer are the message its text reference names (`consent.guardian_*.text`), and the
    button to give consent and the one to decline post to the page itself; the decline skips the browser's
    check of the boxes (`formnovalidate`) and is asked about on a page of its own before anything is written
    (`GuardianAsking.astro`). A field at fault draws the form again with 422; an answer
    recorded draws the thanks, with what was answered and what comes next. The page is drawn in the language of
    the request, the one the applicant chose for the guardian, and the four text references are taken in it, so
    that the stored language and the stored words agree (ruling 19). The language menu draws it in another, with
    the words of the request's language under each consent, since those are the ones recorded.
  - **What it answers otherwise.** An unknown, expired, used or superseded token, and a malformed one, get
    one and the same page, "This link can no longer be used", with 410, in the language chosen in the menu, else
    the browser's; it says first that whoever has answered is done, since a button pressed twice ends there. Without
    the C3 keys, or when the database cannot be reached, the page answers 503 with a sentence
    (`guardian.unavailable.*`). Every answer carries `Cache-Control: no-store` and
    `X-Robots-Tag: noindex`; the page loads no script and nothing of another origin.
  - **Its log.** Each line names the route by its pattern (`/guardian/[token]`), the method, the request
    id and the page drawn (`form`, `thanks`, `gone`, `limit`, `unavailable`; the question before a decline is
    `form`, and what was answered is not said); a failure is logged by its name and code. No line, error or answer holds the token,
    its hash, the guardian's details or answers, or the applicant's sealed answers.
  - **Its words** are the keys `guardian.*` of `packages/i18n/src/messages/*`. A link is made when an
    application is sent from `/apply/[season]`, or by the button that asks again; the tests of the page
    (`apps/app/test/guardian.integration.test.ts`) make one through the functions of `@platform/apply`.
- **Applying** ([slices/P1-19.md](slices/P1-19.md), over [P1-12](slices/P1-12.md)). `/apply/[season]` (`GET` and
  `POST`, `applicant`) is one page, open to anyone, and `/applications` is the page of coming back.
  `handleApply` (`src/components/apply/handle.ts`) and `handleApplications` (`enter.ts`) read the visitor
  (`applicantVisit`: a session, a pass, or nobody known), what applying needs of the deployment
  (`applyServices` and a ring that loads, else 503) and the season, and give the page what to draw. What the
  page and the server share, the names of the fields and the answers in JSON among it, is `one.ts`.
  - **Before the body** of a post is read, `answerPost` takes from the limit per address, and a body of more than
    1 MB is read only with a session, a pass or the form's token in the address (`FORM_PARAMETER`), while
    `LARGE_BODIES` of `limit.ts` has room. A post of more fields than the form can have is not read further
    (`hasTooMany` of `posted.ts`). Every other upload of `app` shares that room: `readUploadForm` of `upload.ts` takes a
    place for a body of more than 1 MiB, one for each person, and answers 503 with `Retry-After` when there is none; the
    middleware gives the place back once the route has answered (`leaveRoom`).
  - **A post** of the form goes to `performOne` (`save.ts`): the guards of `guards.ts` (the token of this
    browser, the honeypot, the two seconds, the limit per address), every answer (`checkOne` of
    `@platform/apply/one`), then the proof of the address (`proof.ts`), and only then the person, the files and
    the application, made and sent in one transaction. A post that asks for JSON is answered in JSON, any other
    with the page or a 303. An action named in `OWN_ACTIONS` goes to `performOwn` of
    `src/components/application/`.
  - **The code and the pass** are functions of the database under the context `applicant-code` (0081): `code.ts`
    and `pass.ts` of `packages/apply`. Nothing of an address is kept before its code is right, and an address is
    answered the same whether it has applied or not. The pass and the browser's value are the cookies of
    `src/pass.ts`.
  - **The form** is `src/components/apply/one/`: `OneForm.astro` over the parts beside it, and one script,
    `client.ts`, whose parts that touch no page are in `pure.ts`. Without the script the same posts draw the page
    again. A refusal that may follow a right code (`SAID` of `pure.ts`) is written into the page: posting again
    would find the code used.
  - **The device's draft** is written by the script under `apply:<season>`, without what `isKept` leaves out, and
    taken away by the script of the form and by that of the page of an application.
  - **The tie of an account** is posted to `/applications` from the page of an application as well: its token is `placeToken` of `account.ts`, since one made for a season is refused there.
  - **In development** the page needs `C3_MASTER_KEY` with its id, `APP_FORM_SECRET`, `RATE_COUNTER_SECRET` and
    `MAIL_ADDRESS_SECRET` (each `openssl rand -base64 32`) and the key step run (`c3-keys`). The code is in the
    message queued to `email_outbox`. The seed's open season is `/apply/summer-camps-2027`.
  - **In a browser** the whole path is `tests/e2e/specs/apply.spec.ts`; `APPLY_SHOTS=<folder>` takes a picture of
    each state.
- **The public site** has a list of its own (`apps/web/src/routes.ts`): each route with its methods and no
  guard, since `web` holds no session. Its middleware reads the methods from it (`methodsFor`), and the same test
  compares it with the files. What both lists share is in `packages/core/src/routes.ts`.
- **A person's actor** is read from the database by `loadActor` of `packages/db` (`src/actor.ts`), and the
  person of an account by `findPerson`. The worker reads it the same way for a job that acts for a person
  (`apps/worker/src/queue/resolver.ts`).

## Staff applications

What staff do with the applications of a season ([slices/P1-13.md](slices/P1-13.md)) is
`packages/apply/src/staff/`, exported as `@platform/apply/staff/<file>`. Part 1 is the functions; the screens
are part 2. Each function runs on the connection `withContext` gives, in a context made for the one permission
its comment names, and refuses with a `StaffError`: a reason (`not_found`, `stale`, `move`, `own`, `consent`,
`address`, `archived`, `limit`, `invalid` with the fields, `too_many`, `reason`) and never a value.

- **Who sees what** is the database's to say (`0031_staff_applications.sql`): `application_in_reach` writes the
  rule once, and [plan/03-data-and-permissions.md](plan/03-data-and-permissions.md) §3 lists the functions over
  it. The queries name the rule again, since a person's own policy shows their own row, a draft too, in every
  context they act in.
- **The view** (`view.ts`, `columns.ts`, both pure). `viewOf(query)` reads an address, `viewQuery(view)` writes
  it in one order with the defaults left out, and `savedQuery(view)` leaves the page out too. A value out of
  form is read as absent; for an export `strictViewOf` gives nothing at all then. A parameter nobody filled
  (`season=`) counts as not given, and two different values of a parameter that is given once are out of form.
  `recordedView(view)` is the view as a record of a reading names it. A church is in the address as
  `church_key`, the first 16 hexadecimal digits of the SHA-256 of its folded name.
- **The table** (`list.ts`, `applications.read`). `listApplications` sends one statement for the rows, one for
  the total and one for the counts by status; `searchApplications` takes the text of a post, never of an
  address; `filterChoices` gives the names the filters draw, seasons and regions by id. The conditions and the
  order of a view are `conditionsOf` and `orderOf` over `APPLICATIONS`, which an export reads under
  `exports.people`. The age is computed at each reading from the season's first day.
- **One application** (`detail.ts`, `applications.read`). `readApplication` gives everything of class C2 under
  one record, or null for what is out of reach. It says nothing of the sensitive groups;
  `sensitiveQuestions` holds the questions an author marked, not whether they were answered.
- **The sensitive groups** (`sensitive.ts`, `notes.ts`) open one by one, each in a context made for its own
  permission: `.read_medical`, `.read_sensitive`, `.read_guardian`, `.read_pastor`, `.notes`. Each opening is
  recorded by its kind's helper of `packages/db/src/c3` before a value is given. A closed group and one never
  given both read as null or nothing: `sensitiveOpens` says which. Nobody opens a group of their own
  application as staff.
- **A System Admin's reason** (`reason.ts`). `giveReason` (`applications.read`) stores it, queues
  `notice.c3_reason` to the Directors (or the other System Admins) and gives how many were told; `liveReason`
  finds the person's own, whose id goes into the context of a group (the option `reason` of `contextsFor`) for
  thirty minutes and into no address or form; `listReasons` needs `audit.read`.
- **Deciding** (`decide.ts`, `applications.decide`). `STAFF_MOVES` lists the moves, the same ones
  `application_guard` takes. `changeStatus` locks the row, compares the version, writes the status, queues the
  email unless it is held back, and writes one event and one audit entry. The Missionary role follows the
  status by a trigger. A selection calls it once for each application, in a transaction of its own.
- **A guardian's consent by phone or on paper** is `recordGuardianConsent` of `guardian.ts`
  (`applications.record_consent`): for a minor's application that was sent and is neither declined nor
  withdrawn, at the version read, with a note of 10 to 2,000 code points, sealed. It takes no file.
- **Files** (`documents.ts`). `addDocument` and `removeDocument` (`applications.decide`) write the rows of the
  files staff add, at most twenty for an application; the caller stores the file first, passes its name through
  `cleanName` of `@platform/media/upload`, and deletes the file when the row was refused or removed. Staff never
  remove a file an applicant answered with.

## Security base

What a route, a form or a sensitive field leans on ([slices/P0-10.md](slices/P0-10.md)).

- **The origin of a write.** A request that changes something has to come from a page of the service it is
  sent to. In `app` the guard asks `checkOrigin` (`packages/core/src/http/origin-check.ts`) once it knows the
  route and the method, and refuses with 403 `origin`; a route of the kind `webhook` is exempt. In `web` a
  middleware asks it after the methods. The framework's own check is switched off in both: behind the
  reverse proxy it compares with the address the proxy reached. `app` reads `APP_ORIGIN` for it.
- **The server each service runs** (`apps/web/src/server.ts`, `apps/app/src/server.ts`, built into
  `dist/server.mjs`, which `main` names) wraps the adapter's handler in `serve` of
  `packages/core/src/http/server.ts`. Before the framework reads a request it answers 400, with no body, to
  a request target that is not in normal form (`isNormalTarget`): more than one leading slash, a `\`, an
  empty segment, a `.` or `..` segment, a character outside printable ASCII written as it is (a letter
  outside ASCII arrives escaped), an escape of an ASCII character (`%2e`, `%2f`, `%70`), an escape that is
  not UTF-8, a control character, a `#`. A slash at the end stays allowed, and the query is not checked
  beyond the last two. The answers Node would write by itself, to a request its parser cannot read and to
  an expectation it does not meet, are written by this server too, with the base headers; a handler that
  fails is answered with 500 and no body. It logs `listening` once, as a line of the services' log.
- **The base headers** (`baseHeaders`) are set by that server on every answer, a file of the build and a
  refusal included: `X-Content-Type-Options`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`,
  `Permissions-Policy`, and `Strict-Transport-Security` when the service's origin is `https`. The reverse
  proxy adds none of them.
- **The content policy** of each answer is written by the `policy` step of each middleware, through
  `answerPolicy` of `packages/core/src/http/headers.ts`. The framework allows the scripts and styles of a
  page by their hashes and refuses a `style` attribute (`security.csp` in `astro.config.ts`), and writes
  that as a header of the page's answer; for an answer of markup the step reads it and writes
  `pagePolicy` in its place: the framework's directives, `default-src 'self'` with images, fonts and
  connections from the service itself, the statistics origin of the deployment in `script-src` and
  `connect-src`, and `base-uri`, `object-src`, `frame-ancestors`, `form-action` and `frame-src`. A page
  carries one policy. An answer without a policy carries those last five alone (`policyHeader`). An answer
  that is not markup and comes back with a policy of its own keeps it, with the five as a second policy
  beside it: a published file is served under `default-src 'none'; sandbox`
  (`publicFileHeaders`), and a browser enforces each policy of an answer. The server sets the five, with
  no option, on every answer before the handler runs, and an answer with a policy of its own replaces
  them: what the framework answers past the middleware (its own answer to an error when no error page is
  reached, a redirect, a refusal of an encoding) still carries a policy. The policy step leaves a 404 or a
  500 without a body as it is: the framework answers a page's such answer with the site's error page and
  keeps the first answer's headers over the error page's. The payment provider's host is
  in `form-action` of the public site when the deployment has a donate action, or shows the preview pages,
  since a browser asks that directive again of the redirect from `/donate`;
  no host is written in the code but that one. A page that needs another origin (a picture, a frame, a
  script, a connection) gets it as an option of `pagePolicy`, read from a setting: nothing else widens the
  policy of a page, and a route that renders markup does not write one of its own. Under `astro dev` the
  framework writes no policy, so a page carries the five directives only: what a policy refuses is seen in
  a build (`npm run build`, then `node .`), and the browser tests run against one.
  Consequences for a page: no `style` attribute and no handler attribute in markup, and scripts in a
  component's `<script>`, which the framework processes and allows by its hash. A script may still set a
  property through an element's `style` object. `tests/e2e/specs/security-base.spec.ts` holds a case for
  each of these, and `tests/e2e/specs/files.spec.ts` the policies of a published file.
- **The request id**: the proxy's `X-Request-Id` when it is 8 to 64 letters, digits and hyphens, a new UUID
  otherwise; on `locals.requestId` and sent back with the answer.
- **Primitives a limit is built from** (`packages/core/src/http/`): `TokenBucket` for a limit inside one
  process, `clientAddress` and `addressKey` for whom to count (the last entry of `X-Forwarded-For` when
  the peer is a trusted proxy, an IPv6 address by its /64), `tooManyRequests` for the answer. A limit that
  must outlive a restart counts in the database: `hitCounter` of `packages/db/src/rate-counter.ts` keeps one
  row per limit, subject and window, the subject as an HMAC under a secret, never an address or an id. The
  two form pages of `web` count posts per client in one `TokenBucket` (see
  [Contact and the inbox](#contact-and-the-inbox)); the slice that adds another route names its limit.
- **The two records.** `recordChange(client, { action, entity, entityId, fields })` writes the audit trail:
  the names of the fields that changed, never their values. `recordAccess(client, { kind, subject, filter,
rowCount })` writes that personal data was read or exported; a search in free text is `{ search: true }`.
  Both are called on the connection `withContext` gives, so that the record commits or rolls back with what
  it describes, and both refuse, before any statement, what could carry a value instead of a name. A
  record is made from one reading of what the caller gives, copied into plain values. The forms keep free
  text out; they cannot tell a number, a date or a key that is a person's datum from one that is not, so a
  read narrowed by a telephone number, a date of birth or a name is recorded as `true`, like a search.
- **Sensitive data** (class C3) is sealed and opened only through the helper of its kind
  (`packages/db/src/c3/medical.ts`, `guardian.ts`, `pastor.ts`, `note.ts`, `sensitive-answer.ts`), which is
  the one source file that names the kind's table. `seal(ring, rowId, value)` gives the two columns of a
  row, `key_id` and `sealed`; `open` and `openMany` take the connection of a live context and write the
  record of the read before they give a value. The keys: a master key from the environment
  (`C3_MASTER_KEY`, 32 random bytes in base64, with `C3_MASTER_KEY_ID`), and one data key per kind in
  `c3_key`, wrapped under it. `node packages/db/src/cli.ts c3-keys`, run with the migrator's address and
  the master key, adds a key for each kind that has none and prints the kinds with their key ids; a
  service's role only reads the table. A ring of keys (`KeyRing.load`) is the table as it was when the ring
  was loaded: the service that holds one loads it again to follow a key that was retired. The function
  that opens a sealed value lives in `c3/sealing.ts`, which the package does not export; only the helpers
  call it. The tables of the five kinds and the services' settings for the master key come with the
  application form (P1-12).

## Jobs

Work done later or on a schedule is a job on the queue of [slices/P0-09.md](slices/P0-09.md): a row of the
table `job` in the platform's PostgreSQL, which the worker claims, runs and marks done. There is no other
queue and no Redis.

- **A job runs as the context that queued it.** `enqueue(client, kind, payload, { runAt?, dedupeKey? })` of
  `@platform/db/queue` is called inside `withContext`, on the client it gives, so the job is queued with the
  change that asked for it or not at all. The database writes the actor on the row from the live context
  (`actor_person` or `actor_system`); no statement can name it, and an insert outside a context is refused.
  A kind that runs as a person is queued under that person's context and runs under the plain context of the
  permission it declares (or the person's own context when it declares none), built again from the
  person's roles at each attempt; a kind with no person behind it runs under a named system context of
  `SYSTEM_CONTEXTS`. The worker reads a person's actor with `resolveActor`
  (`apps/worker/src/queue/resolver.ts`): a job has no session, and in a job a staff role counts as it would
  in a session with a second factor, while the role is active and not revoked.
  Before a job runs, the loop checks the actor on its row against its kind: a person for a person's kind,
  the very system context the kind names for a system's kind. A job that does not fit (queued by a plain
  insert, or by a caller that caught the refusal of `enqueue` and committed) ends dead with `ActorMisfit`.
  A person who no longer holds the kind's permission plainly anywhere (the plain context names neither the
  permission nor a place) ends the job dead with `PermissionGone`; one whose actor the resolver no longer
  gives, with `ActorGone`. None of the three runs the handler. A job whose system context this build does
  not know is not claimed and waits for a build that knows it.
- **To add a kind**: declare it in `packages/db/src/queue.ts` with `defineJob({ kind, runsAs, payload,
permission?, maxAttempts?, leaseSeconds?, transaction? })` and add it to `JOB_KINDS`; add its handler to
  `handlersFor` in `apps/worker/src/queue/kinds.ts`. A kind with no person behind it needs a system context
  of its own: a name added to `SYSTEM_CONTEXTS` and to the list in `plan/03-data-and-permissions.md` §3,
  with its policy in a migration.
- **To add a schedule**: an entry of `SCHEDULES` in `apps/worker/src/queue/kinds.ts`, made with
  `defineSchedule({ name, kind, everySeconds, atUtc?, payload? })`, of a kind that runs as a system context.
  It falls at the instants `offset + k × everySeconds` since the Unix epoch, where `offset` is `atUtc` (a
  time of day in UTC, allowed only for a whole number of days) or 0. A daily job at 03:30 UTC is
  `{ name: 'retention', kind: RETENTION_JOB, everySeconds: 86_400, atUtc: '03:30' }`; a time in UTC does
  not follow summer time. Each turn of the loop queues one job for the current slot, with the dedupe key
  `<name>:<slot>`; slots missed while no worker ran are not caught up.
- **What a payload may carry**: ids (UUIDs), whole numbers, booleans, dates, instants and keys from a list
  the kind declares, built with `jobPayload({...})` and the `field` builders, which offer no field for text.
  `defineJob` refuses any other schema, a plain Zod object or one extended from a `jobPayload` schema
  included, with `QueueError('kind')`. `jobPayload` keeps a frozen copy of the fields it is given, so a
  field added afterwards to that object, or to the schema's `shape`, is no part of the payload. Names,
  addresses, message text and file names stay in their tables,
  and the handler reads them under its context. A payload is checked when it is queued (at most 4,000
  characters of JSON) and again before its handler runs; one its kind refuses then ends the job dead with
  `PayloadInvalid`.
- **A dedupe key** is letters, digits and `_ . : -`, 200 at most: an id, a date, the instant of a slot, never
  free text, since `job` has no row security. `enqueue` refuses another with `QueueError('dedupe')` before
  anything is sent, and the table holds the same form.
- **`'job'` and `'own'` kinds.** A `'job'` kind (the default) runs its handler inside the job's transaction,
  under its context, and the job is marked done in that same transaction: its database writes and its
  `done` commit together. An `'own'` kind, which only a system context can run, is given a connection in no
  transaction and opens `withContext` where it needs one; the job is marked done after the handler
  returns. That connection is closed after the handler, never given back to the pool, so a transaction the
  handler leaves open ends with it; the resolver's connection is closed the same way. Effects outside the
  database can repeat after a crash, so every handler is written to be run twice without harm.
- **Time limits.** The queue's pool (`createPool`) gives up on a connection it cannot open within 10
  seconds, keeps TCP alive, and has the server end a statement after 60 seconds and a session idle inside a
  transaction after 60 seconds. Before a handler runs, the loop raises the idle limit to the job's lease:
  in the job's transaction for a `'job'` kind, on the connection for an `'own'` kind. A handler with a
  statement that needs longer than 60 seconds raises `statement_timeout` in its own transaction
  (`select set_config('statement_timeout', '…', true)`).
- **The lease is a promise of the kind.** `leaseSeconds` (10 to 3600, 300 by default) is longer than any
  attempt of the kind can take. An attempt that runs for its whole lease, counted from before its claim is
  sent, since the lease runs from the claim's statement on the server, is logged `job overrun` (error,
  with `kind`, `id`, `attempt`), the loop claims nothing more, the queue's `overrun` resolves, and the
  worker logs `stopped` at level
  `error` with `reason: 'job overrun'` and exits with code 1 without waiting for the handler, which the
  loop cannot stop; its service starts it again, and the job comes back through its lease as a new attempt
  or ends dead with `LeaseExpired`. A handler that waits on something outside the database bounds that
  wait well inside the lease.
- **States, retries and dead jobs.** A job is `pending`, `running` (until its lease, `leaseSeconds`, ends),
  `done` or `dead`. A failed attempt with attempts left goes back to `pending` after 30 s, 1 min, 2 min,
  4 min and so on, up to an hour; past `maxAttempts`, or ended by `ActorGone`, `PayloadInvalid` or
  `LeaseExpired`, it is `dead` and stays so: running it again is queueing it again. A running job past its
  lease is claimed again as a new attempt. A job keeps the name and code of its last error, never the
  message. The loop deletes done jobs after 7 days and dead ones after 30, at most once an hour.
- **The loop** runs one job at a time (the readings of receipts have a second loop beside it, on a pool of its
  own, when a reading service is on: `slowHandlersFor`) and, with none due, waits `QUEUE_POLL_SECONDS` (default 5). It claims
  only kinds it has a handler for. Each schedule, the purge, the expiry of spent leases and the claim are
  tried apart: one that throws is a `queue error` line with `step` (`schedule`, with the schedule's name in
  `schedule`; `purge`; `expire`; `claim`; `job`, with the job's fields, when the outcome of a claimed job
  cannot be recorded), and the turn goes on; a purge that failed waits its hour. Its
  lines never hold a payload: `job done` (debug), `job retry` (warn), `job dead` (error), `job lease lost`
  (warn), `job overrun` (error), each with `kind`, `id` and `attempt` and, for an error, its summary;
  `queue error` (error) for an error of the loop itself or of the pool's connections. Without
  `DATABASE_WORKER_URL` the worker logs `queue off` once and runs no queue.
- **Testing a kind**: queue its jobs, await the queue's `idle()`, then read what they did. `idle()` ends the
  loop's wait and resolves at the end of the first turn that began after the call and ran no job: a turn
  whose claim was already on its way at the call does not count. Once the loop has stopped (after `stop()`
  or an overrun) it resolves at once.

## Email

A message the platform sends is written into the outbox, the table `email_outbox`, by the code that causes
it, and the worker's mail lane sends it later ([slices/P0-08.md](slices/P0-08.md)). The identity provider's
sign-in and verification codes do not pass through the outbox: the provider sends them itself, through its
own SMTP account (`IDP_SMTP_*`).

- **Queueing.** The caller renders the message in the recipient's language with `renderLayout` of
  `@platform/email/layout` (plain text in, escaped HTML and a text part out, one optional button whose
  address lies on an allowed origin) and calls `enqueue(client, message)` of `@platform/email/outbox` inside
  `withContext`, on the client it gives. The row records that context (`queued_by_person` or
  `queued_by_system`), which no statement can name; outside a context, and under `mail-delivery` or
  `mail-webhook`, the database refuses the row. `app_rw` may insert but read nothing back, so `enqueue`
  makes the id. The message is kept as rendered: a template changed afterwards does not change it. The
  table holds the limits: one recipient, a subject of 1 to 200 characters with no control character, HTML
  and text of 100,000 bytes each, and a `List-Unsubscribe` address on `https` for a `bulk` message.
- **The form of an address.** Before the one `@`, lower-case letters, digits and the signs
  ``. ! # $ % & ' * + / = ? ^ _ ` { | } ~ -``; after it, lower-case letters, digits and hyphens in labels
  joined by dots; 3 to 254 characters. `MAIL_ADDRESS` of `@platform/email/message` and the database's
  `is_mail_address` are that one rule, and a test asks the database to hold them together. `enqueue` trims
  and lower-cases the recipient and the reply-to address first; a letter outside ASCII, a comment in
  brackets, a quoted part, a colon, a semicolon, a square bracket or a backslash is refused. One stored
  text then names one mailbox, which is what the suppression list and the per-recipient limit compare.
- **Priorities.** `transactional` (0), `digest` (1), `bulk` (2, campaigns and newsletters). The lane takes
  the lowest number first, then the earliest due, then the earliest queued.
- **The lane** (`apps/worker/src/mail`) runs under the system context `mail-delivery` on a pool of its own
  of two connections. A step claims up to 20 due rows, marks them `sending` with a lease of 5 minutes and
  sends them one at a time, outside any transaction; the next step comes 5 seconds after a step ends, or at
  once after a full batch. A step sends nothing once half the lease has passed since its claim, and gives
  the rows it did not reach back to `queued`, their attempt not counted; so does a stop of the worker, after
  the message in flight. A row left in `sending` past its lease is due again, with the same Message-ID, made
  from the row's id: delivery is at least once. When a row reaches a final state the database clears its
  subject and bodies.
- **A message that waits.** The email of a change of an application's status names that change in `act`. The
  database sets its first hour 30 seconds later, and until then "Undo" can withdraw it: it goes to `recalled`,
  a final state no step claims. One that a step has claimed or tried is not withdrawn
  (`packages/db/migrations/0085_answer_undone.sql`).
- **One step at a time.** A step begins by trying a session lock of the database
  (`pg_try_advisory_lock` with the key `LANE_LOCK` of `@platform/email/outbox`) on one connection of the
  lane's pool, which it keeps until its end; its other statements use the second connection. A step that
  does not get the lock claims and sends nothing and returns `busy: true`. So two lanes, or a job calling
  `step()` beside the loop, never count the daily budget or the per-recipient limit without each other's
  sends. The lock is given back at the end of every step, one that threw included; a lock whose unlock
  fails, or one still held when `stop()` stops waiting for the message in flight, goes with its connection,
  which is ended. A worker that dies gives it up with its session.
- **Handing a message to the mail library.** The mailer gives Nodemailer the recipient and the reply-to
  address as address objects, never as a text to read, and names the envelope with them. Nodemailer
  still rewrites a few texts the form takes (it quotes a local part with a dot at an end or two in a row,
  and reads a domain whose last label is a number, such as `0x7f.1`, as an IPv4 address), so a plugin on
  its `stream` step compares the built envelope and the `To` and `Reply-To` fields with the stored
  addresses, character for character; a message that differs is not sent, and its row is `failed` with
  `address`, at once.
- **Retries.** An attempt is counted when its row is claimed. A refused connection, a timeout, a 4xx answer
  and a 5xx answer to anything but `RCPT TO` put the row back to `queued`, due again 1, 5, 15, 60 or 240
  minutes after attempts 1 to 5 (each with up to a tenth more); after the sixth it is `failed`.
- **The suppression list** (`email_suppression`) holds addresses, trimmed and in lower case, with the reason
  `hard_bounce` or `complaint`. A 5xx answer to `RCPT TO` puts the address there and the row is `bounced`,
  with no retry; a report of a bounce or a complaint by the provider will reach the same function,
  `applyMailEvent` of `@platform/email/events`, which runs under `mail-webhook` (the provider's webhook
  comes with P0-08b). A message to a suppressed address is not sent and its row is `suppressed`; one to an
  address that received 20 messages in the last 24 hours is `limited`.
- **The budget and the rate.** `MAIL_DAILY_CAP` (empty: no cap) is the provider's daily cap; with it, a step
  claims at most the cap less `MAIL_SIGNIN_RESERVE` (20 by default, left to the identity provider's codes)
  less the messages sent since 00:00 UTC, and logs `mail budget reached` once per UTC day. At 0 every row
  waits for the next day. `MAIL_RATE_PER_MINUTE` (60 by default) is spread as an even gap between sends.
- **Settings.** The lane runs only when `MAIL_SMTP_HOST` is set; without it the worker logs `mail lane off`
  (warn) and runs as before. With it, `DATABASE_WORKER_URL`, `MAIL_FROM` and `ORG_NAME` (the sender's name)
  are required. `MAIL_SMTP_PORT` (587), `MAIL_SMTP_SECURE` (`false`: STARTTLS, required to any host but the
  loopback address), `MAIL_SMTP_USER` and `MAIL_SMTP_PASSWORD` (both or neither). The server's certificate
  is always checked. `infra/.env.example` lists them.
- **Logs.** `mail sent` (info), `mail retry` (warn), `mail failed` (error), `mail bounced` (warn),
  `mail suppressed` (info) and `mail limited` (warn), each with `id`, `kind`, `priority`, `attempts` and,
  where there is one, `error`; `mail lane on`, `mail lane off`, `mail budget reached`, and `mail lane failed`
  (error, with the error's name and, for the database, its SQLSTATE in `code`) for a step that threw or a
  connection of the pool. No line, and no `last_error`, holds an address, a subject or a body: an SMTP fault
  is kept as `smtp <code>` with its enhanced status, or as `connection`, `timeout`, `tls` or `other`, and an
  address the mail library would rewrite as `address`.
- **The catcher in the tests.** `startCatcher()` of `@platform/email/testing` starts an SMTP server inside
  the test process on `127.0.0.1` on a free port; it can refuse a recipient, answer 4xx or drop the
  connection, and reads each message with `postal-mime`. No container and no second program runs beside
  the tests, and CI runs them as they are. No module the worker's entry reaches imports it.
- **Looking at messages by hand.** `npm run mail:catch` starts the same catcher on port 1025 and writes each
  message as an `.eml` file into a directory under the system's temporary directory, printed at start, which
  the system mail program opens. Point the worker at it with `MAIL_SMTP_HOST=127.0.0.1` and
  `MAIL_SMTP_PORT=1025`.

## Templates and notices

Every email the platform sends but campaigns and newsletters is an entry of one catalogue
(`packages/email`, [slices/P1-14.md](slices/P1-14.md)). Part 1 is the catalogue, its words, sending, the
overrides and the choice of recipients; parts 2a and 2b are the jobs of the two staff notices in the worker;
the settings page and the editor come with part 2c.

- **The catalogue** (`src/templates/catalogue.ts`): one entry per key, with its priority in the outbox, its
  holes, its default paragraphs, whether it takes an action, whether it carries the reply-to, whether staff
  may override its words, whether a season may, and the class of its recipient's address. A new template is
  an entry and its words, added by the slice that sends it.
- **The words** are message keys of `packages/i18n`: `email.<key>.subject`, `.preheader`, `.heading`,
  `.p1` … `.pN` and `.action`, in English, Romanian and Spanish; the type checker asks every English key in
  the other two. A subject names only `{organisation}` and `{season}`, never a name, a status or a count; a
  value filled into a subject is cut to 80 code points. The six `application.*` keys share one subject and
  one preheader, which no override changes.
- **Holes** are a closed list per key, filled with plain text: a value is normalised as a form's text is, at
  most 200 code points, and written into the HTML through the base template's escaping, never filled twice.
- **Sending** happens inside the sender's transaction: `sendTemplate(client, call, settings)` reads the
  overrides on the client it is given, renders in the recipient's language and calls `enqueue` there, so the
  message goes with the change that caused it or not at all. A refusal throws and rolls the sender back.
  `renderDefault` renders without reading anything, for a preview.
- **Overrides** (`email_template`): an organisation's and a season's, for the entries that allow them; the
  season's wins, then the organisation's, then the code's words, and within a level a language without text
  falls to that level's English. `checkOverride` refuses a tag, a hole the key does not declare, a subject
  hole other than the two, a subject or preheader over its length with its holes filled, and a message
  whose HTML at the longest values passes the budget of 30 000 bytes.
- **A C3 address is not queued**: the guardian's message is marked so, and `enqueue` refuses its kind
  until the outbox and the suppression list keep no C3 address in clear (P1-12).
- **The notices** (COM-06): the daily digest of new applications per season, to those who see every
  application of the season, counts only; and the alert of contact messages, to those who may open the
  inbox, at most one every 15 minutes and ten a day for each person. A person switches each off
  (`notification_pref`, no row means on). Their recipients are chosen under the system contexts `digest`
  and `contact-alert`, whose policies read the assignments, the people who hold one, the verified
  addresses (`person_contact`) and the choices, and, of an application, its season, status and time of
  sending (`digest`), of a contact message, its addressee, its time and whether it is spam
  (`contact-alert`).
- **The digest's job** (`apps/worker/src/notices/digest.ts`): the kind `application-digest`, every day at
  06:00 UTC. Its window runs from the end of the last window to the slot, not to the moment the job runs;
  the first begins 24 hours before its slot. The messages, the slot's row of `digest_run` and the job's
  `done` commit together, so a failed attempt has sent nothing, and a slot that has its row sends nothing
  again. A day without a submission writes the row and sends nothing.
- **The alerts' job** (`apps/worker/src/notices/alerts.ts`): the kind `contact-alerts`, every 60 seconds. It
  counts, for each person, the messages of the last 24 hours addressed to them or to a role through which
  they open the inbox, and writes `notification_state` with the message it queues. The 24 hours bound every
  alert, the first and the later ones: an older message is told to no one by email and waits in the inbox. Two
  workers take turns by a lock of the database. A recipient whose message
  is refused is undone to a savepoint and logged as `contact alert refused`, and the others go on.
- **When they run**: the worker has the two handlers and their schedules when its queue is on, `ORG_NAME`,
  `APP_ORIGIN` and `WEB_ORIGIN` are set, and the mail lane runs (`MAIL_SMTP_HOST`): without the lane the
  notices would wait in the outbox and all go out, out of date, the day it starts. Without `APP_ORIGIN`,
  `WEB_ORIGIN` or the lane it logs `notices off` once and runs without them. `ORG_NAME` is the lane's too: with
  `MAIL_SMTP_HOST` set and `ORG_NAME` missing the worker stops at start-up and names it, and without the lane
  its absence only leaves the notices off. One out of form stops it, lane or not. Their lines,
  `application digest` and `contact alerts`, hold counts alone.
- **Settings**: `readTemplateSettings` reads `ORG_NAME`, `APP_ORIGIN`, `WEB_ORIGIN` (the origins a link may
  point to) and `MAIL_REPLY_TO`, the organisation's mailbox for replies; an error names a setting, never its
  value.
- **The provider's code emails** (`apps/idp-provision`) are drawn by the same base template, with the code
  in a row of its own; the tool imports the template and no mail library.

## Seasons

A season is one mission trip with its dates, its form, its costs, contacts and words
([slices/P1-01.md](slices/P1-01.md)). Part 1 is the tables, the rules, the store, the changes of state, the
auto-advance and what the public site reads; the editor in `app` comes after part 2 of P0-02c.

- **Where the code lives**: what needs no database in `packages/core/src/season/` (the states and the
  changes a person may make, the variables and their values, the remaining time); what reads or writes the
  database in `packages/season` (`store`, `change`, `readiness`, `advance`, `public`). Every function of the
  store runs inside its caller's `withContext`.
- **The states**: `draft`, `announced`, `registration_open`, `preparation`, `in_mission`, `thanks`,
  `archived`. A person moves a season one state forward, or from `draft` straight to `archived`; the worker
  moves it forward when its dates arrive, never out of `draft` and never into `archived`. The database holds
  the same rules for every role (`season_guard` in `0016_season.sql`), refuses a change outside a context,
  and writes each change of state to `season_transition`, which no role changes.
- **Who**: `seasons.manage` for the organisation creates seasons, lists them and features one; for a
  season, it edits that season and moves it. A Regional Coordinator's assignment is stored with its region
  (`role_assignment.region_id`).
- **The version**: every write of a season, its costs, contacts, words or hero raises `version`, and each
  carries the version the editor read; one changed since is refused as `stale`.
- **Auto-advance**: the job `season-advance`, queued every 300 seconds. For each season with `auto_advance`
  on, the database gives the state its dates have reached (`season_due_state`): `registration_open` at
  00:00 of `registration_opens_on` in the season's time zone, `preparation` at 00:00 of the day after
  `registration_closes_on`, `in_mission` at the start instant (`starts_on` at `start_hour`, 10:00 when it
  has none), `thanks` at 00:00 of the day after `ends_on`. The worker steps one state at a time, each step
  its own transaction checked by the blocking items of the readiness check; a held step is logged at `warn`
  with the season's id and the items' codes.
- **The readiness check** (`packages/season/src/readiness.ts`) runs before every change into a public
  state. A blocking item refuses the change, for a person and for the worker; a warning is listed and the
  person may go on. A slice that adds a check appends it to `READINESS_CHECKS` with its weight; an item
  names fields, pages, blocks, regions, locales and variables by key, never by text.
- **Variables**: a text may hold `{season.start}`, `{cost.americas}` and the other names of decision 13.
  A page takes its values from the featured season (`seasonValues`); a text holding a variable without a
  value resolves to nothing, so an optional field is not drawn and a block that loses a required text is
  left out. In rich text only text and link text resolve, never an address. A contact's name resolves in
  `app` and the worker only.
- **The featured season**: at most one, in a public state. Announcing a season moves the feature to it when
  none is featured or the featured one is in `thanks`; archiving clears it.
- **The hero**: a picture of the media library, made public when the season is announced and withdrawn
  when it is archived, unless a current page revision or another public season uses it
  (`asset_in_public_use`, the question page publishing asks too).
- **What `web` reads**: the views `season_public`, `season_cost_public` and `region_public`, as `web_ro`,
  through `apps/web/src/season.ts`. Drafts, archived seasons, contacts, the history, `auto_advance` and
  `version` are in none of them.
- **What a season promises** ([slices/P1-22.md](slices/P1-22.md), P-297): the day the answers are out, the days
  the contribution and the travel details are due, and the age that is said. Each may be empty, and an empty one is
  said nowhere. The lowest age an application is taken at is a table of its own, `season_lowest_age`, under
  `seasons.manage`; everything else asks `season_takes_age` and is told yes or no. No page, answer, email or log
  may hold it: `packages/season/test/lowest-age-sources.test.ts` names the few files that may speak of it.

**The season editor** is part 2 of the slice, in `app`: the pages under `apps/app/src/pages/admin/seasons/`
and `apps/app/src/pages/settings/churches/`, the cards and fields in
`apps/app/src/components/season-editor/`. Since docs/slices/P1-23.md the season's settings are drawn at `/season` and the
sections beside it (docs/panel.md, "The settings of a season"), and the old addresses lead there. `/admin/seasons/new`
creates a draft. `/season` has one form for the dates, the ages, the prices and the switch (`settings.save`), and
`/season/website` one per action (`identity.save`, `contact.set`, `contact.remove`, `words.set`, `hero.alt`,
`hero.remove`), all posted to `/admin/seasons/<id>`, each carrying the version it was drawn with (`expected`); the hero's
upload and the use of a picture uploaded on a public season post to `/admin/seasons/<id>/hero`. `/season/state` lists the
states a person may choose with the readiness items before each, blocking first, whether the dates move the season there
by themselves (`season_due_state`) and the history; `/admin/seasons/<id>/feature` features or unfeatures;
`/settings/churches` keeps the regions and their countries over the churches, and posts them to `/admin/regions`
(`components/churches/regions.ts`, `saveRegion`). A page reads
and writes through `asStaff` (src/staff.ts) and reads a post with `readForm`; the state page alone takes a
connection of the pool for `changeState`, which opens its own transactions. A form names each field by the
column it is stored in (`name.en` for a language), and the store's own schemas check a post before the store
is called, so each fault is drawn beside its field. After a change the answer is a 303 to the section with
`?done=<action>`, shown in a status line; a refused post draws the page again: 422 with the faults and the
values posted, 409 for `stale` (read again, nothing kept), 403, 404, and 500 with the frame's sentence for any
other failure, logged by its name and code. The dates and the teams load the script that gathers the changes, and the
page has all of its fields without it. The words are `season.*` and `region.*`
in packages/i18n; a key under `season.button.` or `region.button.` is drawn as a button and keeps to 18
characters. The hero's alternative text and its decorative box are one choice: the box ticked with any text
written is 422 with the fault `both` beside the box and the texts kept. The sentences of a state and the
alternative text are one-line texts drawn in text areas; the page turns each line break into one space before
it checks them, and refuses any other control character. Each view has one primary button (the one Save of the
gathered changes, the state page's step forward once its date is near; archiving is secondary; an act that is asked
about first has its one button in the question, docs/panel.md); the page draws its selects itself so
that they keep the 44-point target in WebKit. The state page groups its readiness items by code, one heading each, and
names a block by its heading and a resource by its title where the store gives one, by its key otherwise.

## The home page

The home page (`/`) is drawn by the workspace `packages/home` around the featured season
([slices/P1-06.md](slices/P1-06.md)); `apps/web/src/pages/index.astro` reads and hands over.

- **The composition** (`composeHome`, a pure function) turns the published blocks of the page `home`, the
  featured season's state (or none) and whether an apply address exists into the sections of the page, in the
  order of 05 §5 whatever order they were written in, with what each state hides or moves. It never changes a
  stored block. The first rule cards are the promises of "Who looks after you", unless a card of theirs forbids
  something or asks for something to be brought: the part draws no tone, so such cards stay cards.
- **The state** (`homeState`) follows the days of registration and not the season's own state alone: a season in
  `registration_open` is announced before its first day and preparing after its last, as the database takes an
  application on those days only (`season_accepts_applications`). The apply action of every page
  (`takesApplications`) and the season's dated line (`seasonLine`) ask the same.
- **The words** of the hero are the featured season's words for its state, else the season's name while people may
  still come and the defaults `home.state.<state>.*` of `packages/i18n` in the other states; without a featured season, the hero block's words, else the
  organisation's name. Every text resolves the season's variables.
- **The main action** is apply while registration is open (`APP_ORIGIN` and `/apply/<slug>`), "Get notified"
  before and after it, donate in mission, and the way to the pictures or the voices once the season is over. The frame shows the apply pill on every page while the featured season is open for
  registration.
- **The visitor's region** comes from the country part of the browser's languages (`en-ES`), matched
  against the regions' countries; without one, every region's contribution is listed. Nothing is stored,
  no cookie is set and no third party is asked.
- **The countdown** is drawn by the server (days large, the other units small, fixed widths, the start in
  the season's zone with the zone named) and moved by a small script, which rewrites the start in the
  visitor's zone, rolls changed digits, says the day count to a screen reader only when it changes, and
  stops with the pause control.
- **Motion** keeps a still form for everything: the hero's entrance is CSS that moves only `transform`, and
  figures count up once. Nothing moves with the scroll: the day at camp is radio buttons and CSS.
- **The headline** is as large as its longest word lets it be on a phone, counted by the server from the letters
  (`headlineLook`, `packages/home/src/type-steps.ts`): beside the number of days it is set smaller where a word would
  fall under the number, and the number stands under the words where no size is small enough.
- **Budgets** (05 §10): a browser test sums the compressed scripts of a visit (120 KB) and reads the bytes of the phone's hero picture (120 KB, kept by choosing the
  copies the source may list); layout shift, largest contentful paint and interaction to next paint are
  measured in CI's Chromium.

## Translations

The words of the code are the message files `packages/i18n/src/messages/{en,ro,es}.ts`: English defines the
keys, and Romanian and Spanish are complete when part 1 of [slices/P1-15.md](slices/P1-15.md) is built
(decisions 2 and 3). A new key is added in the three files in the same change; the type checker refuses a
key missing from `ro` or `es`.

- **What a test holds** (`packages/i18n/test/messages.test.ts`): the same keys in the three files; no text
  empty or padded with spaces; the same holes (`{name}`) in each language; every base with a `.one` key has
  `.few` and `.other` in each language; button labels of at most 18 characters and the home page's words
  within their lengths (`test/home-words.test.ts`: headlines 40, sentences 120, no year and no price).
- **The equal-to-English list.** A Romanian or Spanish text equal to its English text fails the test unless
  its key is in `SAME_AS_ENGLISH` of `messages.test.ts`, an object of language to key to reason: the entry
  says why the word is the same in that language (`nav.contact` in Romanian, a network's own name in the
  footer). The keys equal to English are exactly the keys of the list, and every reason is a sentence.
- **The ledger of second readings** (`packages/i18n/reviewed.json`). For each source and key, the first 16
  hexadecimal characters of the SHA-256 of the text in NFC, as a second reader read it. The sources are
  `messages.ro`, `messages.es`, `providerEmails.ro` and `providerEmails.es` (the subject, the sentence above
  the code and the note under it of each code email of `apps/idp-provision/src/email-templates.ts`, keyed
  `<language tag>.<usage type>.subject|lead|note`, as `ro-RO.SignIn.lead`). `signIn.ro`, the provider's
  Romanian phrases, joins them with the file that holds those phrases (decision 14). A text with no digest,
  or with the digest of another text, is unread: a changed text is unread again by construction.
  `packages/i18n/test/review.test.ts` fails for every unread text and names its source and key, never the
  text. The functions are `@platform/i18n/review` (`digestOf`, `unread`); the script is
  `packages/i18n/scripts/review.ts`.
- **`npm run i18n:unread`** writes one line per unread text, `<source> <key>`, then a count, and exits 1
  when any text is unread, 2 when the ledger cannot be read.
- **`npm run i18n:review -- <source> <key>…`** records the current digests of the named keys of one source;
  `--all` in place of the keys records every key of the source. A key the source does not have is refused
  and nothing is recorded. A recording holds `packages/i18n/reviewed.json.lock` while it reads and writes;
  a lock left by a reader that stopped is removed by hand.
- **Who records.** The build writes the Romanian and Spanish from the English; a reader who did not write
  them reads each text against the English and records the keys read. Never record a text that was not
  read. The owner reads the pages in both languages before launch; a correction of his is a new text, read
  and recorded again. Romanian addresses the reader as _tu_ and Spanish as _tú_.
- **Dates, numbers and money** follow the locale (I18N-03): `packages/i18n/test/sources.test.ts` reads every
  source under `apps/*/src` and `packages/*/src`, tests left out, and refuses `toLocaleString`,
  `toLocaleDateString` or `toLocaleTimeString` without a locale, an `Intl` formatter without its first
  argument, and an `Intl.DateTimeFormat` whose options name no `timeZone` (a spread of options counts when a
  comment beside it says it carries the time zone), or that writes a day or an hour in the bare language:
  English is written day first, through `siteDateLocale` of `@platform/i18n/dates`. Money is written by `Intl.NumberFormat` with
  `style: 'currency'`, never with a sign written by hand. Its planted lines are
  `packages/i18n/test/fixtures/locale-forms.txt`.
- **No word outside the messages.** `apps/web/test/marked.render.integration.test.ts` draws each public
  page in Romanian against the seeded database with every message replaced by a marked text, and fails on
  a text node that is neither marked, nor a row's content, the organisation's name, a language's own name
  or a value written by `Intl` (the project `web-integration`, see
  [Gates on the development machine](#gates-on-the-development-machine)).

The content's translations (pages, seasons, resources, routes, questions) are checked by the content tool's
`check` and `report`, below.

## Content load

`apps/content-load` (`@platform/content-load`) brings the organisation's material into a deployment from a
bundle the owner supplies ([slices/P1-15.md](slices/P1-15.md), decisions 4 to 11;
[content-bundle.md](content-bundle.md) describes the bundle for the owner). It is built and started as the
provisioning script is: `npm run build --workspace @platform/content-load` bundles it into
`apps/content-load/dist/main.js`, then

```sh
node apps/content-load check <dir> [--languages en,ro,es]
node apps/content-load load <dir> --as <person id> [--dry-run]
node apps/content-load report --as <person id> [--languages en,ro,es]
```

- **What each module does** (`apps/content-load/src`): `bundle.ts` reads the folder (regular files only,
  directly in it, never through a link) and `bundle.json` against `bundleSchema`, strict at every level, and
  gives each item's digest for the ledger; `check.ts` reads each item through the input schemas of the
  package that owns its table (`SeasonInput`, `resourceInput`, `seasonsInput`, `linkInput`, `parseBlocks`
  in publish mode with placeholder ids for the pictures, `missingTranslations`, the question definition,
  `redirectSource` and `isRedirectTarget`), restates the few rules those packages do not export (a region,
  a cost, a state's words, a contact route), resolves references within the bundle and sniffs each file;
  `finding.ts` the one line of a finding; `settings.ts` the settings; `main.ts` the commands and the exit
  codes. `load.ts`, `ledger.ts` and `report.ts` carry `load`, the ledger and `report`.
- **No value of a bundle in a line.** A finding names the section, the item's key, the field (field names,
  indices and block keys), the locale and a code; `formatFinding` writes `?` for any part out of that form.
  Standard output holds the findings only; a fault of the command line, the settings or the run is one line
  on standard error with names and codes, never a message that might quote a value.
- **Writes go through the stores** of the slices that own the tables, connected as `app_rw` under the
  context of the person of `--as`, never as the superuser: `saveRegion`, `createSeason`, `updateSeason`,
  `setCost`, `setWords`, `setHeroAsset`, `changeState` (draft to archived), the page drafts and
  `publishPage`, the resources' store and publishing, `saveRoute`, the questions' drafts and publication,
  and `acceptUpload` for every file. The person must hold, for the organisation, `seasons.manage`,
  `content.manage` and `inbox.manage` (held plainly) as the bundle's sections need; otherwise nothing is
  written. The tool adds one audit entry of its own per run, `content.load`.
- **The ledger** is the table `content_load` (`0025_content_load.sql`, class C1): for each item
  (`<section>:<key>`) the row it made and the SHA-256 of the item with its fields sorted together with the
  digests of its files' bytes. A second run leaves an unchanged item alone, writes a changed one again
  through the same functions, reports an item no longer in the bundle as `absent`, and deletes nothing.
- **Pictures** are uploaded into the private store and wait for the worker's variants
  (`CONTENT_LOAD_WAIT_SECONDS`, 60 to 7200, 900 by default, polled every 5 seconds) before the pages that show
  them are published; a picture that ends `failed` leaves its page or hero unset and the run ends with 1.
  The tests call `processPending` themselves through `load`'s `process` option.
- **Settings**, read through `@platform/core/settings` and named in a refusal, never shown: `check` reads
  none; `load` reads `DATABASE_APP_URL`, `FILES_PRIVATE_DIR`, `FILES_PUBLIC_DIR` and
  `CONTENT_LOAD_WAIT_SECONDS`; `report` reads `DATABASE_APP_URL`.
- **Exit codes**, as the provisioning script's: 0 done (a `same` warning leaves a run done), 1 something
  refused or missing, 2 the command line, the settings or the bundle cannot be used.
- **Tests.** `apps/content-load/test/support/bundle.ts` writes the invented bundle into a temporary
  directory with pictures and PDFs generated at test time; its words are `test/fixtures/bundle.json`, with
  Romanian and Spanish left out in a known set of fields, and `test/fixtures/bundle-complete.json`, complete.
  `bundle.test.ts` and `check.test.ts` run with `npm run test:unit`; `load.integration.test.ts` and
  `report.integration.test.ts` load into databases of their own (`migratedDatabase`) as the seeded System
  Admin. No file of the organisation enters a fixture.
- **On a development machine**, after `npm run db:setup`, `check` runs on any bundle folder, and `report`
  reads the local database with the addresses of `.env`:

  ```sh
  node --env-file=.env apps/content-load report --as 5eed0001-0000-4000-8000-000000000001
  ```

  The id is Ana Example's, a System Admin of the seed; the seed's intended gaps in Romanian and Spanish are
  listed and the command exits 1. `load` needs the two file stores as well, and a worker running on the
  same private store and database for the pictures to be processed within the wait.

- **The organisation's bundle** is checked on the owner's machine and loaded on production as a step of
  P1-17's runbook, on his word; it is never loaded on staging unless he says so, and neither it nor any
  output of a run on it enters the repository (`private/work/` or the server).

## Redirects

The addresses of the old site that still receive visits answer with a permanent redirect to the page that
replaces them ([slices/P1-15.md](slices/P1-15.md), decisions 12, 13 and 21).

- **The map is instance data**, the table `redirect` (`0025_content_load.sql`, class C1, no row security):
  `source`, the old address reduced, and `target`, a path of the site. `web_ro` reads the view
  `redirect_public` and not the table; the content tool writes it from the bundle's `redirects`. No address
  of an organisation is in the code.
- **One rule for an old address**, `redirectSource` of `@platform/core/redirects`, used by the tool and by
  the site: the path percent-decoded as UTF-8, in NFC, in lower case, without its trailing slash (`/` stays
  `/`), at most 500 code points; for the path `/` only, one query parameter `p` or `page_id` with digits
  (`/?page_id=12`), every other parameter ignored. `isRedirectTarget` takes a path of lower-case letters,
  digits, `/` and `-`, never `//`, with an optional query naming only `lang`, `season` and `kind`, each once.
  The table's checks hold the same forms.
- **The middleware step** `redirects` (`apps/web/src/middleware.ts`) runs after `origin` and before
  `language`, for `GET` and `HEAD`, only when the router found no route (the not-found page's pattern) or
  the route is `/` with `p` or `page_id` in the query. A page of the site is never redirected, whatever the
  map holds. A hit answers 301 with `Location: <WEB_ORIGIN><target>` and
  `Cache-Control: public, max-age=86400`, no body, no cookie and no `Content-Language`; a target that fails
  `isRedirectTarget`, or whose path is neither `/` nor a page of `PAGE_PATHS`, is passed over and the
  address is answered as unknown. A request whose target P-162 refuses (an address not in normal form) is
  answered 400 before this step.
- **The map in the process** (`apps/web/src/redirects.ts`): the view read whole on the pool the page and
  season readers share, kept 300 seconds (`REDIRECT_MAP_SECONDS`), one read at a time. A failed read is
  logged as `redirect read failed` with the error's name and code, never the driver's message, and the
  request goes on as a miss. Without `DATABASE_WEB_URL` the map is empty and nothing is read.
- **A language in an old path** stays out of the new one (D-08): an old Romanian address leads to
  `?lang=ro`, and the answer of the target page sets the language cookie, as the language switch does.
- **The seed** writes five invented entries: `/old-about-us` to `/about`, `/ro/despre-noi` to
  `/about?lang=ro`, `/?page_id=12` and `/2019-mission-trip` to `/mission`, and `/gone` to `/no-such-page`,
  whose target is no page, so the step's refusal has a row. A target that has itself gone elsewhere is answered with
  where it leads now (`targetNow` of `apps/web/src/moved.ts`), in one step: `/2019-mission-trip` with `/#mission`.
- **Tests.** `packages/core/src/redirects.test.ts` (the two rules), `apps/web/test/redirects.integration.test.ts`
  (the built site over HTTP against seeded databases: run `npm run build -w @platform/web` first) and
  `tests/e2e/specs/redirects.spec.ts` (the browser following a redirect). The sitemap lists no source of
  the map.
- **The list of an organisation's old addresses** is made from the old site's public answers and the
  owner's word on which addresses are visited, and kept under `private/work/`, never in the repository; its
  entries reach the database as the bundle's `redirects`.

## Services and their images

Each service is started with `node .` from its directory: `main` in its `package.json` names the built entry.
For `web` and `app` that entry is the server that wraps the adapter's handler (see "Security base"), built
by a second step of `npm run build` beside the framework's own output. Each answers `GET /healthz` once it
has an HTTP listener _(P-21)_.

The builds bundle every package they import (`ssr.noExternal` in the Vite settings; for `web` and `app`
asked of a build alone, by an integration in `astro.config.ts`, since their development server loads a
package from `node_modules` as it is and fails on a CommonJS package taken into its module graph), so
`infra/docker/service.Dockerfile` copies a service's `package.json` and `dist` into the image, and the
images of `web` and `app` hold no package beside them _(P-23)_. A package that cannot be bundled, such as one
with a native binary, is named as external in that service's Vite settings and copied into the image out of
the packages the build stage installed from the lockfile, by `tools/image/natives.ts`; it is not installed a
second time _(P-83)_. The worker's image holds `sharp` that way, under `/srv/node_modules`.

`web` and `app` use Astro's pass-through image service: they transform no image when they answer a request.
Images are re-encoded by the worker (`plan/02-architecture.md` §5).

Two more images come from the same container file, for the one-shot steps of a server
([slices/P0-07.md](slices/P0-07.md), decision 3):

- **`ops`** (`apps/ops`): the commands `bootstrap`, `migrate`, `seed`, `verify`, `first-admin`, `backup` and
  `restore` of a server, bundled into `dist/main.js`. Its build copies `packages/db/migrations/*.sql` into `dist/migrations` with
  `tools/image/copy-migrations.ts`, so the image holds the SQL files beside the bundle and no build
  toolchain. Its bootstrap calls `packages/db/src/bootstrap.ts`, the code `tools/db/local.ts` calls on a
  development machine, with the server's check of an address and the server's mark. Exit codes 0 (done), 1
  (refused or failed), 2 (usage or a setting). Its tests are `apps/ops/test/run.test.ts` (no database) and
  `apps/ops/test/ops.integration.test.ts` (the local cluster, a database per test).
  The last three commands are of [slices/P1-20.md](slices/P1-20.md): `backup` and `restore` start `pg_dump` and
  `pg_restore`, which the image holds and a machine names with `PLATFORM_PGBIN` (their directory; on the path
  when unset). `first-admin.integration.test.ts`, `backup.integration.test.ts` and `copies.test.ts` (no
  database) test them; CI runs the two programs in the container of its PostgreSQL service.
- **`idp-provision`** (`apps/idp-provision`), described under "The identity provider".

`infra/compose/server.yml` is the stack of a server: `db`, the one-shot `bootstrap` and `migrate`, `web`,
`app`, `worker`, and `seed`, `verify`, `first-admin`, `backup`, `restore` and `idp-provision` behind profiles. It names no host and no secret;
`infra/compose/server.env.example` lists its variables with values that hold neither.
[deployment.md](deployment.md) describes a deployment.

The file is checked in two steps. CI renders it with the example environment, then checks the rendered form:

```sh
docker compose -f infra/compose/server.yml --env-file infra/compose/server.env.example \
  config --format json > compose.json
node tools/compose/check.ts compose.json infra/compose/server.yml .github/workflows/ci.yml
```

The check takes three arguments: the rendered file, the compose file as written (for names written in it),
and the workflow that gives CI's PostgreSQL image. Two more may follow, the module of web's settings and the
example environment; without them it reads `apps/web/src/settings.ts` and `infra/compose/server.env.example`.
It fails on a health check, a published port, a missing
memory limit, a lasting service without `restart: unless-stopped`, a platform image without a read-only root,
`cap_drop: [ALL]` or an init process, `db` on another network than `internal`, lasting limits above 800 MiB
in all, a `db` image other than CI's, a router rule with a path that `packages/core/src/identity.ts` does not
name, a dotted name written in the file that is not a variable, a label key or an image reference, and a
setting web's settings read that web's environment does not pass, or whose variable the example environment
does not list (`web_setting`: a setting left out would reach web unset and a deployment's value be ignored).
Called with three arguments it holds `app` and the worker to the same (`service_setting`), reading the modules
of `SETTINGS_MODULES`; a new module that reads the environment gets its line there. Each
fault is one line, its code and where, never a value. Exit 0 with no fault, 1 with faults, 2 on a usage error
or a file that cannot be read. Its unit tests, `tools/compose/check.test.ts`, run with `npm run test:unit`
over planted inputs; `tools/compose/server-files.test.ts` holds the real files to each other: the settings the code
reads, the compose file, the example environment and the tables of [deployment.md](deployment.md).

## The identity provider

`apps/idp-provision` configures a deployment's identity provider in one run: the email connector and its
templates, the application, the bot check, the sign-in experience and the webhook
(`slices/P0-05.md` lists what it sets and why). It reads what the provider holds, writes only what
differs, and logs one line per resource with the names of the fields that differed and no value.

```sh
npm run build --workspace @platform/idp-provision
node apps/idp-provision --dry-run   # reads and compares, writes nothing
node apps/idp-provision
```

Its settings are in `infra/.env.example`. Exit code 0 means done, 1 that the provider refused or did not
answer, 2 that a setting cannot be used.

The paths the provider and the services must agree on (the sign-in callback, the webhook, the terms and
privacy pages) are in `packages/core/src/identity.ts`. The script registers them from there, and the
services take them from there when they serve them (P0-02c).

Its tests run against `apps/idp-provision/test/fake-management-api.ts`, a stand-in for the provider's
Management API that applies the provider's rules the script depends on.

In the browser tests the provider is the session helper's testing module, started on `127.0.0.1:4403`
with the invented accounts of `tests/e2e/support/servers.ts`.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

1. `check` — install from the lockfile, `npm audit` at level high, then the gates above. Against its
   PostgreSQL service, with `PLATFORM_DB_ENVIRONMENT=ci`, it bootstraps the database (marked `ci`),
   migrates it, seeds it with `npm run db:seed`, and runs the integration tests.
2. `browser` — the browser tests in WebKit and Chromium.
3. `images` — for each of the three services and the two one-shot tools (`ops`, `idp-provision`): build
   the image and scan it for vulnerabilities. A service is started as a deployment would start it
   (non-root, read-only root file system, an init process) and probed, and its idle memory is written to
   the run summary; a tool is run with no command and must end with code 2. On `main`, the image is pushed
   to the registry and its digest written to the run summary.
4. `compose` — render `infra/compose/server.yml` with the example environment
   (`docker compose config`), refuse a render without a host, and read the result with
   `tools/compose/check.ts`.

Third-party actions are pinned to a commit, and the base image to a digest. The image's layer of
operating-system upgrades names the day of the build (`PATCHED_ON`), so the build cache never serves
upgrades older than a day.

## Settings

`infra/.env.example` lists the names of the settings the code reads. Values are set in each deployment's
environment and never enter the repository.

The public site's donate action needs `DONATE_PAYPAL_BUTTON_ID`: the id of the organisation's hosted donate
button at PayPal, 8 to 20 capital letters and digits. Anything else stops the service with the setting's
name and never its value; absent or empty, the site shows no donate action.

`WEB_COUNTRY_HEADER`, optional, names the request header in which a trusted proxy writes the visitor's
country, for the count of the donate action: a letter, then letters, digits and hyphens, 64 at most, for
example `CF-IPCountry`. The header is read only when the connection comes from a proxy of
`WEB_TRUSTED_PROXIES`, and only a code of ISO 3166-1 alpha-2 in capitals is taken; every other click counts
under `ZZ`. The proxy has to replace a header of that name the visitor sends.

The footer's social links are `SOCIAL_INSTAGRAM_URL` and `SOCIAL_FACEBOOK_URL` of `web`
([slices/P1-15.md](slices/P1-15.md), decision 16; `apps/web/src/settings.ts`): the addresses of the
organisation's pages on the two networks, each optional. A value is an `https:` address on the network's own
host (`instagram.com` or `www.instagram.com`, `facebook.com` or `www.facebook.com`), on the default port,
with no user name or password, no query and no fragment, and no space, control character or backslash, for
example `https://www.instagram.com/example/`; it is kept in the form the URL parser writes it. Anything else
stops the service with the setting's name and never its value. Set, the footer shows a link
for it, a drawn sign named after the network (`footer.instagram`, `footer.facebook`), opened in the same
window, with no image, script or embed of the network; absent or empty, nothing of it.

The proxies whose `X-Forwarded-For` names the visitor are `WEB_TRUSTED_PROXIES` for `web` and
`APP_TRUSTED_PROXIES` for `app` (its sign-in limit and the limit of the guardian's page): exact addresses
and CIDR ranges, IPv4 or IPv6, separated by commas, for example
`192.0.2.10, 198.51.100.0/24, 2001:db8::/32`. The client is the rightmost entry of the header that lies in
no trusted range, or the connection's address when that address is not trusted
(`packages/core/src/http/client-address.ts`). A range is what a server needs: the reverse proxy's address
on a container network changes when the proxy is recreated, and a stale exact address would make every
visitor one address for the limits. On a server both start as the subnet of the network the reverse
proxy reaches the services on, and take the content-delivery network's published ranges as well once the
hosts are proxied by it. Empty, no proxy is trusted and the client is the connection's address.

Settings of `app` for the sign-in and the session ([slices/P0-02c.md](slices/P0-02c.md), part 2, decisions
25 and 32; `apps/app/src/settings.ts`). They are read once, at the first request, beside `APP_ORIGIN`
and `CHAT_ORIGIN`; a setting missing or out of form fails every request, the probe of `/healthz` included,
and the error names the setting, never its value.

- `APP_SESSION_SECRET`, required: at least 32 characters, made with `openssl rand -base64 32`. The helper
  seals each session row under a key drawn from it; a new value signs every account out.
- `IDP_ENDPOINT`, required: the provider's origin, where the sign-in sends the browser.
- `IDP_APP_ID` and `IDP_APP_SECRET` (1 to 128 and 1 to 256 printable characters) and
  `IDP_WEBHOOK_SIGNING_KEY` (1 to 256), required: what the provisioning script writes to its credentials
  file as `application.clientId`, `application.clientSecret` and `webhook.signingKey`.
- `IDP_READER_APP_ID` and `IDP_READER_APP_SECRET`, required, in the same forms: the reader of the second
  factors, a machine-to-machine application of the provider with the Management API's resource. It is
  another application than the script's (`IDP_MANAGEMENT_APP_ID`), so that each is rotated alone and the
  script's credential stays off the service. On a provider shared with other applications its credential
  reaches every account there.
- `IDP_MANAGEMENT_RESOURCE`, optional: the Management API's resource indicator, an absolute http or https
  address without a fragment, a user name or a password; empty, the self-hosted value
  `https://default.logto.app/api`. The provisioning script reads the same setting.
- `IDP_MANAGEMENT_ENDPOINT`, optional: the origin the reader reaches the Management API and its token
  endpoint at; empty, `IDP_ENDPOINT`. It lets `app` reach the provider at another address than the
  browser's, and the browser tests reach their stand-in of the factor list.
- `WEB_ORIGIN`, required: the public site, where the card of the door and the footer lead; `app`'s
  `form-action` names it beside the provider (decision 27).
- `SITE_COOKIE_DOMAIN`, optional: the domain `app` and the public site share, such as `example.org`, for which the
  cookie `signed-in` is set ([slices/P1-23.md](slices/P1-23.md), section 2). Both hosts have to end with it, and it
  has at least one dot; an address, a scheme, a port or a dot before it is out of form. It is looked at when the
  server starts (`src/server.ts`), which ends with the reason, and with the settings above. Unset or empty, no
  such cookie is set and the site's header says "Sign in" to everybody. On a development machine it stays empty:
  `127.0.0.1` and `localhost` are no domains.
- `DATABASE_APP_URL`, required: the address of `app_rw`, read as the driver reads it (P-67). The pool is
  made at the first request that needs it.
- `APP_TRUSTED_PROXIES`, optional: the proxies of the sign-in limit and of the guardian page's limit,
  above. The slice's text says addresses; the code takes CIDR ranges too, read as `WEB_TRUSTED_PROXIES` is
  (P0-07 decision 12).
- `APP_SIGNIN_ALLOWED_SUBS`, optional: the provider's ids of the accounts the deployment admits, separated
  by commas with no space, each 1 to 128 printable characters other than a comma or a space. Unset or
  empty, every account is admitted, which is production's setting; on staging, the invented test accounts
  and the owner's own account, their ids read from the provider's console.

Settings `app` reads for its frame and the guardian's page ([slices/P1-12.md](slices/P1-12.md), part 2),
read at the same moment as those above. The name is required, as `web` requires it (ruling 30 after the
review of part 2); the master key is optional for `app`'s start.

- `ORG_NAME`, required: the organisation's name, the mark and the footer line of the frame, which names
  the organisation by this setting and by nothing else. At most 80 characters once trimmed, with no
  control character, since it is written into every page as text: the rule of `web`
  (`apps/web/src/settings.ts`). Missing, empty or out of form, it is a fault named by the setting, never
  by its value. `web`, the worker and the provisioning script read the same setting.
- `C3_MASTER_KEY` and `C3_MASTER_KEY_ID`, optional, both or neither: the master key of the sensitive data,
  read through `readKeySettings` of `@platform/apply/keys` (P0-10's `loadMasterKey`): 32 bytes written as
  base64, and an id of 1 to 32 lower-case letters, digits and hyphens. They are the values the key step
  (`c3-keys`) wrapped the data keys under. With them `app` keeps one `KeyRingHolder` per process over its
  pool (`src/keys.ts`), which loads the ring of `c3_key` at its first use and again once it is 10 minutes
  old. With neither, `app` starts and the guardian's page answers 503 with a sentence; so does it while the
  database cannot be reached. One set without the other, or either out of form, is a fault like any other
  above, named by the setting and never by its value.

Settings of a server, read by `apps/ops` and `apps/idp-provision` ([deployment.md](deployment.md)):

- `PLATFORM_DB_ENVIRONMENT` on a server is `staging` or `production`. `staging` writes the mark `staging`,
  which the seed accepts; `production` writes no mark and refuses a database that carries one. `development`
  and `ci` are the marks of a development machine and of CI, and a server's bootstrap refuses them.
- `PLATFORM_DB_HOST` is the host every database address of a server must name; the compose file sets it to
  `db`, the database's service name. The bootstrap, the seed and `verify` refuse an address with another
  host, another port than the superuser's, or another database than the migrator's, before they connect; so
  do `first-admin` and `restore`, and `backup`, which has one address, one with another host.
- `BACKUP_DIR`, `FILES_PRIVATE_DIR` and `FILES_PUBLIC_DIR` are the directories `backup` and `restore` work in, set
  by the compose file to its mounts. `PLATFORM_COMMIT` is the commit a copy's manifest names, set in the image
  by CI's build.
- `IDP_INSTANCE` is `own` (the default), for an identity provider of the deployment's own, or `shared`, for
  a provider other applications use too: the script then owns its application and its webhook, reports
  every instance-wide field, and writes one only when it is named in `--instance-wide <names>`. In shared
  mode the SMTP, bot check, logo, colour and mark settings are optional and unused.

## Adding a dependency

Add it to the `package.json` of the workspace that uses it, and add its row to
[dependencies.md](dependencies.md) in the same change, saying where it is used and why it is needed.
