import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { PUBLIC_DIR } from './support/public-store.ts';
import {
  ANALYTICS,
  APP_ORIGIN,
  IDP_ORIGIN,
  ORGANISATION,
  WEB_INDEXED_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
  WEB_PLAIN_ORIGIN,
} from './support/servers.ts';

const ci = Boolean(process.env['CI']);

/**
 * Starts a built service from its own directory (`node .` reads the entry from its package.json), with the
 * settings given besides the address it listens on.
 */
function service(name: string, origin: string, settings: Record<string, string> = {}) {
  const { hostname, port } = new URL(origin);
  return {
    command: 'node .',
    cwd: fileURLToPath(new URL(`../../apps/${name}/`, import.meta.url)),
    env: { HOST: hostname, PORT: port, ...settings },
    url: `${origin}/healthz`,
    // A run always starts the build it is about to test; a server left over on the port fails the run.
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  } as const;
}

export default defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  // Writes the public file store of the first instance of the site (support/public-store.ts).
  globalSetup: './support/public-store.ts',
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // On the development machine a WebKit instance needs 15 to 25 seconds for its first connection to a local
  // server (measured 2026-11-25), and every worker starts an instance of its own. One worker pays that once.
  ...(ci ? {} : { workers: 1 }),
  timeout: 60_000,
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
    // with a public file store. No other instance has a store.
    service('web', WEB_ORIGIN, {
      WEB_ORIGIN,
      ORG_NAME: ORGANISATION,
      WEB_PREVIEW: 'on',
      FILES_PUBLIC_DIR: PUBLIC_DIR,
    }),
    // The same build as a deployment that is indexed and counts its visits.
    service('web', WEB_LIVE_ORIGIN, {
      WEB_ORIGIN: WEB_LIVE_ORIGIN,
      ORG_NAME: ORGANISATION,
      WEB_ROBOTS: 'index',
      ANALYTICS_SCRIPT_URL: ANALYTICS.script,
      ANALYTICS_WEBSITE_ID: ANALYTICS.websiteId,
      DONATE_PAYPAL_BUTTON_ID: 'TESTBUTTON0001',
    }),
    // And as one that is indexed and answers the preview pages (see support/servers.ts).
    service('web', WEB_INDEXED_ORIGIN, {
      WEB_ORIGIN: WEB_INDEXED_ORIGIN,
      ORG_NAME: ORGANISATION,
      WEB_ROBOTS: 'index',
      WEB_PREVIEW: 'on',
    }),
    // And as one with nothing a deployment may leave out (see support/servers.ts).
    service('web', WEB_PLAIN_ORIGIN, { WEB_ORIGIN: WEB_PLAIN_ORIGIN, ORG_NAME: ORGANISATION }),
    service('app', APP_ORIGIN, { APP_ORIGIN }),
    {
      // The stand-in identity provider, with invented accounts (support/fake-idp.ts).
      command: 'node support/fake-idp.ts',
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      url: `${IDP_ORIGIN}/oidc/.well-known/openid-configuration`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
