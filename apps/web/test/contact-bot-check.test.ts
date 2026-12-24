/**
 * The server's check of the bot challenge (docs/slices/P1-09.md, decision 10, "The pieces":
 * `src/forms/bot-check.ts`, acceptance test 3), against a stub of `fetch`: it posts `secret`, `response` and
 * `idempotency_key` to `${origin}/turnstile/v0/siteverify`, never the visitor's address, and passes only on
 * `success: true`; with a secret that is not one of the vendor's test secrets it also asks that `action`
 * and `hostname` match. The vendor not answering in time, or a network error, is `unavailable`.
 */
import { describe, expect, test } from 'vitest';

import {
  isTestSecret,
  TURNSTILE_DEFAULT_ORIGIN,
  verifyChallenge,
} from '@platform/core/http/bot-check';

type Call = Parameters<typeof verifyChallenge>[1];
type Fetch = NonNullable<Call['fetch']>;

/** The vendor's published test secrets: one passes, one always fails, one says the token was spent. */
const TEST_SECRET = '1x0000000000000000000000000000000AA';
const FAILING_TEST_SECRET = '2x0000000000000000000000000000000AA';
const SPENT_TEST_SECRET = '3x0000000000000000000000000000000AA';

/** An invented secret in the shape of a deployment's own, not one of the test secrets. */
const OWN_SECRET = '0x4AAAAAAAExampleExampleExampleExampleAA';

const ORIGIN = 'https://bot-check.example.org';
const SUBMISSION = '5f0c2a8e-3b1d-4c6e-9a7f-1e2d3c4b5a69';
const TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

interface Sent {
  url: string;
  method: string;
  fields: Record<string, string>;
}

/** The fields of a body sent as a form, as URL search parameters, or as JSON. */
function fieldsOf(body: unknown): Record<string, string> {
  if (body instanceof URLSearchParams || body instanceof FormData) {
    const fields: Record<string, string> = {};
    for (const [key, value] of body.entries()) {
      fields[key] = typeof value === 'string' ? value : `file ${value.name}`;
    }
    return fields;
  }
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      if (typeof parsed === 'object' && parsed !== null) {
        return Object.fromEntries(
          Object.entries(parsed).map(([key, value]) => [
            key,
            typeof value === 'string' ? value : JSON.stringify(value),
          ]),
        );
      }
    } catch {
      // Not JSON: read as a form.
    }
    return Object.fromEntries(new URLSearchParams(body));
  }
  throw new Error('The body is of a kind this test does not read');
}

/** A stub of `fetch` that records each call and answers with `answer()`. */
function stub(answer: () => Promise<Response>): { fetch: Fetch; calls: Sent[] } {
  const calls: Sent[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : undefined;
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const method = init?.method ?? request?.method ?? 'GET';
    const body = init?.body ?? (request ? await request.text() : undefined);
    calls.push({ url, method, fields: fieldsOf(body) });
    return answer();
  };
  return { fetch: fake, calls };
}

function json(value: unknown): () => Promise<Response> {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }),
    );
}

const PASSED = { success: true, action: 'contact', hostname: 'example.org' };

function call(fetch: Fetch, change: Partial<Call> = {}): Call {
  return {
    secret: OWN_SECRET,
    origin: ORIGIN,
    action: 'contact',
    hostname: 'example.org',
    idempotencyKey: SUBMISSION,
    fetch,
    timeoutMs: 1000,
    ...change,
  };
}

describe('test 3: the default origin and the test secrets', () => {
  test('the vendor origin is written once as the default', () => {
    expect(TURNSTILE_DEFAULT_ORIGIN).toBe('https://challenges.cloudflare.com');
  });

  test('the vendor test secrets are test secrets, an own secret is not', () => {
    expect(isTestSecret(TEST_SECRET)).toBe(true);
    expect(isTestSecret(FAILING_TEST_SECRET)).toBe(true);
    expect(isTestSecret(SPENT_TEST_SECRET)).toBe(true);
    expect(isTestSecret(OWN_SECRET)).toBe(false);
    expect(isTestSecret('')).toBe(false);
  });
});

describe('test 3: verifyChallenge passes', () => {
  test('on success: true with the action and the host of the form', async () => {
    const { fetch, calls } = stub(json(PASSED));
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('pass');
    expect(calls).toHaveLength(1);
  });

  test('with a test secret, whatever action and host the answer names', async () => {
    const { fetch } = stub(json({ success: true, action: 'other', hostname: 'elsewhere.example' }));
    expect(await verifyChallenge(TOKEN, call(fetch, { secret: TEST_SECRET }))).toBe('pass');
  });

  test('on a token of 2,048 characters, which is sent', async () => {
    const { fetch, calls } = stub(json(PASSED));
    const token = 'a'.repeat(2048);
    expect(await verifyChallenge(token, call(fetch))).toBe('pass');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fields['response']).toBe(token);
  });
});

