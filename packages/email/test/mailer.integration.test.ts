import { randomUUID } from 'node:crypto';
import PostalMime from 'postal-mime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSmtpMailer } from '../src/mailer.ts';
import { MAIL_ADDRESS } from '../src/message.ts';
import type { Mailer, OutgoingMessage } from '../src/mailer.ts';
import { startCatcher } from '../src/testing/catcher.ts';
import type { Catcher } from '../src/testing/catcher.ts';

let catcher: Catcher;
let mailer: Mailer;

beforeAll(async () => {
  catcher = await startCatcher();
  mailer = createSmtpMailer({ host: '127.0.0.1', port: catcher.port, secure: false });
});

afterAll(async () => {
  await mailer.close();
  await catcher.close();
});

function message(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    id: randomUUID(),
    from: { name: 'Example Mission', address: 'mail@example.org' },
    to: 'ana@example.org',
    subject: 'A subject for the test',
    text: 'The plain text part.',
    html: '<p>The HTML part.</p>',
    ...overrides,
  };
}

function rawOf(caught: { raw: unknown }): string | Uint8Array {
  if (typeof caught.raw === 'string' || caught.raw instanceof Uint8Array) {
    return caught.raw;
  }
  throw new Error('the caught message carries no raw form');
}

async function parsed(caught: { raw: unknown }) {
  return PostalMime.parse(rawOf(caught));
}

function header(mail: Awaited<ReturnType<typeof parsed>>, key: string): string | undefined {
  return mail.headers.find((entry) => entry.key.toLowerCase() === key.toLowerCase())?.value;
}

/**
 * The header fields of a raw message as it arrived, unfolded, with the white space after the colon
 * dropped: the text the client wrote, before any reader of addresses has seen it. Keys in lower case.
 */
function rawFields(raw: Buffer): Map<string, string[]> {
  const text = raw.toString('latin1');
  const end = text.indexOf('\r\n\r\n');
  const block = end < 0 ? text : text.slice(0, end);
  const fields = new Map<string, string[]>();
  for (const line of block.split(/\r\n(?![ \t])/)) {
    const unfolded = line.replace(/\r\n(?=[ \t])/g, '');
    const colon = unfolded.indexOf(':');
    if (colon <= 0) continue;
    const key = unfolded.slice(0, colon).toLowerCase();
    fields.set(key, [...(fields.get(key) ?? []), unfolded.slice(colon + 1).replace(/^[ \t]+/, '')]);
  }
  return fields;
}

describe('the SMTP mailer against a catcher', () => {
  it('sends a message the catcher receives once', async () => {
    const before = catcher.messages().length;
    const outgoing = message();
    const result = await mailer.send(outgoing);
    expect(result.outcome).toBe('sent');
    expect(catcher.messages().length).toBe(before + 1);
  });

  it('writes the sender, recipient, subject and both parts', async () => {
    const outgoing = message({ to: 'maria@example.org', subject: 'Welcome to the mission' });
    await mailer.send(outgoing);
    const caught = (await catcher.waitFor(catcher.messages().length)).at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(mail.from?.address).toBe('mail@example.org');
    expect(mail.from?.name).toBe('Example Mission');
    expect(mail.to?.map((entry) => entry.address)).toEqual(['maria@example.org']);
    expect(mail.subject).toBe('Welcome to the mission');
    expect(mail.text?.trim()).toBe('The plain text part.');
    expect(mail.html).toContain('<p>The HTML part.</p>');
  });

  it('writes Auto-Submitted: auto-generated', async () => {
    await mailer.send(message());
    const caught = catcher.messages().at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(header(mail, 'Auto-Submitted')).toBe('auto-generated');
  });

  it('builds the Message-ID from the id and the domain of the sender, and returns it as providerId', async () => {
    const outgoing = message();
    const result = await mailer.send(outgoing);
    expect(result).toEqual({ outcome: 'sent', providerId: `<${outgoing.id}@example.org>` });
    const caught = catcher.messages().at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(mail.messageId).toBe(`<${outgoing.id}@example.org>`);
  });

  it('takes the Message-ID domain from the sender address, not from a fixed value', async () => {
    const outgoing = message({
      from: { name: 'Other Mission', address: 'mail@mission.example.org' },
    });
    const result = await mailer.send(outgoing);
    expect(result).toEqual({ outcome: 'sent', providerId: `<${outgoing.id}@mission.example.org>` });
  });

  it('writes List-Unsubscribe and its Post header for a message with an unsubscribe address', async () => {
    const address = 'https://example.org/unsubscribe/abc123';
    await mailer.send(message({ listUnsubscribe: address }));
    const caught = catcher.messages().at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(header(mail, 'List-Unsubscribe')).toBe(`<${address}>`);
    expect(header(mail, 'List-Unsubscribe-Post')).toBe('List-Unsubscribe=One-Click');
  });

  it('writes neither List-Unsubscribe nor its Post header for a message with no unsubscribe address', async () => {
    await mailer.send(message());
    const caught = catcher.messages().at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(header(mail, 'List-Unsubscribe')).toBeUndefined();
    expect(header(mail, 'List-Unsubscribe-Post')).toBeUndefined();
  });

  it('writes Reply-To when the message has one', async () => {
    await mailer.send(message({ replyTo: 'office@example.org' }));
    const caught = catcher.messages().at(-1);
    if (caught === undefined) {
      throw new Error('nothing was caught');
    }
    const mail = await parsed(caught);
    expect(mail.replyTo?.map((entry) => entry.address)).toEqual(['office@example.org']);
  });

  it('answers bounce with an error that starts smtp 550 and holds no address when the catcher refuses the recipient', async () => {
    catcher.refuse('gone@example.org', 550);
    const before = catcher.messages().length;
    const result = await mailer.send(message({ to: 'gone@example.org' }));
    expect(result.outcome).toBe('bounce');
    if (result.outcome === 'bounce') {
      expect(result.error.startsWith('smtp 550')).toBe(true);
      expect(result.error).not.toContain('@');
      expect(result.error).not.toContain('gone');
    }
    expect(catcher.messages().length).toBe(before);
  });

  it('answers bounce with the code the catcher was told to refuse with', async () => {
    catcher.refuse('full@example.org', 553);
    const result = await mailer.send(message({ to: 'full@example.org' }));
    expect(result.outcome).toBe('bounce');
    if (result.outcome === 'bounce') {
      expect(result.error.startsWith('smtp 553')).toBe(true);
    }
  });

  it('answers transient for a 451, once, and sends the next message', async () => {
    catcher.failNext(451);
    const before = catcher.messages().length;
    const first = await mailer.send(message());
    expect(first.outcome).toBe('transient');
    if (first.outcome === 'transient') {
      expect(first.error.startsWith('smtp 451')).toBe(true);
      expect(first.error).not.toContain('@');
    }
    expect(catcher.messages().length).toBe(before);
    const second = await mailer.send(message());
    expect(second.outcome).toBe('sent');
  });

  it('answers transient when the catcher drops the connection', { timeout: 30_000 }, async () => {
    catcher.dropNext();
    const before = catcher.messages().length;
    const result = await mailer.send(message());
    expect(result.outcome).toBe('transient');
    if (result.outcome === 'transient') {
      expect(result.error).not.toContain('@');
    }
    expect(catcher.messages().length).toBe(before);
    const next = await mailer.send(message());
    expect(next.outcome).toBe('sent');
  });

  it('answers transient when nothing listens on the port', { timeout: 30_000 }, async () => {
    const closed = await startCatcher();
    const port = closed.port;
    await closed.close();
    const lonely = createSmtpMailer({ host: '127.0.0.1', port, secure: false });
    try {
      const result = await lonely.send(message());
      expect(result.outcome).toBe('transient');
      if (result.outcome === 'transient') {
        expect(result.error).not.toContain('@');
      }
    } finally {
      await lonely.close();
    }
  });
});

