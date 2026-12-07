/**
 * The receiver of the provider's webhook (docs/slices/P0-02c.md, decisions 23 and 32; acceptance 36 and
 * 37): the length checks of `app` before the helper reads the body, the helper's signature, age and
 * delivery checks, what each event does to the account's sessions and second-factor answer, and the events
 * of accounts a deployment does not admit. Every value is invented.
 */
import { createHmac } from 'node:crypto';

import type * as Webhook from '@robyrew/astro-logto/webhook';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { idpReceiver } from '../src/receiver.ts';

/** How many requests reached the helper's handler, counted by the wrapper of the mock below. */
const helper = vi.hoisted(() => ({ calls: 0 }));

// The helper's handler, wrapped so that a test can read whether a request reached it.
vi.mock('@robyrew/astro-logto/webhook', async (importOriginal) => {
  const real = await importOriginal<typeof Webhook>();
  return {
    ...real,
    createLogtoWebhookHandler: (options: Webhook.LogtoWebhookHandlerOptions) => {
      const handler = real.createLogtoWebhookHandler(options);
      return (request: Request) => {
        helper.calls += 1;
        return handler(request);
      };
    },
  };
});

const SIGNING_KEY = 'webhook-signing-key-example-31c7';
const URL_OF_HOOK = 'https://app.example.org/hooks/idp';
const ACCOUNT = 'acct-ana-0001';
const OTHER = 'acct-other-0002';

/** What the receiver did: the sessions it dropped and the answers it forgot, by account. */
function recorder() {
  const revoked: string[] = [];
  const forgotten: string[] = [];
  const logged: unknown[][] = [];
  const auth = {
    revokeUser: vi.fn((sub: string) => {
      revoked.push(sub);
      return Promise.resolve();
    }),
  };
  const factors = {
    forget: vi.fn((sub: string) => {
      forgotten.push(sub);
    }),
    hasSecondFactor: vi.fn(() => Promise.resolve(false as boolean | 'unknown')),
  };
  const logger = {
    error: vi.fn((...parts: unknown[]) => {
      logged.push(parts);
    }),
    warn: vi.fn((...parts: unknown[]) => {
      logged.push(parts);
    }),
    info: vi.fn((...parts: unknown[]) => {
      logged.push(parts);
    }),
    debug: vi.fn((...parts: unknown[]) => {
      logged.push(parts);
    }),
    child() {
      return this;
    },
  };
  return { revoked, forgotten, logged, auth, factors, logger };
}

type Recorder = ReturnType<typeof recorder>;

/**
 * The receiver with the recorder's stand-ins, and the accounts the deployment admits as `allowedSubs`
 * (unset: every account).
 */
function receiverOf(record: Recorder, allowedSubs?: ReadonlySet<string>) {
  const options = {
    signingKey: SIGNING_KEY,
    auth: record.auth,
    factors: record.factors,
    logger: record.logger,
    allowedSubs,
  };
  return idpReceiver(options);
}

interface EventInit {
  event: string;
  userId: string;
  data?: unknown;
  createdAt?: string | undefined;
  deliveryId?: string;
}

let deliveries = 0;

function eventBody(init: EventInit): string {
  deliveries += 1;
  const payload: Record<string, unknown> = {
    hookId: 'hook-example',
    deliveryId: init.deliveryId ?? `delivery-${String(deliveries)}`,
    event: init.event,
    params: { userId: init.userId },
    data: init.data === undefined ? { id: init.userId, username: 'ana_example' } : init.data,
  };
  if (init.createdAt !== undefined) payload['createdAt'] = init.createdAt;
  else if (!('createdAt' in init)) payload['createdAt'] = new Date().toISOString();
  return JSON.stringify(payload);
}

function signature(body: string, key = SIGNING_KEY): string {
  return createHmac('sha256', key).update(body).digest('hex');
}

function signed(body: string, key = SIGNING_KEY): Request {
  return new Request(URL_OF_HOOK, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)),
      'logto-signature-sha-256': signature(body, key),
    },
    body,
  });
}

