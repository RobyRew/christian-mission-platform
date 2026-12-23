/**
 * The rules of web push that need no database (docs/hardening.md, P2-12): which endpoints are posted to, the
 * encryption of RFC 8291 §5, the VAPID token, what a push answer becomes, the words of a push payload and
 * the three keys of the settings. Every refusal is set beside a call that goes through.
 */
import { createECDH, createPublicKey, verify } from 'node:crypto';

import { SettingsError } from '@platform/core/settings';
import { translate } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { deviceOf } from '../src/notify/devices.ts';
import { pushMessage } from '../src/notify/delivery.ts';
import { NotifyError } from '../src/notify/errors.ts';
import { NOTIFY_KINDS } from '../src/notify/kinds.ts';
import { readPushSettings } from '../src/notify/settings.ts';
import {
  encryptPayload,
  MOST_PAYLOAD_BYTES,
  type PushKeys,
  pushServiceOf,
  sendPush,
  vapidToken,
} from '../src/notify/webpush.ts';

// The device and the server of the example in RFC 8291 §5.
const DEVICE = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const SERVER_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
const PLAIN = 'When I grow up, I want to be a watermelon';
const BODY =
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/example-device';
const NOW = new Date('2026-12-01T10:00:00Z');

function serverKeys(): PushKeys {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  return {
    publicKey: new Uint8Array(pair.getPublicKey()),
    privateKey: new Uint8Array(pair.getPrivateKey()),
    subject: 'mailto:push@example.org',
  };
}

function ecdhFor(privateKey: string): ReturnType<typeof createECDH> {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  return pair;
}

describe('the endpoint of a device', () => {
  test.each([
    ['https://fcm.googleapis.com/fcm/send/abc', 'google'],
    ['https://updates.push.services.mozilla.com/wpush/v2/abc', 'mozilla'],
    ['https://web.push.apple.com/abc', 'apple'],
    ['https://wns2-par02p.notify.windows.com/w/?token=abc', 'microsoft'],
  ])('%s is a host of %s', (endpoint, service) => {
    expect(pushServiceOf(endpoint)).toBe(service);
  });

  test.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['a port', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
    ['a user name', 'https://user@fcm.googleapis.com/fcm/send/abc'],
    ['a user name and a password', 'https://user:secret@fcm.googleapis.com/fcm/send/abc'],
    ['a password alone', 'https://:secret@fcm.googleapis.com/fcm/send/abc'],
    ['another host', 'https://push.example.org/abc'],
    ['a host that only ends like one', 'https://fcm.googleapis.com.example.org/abc'],
    ['no address', 'not an address'],
  ])('%s is not a push service', (_label, endpoint) => {
    expect(pushServiceOf(endpoint)).toBeUndefined();
  });

  test('a form with such an endpoint is refused on save, one on a push host is kept', () => {
    const form = (endpoint: string): URLSearchParams =>
      new URLSearchParams({ endpoint, ...DEVICE });
    expect(deviceOf(form(ENDPOINT))).toEqual({ endpoint: ENDPOINT, ...DEVICE });
    for (const endpoint of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:444/x',
      'https://a:b@fcm.googleapis.com/x',
      'https://push.example.org/x',
    ]) {
      expect(() => deviceOf(form(endpoint))).toThrow(
        expect.objectContaining({ code: 'unknown_service' }),
      );
    }
  });

  test('on send, an endpoint of another host is not posted to, one of a push host is', async () => {
    const posted: string[] = [];
    const fetcher = ((url: string) => {
      posted.push(url);
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as unknown as typeof fetch;
    const target = (endpoint: string) => ({ endpoint, ...DEVICE });
    const message = new TextEncoder().encode('x');

    const refused = await sendPush(target('https://push.example.org/x'), message, serverKeys(), {
      now: NOW,
      fetch: fetcher,
    });
    const refusedPort = await sendPush(
      target('https://fcm.googleapis.com:8443/x'),
      message,
      serverKeys(),
      { now: NOW, fetch: fetcher },
    );
    expect([refused, refusedPort]).toEqual(['refused', 'refused']);
    expect(posted).toEqual([]);

    const sent = await sendPush(target(ENDPOINT), message, serverKeys(), {
      now: NOW,
      fetch: fetcher,
    });
    expect(sent).toBe('sent');
    expect(posted).toEqual([ENDPOINT]);
  });
});