/** Spellings of the outbox's form, each a mailbox of its own (ruling 1 of the review, acceptance test 37). */
const STORED_SPELLINGS = [
  "o'brien+tag@example.org",
  'a{b}|c~d@example.org',
  "!#$%&'*+/=?^_`{|}~-@example.org",
  'x.y-z@mail-1.example.org',
  // 253 characters: the most the catcher (smtp-server) takes in a path.
  `${'l'.repeat(253 - '@example.org'.length)}@example.org`,
];

/**
 * Texts the form takes that Nodemailer would write otherwise: it quotes a local part that is not a
 * dot-atom, and reads a domain whose last label is a number as an IPv4 address (`0x7f.1` is 127.0.0.1).
 */
const REWRITTEN_SPELLINGS = [
  'two..dots@example.org',
  '.lead@example.org',
  'trail.@example.org',
  'hex@0x7f.1',
  'short@1.2.3',
  'number@123',
];

describe('the addresses of a message as the outbox stores them', () => {
  it.each(STORED_SPELLINGS)(
    'hands %s to the envelope, To and Reply-To character for character',
    async (address) => {
      const before = catcher.messages().length;
      const result = await mailer.send(message({ to: address, replyTo: address }));
      expect(result.outcome).toBe('sent');
      const caught = (await catcher.waitFor(before + 1)).at(-1);
      if (caught === undefined) throw new Error('nothing was caught');
      expect(caught.envelope.to).toEqual([address]);
      expect(caught.envelope.from).toBe('mail@example.org');
      const fields = rawFields(caught.raw);
      expect(fields.get('to')).toEqual([address]);
      expect(fields.get('reply-to')).toEqual([address]);
    },
  );

  it.each(REWRITTEN_SPELLINGS)(
    'sends nothing to %s, which the form takes and the library would rewrite, and answers failed',
    async (address) => {
      expect(MAIL_ADDRESS.test(address)).toBe(true);
      const before = catcher.messages().length;
      const result = await mailer.send(message({ to: address }));
      expect(result).toEqual({ outcome: 'failed', error: 'address' });
      expect(catcher.messages().length).toBe(before);
    },
  );

  it.each(REWRITTEN_SPELLINGS)(
    'sends nothing with %s as the reply-to address, and answers failed',
    async (address) => {
      const before = catcher.messages().length;
      const result = await mailer.send(message({ replyTo: address }));
      expect(result).toEqual({ outcome: 'failed', error: 'address' });
      expect(catcher.messages().length).toBe(before);
    },
  );

  it('sends the next message after one it refused', async () => {
    const before = catcher.messages().length;
    expect((await mailer.send(message({ to: 'hex@0x7f.1' }))).outcome).toBe('failed');
    expect((await mailer.send(message())).outcome).toBe('sent');
    expect(catcher.messages().length).toBe(before + 1);
  });
});
