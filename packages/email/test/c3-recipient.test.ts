/**
 * A message to a C3 address (docs/slices/P1-12.md, decision 21; acceptance test 10; migration
 * `0022_mail_c3_recipient.sql`). Written from the slice's text and the migration alone: `enqueue` writes
 * `recipient_class = 'C3'` and `recipient_key`, the HMAC-SHA256 of the address under the secret for
 * addresses, for a kind the catalogue marks C3, and refuses one without the secret
 * (`EmailError('invalid', 'recipient')`); `sendTemplate` and `prepareMessage` lift their refusal on the
 * same condition. The secret reaches `enqueue` as its third argument, `{ addressSecret }`, and reaches
 * `sendTemplate` and `prepareMessage` in their settings, as `submitApplication`'s settings carry it
 * (`TemplateSettings & { addressSecret: Uint8Array }`). No database: a client records each statement.
 */
import { createHmac, randomBytes } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { addressKey, enqueue } from '../src/outbox.ts';
import { TEMPLATES, type TemplateValues } from '../src/templates/catalogue.ts';
import {
  prepareMessage,
  renderDefault,
  sendTemplate,
  type TemplateSettings,
} from '../src/templates/render.ts';

const KEY = 'guardian.consent_request' as const;
const GUARDIAN = 'guardian.example@example.org';
const OTHER_GUARDIAN = 'second.guardian@example.org';
const SECRET = new Uint8Array(randomBytes(32));
const OTHER_SECRET = new Uint8Array(randomBytes(32));

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
  appOrigin: 'https://app.example.org',
};

const WITH_SECRET = { ...SETTINGS, addressSecret: SECRET };

const ACTION = { href: 'https://app.example.org/guardian/link-of-the-request' };

/** One value per hole of the guardian's entry. */
function guardianValues(): TemplateValues<typeof KEY> {
  const values: Record<string, string> = {};
  for (const hole of TEMPLATES[KEY].holes) values[hole] = 'Example';
  return values as unknown as TemplateValues<typeof KEY>;
}

const CALL = {
  key: KEY,
  recipient: GUARDIAN,
  locale: 'en' as const,
  values: guardianValues(),
  action: ACTION,
};

function guardianMessage(recipient = GUARDIAN): ReturnType<typeof renderDefault> & {
  recipient: string;
} {
  return { ...renderDefault(KEY, 'en', guardianValues(), SETTINGS), recipient };
}

interface Statement {
  text: string;
  values: readonly unknown[];
}

/** A client that answers every statement with no row and records what it was sent. */
function recordingClient(): {
  statements: Statement[];
  query: (text: string, values?: unknown[]) => Promise<unknown>;
} {
  const statements: Statement[] = [];
  return {
    statements,
    query(text: string, values?: unknown[]): Promise<unknown> {
      statements.push({ text, values: values ?? [] });
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
  };
}

function hmacHex(secret: Uint8Array, address: string): string {
  return createHmac('sha256', secret).update(address, 'utf8').digest('hex');
}

function asHex(value: unknown): string | undefined {
  return value instanceof Uint8Array ? Buffer.from(value).toString('hex') : undefined;
}

/** The one statement that writes the outbox's row. */
function outboxInsert(statements: readonly Statement[]): Statement {
  const inserts = statements.filter(
    (statement) => /\binsert\b/i.test(statement.text) && /\bemail_outbox\b/.test(statement.text),
  );
  expect(inserts).toHaveLength(1);
  const [insert] = inserts;
  if (insert === undefined) throw new Error('no row was written to the outbox');
  return insert;
}

/** Whether the row is written as class C3: a bound value or a literal of the statement. */
function writesC3(statement: Statement): boolean {
  return statement.values.includes('C3') || statement.text.includes("'C3'");
}

/** The bytes bound to the statement, in hex. */
function boundBytes(statement: Statement): string[] {
  return statement.values.map(asHex).filter((value): value is string => value !== undefined);
}

async function refusal(promise: Promise<unknown>): Promise<EmailError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    if (error instanceof EmailError) return error;
  }
  throw new Error('the call was not refused');
}

