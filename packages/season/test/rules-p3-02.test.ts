import { SettingsError } from '@platform/core/settings';
import type { Queryable } from '@platform/db/context';
import { describe, expect, test } from 'vitest';

import { FinanceError } from '../src/finance/errors.ts';
import { parseReceiptCode } from '../src/finance/receipt-code.ts';
import { readerName, readProposal } from '../src/finance/reader.ts';
import {
  type Capture,
  captureFill,
  type FilledField,
  readCodeText,
  recordCapture,
} from '../src/finance/receipts.ts';

// docs/hardening.md, "P3-02 — receipt capture": the rules of the season package's receipt files that need no
// database, each written from its sentence, beside an input that goes through. Registers and receipt
// numbers are invented.

const STEM = 'mev.sfs.md/receipt-verifier/REG123/125,50/RC77/01.02.2026';

describe('only a recognised mev.sfs.md link fills fields', () => {
  test.each([
    ['https with its host', `https://${STEM}`],
    ['http', `http://${STEM}`],
    ['no scheme', STEM],
    ['www and capitals', `https://WWW.MEV.SFS.MD/receipt-verifier/REG123/125,50/RC77/01.02.2026`],
    ['surrounding blanks and a query', `  https://${STEM}?x=1  `],
  ])('takes the link of %s', (_form, text) => {
    expect(parseReceiptCode(text)?.amountMinor).toBe(12550);
  });

  test.each([
    ['another host', 'https://example.org/receipt-verifier/REG123/125,50/RC77/01.02.2026'],
    ['the host as a suffix', `https://${STEM.replace('mev.sfs.md', 'mev.sfs.md.example.org')}`],
    ['the host as a prefix', `https://example.org.${STEM}`],
    ['the host in a path', `https://example.org/${STEM}`],
    ['another path', 'https://mev.sfs.md/other/REG123/125,50/RC77/01.02.2026'],
    ['a total of zero', 'https://mev.sfs.md/receipt-verifier/REG123/0/RC77/01.02.2026'],
    ['plain text', 'EXAMPLE-CODE'],
    ['nothing', ''],
  ])('fills nothing for %s', (_form, text) => {
    expect(parseReceiptCode(text)).toBeNull();
  });
});

describe('captureFill: the code fills first, then the remembered merchant, then the reader', () => {
  const code = parseReceiptCode(`https://${STEM}`);
  const proposed = <T>(value: T, confidence: number): { value: T; confidence: number } => ({
    value,
    confidence,
  });
  const find = (fields: FilledField[], field: string): FilledField | undefined =>
    fields.find((each) => each.field === field);
  const capture = (
    given: Partial<Pick<Capture, 'code' | 'proposal' | 'remembered'>>,
  ): Pick<Capture, 'code' | 'proposal' | 'remembered'> => ({
    code: null,
    proposal: {},
    remembered: null,
    ...given,
  });

  test('a recognised code is the source of the amount, currency, day and document, before a reader that disagrees', () => {
    const { fields } = captureFill(
      capture({
        code,
        proposal: {
          amountMinor: proposed(99900, 0.99),
          currency: proposed('EUR', 0.99),
          spentOn: proposed('2020-01-01', 0.99),
        },
      }),
    );
    expect(find(fields, 'amount')).toMatchObject({ value: '125.50', source: 'code' });
    expect(find(fields, 'currency')).toMatchObject({ value: 'MDL', source: 'code' });
    expect(find(fields, 'spentOn')).toMatchObject({ value: '2026-02-01', source: 'code' });
    expect(find(fields, 'document')).toMatchObject({ value: 'fiscal_receipt', source: 'code' });
    expect(fields.filter((each) => each.field === 'amount')).toHaveLength(1);
  });

  test('the remembered merchant comes before the reader’s, and the reader’s fills a merchant nobody remembered', () => {
    const proposal = { merchant: proposed('Example Reader Shop', 0.95) };
    const remembered = captureFill(capture({ code, proposal, remembered: 'Example Bakery' }));
    expect(find(remembered.fields, 'merchant')).toMatchObject({
      value: 'Example Bakery',
      source: 'remembered',
      unsure: false,
    });
    const read = captureFill(capture({ code, proposal }));
    expect(find(read.fields, 'merchant')).toMatchObject({
      value: 'Example Reader Shop',
      source: 'reader',
    });
  });

  test('the reader fills what is still empty, a field below 0.8 marked unsure and one at 0.8 not', () => {
    const { fields } = captureFill(
      capture({
        proposal: {
          merchant: proposed('Example Shop', 0.79),
          amountMinor: proposed(2500, 0.8),
          spentOn: proposed('2026-03-04', 0.1),
        },
      }),
    );
    expect(find(fields, 'merchant')).toMatchObject({ source: 'reader', unsure: true });
    expect(find(fields, 'amount')).toMatchObject({ value: '25', source: 'reader', unsure: false });
    expect(find(fields, 'spentOn')).toMatchObject({ source: 'reader', unsure: true });
    expect(find(fields, 'document')).toBeUndefined();
  });

  test('a code of no fields leaves the form to the reader alone', () => {
    expect(captureFill(capture({})).fields).toEqual([]);
  });
});

