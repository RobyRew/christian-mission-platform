/**
 * The mailer (docs/slices/P0-08.md, decisions 2, 8, 16, 18 and 19): one interface, and its SMTP driver on
 * Nodemailer. The HTTP driver of a provider comes with P0-08b. The mailer sends one message as it is given;
 * which messages go, when and how often is the lane's.
 */
import { createTransport, type SMTPPoolOptions } from 'nodemailer';
import type MimeNode from 'nodemailer/lib/mime-node';
import { EmailError } from './errors.ts';

/** One message as the lane hands it over: rendered, to one recipient. */
export interface OutgoingMessage {
  /** The outbox row's id; the Message-ID is made from it, so a message sent again keeps it. */
  id: string;
  from: { name: string; address: string };
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  /** An `https` address: the message gets `List-Unsubscribe` and the one-click header. */
  listUnsubscribe?: string;
}

/**
 * What became of one send. `error` is the short form of decision 19 (`smtp 550 5.1.1`, `connection`,
 * `timeout`, `tls`, `other`, `address`) and never holds an address or anything else the server wrote.
 * `failed` is a send that no retry would change and that says nothing of the recipient's mailbox: the
 * mail library would have written an address otherwise than it is stored (`address`), so nothing was
 * sent.
 */
export type SendResult =
  | { outcome: 'sent'; providerId: string }
  | { outcome: 'bounce'; error: string }
  | { outcome: 'transient'; error: string }
  | { outcome: 'failed'; error: string };

export interface Mailer {
  send(message: OutgoingMessage): Promise<SendResult>;
  /** Closes the connection; a message being sent finishes first. */
  close(): Promise<void>;
}

export interface SmtpOptions {
  host: string;
  port: number;
  /** True: TLS from the first byte (port 465). False: STARTTLS, required to any host but the loopback. */
  secure: boolean;
  user?: string;
  password?: string;
}

/** The hosts to which no encryption is asked: the catcher of the tests and of `npm run mail:catch`. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);

/** Connection, greeting and socket timeouts: a send never waits longer than this on one step. */
const TIMEOUT_MS = 15_000;

function present(value: string | undefined): value is string {
  return value !== undefined && value !== '';
}

/**
 * The options given to Nodemailer. One pooled connection, so that the lane's sends reuse it. A connection
 * that closes while a message is sent fails that send at once (`maxRequeues: 0`): retries are the outbox
 * row's (decision 8), and a requeue inside Nodemailer would hide a dropped connection from the lane.
 * To any host but the loopback, `secure: false` requires STARTTLS, so the account's password never crosses
 * the network in clear; the server's certificate is checked in every case (decision 16). Nodemailer's own
 * logger stays off, since its lines carry addresses.
 */
export function transportOptions(options: SmtpOptions): SMTPPoolOptions & { pool: true } {
  const hasUser = present(options.user);
  const hasPassword = present(options.password);
  if (hasUser !== hasPassword) throw new EmailError('config', 'smtp');
  const loopback = LOOPBACK_HOSTS.has(options.host.toLowerCase());
  return {
    pool: true,
    maxConnections: 1,
    maxRequeues: 0,
    maxRecipients: 1,
    host: options.host,
    port: options.port,
    secure: options.secure,
    requireTLS: !options.secure && !loopback,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    tls: { rejectUnauthorized: true },
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
    ...(hasUser && hasPassword ? { auth: { user: options.user, pass: options.password } } : {}),
  };
}

/** The domain of an address, lower-cased: the right side of its last `@`. */
function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase();
}

/** The addresses a message must carry exactly as the outbox stores them. */
interface Stored {
  from: string;
  to: string;
  replyTo: string | undefined;
}

/**
 * The header fields of a built header block, each unfolded (a line break before white space taken out,
 * RFC 5322 §2.2.3) and with the white space after its colon dropped. The key is as the library wrote it.
 */
