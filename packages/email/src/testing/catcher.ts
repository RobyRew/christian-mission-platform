/**
 * The mail catcher (docs/slices/P0-08.md, decisions 1 and 20): an SMTP server inside the test process, on
 * `127.0.0.1` only, with no authentication and STARTTLS disabled. It keeps every message it accepts, read
 * with `postal-mime`, and can refuse a recipient, answer the next message with a code or drop the next
 * connection, which is what the tests of bounces and retries need. `npm run mail:catch` runs the same
 * catcher by hand (`scripts/catch.ts`).
 *
 * Only this module and `scripts/catch.ts` import `smtp-server` and `postal-mime`, both dev dependencies; no
 * module the worker's entry reaches imports this one.
 */
import type { Socket } from 'node:net';
import PostalMime, { type Address, type Header } from 'postal-mime';
import { SMTPServer, type SMTPServerError, type SMTPServerSession } from 'smtp-server';

export type { Address, Header } from 'postal-mime';

/** One accepted message. */
export interface CaughtMessage {
  /** The SMTP envelope: the address of `MAIL FROM` and those of `RCPT TO`. */
  envelope: { from: string; to: string[] };
  /** Every header, in order, as `postal-mime` reads them: `key` is the lower-cased name. */
  headers: Header[];
  from: Address | undefined;
  to: Address[];
  messageId: string | undefined;
  subject: string | undefined;
  /** The text part and the HTML part, decoded. */
  text: string | undefined;
  html: string | undefined;
  /** The message as it arrived, after `DATA`. */
  raw: Buffer;
}

export interface Catcher {
  port: number;
  /** The messages accepted so far, in order of arrival. */
  messages(): CaughtMessage[];
  /**
   * Resolves with every message accepted once there are at least `count` (5 seconds unless `timeoutMs` says
   * otherwise; `Infinity` waits as long as the catcher is open). Rejects at the timeout or at `close()`.
   */
  waitFor(count: number, timeoutMs?: number): Promise<CaughtMessage[]>;
  /** Answers `RCPT TO` for this address (compared lower-cased) with `code`, 550 unless given, from now on. */
  refuse(address: string, code?: number): void;
  /** Answers the next message, once its data has arrived, with `code` instead of accepting it. */
  failNext(code: number): void;
  /** Ends the connection of the next message at its `MAIL FROM`, with no answer. */
  dropNext(): void;
  close(): Promise<void>;
}

const HOST = '127.0.0.1';
const DEFAULT_WAIT_MS = 5_000;
/** Far above any message of the outbox (decision 18), and a bound on what a test holds in memory. */
const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;

interface Waiter {
  count: number;
  resolve: (messages: CaughtMessage[]) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | undefined;
}

function smtpError(code: number, text: string): SMTPServerError {
  const error: SMTPServerError = new Error(text);
  error.responseCode = code;
  return error;
}

/** The answer's text: fixed words, never the address the client named. */
function answerText(code: number): string {
  if (code >= 500) return 'Requested action not taken';
  if (code >= 400) return 'Requested action aborted, try again later';
  return 'Answer of the catcher';
}

function addressesOf(session: SMTPServerSession): { from: string; to: string[] } {
  const mailFrom = session.envelope.mailFrom;
  return {
    from: mailFrom === false ? '' : mailFrom.address,
    to: session.envelope.rcptTo.map((recipient) => recipient.address),
  };
}

function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', reject);
  });
}

async function readMessage(
  raw: Buffer,
  envelope: { from: string; to: string[] },
): Promise<CaughtMessage> {
  const email = await PostalMime.parse(raw);
  return {
    envelope,
    headers: email.headers,
    from: email.from,
    to: email.to ?? [],
    messageId: email.messageId,
    subject: email.subject,
    text: email.text,
    html: email.html,
    raw,
  };
}

export async function startCatcher(options: { port?: number } = {}): Promise<Catcher> {
  const caught: CaughtMessage[] = [];
  const waiters = new Set<Waiter>();
  const refused = new Map<string, number>();
  const sockets = new Set<Socket>();
  let failCode: number | undefined;
  let drop = false;
  let closed = false;

  function settle(): void {
    for (const waiter of waiters) {
      if (caught.length >= waiter.count) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve([...caught]);
      }
    }
  }

  const server = new SMTPServer({
    logger: false,
    disabledCommands: ['AUTH', 'STARTTLS'],
    authOptional: true,
    disableReverseLookup: true,
    hideENHANCEDSTATUSCODES: false,
    size: MAX_MESSAGE_BYTES,
    rejectOversized: true,
    closeTimeout: 1_000,
    onMailFrom(_address, session, callback) {
      if (drop) {
        drop = false;
        let dropped = false;
        for (const socket of sockets) {
          if (socket.remotePort === session.remotePort) {
            socket.destroy();
            dropped = true;
          }
        }
        // The connection is gone and nothing is answered; without its socket, 421 ends it instead.
        if (!dropped) callback(smtpError(421, answerText(421)));
        return;
      }
      callback();
    },
    onRcptTo(address, _session, callback) {
      const code = refused.get(address.address.toLowerCase());
      callback(code === undefined ? null : smtpError(code, answerText(code)));
    },
    onData(stream, session, callback) {
      const envelope = addressesOf(session);
      readAll(stream)
        .then(async (raw) => {
          if (failCode !== undefined) {
            const code = failCode;
            failCode = undefined;
            callback(smtpError(code, answerText(code)));
            return;
          }
          const message = await readMessage(raw, envelope);
          caught.push(message);
          callback();
          settle();
        })
        .catch(() => {
          callback(smtpError(451, 'The message could not be read'));
        });
    },
  });

  // A socket the catcher destroys, or a client that goes away, reaches here; neither concerns a test.
  server.on('error', () => undefined);
  server.server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.server.once('error', reject);
    server.listen(options.port ?? 0, HOST, () => {
      server.server.off('error', reject);
      resolve();
    });
  });

  const bound = server.server.address();
  if (bound === null || typeof bound === 'string') {
    throw new Error('The catcher has no port');
  }

  return {
    port: bound.port,
    messages: () => [...caught],
    waitFor(count: number, timeoutMs: number = DEFAULT_WAIT_MS): Promise<CaughtMessage[]> {
      if (caught.length >= count) return Promise.resolve([...caught]);
      if (closed) return Promise.reject(new Error('The catcher is closed'));
      return new Promise((resolve, reject) => {
        const waiter: Waiter = { count, resolve, reject, timer: undefined };
        if (Number.isFinite(timeoutMs)) {
          waiter.timer = setTimeout(() => {
            waiters.delete(waiter);
            reject(
              new Error(
                `The catcher waited ${timeoutMs} ms for ${count} messages and has ${caught.length}`,
              ),
            );
          }, timeoutMs);
        }
        waiters.add(waiter);
      });
    },
    refuse(address: string, code = 550): void {
      refused.set(address.trim().toLowerCase(), code);
    },
    failNext(code: number): void {
      failCode = code;
    },
    dropNext(): void {
      drop = true;
    },
    close(): Promise<void> {
      if (closed) return Promise.resolve();
      closed = true;
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('The catcher is closed'));
      }
      waiters.clear();
      return new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        // A pooled client keeps its connection open when idle; ending it lets the server close at once.
        for (const socket of sockets) socket.destroy();
      });
    },
  };
}
