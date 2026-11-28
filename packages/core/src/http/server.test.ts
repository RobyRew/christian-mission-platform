import { createConnection } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';

import { baseHeaders } from './headers.ts';
import { serve } from './server.ts';

type Service = 'web' | 'app';

interface Answer {
  status: number;
  headers: Map<string, string>;
  body: string;
}

interface Running {
  server: Server;
  port: number;
  seen: string[];
}

const running: Server[] = [];

afterEach(async () => {
  const servers = running.splice(0);
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
          server.closeAllConnections();
        }),
    ),
  );
});

// Starts the server on the loopback address with a handler that records the target it was given.
async function start(service: Service, secure: boolean): Promise<Running> {
  const seen: string[] = [];
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    seen.push(request.url ?? '');
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/plain');
    response.end('handled');
  };
  const server = serve({ handler, service, secure, host: '127.0.0.1', port: 0 });
  running.push(server);
  if (!server.listening) {
    await new Promise<void>((resolve) => {
      server.once('listening', () => {
        resolve();
      });
    });
  }
  const address = server.address() as AddressInfo;
  return { server, port: address.port, seen };
}

// Sends one request line as written, over a plain socket, so that nothing rewrites the target.
function send(port: number, method: string, target: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on('error', reject);
    socket.on('close', () => {
      const text = Buffer.concat(chunks).toString('latin1');
      const split = text.indexOf('\r\n\r\n');
      const head = split === -1 ? text : text.slice(0, split);
      const body = split === -1 ? '' : text.slice(split + 4);
      const [statusLine = '', ...lines] = head.split('\r\n');
      const headers = new Map<string, string>();
      for (const line of lines) {
        const colon = line.indexOf(':');
        if (colon > 0)
          headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
      }
      resolve({ status: Number(statusLine.split(' ')[1]), headers, body });
    });
    socket.write(
      `${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      'latin1',
    );
  });
}

function expectBaseHeaders(answer: Answer, service: Service, secure: boolean): void {
  const expected = baseHeaders(service, secure);
  for (const [name, value] of Object.entries(expected)) {
    expect(answer.headers.get(name.toLowerCase())).toBe(value);
  }
  expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
  expect(answer.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  expect(answer.headers.has('permissions-policy')).toBe(true);
  expect(answer.headers.get('referrer-policy')).toBe(
    service === 'web' ? 'strict-origin-when-cross-origin' : 'same-origin',
  );
  expect(answer.headers.has('strict-transport-security')).toBe(secure);
}

const REFUSED: readonly (readonly [string, string])[] = [
  ['GET', '//example.org/about'],
  ['GET', '//'],
  ['GET', '///about'],
  ['GET', 'http://example.org/about'],
  ['GET', 'https://example.org/'],
  ['OPTIONS', '*'],
  ['GET', '/a\\b'],
  ['GET', '/\\evil.example.org'],
  ['GET', '/a//b'],
  ['GET', '/a//'],
  ['GET', '/a/./b'],
  ['GET', '/a/../b'],
  ['GET', '/..'],
  ['GET', '/%2e%2e/secret'],
  ['GET', '/%2E%2E/secret'],
  ['GET', '/a%2fb'],
  ['GET', '/a%2Fb'],
  ['GET', '/a%5cb'],
  ['GET', '/a%5Cb'],
  ['GET', '/%61bout'],
  ['GET', '/%41bout'],
  ['GET', '/a%'],
  ['GET', '/a%zz'],
  ['GET', '/a%4'],
  ['GET', '/%C8'],
  ['GET', '/%FF'],
  ['GET', '/%C0%80'],
  ['POST', '/a//b'],
];

describe.each<readonly [Service, boolean]>([
  ['web', false],
  ['web', true],
  ['app', false],
  ['app', true],
])('serve for %s with secure %s', (service, secure) => {
  test.each(REFUSED)(
    'answers 400 to %s %j with the base headers, no Location and no body',
    async (method, target) => {
      const { port, seen } = await start(service, secure);
      const answer = await send(port, method, target);
      expect(answer.status).toBe(400);
      expectBaseHeaders(answer, service, secure);
      expect(answer.headers.has('location')).toBe(false);
      expect(answer.body).toBe('');
      expect(seen).toEqual([]);
    },
  );

  test.each([
    '/',
    '/about',
    '/about/',
    '/ro/despre',
    '/%C8%99',
    '/%c8%99',
    '/about?x=1',
    '/about?next=//evil',
    '/about?x=%zz',
    '/a/.well-known/x',
    '/a..',
  ])('passes %s to the handler and puts the base headers on its answer', async (target) => {
    const { port, seen } = await start(service, secure);
    const answer = await send(port, 'GET', target);
    expect(answer.status).toBe(200);
    expect(answer.body).toBe('handled');
    expect(answer.headers.get('content-type')).toBe('text/plain');
    expectBaseHeaders(answer, service, secure);
    expect(seen).toEqual([target]);
  });
});

describe('serve with several requests on one server', () => {
  test('refuses a target out of form and passes the next one in form, in order', async () => {
    const { port, seen } = await start('web', true);
    const refused = await send(port, 'GET', '/a/../b');
    const passed = await send(port, 'GET', '/b');
    expect(refused.status).toBe(400);
    expect(passed.status).toBe(200);
    expect(seen).toEqual(['/b']);
  });

  test('sets Strict-Transport-Security on an answer only when it was started secure', async () => {
    const plain = await start('web', false);
    const secured = await start('web', true);
    expect((await send(plain.port, 'GET', '/')).headers.has('strict-transport-security')).toBe(
      false,
    );
    expect((await send(secured.port, 'GET', '/')).headers.has('strict-transport-security')).toBe(
      true,
    );
  });

  test('gives the app its own referrer policy and the web its own', async () => {
    const web = await start('web', false);
    const app = await start('app', false);
    expect((await send(web.port, 'GET', '/')).headers.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect((await send(app.port, 'GET', '/')).headers.get('referrer-policy')).toBe('same-origin');
  });
});