describe('10. enqueue of guardian.consent_request', () => {
  test('10. the guardian entry is the one the catalogue marks C3', () => {
    expect(TEMPLATES[KEY].recipient).toBe('C3');
  });

  test("10. with the secret it writes recipient_class 'C3' and the HMAC of the address", async () => {
    const client = recordingClient();
    await enqueue(client, guardianMessage(), { addressSecret: SECRET });
    const insert = outboxInsert(client.statements);
    expect(insert.text).toMatch(/\brecipient_class\b/);
    expect(insert.text).toMatch(/\brecipient_key\b/);
    expect(writesC3(insert)).toBe(true);
    const keys = boundBytes(insert);
    expect(keys).toContain(hmacHex(SECRET, GUARDIAN));
  });

  test('10. the key is 32 bytes, and the address is kept beside it until a final state', async () => {
    const client = recordingClient();
    await enqueue(client, guardianMessage(), { addressSecret: SECRET });
    const insert = outboxInsert(client.statements);
    const key = insert.values.find((value) => asHex(value) === hmacHex(SECRET, GUARDIAN));
    expect(key).toBeInstanceOf(Uint8Array);
    expect((key as Uint8Array).length).toBe(32);
    expect(insert.values).toContain(GUARDIAN);
  });

  test('10. the secret itself is bound to no statement and written into none', async () => {
    const client = recordingClient();
    await enqueue(client, guardianMessage(), { addressSecret: SECRET });
    const secretHex = Buffer.from(SECRET).toString('hex');
    const secretBase64 = Buffer.from(SECRET).toString('base64');
    for (const statement of client.statements) {
      expect(boundBytes(statement)).not.toContain(secretHex);
      expect(statement.values).not.toContain(secretBase64);
      expect(statement.values).not.toContain(secretHex);
      expect(statement.text).not.toContain(secretHex);
      expect(statement.text).not.toContain(secretBase64);
    }
  });

  test('10. the same address gives the same key; another address or secret gives another', async () => {
    const first = recordingClient();
    const again = recordingClient();
    const other = recordingClient();
    const otherSecret = recordingClient();
    await enqueue(first, guardianMessage(), { addressSecret: SECRET });
    await enqueue(again, guardianMessage(), { addressSecret: SECRET });
    await enqueue(other, guardianMessage(OTHER_GUARDIAN), { addressSecret: SECRET });
    await enqueue(otherSecret, guardianMessage(), { addressSecret: OTHER_SECRET });
    expect(boundBytes(outboxInsert(again.statements))).toContain(hmacHex(SECRET, GUARDIAN));
    expect(boundBytes(outboxInsert(other.statements))).toContain(hmacHex(SECRET, OTHER_GUARDIAN));
    expect(boundBytes(outboxInsert(other.statements))).not.toContain(hmacHex(SECRET, GUARDIAN));
    expect(boundBytes(outboxInsert(otherSecret.statements))).toContain(
      hmacHex(OTHER_SECRET, GUARDIAN),
    );
    expect(boundBytes(outboxInsert(otherSecret.statements))).not.toContain(
      hmacHex(SECRET, GUARDIAN),
    );
    expect(boundBytes(outboxInsert(first.statements))).toContain(hmacHex(SECRET, GUARDIAN));
  });

  test('10. the key of an address is the HMAC of the address trimmed and in lower case: every spelling of one address gives one key', () => {
    const spelled = '  Guardian.Example@Example.ORG\t';
    expect(addressKey(SECRET, spelled).toString('hex')).toBe(hmacHex(SECRET, GUARDIAN));
    expect(addressKey(SECRET, GUARDIAN.toUpperCase()).toString('hex')).toBe(
      hmacHex(SECRET, GUARDIAN),
    );
    expect(addressKey(SECRET, ` ${GUARDIAN} `).toString('hex')).toBe(hmacHex(SECRET, GUARDIAN));
    // Another address still gives another key.
    expect(addressKey(SECRET, OTHER_GUARDIAN.toUpperCase()).toString('hex')).not.toBe(
      hmacHex(SECRET, GUARDIAN),
    );
  });

  test("10. without the secret it is refused as ('invalid', 'recipient') before any statement", async () => {
    const client = recordingClient();
    const error = await refusal(enqueue(client, guardianMessage()));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.statements).toHaveLength(0);
  });

  test('10. with options that hold no secret it is refused before any statement', async () => {
    const client = recordingClient();
    const error = await refusal(enqueue(client, guardianMessage(), {}));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.statements).toHaveLength(0);
  });

  test('10. the refusal names no address', async () => {
    const error = await refusal(enqueue(recordingClient(), guardianMessage()));
    expect(error.message).not.toContain(GUARDIAN);
    expect(JSON.stringify(error)).not.toContain(GUARDIAN);
  });

  test("10. a kind not marked C3 is not written as 'C3', with the secret or without", async () => {
    const message = {
      priority: 'transactional' as const,
      kind: 'test',
      recipient: 'reader.example@example.org',
      locale: 'en' as const,
      subject: 'A subject',
      text: 'A text part.',
      html: '<p>A text part.</p>',
    };
    const withSecret = recordingClient();
    await enqueue(withSecret, message, { addressSecret: SECRET });
    expect(writesC3(outboxInsert(withSecret.statements))).toBe(false);

    const without = recordingClient();
    await enqueue(without, message);
    expect(writesC3(outboxInsert(without.statements))).toBe(false);
  });
});