describe('encryptPayload', () => {
  test('gives the body of the example of RFC 8291 §5 for its salt and ephemeral key', () => {
    const body = encryptPayload(DEVICE, Buffer.from(PLAIN), {
      salt: Buffer.from(SALT, 'base64url'),
      ephemeral: ecdhFor(SERVER_PRIVATE),
    });
    expect(body.toString('base64url')).toBe(BODY);
  });

  test('refuses a message longer than one record, takes the longest one', () => {
    expect(() => encryptPayload(DEVICE, new Uint8Array(MOST_PAYLOAD_BYTES + 1))).toThrow(TypeError);
    const longest = encryptPayload(DEVICE, new Uint8Array(MOST_PAYLOAD_BYTES));
    expect(longest.length).toBe(21 + 65 + MOST_PAYLOAD_BYTES + 1 + 16);
  });
});

describe('the VAPID token', () => {
  function parts(token: string): { header: unknown; claims: Record<string, unknown> } {
    const [header = '', claims = ''] = token.split('.');
    return {
      header: JSON.parse(Buffer.from(header, 'base64url').toString()),
      claims: JSON.parse(Buffer.from(claims, 'base64url').toString()) as Record<string, unknown>,
    };
  }

  function signedBy(token: string, publicKey: Uint8Array): boolean {
    const [header = '', claims = '', signature = ''] = token.split('.');
    const key = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: Buffer.from(publicKey.subarray(1, 33)).toString('base64url'),
        y: Buffer.from(publicKey.subarray(33, 65)).toString('base64url'),
      },
      format: 'jwk',
    });
    return verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
  }

  test('is ES256 over the origin, the expiry and the subject, signed by the key', () => {
    const keys = serverKeys();
    const expires = Math.floor(NOW.getTime() / 1000) + 3600;
    const token = vapidToken(keys, 'https://fcm.googleapis.com', expires);
    expect(parts(token).header).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(parts(token).claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: expires,
      sub: 'mailto:push@example.org',
    });
    expect(signedBy(token, keys.publicKey)).toBe(true);
    expect(signedBy(token, serverKeys().publicKey)).toBe(false);
  });

  test('is the one a push carries: the endpoint origin, at most a day ahead', async () => {
    const keys = serverKeys();
    let sent: { headers: Record<string, string> } | undefined;
    const fetcher = ((_url: string, init: { headers: Record<string, string> }) => {
      sent = init;
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as unknown as typeof fetch;
    await sendPush({ endpoint: ENDPOINT, ...DEVICE }, new Uint8Array(1), keys, {
      now: NOW,
      fetch: fetcher,
    });
    const header = sent?.headers['Authorization'] ?? '';
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    const token = match?.[1] ?? '';
    const { claims } = parts(token);
    expect(claims['aud']).toBe('https://fcm.googleapis.com');
    expect(claims['sub']).toBe('mailto:push@example.org');
    const ahead = Number(claims['exp']) - Math.floor(NOW.getTime() / 1000);
    expect(ahead).toBeGreaterThan(0);
    expect(ahead).toBeLessThanOrEqual(24 * 60 * 60);
    expect(signedBy(token, keys.publicKey)).toBe(true);
    expect(match?.[2]).toBe(Buffer.from(keys.publicKey).toString('base64url'));
  });
});

describe('what a push answer becomes', () => {
  async function answered(status: number): Promise<string> {
    const fetcher = (() =>
      Promise.resolve(new Response(null, { status }))) as unknown as typeof fetch;
    return sendPush({ endpoint: ENDPOINT, ...DEVICE }, new Uint8Array(1), serverKeys(), {
      now: NOW,
      fetch: fetcher,
    });
  }

  test.each([
    [404, 'gone'],
    [410, 'gone'],
    [200, 'sent'],
    [201, 'sent'],
    [204, 'sent'],
    [301, 'failed'],
    [304, 'failed'],
    [400, 'failed'],
    [403, 'failed'],
    [413, 'failed'],
    [429, 'failed'],
    [500, 'failed'],
    [503, 'failed'],
  ])('%i is %s', async (status, result) => {
    expect(await answered(status)).toBe(result);
  });

  test('no answer at all is failed', async () => {
    const fetcher = (() =>
      Promise.reject(new TypeError('network down'))) as unknown as typeof fetch;
    const result = await sendPush(
      { endpoint: ENDPOINT, ...DEVICE },
      new Uint8Array(1),
      serverKeys(),
      {
        now: NOW,
        fetch: fetcher,
      },
    );
    expect(result).toBe('failed');
  });
});

