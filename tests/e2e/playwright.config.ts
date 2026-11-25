import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { APP_ORIGIN, IDP_ORIGIN, WEB_ORIGIN } from './support/servers.ts';

const ci = Boolean(process.env['CI']);

/** Starts a built service from its own directory (`node .` reads the entry from its package.json). */
function service(name: string, origin: string) {
  const { hostname, port } = new URL(origin);
  return {
    command: 'node .',
    cwd: fileURLToPath(new URL(`../../apps/${name}/`, import.meta.url)),
    env: { HOST: hostname, PORT: port },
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
    service('web', WEB_ORIGIN),
    service('app', APP_ORIGIN),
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
