import { translator } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { receiptErrorText } from '../src/components/finance/words.ts';

// docs/hardening.md, "P3-02 — receipt capture": `?error=receipt.<code>` leads back to a form of the money
// pages. A code of the receipt endpoints reads as its own words, a refusal of the finance rules as the words
// of that refusal, and anything else as nothing.

const t = translator('en');

describe('?error=receipt.<code> maps to its own words or to a finance refusal; unknown codes show nothing', () => {
  test.each(['type', 'empty', 'code', 'place', 'failed'])(
    'receipt.%s reads as the words of the receipt endpoints',
    (code) => {
      const words = receiptErrorText(t, `receipt.${code}`);
      expect(words).toBe(t(`finance.receipt.error.${code}` as 'finance.receipt.error.type'));
      expect(words).not.toBe('');
    },
  );

  test('a refusal of the rules reads as its refusal, apart from the words of the endpoints', () => {
    expect(receiptErrorText(t, 'receipt.full')).toBe(t('finance.refused.full'));
    expect(receiptErrorText(t, 'receipt.not_yours')).toBe(t('finance.refused.not_yours'));
    expect(receiptErrorText(t, 'receipt.full')).not.toBe(receiptErrorText(t, 'receipt.type'));
  });

  test.each([
    ['null', null],
    ['no prefix', 'type'],
    ['another prefix', 'upload.type'],
    ['an unknown code', 'receipt.nothing'],
    ['an empty code', 'receipt.'],
    ['a name every object carries', 'receipt.constructor'],
    ['a name every object carries, as a prototype', 'receipt.__proto__'],
    ['the form refusal, which has no page of its own', 'receipt.form'],
    ['the server failure code of the refusals', 'receipt.toString'],
  ])('shows nothing for %s', (_name, value) => {
    expect(receiptErrorText(t, value)).toBeUndefined();
  });
});