describe('a reader’s proposal is kept only when its fields have the right kind and a confidence from 0 to 1', () => {
  test('fields of the right kind with a confidence of 0, 0.5 or 1 are kept', () => {
    expect(
      readProposal({
        merchant: { value: '  Example Shop ', confidence: 0 },
        spentOn: { value: '2026-03-04', confidence: 0.5 },
        amountMinor: { value: 1250, confidence: 1 },
        currency: { value: 'EUR', confidence: 0.9 },
        taxMinor: { value: 200, confidence: 0.9 },
      }),
    ).toEqual({
      merchant: { value: 'Example Shop', confidence: 0 },
      spentOn: { value: '2026-03-04', confidence: 0.5 },
      amountMinor: { value: 1250, confidence: 1 },
      currency: { value: 'EUR', confidence: 0.9 },
      taxMinor: { value: 200, confidence: 0.9 },
    });
  });

  test.each([-0.01, 1.01, Number.NaN, '0.9', null, undefined])(
    'a confidence of %s drops its field',
    (confidence) => {
      expect(readProposal({ amountMinor: { value: 1250, confidence } })).toEqual({});
    },
  );

  test.each([
    ['merchant', { merchant: { value: 12, confidence: 0.9 } }],
    ['a blank merchant', { merchant: { value: '   ', confidence: 0.9 } }],
    ['a merchant with a control character', { merchant: { value: 'Ex\nample', confidence: 0.9 } }],
    ['a day in another form', { spentOn: { value: '04.03.2026', confidence: 0.9 } }],
    ['an amount of zero', { amountMinor: { value: 0, confidence: 0.9 } }],
    ['a fractional amount', { amountMinor: { value: 12.5, confidence: 0.9 } }],
    ['an amount as text', { amountMinor: { value: '1250', confidence: 0.9 } }],
    ['an unknown currency', { currency: { value: 'XXX', confidence: 0.9 } }],
    ['a negative tax', { taxMinor: { value: -5, confidence: 0.9 } }],
    ['a field that is no object', { amountMinor: 1250 }],
  ])('drops %s', (_name, given) => {
    expect(readProposal(given)).toEqual({});
  });

  test('a proposal that is no object proposes nothing', () => {
    expect(readProposal(null)).toEqual({});
    expect(readProposal('merchant')).toEqual({});
  });
});

describe('RECEIPT_READER is none when unset; any other value is a SettingsError', () => {
  test('unset and none give none', () => {
    expect(readerName({})).toBe('none');
    expect(readerName({ RECEIPT_READER: 'none' })).toBe('none');
  });

  test.each(['acme', 'NONE', 'none ', 'other'])('%s is refused naming the setting', (value) => {
    let thrown: unknown;
    try {
      readerName({ RECEIPT_READER: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SettingsError);
    expect((thrown as SettingsError).settings).toEqual(['RECEIPT_READER']);
  });
});

describe('a capture needs a photo or a code; the code text is one line of at most 2000 characters', () => {
  const answer = { reader: 'none', raw: null, proposal: {} } as const;
  const SEASON = '5ea50000-0000-4000-8000-000000000001';

  function stub(): { client: Queryable; calls: () => number } {
    let calls = 0;
    const client: Queryable = {
      query: () => {
        calls += 1;
        return Promise.reject(new Error('Example: the stub stops the call here'));
      },
    };
    return { client, calls: () => calls };
  }

  test('neither a photograph nor a code is invalid on photo, before the database is asked', async () => {
    const { client, calls } = stub();
    const error: unknown = await recordCapture(client, {
      season: SEASON,
      team: null,
      asset: null,
      code: null,
      answer,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FinanceError);
    expect(error).toMatchObject({ code: 'invalid', fields: ['photo'] });
    expect(calls()).toBe(0);
  });

  test('a code alone reaches the database', async () => {
    const { client, calls } = stub();
    await recordCapture(client, {
      season: SEASON,
      team: null,
      asset: null,
      code: 'EXAMPLE-CODE',
      answer,
    }).catch(() => undefined);
    expect(calls()).toBeGreaterThan(0);
  });

  test('2000 characters are kept, trimmed; 2001, a line break or a control character are invalid on code', () => {
    expect(readCodeText(`  ${'a'.repeat(2000)}  `)).toBe('a'.repeat(2000));
    expect(readCodeText('   ')).toBeNull();
    expect(readCodeText(undefined)).toBeNull();
    for (const text of ['a'.repeat(2001), 'one\ntwo', 'tab\there', 'nul\u0000']) {
      expect(() => readCodeText(text), text.slice(0, 12)).toThrow(
        expect.objectContaining({ code: 'invalid', fields: ['code'] }) as Error,
      );
    }
  });
});
