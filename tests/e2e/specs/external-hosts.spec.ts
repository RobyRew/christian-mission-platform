import { expect, isLocalUrl, test } from '../support/fixtures.ts';
import { APP_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

test.describe('external hosts are blocked', () => {
  test('a fetch to another host is aborted and recorded', async ({ page, blockedRequests }) => {
    await page.goto(`${WEB_ORIGIN}/healthz`);

    const outcome = await page.evaluate(async () => {
      try {
        await fetch('https://example.com/data.json');
        return 'answered';
      } catch {
        return 'failed';
      }
    });

    expect(outcome).toBe('failed');
    expect(blockedRequests).toEqual(['https://example.com/data.json']);
  });

  test('a resource on another host is aborted and recorded', async ({ page, blockedRequests }) => {
    const document = `${WEB_ORIGIN}/fixture/external-image`;
    await page.route(document, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="en"><title>Fixture</title><img alt="" src="https://example.org/pixel.png"></html>',
      }),
    );

    const failed = page.waitForEvent('requestfailed');
    await page.goto(document);

    expect((await failed).url()).toBe('https://example.org/pixel.png');
    expect(blockedRequests).toEqual(['https://example.org/pixel.png']);
  });

  test('a WebSocket to another host is closed and recorded', async ({ page, blockedRequests }) => {
    await page.goto(`${WEB_ORIGIN}/healthz`);

    const closeCode = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const socket = new WebSocket('wss://example.com/socket');
          socket.addEventListener('close', (event) => {
            resolve(event.code);
          });
        }),
    );

    expect(closeCode).toBe(1008);
    expect(blockedRequests).toEqual(['wss://example.com/socket']);
  });

  test('a fetch between the local test servers is let through', async ({
    page,
    blockedRequests,
  }) => {
    await page.goto(`${WEB_ORIGIN}/healthz`);

    // The response is opaque: the two services are different origins and the route sends no CORS header.
    const outcome = await page.evaluate(async (url) => {
      try {
        const response = await fetch(url, { mode: 'no-cors' });
        return response.type;
      } catch {
        return 'failed';
      }
    }, `${APP_ORIGIN}/healthz`);

    expect(outcome).toBe('opaque');
    expect(blockedRequests).toEqual([]);
  });
});

test.describe('isLocalUrl', () => {
  test('accepts the local test servers and schemes that need no network', () => {
    expect(isLocalUrl(`${WEB_ORIGIN}/healthz`)).toBe(true);
    expect(isLocalUrl(`${APP_ORIGIN}/any/path?query=1`)).toBe(true);
    expect(isLocalUrl(WEB_ORIGIN.replace('http', 'ws'))).toBe(true);
    expect(isLocalUrl('data:text/plain,hello')).toBe(true);
    expect(isLocalUrl('blob:http://127.0.0.1:4401/3f0c')).toBe(true);
    expect(isLocalUrl('about:blank')).toBe(true);
  });

  test('rejects other hosts, other ports and look-alike hosts', () => {
    expect(isLocalUrl('https://example.com/')).toBe(false);
    expect(isLocalUrl('http://127.0.0.1:9999/')).toBe(false);
    expect(isLocalUrl('https://127.0.0.1:4401/')).toBe(false);
    expect(isLocalUrl('http://127.0.0.1.example.com:4401/')).toBe(false);
    expect(isLocalUrl('http://localhost:4401/')).toBe(false);
    expect(isLocalUrl('wss://example.com/socket')).toBe(false);
  });
});
