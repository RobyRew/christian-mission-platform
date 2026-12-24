import { describe, expect, test } from 'vitest';

import { FinanceError } from '../src/finance/errors.ts';
import { readMinor } from '../src/finance/money.ts';

// Amounts with their thousands grouped, as the pages of each language write them (docs/slices/P3-01.md). What
// is refused beside them is in rules-p3-01.test.ts.

describe('an amount copied from a page or a receipt', () => {
  test('may group its thousands when both separators are written', () => {
    expect(readMinor('1.250,50', 'amount')).toBe(125_050);
    expect(readMinor('1,250.50', 'amount')).toBe(125_050);
    expect(readMinor('1.234.567,8', 'amount')).toBe(123_456_780);
    expect(readMinor('-1.250,50', 'amount', { signed: true })).toBe(-125_050);
  });

  test('is refused when a separator may be read two ways, or does not group by three', () => {
    for (const written of [
      '1.250',
      '1,250',
      '1.25,50',
      '1.2500,50',
      '1,250,50',
      '1.250.50',
      '1.250,',
    ]) {
      expect(() => readMinor(written, 'amount'), written).toThrow(FinanceError);
    }
    expect(() => readMinor('-1.250,50', 'amount')).toThrow(FinanceError);
  });
});
