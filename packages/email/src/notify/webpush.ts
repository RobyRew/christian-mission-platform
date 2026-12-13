/**
 * Web push as the browsers' push services take it (docs/slices/P2-12.md), written with what Node gives:
 *
 * - the message is encrypted for the device (RFC 8291, content coding `aes128gcm` of RFC 8188): an ephemeral
 *   P-256 key, ECDH with the device's key, HKDF-SHA-256 keyed by the device's secret, AES-128-GCM, one record;
 * - the request carries the server's VAPID token (RFC 8292): a JWT signed with ES256 for the origin of the
 *   push service, and the server's public key;
 * - it is posted to the device's endpoint (RFC 8030) with a time to live and its urgency.
 *
 * Only an endpoint on a host of the browsers' push services is posted to (choice 7): the address comes from a
 * browser, and the worker would otherwise post wherever a person pointed it.
 */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/** The server's VAPID key pair and the contact it names (RFC 8292 §2.1). */
export interface PushKeys {
  /** The uncompressed P-256 point: 65 bytes, the first 0x04. */
  publicKey: Uint8Array;
  /** The private scalar: 32 bytes. */
  privateKey: Uint8Array;
  /** A `mailto:` or `https:` address of whoever runs the server. */
  subject: string;
}

/** A device as the browser gave it: its endpoint, its public key and its secret, both base64url. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** The push services this build posts to, by the host of their endpoints. */
export type PushService = 'google' | 'mozilla' | 'apple' | 'microsoft';

const SERVICES: readonly (readonly [RegExp, PushService])[] = [
  [/^fcm\.googleapis\.com$/, 'google'],
  [/^updates\.push\.services\.mozilla\.com$/, 'mozilla'],
  [/^(?:[a-z0-9-]+\.)*push\.apple\.com$/, 'apple'],
  [/^[a-z0-9-]+\.notify\.windows\.com$/, 'microsoft'],
];

/** The record size written in the header; one record holds the whole message. */
const RECORD_SIZE = 4096;
/** The most bytes of a message: the record less its delimiter and the tag of AES-GCM. */
export const MOST_PAYLOAD_BYTES = RECORD_SIZE - 1 - 16;
/** How long a push service keeps a message for a device that is not reachable, in seconds. */
const TIME_TO_LIVE = 24 * 60 * 60;
/** How long a VAPID token is good for, in seconds (RFC 8292 §2: at most a day). */
const TOKEN_SECONDS = 12 * 60 * 60;
/** How long the worker waits for a push service. */
const TIMEOUT_MS = 10_000;

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

/** The push service of an endpoint, or nothing for an address this build does not post to. */
export function pushServiceOf(endpoint: string): PushService | undefined {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return undefined;
  }
  return SERVICES.find(([host]) => host.test(url.hostname))?.[1];
}

/** The VAPID token for `audience` (the push service's origin), good until `expires` (Unix seconds). */
export function vapidToken(keys: PushKeys, audience: string, expires: number): string {
  const header = base64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64url(
    Buffer.from(JSON.stringify({ aud: audience, exp: expires, sub: keys.subject })),
  );
  const unsigned = `${header}.${claims}`;
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: base64url(keys.privateKey),
      x: base64url(keys.publicKey.subarray(1, 33)),
      y: base64url(keys.publicKey.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${base64url(signature)}`;
}

/** The bytes of a base64url value, when they are `length` long; nothing otherwise. */
function bytesOf(value: string, length: number): Buffer | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === length ? bytes : undefined;
}

/**
 * The body of a push for the device (RFC 8291 §3.4, RFC 8188 §2): the header (salt, record size, the
 * ephemeral public key) and the one record. `salt` and `ephemeral` are fresh unless given. A `TypeError`
 * for a device's key or secret out of form, or a message longer than one record.
 */
export function encryptPayload(
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  message: Uint8Array,
  options: { salt?: Uint8Array; ephemeral?: ReturnType<typeof createECDH> } = {},
): Buffer {
  const devicePublic = bytesOf(target.p256dh, 65);
  const secret = bytesOf(target.auth, 16);
  if (devicePublic?.[0] !== 4 || secret === undefined) {
    throw new TypeError('The device key or secret is not of the form of RFC 8291');
  }
  if (message.length > MOST_PAYLOAD_BYTES)
    throw new TypeError('The message is longer than a record');
  const salt = Buffer.from(options.salt ?? randomBytes(16));
  const ephemeral = options.ephemeral ?? createECDH('prime256v1');
  if (options.ephemeral === undefined) ephemeral.generateKeys();
  const serverPublic = ephemeral.getPublicKey();
  const shared = ephemeral.computeSecret(devicePublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\u0000'), devicePublic, serverPublic]);
  const material = Buffer.from(hkdfSync('sha256', shared, secret, keyInfo, 32));
  const contentKey = Buffer.from(
    hkdfSync('sha256', material, salt, Buffer.from('Content-Encoding: aes128gcm\u0000'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', material, salt, Buffer.from('Content-Encoding: nonce\u0000'), 12),
  );

  const cipher = createCipheriv('aes-128-gcm', contentKey, nonce);
  // The last record ends with the delimiter 0x02 and no padding.
  const record = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(serverPublic.length, 20);
  return Buffer.concat([header, serverPublic, record]);
}

/**
 * What became of a push: `sent` (the service took it), `gone` (404 or 410: the device is no more),
 * `failed` (another answer, or no answer), `refused` (an endpoint or keys this build does not post with).
 */
export type PushResult = 'sent' | 'gone' | 'failed' | 'refused';

export interface SendOptions {
  /** The moment the token is made from. */
  now: Date;
  /** The `fetch` to post with; the global one by default. */
  fetch?: typeof fetch;
}

/** Posts one message to one device. Never throws: what happened is the result. */
export async function sendPush(
  target: PushTarget,
  message: Uint8Array,
  keys: PushKeys,
  options: SendOptions,
): Promise<PushResult> {
  if (pushServiceOf(target.endpoint) === undefined) return 'refused';
  let body: Buffer;
  try {
    body = encryptPayload(target, message);
  } catch {
    return 'refused';
  }
  const audience = new URL(target.endpoint).origin;
  const token = vapidToken(
    keys,
    audience,
    Math.floor(options.now.getTime() / 1000) + TOKEN_SECONDS,
  );
  const post = options.fetch ?? fetch;
  try {
    const response = await post(target.endpoint, {
      method: 'POST',
      headers: {
        TTL: String(TIME_TO_LIVE),
        Urgency: 'normal',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: `vapid t=${token}, k=${base64url(keys.publicKey)}`,
      },
      body: Uint8Array.from(body),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404 || response.status === 410) return 'gone';
    return response.status >= 200 && response.status < 300 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