/**
 * A request whose body is a stream that records whether it was read. Its high-water mark is 0, so that
 * the stream asks for no chunk before a reader does.
 */
function streamed(body: string, headers: Record<string, string>) {
  let pulled = false;
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled = true;
        controller.enqueue(bytes);
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request(URL_OF_HOOK, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: stream,
    duplex: 'half',
  } as RequestInit);
  return { request, wasRead: () => pulled };
}

/** Every line written to the standard streams or the console while it runs. */
function captureOutput(): string[] {
  const lines: string[] = [];
  const record = (...parts: unknown[]): void => {
    lines.push(
      parts
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part instanceof Uint8Array) return Buffer.from(part).toString('utf8');
          try {
            return JSON.stringify(part);
          } catch {
            return String(part);
          }
        })
        .join(' '),
    );
  };
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    record(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    record(chunk);
    return true;
  });
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation(record);
  }
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the checks before an event acts (acceptance 36)', () => {
  test('36: a bad signature answers 401 and changes nothing', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });

    const response = await receive(signed(body, 'another-signing-key-example'));

    expect(response.status).toBe(401);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('36: a missing signature answers 401 and changes nothing', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });

    const response = await receive(
      new Request(URL_OF_HOOK, {
        method: 'POST',
        headers: { 'content-length': String(Buffer.byteLength(body)) },
        body,
      }),
    );

    expect(response.status).toBe(401);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('36: no Content-Length answers 411 before the body is read', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });
    const { request, wasRead } = streamed(body, { 'logto-signature-sha-256': signature(body) });

    const response = await receive(request);

    expect(response.status).toBe(411);
    expect(wasRead()).toBe(false);
    expect(request.bodyUsed).toBe(false);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('36: a Content-Length above 64 KiB answers 413 before the body is read', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });
    const { request, wasRead } = streamed(body, {
      'content-length': String(65_537),
      'logto-signature-sha-256': signature(body),
    });

    const response = await receive(request);

    expect(response.status).toBe(413);
    expect(wasRead()).toBe(false);
    expect(request.bodyUsed).toBe(false);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('36: a Content-Length out of form answers 411 before the body is read', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });
    const before = helper.calls;

    // Each is no length in form: a sign, an exponent, a letter, a space inside, a hexadecimal, sixteen
    // digits, or nothing.
    for (const declared of ['-1', '+5', '1e3', 'abc', '12 34', '0x10', '1234567890123456', '']) {
      const { request, wasRead } = streamed(body, {
        'content-length': declared,
        'logto-signature-sha-256': signature(body),
      });

      const response = await receive(request);

      expect(response.status, `Content-Length "${declared}"`).toBe(411);
      expect(wasRead()).toBe(false);
    }
    expect(helper.calls).toBe(before);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test("13: the 413 above 64 KiB is the receiver's own: the helper is not called", async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null });
    const before = helper.calls;

    // The helper answers such a request 413 by itself, so only the count of its calls tells the two apart.
    const response = await receive(
      new Request(URL_OF_HOOK, {
        method: 'POST',
        headers: {
          'content-length': String(65_537),
          'logto-signature-sha-256': signature(body),
        },
        body,
      }),
    );

    expect(response.status).toBe(413);
    expect(helper.calls).toBe(before);

    // A request in bounds reaches it, so the count above is read from a working wrapper.
    await receive(signed(body));
    expect(helper.calls).toBe(before + 1);
  });

  test('36: a signed event of 64 KiB exactly is read', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const base = eventBody({
      event: 'User.Data.Updated',
      userId: ACCOUNT,
      data: { id: ACCOUNT, name: '' },
    });
    // The name is padded so that the whole body is 65,536 bytes.
    const padded = base.replace(
      '"name":""',
      `"name":"${'x'.repeat(65_536 - Buffer.byteLength(base))}"`,
    );
    expect(Buffer.byteLength(padded)).toBe(65_536);

    const response = await receive(signed(padded));

    expect(response.status).toBe(200);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('36: an event older than 15 minutes answers 400 and changes nothing', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({
      event: 'User.Deleted',
      userId: ACCOUNT,
      data: null,
      createdAt: new Date(Date.now() - 16 * 60_000).toISOString(),
    });

    const response = await receive(signed(body));

    expect(response.status).toBe(400);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('36: an event of 14 minutes ago is taken', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({
      event: 'User.Deleted',
      userId: ACCOUNT,
      data: null,
      createdAt: new Date(Date.now() - 14 * 60_000).toISOString(),
    });

    const response = await receive(signed(body));

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([ACCOUNT]);
  });

  test('36: a delivery id handled before is acknowledged without its callbacks', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({
      event: 'User.Deleted',
      userId: ACCOUNT,
      data: null,
      deliveryId: 'delivery-repeated-example',
    });

    const first = await receive(signed(body));
    const second = await receive(signed(body));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(record.revoked).toEqual([ACCOUNT]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('36: an event without a creation time is taken only with a valid signature', async () => {
    const record = recorder();
    const receive = receiverOf(record);
    const body = eventBody({
      event: 'User.Data.Updated',
      userId: ACCOUNT,
      createdAt: undefined,
    });
    expect(body).not.toContain('createdAt');

    const refused = await receive(signed(body, 'another-signing-key-example'));
    expect(refused.status).toBe(401);
    expect(record.forgotten).toEqual([]);

    const taken = await receive(signed(body));
    expect(taken.status).toBe(200);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });
});

describe('what each event does (acceptance 37)', () => {
  test('37: User.Deleted drops every session of the account and forgets its answer', async () => {
    const record = recorder();
    const receive = receiverOf(record);

    const response = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null })),
    );

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([ACCOUNT]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('37: a suspension drops the sessions and forgets the answer', async () => {
    const record = recorder();
    const receive = receiverOf(record);

    const response = await receive(
      signed(
        eventBody({
          event: 'User.SuspensionStatus.Updated',
          userId: ACCOUNT,
          data: { id: ACCOUNT, isSuspended: true },
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([ACCOUNT]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('37: a lifted suspension forgets the answer and drops no session', async () => {
    const record = recorder();
    const receive = receiverOf(record);

    const response = await receive(
      signed(
        eventBody({
          event: 'User.SuspensionStatus.Updated',
          userId: ACCOUNT,
          data: { id: ACCOUNT, isSuspended: false },
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('37: User.Data.Updated forgets the answer and drops no session', async () => {
    const record = recorder();
    const receive = receiverOf(record);

    const response = await receive(
      signed(
        eventBody({
          event: 'User.Data.Updated',
          userId: ACCOUNT,
          data: { id: ACCOUNT, username: 'ana_example' },
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('37: an event of another account changes nothing of this one', async () => {
    const record = recorder();
    const receive = receiverOf(record);

    await receive(signed(eventBody({ event: 'User.Deleted', userId: OTHER, data: null })));
    await receive(
      signed(
        eventBody({
          event: 'User.SuspensionStatus.Updated',
          userId: OTHER,
          data: { id: OTHER, isSuspended: true },
        }),
      ),
    );
    await receive(
      signed(eventBody({ event: 'User.Data.Updated', userId: OTHER, data: { id: OTHER } })),
    );

    expect(record.revoked).not.toContain(ACCOUNT);
    expect(record.forgotten).not.toContain(ACCOUNT);
    expect(record.revoked).toEqual([OTHER, OTHER]);
    expect(record.forgotten).toEqual([OTHER, OTHER, OTHER]);
  });

  test('37: nothing the receiver logs holds the account id or its user name', async () => {
    const lines = captureOutput();
    const record = recorder();
    const receive = receiverOf(record);

    await receive(signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null })));
    await receive(signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null }), 'bad'));

    for (const text of [...lines, ...record.logged.map((parts) => JSON.stringify(parts))]) {
      expect(text).not.toContain(ACCOUNT);
      expect(text).not.toContain('ana_example');
    }
  });

  test("13: a user name in a User.Data.Updated event's body is never logged", async () => {
    const lines = captureOutput();
    const record = recorder();
    const NAME = 'ana_example_name';
    const updated = (init: Partial<EventInit> = {}): string =>
      eventBody({
        event: 'User.Data.Updated',
        userId: ACCOUNT,
        data: { id: ACCOUNT, username: NAME, name: 'Ana Example' },
        ...init,
      });
    // The second-factor answers fail once with the user name in their message, so that the helper's
    // failure line (which hands its logger the error's message) is among the lines read.
    let fail = true;
    record.factors.forget.mockImplementation(() => {
      if (fail) {
        fail = false;
        throw new Error(`forget failed for ${NAME}`);
      }
    });

    for (const allowedSubs of [undefined, new Set([ACCOUNT])]) {
      const receive = receiverOf(record, allowedSubs);
      const failed = await receive(signed(updated()));
      expect(failed.status).toBe(500);
      await receive(signed(updated({ deliveryId: `delivery-twice-${String(allowedSubs?.size)}` })));
      await receive(signed(updated({ deliveryId: `delivery-twice-${String(allowedSubs?.size)}` })));
      await receive(signed(updated(), 'another-signing-key-example'));
      await receive(
        signed(updated({ createdAt: new Date(Date.now() - 16 * 60_000).toISOString() })),
      );
      fail = true;
    }

    expect(record.logged.length).toBeGreaterThan(0);
    for (const text of [...lines, ...record.logged.map((parts) => JSON.stringify(parts))]) {
      expect(text).not.toContain(NAME);
      expect(text).not.toContain('Ana Example');
      expect(text).not.toContain(ACCOUNT);
    }
  });
});

describe('the accounts a deployment admits (decision 32, at the receiver)', () => {
  const ADMITTED: ReadonlySet<string> = new Set([ACCOUNT]);

  test('32: an event for an account not listed changes nothing and is not logged', async () => {
    const lines = captureOutput();
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);

    const responses = [
      await receive(signed(eventBody({ event: 'User.Deleted', userId: OTHER, data: null }))),
      await receive(
        signed(
          eventBody({
            event: 'User.SuspensionStatus.Updated',
            userId: OTHER,
            data: { id: OTHER, isSuspended: true },
          }),
        ),
      ),
      await receive(
        signed(
          eventBody({
            event: 'User.Data.Updated',
            userId: OTHER,
            data: { id: OTHER, username: 'other_example', primaryEmail: 'other@example.org' },
          }),
        ),
      ),
    ];

    for (const response of responses) {
      expect(response.status).toBeGreaterThanOrEqual(200);
      expect(response.status).toBeLessThan(300);
      const text = await response.text();
      expect(text).not.toContain(OTHER);
    }
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
    expect(record.logged).toEqual([]);
    for (const line of lines) {
      expect(line).not.toContain(OTHER);
      expect(line).not.toContain('other_example');
      expect(line).not.toContain('other@example.org');
    }
  });

  test('32: an event for a listed account acts as without a list', async () => {
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);

    const response = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null })),
    );

    expect(response.status).toBe(200);
    expect(record.revoked).toEqual([ACCOUNT]);
    expect(record.forgotten).toEqual([ACCOUNT]);
  });

  test('32: with a list, a bad signature about a listed account is still refused with 401', async () => {
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);

    const response = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null }), 'bad-key'),
    );

    expect(response.status).toBe(401);
    expect(record.revoked).toEqual([]);
  });

  test('32: with a list, a body past 64 KiB under a smaller Content-Length answers 413 and is not handed on', async () => {
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);
    const before = helper.calls;

    for (const userId of [OTHER, ACCOUNT]) {
      const base = eventBody({
        event: 'User.Data.Updated',
        userId,
        data: { id: userId, name: '' },
      });
      // The name is padded so that the body holds 70,000 bytes; the request declares 100.
      const padded = base.replace(
        '"name":""',
        `"name":"${'x'.repeat(70_000 - Buffer.byteLength(base))}"`,
      );
      expect(Buffer.byteLength(padded)).toBe(70_000);
      const { request } = streamed(padded, {
        'content-length': '100',
        'logto-signature-sha-256': signature(padded),
      });

      const response = await receive(request);

      expect(response.status, userId).toBe(413);
    }
    expect(helper.calls).toBe(before);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
  });

  test('9: a stale signed event about an account not listed changes nothing and logs nothing', async () => {
    const lines = captureOutput();
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);
    const before = helper.calls;

    const response = await receive(
      signed(
        eventBody({
          event: 'User.Data.Updated',
          userId: OTHER,
          data: { id: OTHER, username: 'other_example' },
          createdAt: new Date(Date.now() - 16 * 60_000).toISOString(),
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(helper.calls).toBe(before);
    expect(record.revoked).toEqual([]);
    expect(record.forgotten).toEqual([]);
    expect(record.logged).toEqual([]);
    for (const line of lines) {
      expect(line).not.toContain(OTHER);
      expect(line).not.toContain('other_example');
    }
  });

  test('9: an event about an account not listed is answered alike, stale, badly signed or good', async () => {
    const lines = captureOutput();
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);
    const before = helper.calls;
    const deleted = (createdAt?: string): string =>
      eventBody({
        event: 'User.Deleted',
        userId: OTHER,
        data: null,
        ...(createdAt === undefined ? {} : { createdAt }),
      });

    const answers = [
      await receive(signed(deleted())),
      await receive(signed(deleted(), 'another-signing-key-example')),
      await receive(signed(deleted(new Date(Date.now() - 16 * 60_000).toISOString()))),
      await receive(
        new Request(URL_OF_HOOK, {
          method: 'POST',
          headers: { 'content-length': String(Buffer.byteLength(deleted())) },
          body: deleted(),
        }),
      ),
    ];
    // A listed account's good event, the answer the others are compared with.
    const listed = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: null })),
    );

    const shape = async (response: Response) => ({
      status: response.status,
      type: response.headers.get('content-type'),
      cache: response.headers.get('cache-control'),
      body: await response.text(),
    });
    const expected = await shape(listed);
    for (const response of answers) expect(await shape(response)).toEqual(expected);
    expect(helper.calls).toBe(before + 1);
    expect(record.revoked).toEqual([ACCOUNT]);
    expect(record.forgotten).toEqual([ACCOUNT]);
    expect(record.logged).toEqual([]);
    for (const line of lines) expect(line).not.toContain(OTHER);
  });

  test('9: the account is the one the helper would act on: the data first, else the route', async () => {
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);

    // The route names a listed account, the data one that is not: the helper would act on the data's.
    const dataFirst = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: ACCOUNT, data: { id: OTHER } }), 'bad-key'),
    );
    // No account in the data: the route's is read.
    const fromRoute = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: OTHER, data: null }), 'bad-key'),
    );
    // The data names the listed account: the event goes on to the helper, which refuses its signature.
    const listedData = await receive(
      signed(eventBody({ event: 'User.Deleted', userId: OTHER, data: { id: ACCOUNT } }), 'bad-key'),
    );

    expect(dataFirst.status).toBe(200);
    expect(fromRoute.status).toBe(200);
    expect(listedData.status).toBe(401);
    expect(record.revoked).toEqual([]);
  });

  test('9: a body that names no account, or is no JSON, goes on to the helper as without a list', async () => {
    const record = recorder();
    const receive = receiverOf(record, ADMITTED);
    const before = helper.calls;
    const plain = (body: string): Request =>
      new Request(URL_OF_HOOK, {
        method: 'POST',
        headers: {
          'content-length': String(Buffer.byteLength(body)),
          'logto-signature-sha-256': signature(body, 'another-signing-key-example'),
        },
        body,
      });

    const notJson = await receive(plain('{"event":"User.Deleted",'));
    const noAccount = await receive(plain(JSON.stringify({ event: 'User.Deleted', data: null })));
    const notObject = await receive(plain(JSON.stringify([OTHER])));

    expect(notJson.status).toBe(401);
    expect(noAccount.status).toBe(401);
    expect(notObject.status).toBe(401);
    expect(helper.calls).toBe(before + 3);
    expect(record.revoked).toEqual([]);
  });
});