describe('test 3: what verifyChallenge sends', () => {
  test('posts to the siteverify address under the origin given', async () => {
    const { fetch, calls } = stub(json(PASSED));
    await verifyChallenge(TOKEN, call(fetch));
    expect(calls[0]?.url).toBe(`${ORIGIN}/turnstile/v0/siteverify`);
    expect(calls[0]?.method.toUpperCase()).toBe('POST');
  });

  test('sends the secret, the token and the submission id as idempotency_key, and nothing else', async () => {
    const { fetch, calls } = stub(json(PASSED));
    await verifyChallenge(TOKEN, call(fetch));
    const fields = calls[0]?.fields ?? {};
    expect(fields['secret']).toBe(OWN_SECRET);
    expect(fields['response']).toBe(TOKEN);
    expect(fields['idempotency_key']).toBe(SUBMISSION);
    expect(Object.keys(fields).sort()).toEqual(['idempotency_key', 'response', 'secret']);
  });

  test('sends no remoteip', async () => {
    const { fetch, calls } = stub(json(PASSED));
    await verifyChallenge(TOKEN, call(fetch));
    expect(calls).toHaveLength(1);
    expect(Object.hasOwn(calls[0]?.fields ?? {}, 'remoteip')).toBe(false);
  });
});

describe('test 3: verifyChallenge fails', () => {
  test('on success: false', async () => {
    // The action and the host match: only success decides.
    const { fetch } = stub(
      json({ ...PASSED, success: false, 'error-codes': ['invalid-input-response'] }),
    );
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('fail');
  });

  test('on success: false under a test secret', async () => {
    const { fetch } = stub(json({ success: false, 'error-codes': ['invalid-input-response'] }));
    expect(await verifyChallenge(TOKEN, call(fetch, { secret: FAILING_TEST_SECRET }))).toBe('fail');
  });

  test('on an answer without success, or with success not exactly true', async () => {
    for (const answer of [
      { action: 'contact', hostname: 'example.org' },
      { ...PASSED, success: 'true' },
      { ...PASSED, success: 1 },
    ]) {
      const { fetch } = stub(json(answer));
      expect(await verifyChallenge(TOKEN, call(fetch)), JSON.stringify(answer)).toBe('fail');
    }
  });

  test('on a wrong action when the secret is not a test secret', async () => {
    const { fetch } = stub(json({ ...PASSED, action: 'location' }));
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('fail');
  });

  test('on a wrong hostname when the secret is not a test secret', async () => {
    const { fetch } = stub(json({ ...PASSED, hostname: 'elsewhere.example' }));
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('fail');
  });

  test('on a missing action or hostname when the secret is not a test secret', async () => {
    const { fetch: noAction } = stub(json({ success: true, hostname: 'example.org' }));
    expect(await verifyChallenge(TOKEN, call(noAction))).toBe('fail');
    const { fetch: noHost } = stub(json({ success: true, action: 'contact' }));
    expect(await verifyChallenge(TOKEN, call(noHost))).toBe('fail');
  });

  test('on the location form answered with the action of the contact form', async () => {
    const { fetch } = stub(json(PASSED));
    expect(await verifyChallenge(TOKEN, call(fetch, { action: 'location' }))).toBe('fail');
  });

  test('on a token of 2,049 characters, with no call made', async () => {
    const { fetch, calls } = stub(json(PASSED));
    expect(await verifyChallenge('a'.repeat(2049), call(fetch))).toBe('fail');
    expect(calls).toHaveLength(0);
  });

  test('on an answer that is not JSON', async () => {
    const { fetch, calls } = stub(() =>
      Promise.resolve(
        new Response('<html>not json</html>', { headers: { 'Content-Type': 'text/html' } }),
      ),
    );
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('fail');
    expect(calls).toHaveLength(1);
  });
});

describe('test 3: verifyChallenge is unavailable', () => {
  test('after the timeout, when the vendor does not answer', async () => {
    const calls: unknown[] = [];
    const hanging = ((_input: string | URL | Request, init?: RequestInit) => {
      calls.push(init);
      return new Promise<Response>((_resolve, reject) => {
        // Answers only to an abort, as a real fetch does; a check that races a timer still ends.
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted', 'AbortError'));
        });
      });
    }) as Fetch;
    const started = Date.now();
    expect(await verifyChallenge(TOKEN, call(hanging, { timeoutMs: 50 }))).toBe('unavailable');
    expect(Date.now() - started).toBeLessThan(4000);
    expect(calls).toHaveLength(1);
  });

  test('on a network error', async () => {
    const { fetch } = stub(() => Promise.reject(new TypeError('fetch failed')));
    expect(await verifyChallenge(TOKEN, call(fetch))).toBe('unavailable');
  });
});