describe('the payload of a push', () => {
  test.each(NOTIFY_KINDS)(
    '%s: a sentence of its kind and the address of the notification',
    (kind) => {
      const id = '5eed0014-0000-4000-8000-0000000012aa';
      const message = JSON.parse(pushMessage({ notification: id, kind, locale: 'es' })) as Record<
        string,
        unknown
      >;
      expect(Object.keys(message).sort()).toEqual(['body', 'tag', 'title', 'url']);
      expect(message['url']).toBe(`/notifications/${id}`);
      expect(message['body']).toBe(translate('es', `notifications.push.${kind}`));
      expect(message['title']).toBe(translate('es', 'notifications.push.heading'));
    },
  );
});

describe('the settings of push', () => {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const other = createECDH('prime256v1');
  other.generateKeys();
  const PUBLIC = pair.getPublicKey().toString('base64url');
  const PRIVATE = pair.getPrivateKey().toString('base64url');
  const SUBJECT = 'mailto:push@example.org';
  const ALL = {
    PUSH_VAPID_PUBLIC_KEY: PUBLIC,
    PUSH_VAPID_PRIVATE_KEY: PRIVATE,
    PUSH_VAPID_SUBJECT: SUBJECT,
  };

  function failure(env: Record<string, string | undefined>): SettingsError {
    try {
      readPushSettings(env);
    } catch (error) {
      if (error instanceof SettingsError) return error;
      throw error;
    }
    throw new Error('readPushSettings did not throw');
  }

  test('none is push off, all three are the keys', () => {
    expect(readPushSettings({})).toBeUndefined();
    const keys = readPushSettings(ALL);
    expect(keys?.subject).toBe(SUBJECT);
    expect(Buffer.from(keys?.publicKey ?? []).toString('base64url')).toBe(PUBLIC);
  });

  test.each([
    ['the private key and the contact missing', { PUSH_VAPID_PUBLIC_KEY: PUBLIC }],
    ['the contact missing', { ...ALL, PUSH_VAPID_SUBJECT: undefined }],
    ['the public key missing', { ...ALL, PUSH_VAPID_PUBLIC_KEY: undefined }],
  ])('a partial set (%s) is a SettingsError', (_label, env) => {
    expect(() => readPushSettings(env)).toThrow(SettingsError);
  });

  test('a partial set names the variables that are missing', () => {
    expect(failure({ PUSH_VAPID_PUBLIC_KEY: PUBLIC }).settings).toEqual([
      'PUSH_VAPID_PRIVATE_KEY',
      'PUSH_VAPID_SUBJECT',
    ]);
    expect(failure({ ...ALL, PUSH_VAPID_SUBJECT: undefined }).settings).toEqual([
      'PUSH_VAPID_SUBJECT',
    ]);
  });

  test('a private key that is not the public key’s pair names the private key', () => {
    const mismatched = {
      ...ALL,
      PUSH_VAPID_PRIVATE_KEY: other.getPrivateKey().toString('base64url'),
    };
    expect(failure(mismatched).settings).toEqual(['PUSH_VAPID_PRIVATE_KEY']);
  });

  test('a contact that is neither mailto: nor https: names the contact', () => {
    expect(failure({ ...ALL, PUSH_VAPID_SUBJECT: 'push@example.org' }).settings).toEqual([
      'PUSH_VAPID_SUBJECT',
    ]);
  });
});

describe('a refused device keeps its code', () => {
  test('a form without keys is invalid, not an unknown service', () => {
    const error = (() => {
      try {
        deviceOf(new URLSearchParams({ endpoint: ENDPOINT }));
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(NotifyError);
    expect(error).toMatchObject({ code: 'invalid' });
  });
});
