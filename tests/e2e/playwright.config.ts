import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { GUARDIAN_MASTER_KEY } from './support/guardian-fixture.ts';
import { HOME_PRIVATE_DIR, HOME_PUBLIC_DIR, homeDatabaseUrls } from './support/home-fixture.ts';
import { PUBLIC_DIR } from './support/public-store.ts';
import {
  ANALYTICS,
  APP_ORIGIN,
  APPLY_SECRETS,
  BOT_CHECK,
  BOT_CHECK_ORIGIN,
  DONATE_BUTTON_ID,
  FACTORS_ORIGIN,
  FAKE_IDP,
  FORM_SECRET,
  TRUSTED_PROXY,
  IDP_ORIGIN,
  ORGANISATION,
  UNREACHABLE_DATABASE_URL,
  WEB_DOWN_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_INDEXED_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
  WEB_PLAIN_ORIGIN,
} from './support/servers.ts';

const ci = Boolean(process.env['CI']);

/**
 * The database's addresses, each set empty, which a service reads as not set. A server the runner starts
 * inherits the runner's environment, which in CI holds the superuser's address and every role's
 * (docs/slices/P1-06.md, ruling 1): every server is started with these, and only the fifth instance of the
 * site sets one of them again, `DATABASE_WEB_URL`, in its own settings (the sixth sets it to an address
 * where nothing listens), and `app` sets `DATABASE_APP_URL` to the home database (docs/slices/P0-02c.md,
 * part 2, decision 25).
 */
const NO_DATABASE = {
  DATABASE_ADMIN_URL: '',
  DATABASE_MIGRATOR_URL: '',
  DATABASE_WEB_URL: '',
  DATABASE_APP_URL: '',
  DATABASE_WORKER_URL: '',
  DATABASE_BACKUP_URL: '',
} as const;

/**
 * The settings of the public site's forms (docs/slices/P1-09.md, "apps/web — part 1"), each set empty, for
 * the same reason: an instance of the site inherits nothing of them from the runner's environment, and
 * only the fifth sets them again. The fifth trusts the loopback address as a proxy, as a deployment trusts
 * its reverse proxy: every test posts from that one address, and the forms allow five posts an hour per
 * client, so a test names a client of its own in `X-Forwarded-For` (`TRUSTED_PROXY`, support/servers.ts).
 */
const NO_FORMS = {
  TURNSTILE_SITE_KEY: '',
  TURNSTILE_SECRET_KEY: '',
  TURNSTILE_ORIGIN: '',
  WEB_FORM_SECRET: '',
  WEB_TRUSTED_PROXIES: '',
} as const;

/**
 * Starts a built service from its own directory (`node .` reads the entry from its package.json), with no
 * database address, none of the settings of the forms, and the settings given besides the address it
 * listens on.
 */
function service(name: string, origin: string, settings: Record<string, string> = {}) {
  const { hostname, port } = new URL(origin);
  return {
    command: 'node .',
    cwd: fileURLToPath(new URL(`../../apps/${name}/`, import.meta.url)),
    env: { ...NO_DATABASE, ...NO_FORMS, HOST: hostname, PORT: port, ...settings },
    url: `${origin}/healthz`,
    // A run always starts the build it is about to test; a server left over on the port fails the run.
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  } as const;
}

/**
 * An instance of the public site at `origin`: every one is started with its origin, the organisation's
 * name and the origin of `app`, which its actions lead to (docs/slices/P1-06.md, decision 6), besides the
 * settings given; it has no database unless the settings give `DATABASE_WEB_URL`, and no form unless they
 * give the settings of the forms with it.
 */
function web(origin: string, settings: Record<string, string> = {}) {
  return service('web', origin, {
    WEB_ORIGIN: origin,
    ORG_NAME: ORGANISATION,
    APP_ORIGIN,
    ...settings,
  });
}

/** An installed Chromium-based browser to run the Chromium project in; CI sets none. */
const CHROMIUM_CHANNEL = process.env['E2E_CHROMIUM_CHANNEL'];

