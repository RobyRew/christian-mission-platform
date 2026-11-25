import { expect, test as base } from '@playwright/test';

import { LOCAL_ORIGINS } from './servers.ts';

/** Schemes whose requests never leave the browser. */
const LOCAL_SCHEMES: ReadonlySet<string> = new Set(['about:', 'blob:', 'data:']);

/** True for a URL served by one of the local test servers, or one that needs no network at all. */
export function isLocalUrl(url: string): boolean {
  const { protocol, host } = new URL(url);
  if (LOCAL_SCHEMES.has(protocol)) return true;
  const scheme = protocol === 'ws:' ? 'http:' : protocol === 'wss:' ? 'https:' : protocol;
  return LOCAL_ORIGINS.includes(`${scheme}//${host}`);
}

interface Fixtures {
  /**
   * URLs the test's pages tried to reach on a host other than the local test servers. Each of them was
   * aborted before it left the machine.
   *
   * The fixture is automatic: every test that imports `test` from this file runs with external hosts blocked,
   * whether or not it reads this list.
   */
  blockedRequests: string[];
}

export const test = base.extend<Fixtures>({
  blockedRequests: [
    async ({ context }, use) => {
      const blocked: string[] = [];

      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (isLocalUrl(url)) {
          await route.continue();
          return;
        }
        blocked.push(url);
        await route.abort('blockedbyclient');
      });

      await context.routeWebSocket(/.*/, async (socket) => {
        const url = socket.url();
        if (isLocalUrl(url)) {
          socket.connectToServer();
          return;
        }
        blocked.push(url);
        await socket.close({ code: 1008, reason: 'External hosts are blocked in tests.' });
      });

      await use(blocked);
    },
    { auto: true },
  ],
});

export { expect };
