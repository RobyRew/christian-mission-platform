import {
  type BrowserContext,
  type ConsoleMessage,
  expect,
  type Page,
  test as base,
} from '@playwright/test';

import {
  APP_ORIGIN,
  LOCAL_ORIGINS,
  WEB_DOWN_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_INDEXED_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
  WEB_PLAIN_ORIGIN,
} from './servers.ts';

/** Schemes whose requests never leave the browser. */
const LOCAL_SCHEMES: ReadonlySet<string> = new Set(['about:', 'blob:', 'data:']);

/** True for a URL served by one of the local test servers, or one that needs no network at all. */
export function isLocalUrl(url: string): boolean {
  const { protocol, host } = new URL(url);
  if (LOCAL_SCHEMES.has(protocol)) return true;
  const scheme = protocol === 'ws:' ? 'http:' : protocol === 'wss:' ? 'https:' : protocol;
  return LOCAL_ORIGINS.includes(`${scheme}//${host}`);
}

/** The servers of the website and of the app. What the provider's or the widget's own pages refuse is not ours. */
const OWN_ORIGINS: ReadonlySet<string> = new Set([
  APP_ORIGIN,
  WEB_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_INDEXED_ORIGIN,
  WEB_PLAIN_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_DOWN_ORIGIN,
]);

/**
 * How the console says that a policy refused something. Chromium: "Applying inline style violates the following Content
 * Security Policy directive ...", before "Refused to apply inline style because it violates the following ...". WebKit:
 * "Refused to apply a stylesheet because ... does not appear in the style-src directive of the Content Security Policy."
 */
const REFUSED =
  /violates the following Content Security Policy directive|^Refused to [^]*Content Security Policy/;

/** The line a page of one of our two apps got on the console when its policy refused something. */
export function refusalIn(text: string, at: string): string | undefined {
  if (!REFUSED.test(text) || !URL.canParse(at)) return undefined;
  const { origin, pathname } = new URL(at);
  return OWN_ORIGINS.has(origin) ? `${pathname}: ${text}` : undefined;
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

  /**
   * What the policy of our own pages refused while the test ran, as the browser's console says it, in every context the
   * test opens. A refusal shows nowhere else: the page stays, without the style or the script.
   *
   * The fixture is automatic, and a line left in the list fails the test. A test that provokes a refusal takes its line
   * out with `takeRefusal` (./policy.ts).
   */
  policyRefusals: string[];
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

  policyRefusals: [
    async ({ browser, context }, use) => {
      const refusals: string[] = [];
      let pictures = 0;
      const hear = (message: ConsoleMessage): void => {
        if (pictures > 0) return;
        // A line of the page itself names no source in every browser; the page it stands on is asked then.
        const line = refusalIn(
          message.text(),
          message.location().url || (message.page()?.url() ?? ''),
        );
        if (line !== undefined) refusals.push(line);
      };
      // For a picture of a page Playwright writes a style element of its own into it in WebKit, and the policy refuses
      // it: what is said while one is taken is not of the page.
      const sparePictures = (page: Page): void => {
        const take = page.screenshot.bind(page);
        page.screenshot = async (options) => {
          pictures += 1;
          try {
            return await take(options);
          } finally {
            pictures -= 1;
          }
        };
      };
      const listen = (opened: BrowserContext): void => {
        opened.on('console', hear);
        opened.on('page', sparePictures);
      };
      listen(context);
      browser.on('context', listen);

      await use(refusals);

      browser.off('context', listen);
      expect(refusals, 'The policy of a page refused something').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