export default defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  // Writes the public file store of the first instance of the site (support/public-store.ts), then makes
  // the database and the file store of the fifth (support/home-fixture.ts), which drops its database again
  // after the last test.
  globalSetup: ['./support/public-store.ts', './support/home-fixture.ts'],
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // On the development machine a WebKit instance needs 15 to 25 seconds for its first connection to a local
  // server (measured 2026-11-25), and every worker starts an instance of its own. One worker pays that once.
  ...(ci ? {} : { workers: 1 }),
  timeout: 60_000,
  // `test:ci` runs three invocations (the other specs, then the home page's in WebKit and in Chromium,
  // ruling 3 of docs/slices/P1-06.md) and gives each a folder of its own under this one through
  // `PLAYWRIGHT_HTML_OUTPUT_DIR`, which the runner reads before this setting.
  reporter: ci
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: { trace: 'on-first-retry' },
  projects: [
    // The primary browser: Safari on a phone (docs/plan/05-design.md §10).
    { name: 'webkit-phone', use: { ...devices['iPhone 14'] } },
    // Runs in CI (docs/plan/02-architecture.md §13); on a machine without Playwright's own Chromium, in an
    // installed one named by E2E_CHROMIUM_CHANNEL, such as `chrome`, with a profile of its own.
    {
      name: 'chromium-phone',
      use: {
        ...devices['Pixel 7'],
        ...(CHROMIUM_CHANNEL === undefined ? {} : { channel: CHROMIUM_CHANNEL }),
      },
    },
  ],
  webServer: [
    // The public site as a deployment under test: hidden from search engines, with the preview pages and
    // with a public file store holding one picture.
    web(WEB_ORIGIN, { WEB_PREVIEW: 'on', FILES_PUBLIC_DIR: PUBLIC_DIR }),
    // The same build as a deployment that is indexed and counts its visits.
    web(WEB_LIVE_ORIGIN, {
      WEB_ROBOTS: 'index',
      ANALYTICS_SCRIPT_URL: ANALYTICS.script,
      ANALYTICS_WEBSITE_ID: ANALYTICS.websiteId,
      DONATE_PAYPAL_BUTTON_ID: DONATE_BUTTON_ID,
    }),
    // And as one that is indexed and answers the preview pages (see support/servers.ts).
    web(WEB_INDEXED_ORIGIN, { WEB_ROBOTS: 'index', WEB_PREVIEW: 'on' }),
    // And as one with nothing a deployment may leave out (see support/servers.ts).
    web(WEB_PLAIN_ORIGIN),
    // And as the one every test of the seeded database reads: the only instance with a database, made by
    // the home fixture before the first test, with a public file store of its own that holds the copies of
    // the fixture's pictures, and with the forms, whose bot check is the stand-in started below (see
    // support/servers.ts). The first instance has neither, and shows that the form is not available. It
    // also names the organisation's pages on the two networks, invented, which its footer links to
    // (docs/slices/P1-15.md, decision 16; specs/redirects.spec.ts).
    web(WEB_HOME_ORIGIN, {
      SOCIAL_INSTAGRAM_URL: 'https://www.instagram.com/example',
      SOCIAL_FACEBOOK_URL: 'https://www.facebook.com/example',
      DATABASE_WEB_URL: homeDatabaseUrls().web,
      FILES_PUBLIC_DIR: HOME_PUBLIC_DIR,
      DONATE_PAYPAL_BUTTON_ID: DONATE_BUTTON_ID,
      TURNSTILE_SITE_KEY: BOT_CHECK.siteKey,
      TURNSTILE_SECRET_KEY: BOT_CHECK.secret,
      TURNSTILE_ORIGIN: BOT_CHECK_ORIGIN,
      WEB_FORM_SECRET: FORM_SECRET,
      WEB_TRUSTED_PROXIES: TRUSTED_PROXY,
    }),
    // And as one whose database cannot be reached (see support/servers.ts).
    web(WEB_DOWN_ORIGIN, { DATABASE_WEB_URL: UNREACHABLE_DATABASE_URL }),
    // The application service, on the home database as the role `app_rw`, signing in through the stand-in
    // provider started below, with every setting of docs/slices/P0-02c.md, part 2, decision 25, each
    // invented (see support/servers.ts). Its reader asks the stand-in of the factor list for an account's
    // second factors (decision 29); it trusts the loopback address as a proxy, as the fifth instance of
    // the site does, so a test may name a client of its own for the sign-in's limit (decision 26); and it
    // admits the listed stand-in accounts only (decision 32), so that the one left out is refused. Its
    // frame requires the organisation's name, the one the site's instances carry (docs/slices/P1-12.md,
    // ruling 30 after the review of part 2).
    service('app', APP_ORIGIN, {
      APP_ORIGIN,
      ORG_NAME: ORGANISATION,
      APP_SESSION_SECRET: FAKE_IDP.sessionSecret,
      IDP_ENDPOINT: IDP_ORIGIN,
      IDP_APP_ID: FAKE_IDP.appId,
      IDP_APP_SECRET: FAKE_IDP.appSecret,
      IDP_WEBHOOK_SIGNING_KEY: FAKE_IDP.webhookSigningKey,
      IDP_READER_APP_ID: FAKE_IDP.reader.appId,
      IDP_READER_APP_SECRET: FAKE_IDP.reader.appSecret,
      IDP_MANAGEMENT_RESOURCE: FAKE_IDP.managementResource,
      IDP_MANAGEMENT_ENDPOINT: FACTORS_ORIGIN,
      WEB_ORIGIN: WEB_HOME_ORIGIN,
      DATABASE_APP_URL: homeDatabaseUrls().app,
      // The season editor's hero (docs/slices/P1-01.md, part 2) reads and writes the home database's files.
      FILES_PRIVATE_DIR: HOME_PRIVATE_DIR,
      FILES_PUBLIC_DIR: HOME_PUBLIC_DIR,
      APP_TRUSTED_PROXIES: TRUSTED_PROXY,
      APP_SIGNIN_ALLOWED_SUBS: FAKE_IDP.admitted.join(','),
      // A reading service is on (docs/slices/P3-02.md): `app` queues the reading of a receipt's photograph and
      // asks nobody; no worker runs here, and specs/receipts.spec.ts ends the reading itself.
      RECEIPT_READER: 'cloudflare',
      // The master key of the sensitive kinds, invented, under which the guardian's fixture makes the data
      // keys the guardian's page seals its evidence with (docs/slices/P1-12.md, part 2).
      ...GUARDIAN_MASTER_KEY,
      // What taking an application needs besides (docs/slices/P1-19.md; specs/apply.spec.ts). Its bot check is
      // left without keys, as a deployment may leave it: with them a form cannot be sent without a script.
      ...APPLY_SECRETS,
    }),
    {
      // The stand-in identity provider, with invented accounts, and the stand-in of its list of second
      // factors, which fake-idp.ts starts before the provider, so that both listen once the provider's
      // discovery document answers (support/fake-idp.ts, support/fake-factors.ts).
      command: 'node support/fake-idp.ts',
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env: NO_DATABASE,
      url: `${IDP_ORIGIN}/oidc/.well-known/openid-configuration`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // The stand-in of the bot check: the widget's script and the verification (support/bot-check.ts).
      command: 'node support/bot-check.ts',
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env: NO_DATABASE,
      url: `${BOT_CHECK_ORIGIN}/turnstile/v0/api.js`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
