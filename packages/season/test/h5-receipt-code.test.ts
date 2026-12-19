// Hardening review H5, P3-02.1: the day of a receipt link is taken in the three forms of docs/slices/P3-02.md
// choice 3 (`DD.MM.YYYY`, `YYYY-MM-DD`, eight digits) and no other. `DD-MM-YYYY` and mixed separators were
// taken too and filled amount, currency, day and receipt from a form the slice does not name.
//
// The register and receipt numbers are invented.
import { describe, expect, test } from 'vitest';

import { parseReceiptCode } from '../src/finance/receipt-code.ts';

const STEM = 'https://mev.sfs.md/receipt-verifier/REG123/125,50/RC77';

describe('parseReceiptCode', () => {
  test.each([
    ['DD.MM.YYYY', '01.02.2026'],
    ['YYYY-MM-DD', '2026-02-01'],
    ['eight digits as DDMMYYYY', '01022026'],
  ])('takes a day written %s', (_form, day) => {
    expect(parseReceiptCode(`${STEM}/${day}`)).toEqual({
      link: `${STEM}/${day}`,
      register: 'REG123',
      receipt: 'RC77',
      amountMinor: 12550,
      currency: 'MDL',
      spentOn: '2026-02-01',
    });
  });

  test('reads eight digits as YYYYMMDD when DDMMYYYY is no day', () => {
    expect(parseReceiptCode(`${STEM}/20260201`)?.spentOn).toBe('2026-02-01');
  });

  test.each([
    ['DD-MM-YYYY', '01-02-2026'],
    ['DD.MM-YYYY', '01.02-2026'],
    ['DD-MM.YYYY', '01-02.2026'],
    ['YYYY.MM.DD', '2026.02.01'],
    ['YYYY-MM.DD', '2026-02.01'],
  ])('leaves a day written %s unrecognised', (_form, day) => {
    expect(parseReceiptCode(`${STEM}/${day}`)).toBeNull();
  });

  test('leaves a day that does not exist unrecognised', () => {
    expect(parseReceiptCode(`${STEM}/31.02.2026`)).toBeNull();
    expect(parseReceiptCode(`${STEM}/2026-02-31`)).toBeNull();
  });
});
