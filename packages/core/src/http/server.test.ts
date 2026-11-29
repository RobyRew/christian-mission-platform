import { createConnection } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';

import { baseHeaders, policyHeader } from './headers.ts';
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

/** The server's own policy (docs/slices/P1-04.md, ruling 20): the five directives in their narrowest form. */
function expectServerPolicy(answer: Answer, service: Service): void {
  expect(answer.headers.get('content-security-policy')).toBe(policyHeader({ service }));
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
      expectServerPolicy(answer, service);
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
    expectServerPolicy(answer, service);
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

// Added after the review of the slice (docs/slices/P0-10.md, "After the review").

// Sends bytes exactly as given and reads the answer until the server closes the connection.
function sendRaw(port: number, text: string): Promise<Answer & { complete: boolean; raw: string }> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on('error', reject);
    socket.on('close', () => {
      const raw = Buffer.concat(chunks).toString('latin1');
      const split = raw.indexOf('\r\n\r\n');
      const head = split === -1 ? raw : raw.slice(0, split);
      const [statusLine = '', ...lines] = head.split('\r\n');
      const headers = new Map<string, string>();
      for (const line of lines) {
        const colon = line.indexOf(':');
        if (colon > 0)
          headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
      }
      resolve({
        status: Number(statusLine.split(' ')[1]),
        headers,
        body: split === -1 ? '' : raw.slice(split + 4),
        complete: split !== -1,
        raw,
      });
    });
    socket.write(text, 'latin1');
  });
}

// Starts the server with a handler of the test's own.
async function startWith(
  handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>,
): Promise<number> {
  const server = serve({ handler, service: 'web', secure: true, host: '127.0.0.1', port: 0 });
  running.push(server);
  if (!server.listening) {
    await new Promise<void>((resolve) => {
      server.once('listening', () => {
        resolve();
      });
    });
  }
  return (server.address() as AddressInfo).port;
}

describe('serve and what never reaches its handler', () => {
  // A request target has no fragment; the adapter and the router cut a target at a `#`, so one with a
  // fragment would be a second spelling of the address before it.
  test.each(['/a#b', '/a#/b', '/robots.txt#/zz', '/about?x=1#y', '/#'])(
    'answers 400 to %j, which holds a fragment',
    async (target) => {
      const { port, seen } = await start('web', true);
      const answer = await send(port, 'GET', target);
      expect(answer.status).toBe(400);
      expectBaseHeaders(answer, 'web', true);
      expect(answer.body).toBe('');
      expect(seen).toEqual([]);
    },
  );

  // Node's parser refuses these before a request exists; the answer is the server's own all the same.
  test.each([
    ['a control character', '/a\u0001b'],
    ['a delete character', '/a\u007fb'],
    ['a tab', '/a\tb'],
    ['a space', '/a b'],
  ])('answers 400 with the base headers to a target holding %s', async (_what, target) => {
    const { port, seen } = await start('app', true);
    const answer = await send(port, 'GET', target);
    expect(answer.status).toBe(400);
    expectBaseHeaders(answer, 'app', true);
    expect(answer.body).toBe('');
    expect(seen).toEqual([]);
  });

  test('answers 431 with the base headers to a head longer than the parser takes', async () => {
    const { port, seen } = await start('web', true);
    const answer = await sendRaw(
      port,
      `GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Long: ${'a'.repeat(70_000)}\r\nConnection: close\r\n\r\n`,
    );
    expect(answer.status).toBe(431);
    expectBaseHeaders(answer, 'web', true);
    expect(answer.body).toBe('');
    expect(seen).toEqual([]);
  });

  // Without a listener Node writes this answer itself, with no header of the service.
  test('answers 417 with the base headers to an expectation it does not meet', async () => {
    const { port, seen } = await start('web', true);
    const answer = await sendRaw(
      port,
      'GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: something-else\r\nConnection: close\r\n\r\n',
    );
    expect(answer.status).toBe(417);
    expectBaseHeaders(answer, 'web', true);
    expect(answer.body).toBe('');
    expect(seen).toEqual([]);
  });

  test('applies the path rule to a request that expects to continue', async () => {
    const { port, seen } = await start('web', true);
    const refused = await sendRaw(
      port,
      'POST /a/../b HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: 100-continue\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
    );
    expect(refused.status).toBe(400);
    expectBaseHeaders(refused, 'web', true);
    expect(seen).toEqual([]);
  });
});

describe('serve and a request that expects to continue', () => {
  test('tells the sender to go on, then passes a target in form to the handler', async () => {
    const { port, seen } = await start('web', true);
    const answer = await sendRaw(
      port,
      'POST /about HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: 100-continue\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
    );
    expect(answer.raw.startsWith('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 ')).toBe(true);
    expect(answer.raw.endsWith('handled')).toBe(true);
    expect(answer.raw).toContain('X-Content-Type-Options: nosniff');
    expect(seen).toEqual(['/about']);
  });

  test('does not tell the sender to go on when it refuses the target', async () => {
    const { port, seen } = await start('web', true);
    const answer = await sendRaw(
      port,
      'POST //example.org/ HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: 100-continue\r\nContent-Length: 2\r\nConnection: close\r\n\r\n',
    );
    expect(answer.raw).not.toContain('100 Continue');
    expect(answer.status).toBe(400);
    expect(seen).toEqual([]);
  });
});