function headerFields(block: string): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  for (const line of block.split(/\r\n(?![ \t])/)) {
    const unfolded = line.replace(/\r\n(?=[ \t])/g, '');
    const colon = unfolded.indexOf(':');
    if (colon <= 0) continue;
    const key = unfolded.slice(0, colon);
    const values = fields.get(key) ?? [];
    values.push(unfolded.slice(colon + 1).replace(/^[ \t]+/, ''));
    fields.set(key, values);
  }
  return fields;
}

function sameList(found: readonly string[] | undefined, wanted: readonly string[]): boolean {
  const list = found ?? [];
  return list.length === wanted.length && list.every((value, index) => value === wanted[index]);
}

/**
 * Whether the message the library built carries every address as it is stored: the envelope's sender
 * and its one recipient, the `To` field and the `Reply-To` field, character for character. The library
 * rewrites some texts the outbox's form takes (it quotes a local part with two dots in a row, and reads a
 * domain such as `0x7f.1` as the address 127.0.0.1); such a message is not sent.
 */
function carriesStored(message: MimeNode, stored: Stored): boolean {
  const envelope = message.getEnvelope();
  if (envelope.from !== stored.from || !sameList(envelope.to, [stored.to])) return false;
  const fields = headerFields(message.buildHeaders());
  if (!sameList(fields.get('To'), [stored.to])) return false;
  const replyTo = stored.replyTo === undefined ? [] : [stored.replyTo];
  return sameList(fields.get('Reply-To'), replyTo);
}

/** The error the check of the addresses gives the library, which ends that send before it is handed on. */
class AddressRewritten extends Error {
  constructor() {
    super('An address would not go out as it is stored');
    this.name = 'AddressRewritten';
  }
}

/**
 * The SMTP driver. The Message-ID is `<{id}@{domain of from.address}>` and is the `providerId`, so that a
 * bounce reported later by the provider finds its row. Every message carries `Auto-Submitted:
 * auto-generated`, so that auto-replies are not sent back; one with `listUnsubscribe` carries
 * `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (decision 18).
 *
 * Ruling 1 of the review: the recipient and the reply-to address are handed to Nodemailer as address
 * objects, never as a text it would read for names, comments and groups, and the envelope is named here
 * with the same objects rather than read from the headers. Nodemailer still normalises an address object
 * (`_normalizeAddress` of its mime-node), so a plugin on its `stream` step compares the built message with
 * the stored addresses before anything reaches the connection; a message whose addresses would change is
 * not sent and its result is `failed` with `address`.
 */
export function createSmtpMailer(options: SmtpOptions): Mailer {
  const transport = createTransport(transportOptions(options));
  // The sends not yet answered, so that `close()` lets each reach its result before the connection closes.
  const inFlight = new Set<Promise<SendResult>>();
  // The stored addresses of each send under way, by its Message-ID, for the check below.
  const storedBy = new Map<string, Stored>();

  transport.use('stream', (mail, done) => {
    const stored = storedBy.get(mail.message.messageId());
    // A message this driver did not hand over has nothing to compare with; none such is sent.
    done(
      stored !== undefined && carriesStored(mail.message, stored) ? null : new AddressRewritten(),
    );
  });

  async function deliver(message: OutgoingMessage): Promise<SendResult> {
    const messageId = `<${message.id}@${domainOf(message.from.address)}>`;
    const headers: Record<string, string> = { 'Auto-Submitted': 'auto-generated' };
    if (message.listUnsubscribe !== undefined) {
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    const to = { name: '', address: message.to };
    const replyTo =
      message.replyTo === undefined ? undefined : { name: '', address: message.replyTo };
    storedBy.set(messageId, {
      from: message.from.address,
      to: message.to,
      replyTo: message.replyTo,
    });
    try {
      await transport.sendMail({
        from: { name: message.from.name, address: message.from.address },
        to,
        ...(replyTo === undefined ? {} : { replyTo }),
        envelope: { from: { name: '', address: message.from.address }, to: [to] },
        subject: message.subject,
        text: message.text,
        html: message.html,
        messageId,
        headers,
        ...(message.listUnsubscribe === undefined
          ? {}
          : { list: { unsubscribe: message.listUnsubscribe } }),
        xMailer: false,
      });
      return { outcome: 'sent', providerId: messageId };
    } catch (error) {
      if (error instanceof AddressRewritten) return { outcome: 'failed', error: 'address' };
      return classifySmtpError(error);
    } finally {
      storedBy.delete(messageId);
    }
  }

  return {
    send(message: OutgoingMessage): Promise<SendResult> {
      const sending = deliver(message);
      inFlight.add(sending);
      void sending.finally(() => inFlight.delete(sending));
      return sending;
    },
    async close(): Promise<void> {
      // The pool fails a message still waiting for its connection when it closes, so the sends already
      // handed over are awaited first; the connection then closes idle.
      await Promise.allSettled([...inFlight]);
      transport.close();
    },
  };
}

/** Error codes, of Nodemailer and of Node's sockets, that mean the connection could not be had or kept. */
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNECTION',
  'ESOCKET',
  'EDNS',
  'EPROXY',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
]);

