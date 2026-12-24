/**
 * The reading service (docs/slices/P3-02.md): its settings, what is sent and what is kept of an answer, asked
 * of a stand-in on this machine. Every receipt here is invented.
 */
import { SettingsError } from '@platform/core/settings';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { LOW_CONFIDENCE } from '../src/finance/reader.ts';
import {
  askReader,
  proposalOf,
  READER_MODEL,
  ReaderError,
  readReaderService,
} from '../src/finance/reader-service.ts';
import { envelope, READ, readerStandIn, type StandIn } from './support/reader-server.ts';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const TOKEN = 'example-token-for-tests-only';
const NOW = new Date('2026-07-03T10:00:00.000Z');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

describe('the settings of the reading service', () => {
  test('unset and none give no service, whatever the other two hold', () => {
    expect(readReaderService({})).toBeUndefined();
    expect(readReaderService({ RECEIPT_READER: 'none' })).toBeUndefined();
    expect(
      readReaderService({ RECEIPT_READER: '', RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT }),
    ).toBeUndefined();
  });

  test('cloudflare with its account and token is asked over https', () => {
    expect(
      readReaderService({
        RECEIPT_READER: 'cloudflare',
        RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        RECEIPT_READER_CLOUDFLARE_TOKEN: TOKEN,
      }),
    ).toEqual({
      address: 'https://api.cloudflare.com/client/v4',
      account: ACCOUNT,
      token: TOKEN,
    });
  });

  test.each([
    ['neither', {}, ['RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID', 'RECEIPT_READER_CLOUDFLARE_TOKEN']],
    [
      'no token',
      { RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
      ['RECEIPT_READER_CLOUDFLARE_TOKEN'],
    ],
    [
      'no account',
      { RECEIPT_READER_CLOUDFLARE_TOKEN: TOKEN },
      ['RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID'],
    ],
    [
      'an account with a path in it',
      {
        RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: `${ACCOUNT}/../x`,
        RECEIPT_READER_CLOUDFLARE_TOKEN: TOKEN,
      },
      ['RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID'],
    ],
    [
      'a token with a line break in it',
      {
        RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        RECEIPT_READER_CLOUDFLARE_TOKEN: `${TOKEN}\nx: y`,
      },
      ['RECEIPT_READER_CLOUDFLARE_TOKEN'],
    ],
  ])('cloudflare with %s is refused, naming the settings', (_name, env, settings) => {
    let thrown: unknown;
    try {
      readReaderService({ RECEIPT_READER: 'cloudflare', ...env });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SettingsError);
    expect((thrown as SettingsError).settings).toEqual(settings);
    expect((thrown as SettingsError).message).not.toContain(TOKEN);
  });
});

describe('what an answer proposes', () => {
  test('the five fields, amounts in minor units, each with its confidence', () => {
    expect(proposalOf(READ, NOW)).toEqual({
      merchant: { value: 'Example Shop SRL', confidence: 0.95 },
      spentOn: { value: '2026-07-02', confidence: 0.9 },
      amountMinor: { value: 38_727, confidence: 0.99 },
      currency: { value: 'MDL', confidence: 0.7 },
      taxMinor: { value: 6_455, confidence: 0.85 },
    });
  });

  test('an empty field is left out and the others stay', () => {
    const proposal = proposalOf({ ...READ, total: '', totalConfidence: 0, tax: '' }, NOW);
    expect(Object.keys(proposal).sort()).toEqual(['currency', 'merchant', 'spentOn']);
  });

  test.each([
    ['a total in words', { total: 'about 387' }],
    ['a total of nothing', { total: '0.00' }],
    ['a total below nothing', { total: '-387.27' }],
    ['a total with three decimals', { total: '387.271' }],
    ['a total above what the tables hold', { total: '999999999999.99' }],
  ])('%s is left out', (_name, given) => {
    expect(proposalOf({ ...READ, ...given }, NOW).amountMinor).toBeUndefined();
  });

  test('a currency that is none of the four, a day that does not exist and a confidence out of range are left out', () => {
    const proposal = proposalOf(
      { ...READ, currency: 'LEI', spentOn: '2026-02-31', merchantConfidence: 95 },
      NOW,
    );
    expect(proposal.currency).toBeUndefined();
    expect(proposal.spentOn).toBeUndefined();
    expect(proposal.merchant).toBeUndefined();
  });

  test('a day still to come is unsure, however sure the model is; tomorrow in the east is a day of today', () => {
    const next = proposalOf({ ...READ, spentOn: '2026-07-05', spentOnConfidence: 1 }, NOW);
    expect(next.spentOn?.confidence).toBeLessThan(LOW_CONFIDENCE);
    const east = proposalOf(
      { ...READ, spentOn: '2026-07-04', spentOnConfidence: 1 },
      new Date('2026-07-03T22:30:00.000Z'),
    );
    expect(east.spentOn?.confidence).toBe(1);
  });

  test('a tax that is not below the total makes both unsure', () => {
    const proposal = proposalOf({ ...READ, tax: '387.27', taxConfidence: 1 }, NOW);
    expect(proposal.taxMinor?.confidence).toBeLessThan(LOW_CONFIDENCE);
    expect(proposal.amountMinor?.confidence).toBeLessThan(LOW_CONFIDENCE);
  });
});

describe('asking the service', () => {
  let standIn: StandIn;
  beforeEach(async () => {
    standIn = await readerStandIn();
  });
  afterEach(() => standIn.close());

  const reasonOf = async (options: { timeoutMs?: number } = {}): Promise<unknown> =>
    askReader(standIn.service, JPEG, options).then(
      () => 'read',
      (error: unknown) => (error instanceof ReaderError ? error.reason : error),
    );

  test('one post to the model, with the key, the picture and nothing of a person', async () => {
    const answer = await askReader(standIn.service, JPEG, { now: () => NOW });
    expect(standIn.asked).toHaveLength(1);
    const [asked] = standIn.asked;
    expect(asked?.path).toBe(`/accounts/${ACCOUNT}/ai/run/${READER_MODEL}`);
    expect(asked?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(Object.keys(asked?.body ?? {}).sort()).toEqual([
      'max_tokens',
      'messages',
      'reasoning_effort',
      'response_format',
      'temperature',
    ]);
    expect(asked?.body.messages[1]?.content).toEqual([
      { type: 'text', text: 'Read this receipt.' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/2Q==' } },
    ]);
    expect(answer.reader).toBe('cloudflare');
    expect(answer.proposal.amountMinor).toEqual({ value: 38_727, confidence: 0.99 });
  });

  test('what is kept of the answer is the ten fields: not the thoughts of the model, nor a field nobody asked', async () => {
    standIn.answer((response) => response.end(envelope({ ...READ, cardNumber: '0000' })));
    const answer = await askReader(standIn.service, JPEG, { now: () => NOW });
    expect(answer.raw).toEqual({ model: READER_MODEL, answer: READ });
  });

  test.each([
    ['the allowance used up', 429, '{"success":false,"errors":[{"code":4006}]}', 'status'],
    ['a key it refuses', 401, '{"success":false}', 'status'],
    ['an answer that is no JSON', 200, 'not JSON', 'form'],
    ['an envelope that says it failed', 200, '{"success":false,"result":null}', 'form'],
    ['content that is cut off', 200, envelope('{"merchant":"Exam'), 'form'],
    ['content without a field', 200, envelope({ merchant: 'Example' }), 'form'],
    ['an answer too long', 200, ' '.repeat(200_001), 'size'],
  ])('%s is an error that names its reason alone', async (_name, status, body, reason) => {
    standIn.answer((response) => {
      response.statusCode = status;
      response.end(body);
    });
    expect(await reasonOf()).toBe(reason);
    expect(standIn.asked).toHaveLength(1);
  });

  test('an answer that does not come in time, and a redirect, are errors of the network', async () => {
    standIn.answer(() => undefined);
    expect(await reasonOf({ timeoutMs: 100 })).toBe('network');
    standIn.answer((response) => {
      response.statusCode = 307;
      response.setHeader('location', `${standIn.service.address}/elsewhere`);
      response.end();
    });
    expect(await reasonOf()).toBe('network');
    expect(standIn.asked.map((each) => each.path)).not.toContain('/elsewhere');
  });

  test('an address without https off this machine is not asked', async () => {
    const service = { ...standIn.service, address: 'http://reader.example.org' };
    await expect(askReader(service, JPEG)).rejects.toMatchObject({ reason: 'network' });
  });
});