describe('serve and a handler that fails', () => {
  test('answers 500 with the base headers and no body when the handler throws', async () => {
    const port = await startWith(() => {
      throw new Error('a failure of the handler');
    });
    const answer = await send(port, 'GET', '/');
    expect(answer.status).toBe(500);
    expectBaseHeaders(answer, 'web', true);
    expect(answer.body).toBe('');
  });

  test('answers 500 with the base headers and no body when the handler rejects', async () => {
    const port = await startWith(() => Promise.reject(new Error('a failure of the handler')));
    const answer = await send(port, 'GET', '/');
    expect(answer.status).toBe(500);
    expectBaseHeaders(answer, 'web', true);
    expect(answer.body).toBe('');
  });

  test('ends the connection when the handler fails after it began its answer', async () => {
    const port = await startWith(async (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '1000' });
      response.write('begun');
      await Promise.resolve();
      throw new Error('a failure of the handler');
    });
    const answer = await sendRaw(port, 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
    // The answer never reaches the length it announced: a reader takes it as cut, not as whole.
    expect(answer.status).toBe(200);
    expect(answer.body.length).toBeLessThan(1000);
  });

  test('serves the next request after a handler failed', async () => {
    let calls = 0;
    const port = await startWith((_request, response) => {
      calls += 1;
      if (calls === 1) throw new Error('a failure of the handler');
      response.end('handled');
    });
    expect((await send(port, 'GET', '/')).status).toBe(500);
    const next = await send(port, 'GET', '/');
    expect(next.status).toBe(200);
    expect(next.body).toBe('handled');
  });
});

// Added after the second review of docs/slices/P1-04.md (ruling 20).

/** How many times a header is written in the head of a raw answer, whatever its case. */
function countHeader(raw: string, name: string): number {
  const split = raw.indexOf('\r\n\r\n');
  const head = split === -1 ? raw : raw.slice(0, split);
  return head
    .split('\r\n')
    .filter((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`)).length;
}

/** The policy a handler of the tests writes for its own answer. */
const OWN_POLICY = "default-src 'none'; sandbox";

describe('serve and the content policy of an answer', () => {
  test.each<Service>(['web', 'app'])(
    'gives an answer of %s whose handler writes no policy the five directives',
    async (service) => {
      const { port } = await start(service, false);
      const answer = await sendRaw(
        port,
        'GET /about HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n',
      );
      expect(answer.status).toBe(200);
      expectServerPolicy(answer, service);
      expect(countHeader(answer.raw, 'content-security-policy')).toBe(1);
    },
  );

  test('lets a policy the handler writes in writeHead replace its own, written once', async () => {
    const port = await startWith((_request, response) => {
      response.writeHead(200, {
        'Content-Type': 'image/webp',
        'Content-Security-Policy': OWN_POLICY,
      });
      response.end('file');
    });
    const answer = await sendRaw(
      port,
      'GET /files/a.webp HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n',
    );
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-security-policy')).toBe(OWN_POLICY);
    expect(countHeader(answer.raw, 'content-security-policy')).toBe(1);
    expectBaseHeaders(answer, 'web', true);
  });

  test('lets a policy the handler sets in setHeader replace its own, written once', async () => {
    const port = await startWith((_request, response) => {
      response.statusCode = 200;
      response.setHeader('content-security-policy', OWN_POLICY);
      response.end('file');
    });
    const answer = await sendRaw(
      port,
      'GET /files/a.webp HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n',
    );
    expect(answer.headers.get('content-security-policy')).toBe(OWN_POLICY);
    expect(countHeader(answer.raw, 'content-security-policy')).toBe(1);
  });

  test.each<Service>(['web', 'app'])(
    'gives the 400 of a target out of form on %s the five directives',
    async (service) => {
      const { port } = await start(service, true);
      const answer = await send(port, 'GET', '/a/../b');
      expect(answer.status).toBe(400);
      expectServerPolicy(answer, service);
    },
  );

  test('gives the 417 of an expectation it does not meet the five directives', async () => {
    const { port } = await start('app', true);
    const answer = await sendRaw(
      port,
      'GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: something-else\r\nConnection: close\r\n\r\n',
    );
    expect(answer.status).toBe(417);
    expectServerPolicy(answer, 'app');
  });

  test.each<Service>(['web', 'app'])(
    'gives its raw answer to a request the parser cannot read on %s the five directives',
    async (service) => {
      const { port } = await start(service, true);
      const unreadable = await send(port, 'GET', '/a b');
      expect(unreadable.status).toBe(400);
      expectServerPolicy(unreadable, service);
      const long = await sendRaw(
        port,
        `GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Long: ${'a'.repeat(70_000)}\r\nConnection: close\r\n\r\n`,
      );
      expect(long.status).toBe(431);
      expectServerPolicy(long, service);
      expect(countHeader(long.raw, 'content-security-policy')).toBe(1);
    },
  );

  test('gives the 500 it writes for a failed handler the five directives', async () => {
    const port = await startWith(() => {
      throw new Error('a failure of the handler');
    });
    const answer = await send(port, 'GET', '/');
    expect(answer.status).toBe(500);
    expectServerPolicy(answer, 'web');
  });
});