describe('10. sendTemplate and prepareMessage of guardian.consent_request', () => {
  test("10. sendTemplate with the secret in its settings writes 'C3' and the key", async () => {
    const client = recordingClient();
    await sendTemplate(client, CALL, WITH_SECRET);
    const insert = outboxInsert(client.statements);
    expect(insert.text).toMatch(/\brecipient_class\b/);
    expect(insert.text).toMatch(/\brecipient_key\b/);
    expect(writesC3(insert)).toBe(true);
    expect(boundBytes(insert)).toContain(hmacHex(SECRET, GUARDIAN));
    expect(insert.values).toContain(GUARDIAN);
    expect(insert.values).toContain(KEY);
  });

  test("10. sendTemplate without the secret is refused as ('invalid', 'recipient') before any statement", async () => {
    const client = recordingClient();
    const error = await refusal(sendTemplate(client, CALL, SETTINGS));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.statements).toHaveLength(0);
  });

  test('10. prepareMessage with the secret in its settings gives the message to the guardian', async () => {
    const message = await prepareMessage(recordingClient(), CALL, WITH_SECRET);
    expect(message.kind).toBe(KEY);
    expect(message.recipient).toBe(GUARDIAN);
    expect(message.locale).toBe('en');
    expect(message.subject.length).toBeGreaterThan(0);
  });

  test("10. prepareMessage without the secret is refused as ('invalid', 'recipient') before any statement", async () => {
    const client = recordingClient();
    const error = await refusal(prepareMessage(client, CALL, SETTINGS));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.statements).toHaveLength(0);
  });

  test("10. sendTemplate of a kind marked C2 with the secret is not written as 'C3'", async () => {
    const key = 'application.received' as const;
    const values: Record<string, string> = {};
    for (const hole of TEMPLATES[key].holes) values[hole] = 'Example';
    const client = recordingClient();
    await sendTemplate(
      client,
      {
        key,
        recipient: 'person.example@example.org',
        locale: 'en',
        values: values as unknown as TemplateValues<typeof key>,
        ...(TEMPLATES[key].action === 'none'
          ? {}
          : { action: { href: 'https://app.example.org/apply/status' } }),
      },
      WITH_SECRET,
    );
    expect(writesC3(outboxInsert(client.statements))).toBe(false);
  });
});
