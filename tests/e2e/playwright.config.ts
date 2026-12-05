import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { HOME_PUBLIC_DIR, homeDatabaseUrls } from './support/home-fixture.ts';
import { PUBLIC_DIR } from './support/public-store.ts';
import {
  ANALYTICS,
  APP_ORIGIN,
  DONATE_BUTTON_ID,
  IDP_ORIGIN,
  ORGANISATION,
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
 * site sets one of them again, `DATABASE_WEB_URL`, in its own settings.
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
 * Starts a built service from its own directory (`node .` reads the entry from its package.json), with no
 * database address and the settings given besides the address it listens on.
 */
function service(name: string, origin: string, settings: Record<string, string> = {}) {
  const { hostname, port } = new URL(origin);
  return {
    command: 'node .',
    cwd: fileURLToPath(new URL(`../../apps/${name}/`, import.meta.url)),
    env: { ...NO_DATABASE, HOST: hostname, PORT: port, ...settings },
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
 * settings given; it has no database unless the settings give `DATABASE_WEB_URL`.
 */
function web(origin: string, settings: Record<string, string> = {}) {
  return service('web', origin, {
    WEB_ORIGIN: origin,
    ORG_NAME: ORGANISATION,
    APP_ORIGIN,
    ...settings,
  });
}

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
    // Runs in CI only (docs/plan/02-architecture.md §13).
    { name: 'chromium-phone', use: { ...devices['Pixel 7'] } },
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
    // And as the home page's: the only instance with a database, made by the home fixture before the first
    // test, and with a public file store of its own that holds the copies of the fixture's pictures.
    web(WEB_HOME_ORIGIN, {
      DATABASE_WEB_URL: homeDatabaseUrls().web,
      FILES_PUBLIC_DIR: HOME_PUBLIC_DIR,
      DONATE_PAYPAL_BUTTON_ID: DONATE_BUTTON_ID,
    }),
    service('app', APP_ORIGIN, { APP_ORIGIN }),
    {
      // The stand-in identity provider, with invented accounts (support/fake-idp.ts).
      command: 'node support/fake-idp.ts',
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env: NO_DATABASE,
      url: `${IDP_ORIGIN}/oidc/.well-known/openid-configuration`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