const TLS_CODES: ReadonlySet<string> = new Set(['ETLS', 'EREQUIRETLS']);

/** A Node or OpenSSL code that a failed certificate check or TLS handshake leaves on an error. */
function isTlsCode(code: string): boolean {
  return (
    TLS_CODES.has(code) ||
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_') ||
    code.includes('CERT') ||
    code.includes('SELF_SIGNED') ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
  );
}

function stringField(source: object, key: string): string | undefined {
  const value: unknown = Reflect.get(source, key);
  return typeof value === 'string' ? value : undefined;
}

/** The reply code of an SMTP answer: the error's `responseCode`, or the three digits its answer starts with. */
function replyCode(source: object, response: string | undefined): number | undefined {
  const field: unknown = Reflect.get(source, 'responseCode');
  if (typeof field === 'number' && Number.isInteger(field) && field >= 200 && field <= 599) {
    return field;
  }
  const match = response === undefined ? null : /^([2-5]\d\d)(?:[ -]|$)/.exec(response);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** The enhanced status code an answer starts with after its reply code (`550 5.1.1 …`), if it has one. */
function enhancedStatus(response: string | undefined): string | undefined {
  if (response === undefined) return undefined;
  return /^[2-5]\d\d[ -]([245]\.\d{1,3}\.\d{1,3})(?=\s|$)/.exec(response)?.[1];
}

/**
 * Decision 8. A 5xx answer to `RCPT TO` is a refusal of the recipient: `bounce`, with no retry. Everything
 * else is `transient`: a refused connection, a timeout, a failed TLS step, any 4xx answer, and any 5xx
 * answer to another command (a 535 to `AUTH`, a 554 after `DATA`). 503 is left out of the refusals: it
 * answers a command out of sequence, not the address, and Nodemailer counts it as not permanent too.
 * The `error` is built from codes alone, never from the server's text, which often repeats the address.
 */
export function classifySmtpError(error: unknown): SendResult {
  if (typeof error !== 'object' || error === null) return { outcome: 'transient', error: 'other' };
  const response = stringField(error, 'response');
  const code = replyCode(error, response);
  if (code !== undefined) {
    const status = enhancedStatus(response);
    const short = status === undefined ? `smtp ${code}` : `smtp ${code} ${status}`;
    const command = stringField(error, 'command')?.toUpperCase();
    if (command === 'RCPT TO' && code >= 500 && code !== 503) {
      return { outcome: 'bounce', error: short };
    }
    return { outcome: 'transient', error: short };
  }
  const codes = [stringField(error, 'code'), stringField(error, 'originalCode')].filter(
    (value) => value !== undefined,
  );
  if (codes.includes('ETIMEDOUT') || codes.includes('ESOCKETTIMEDOUT')) {
    return { outcome: 'transient', error: 'timeout' };
  }
  if (codes.some(isTlsCode)) return { outcome: 'transient', error: 'tls' };
  if (codes.some((value) => CONNECTION_CODES.has(value))) {
    return { outcome: 'transient', error: 'connection' };
  }
  return { outcome: 'transient', error: 'other' };
}
