/**
 * The plan of a season, posted in one form (docs/slices/P1-22.md, 3.6 "Edit the plan"; src/components/finance/actions.ts,
 * count-plan.ts), and the figures of the overview that are read, not written: the cash carried and the line of the
 * rates.
 */
import { translator } from '@platform/i18n';
import { FinanceError } from '@platform/season/finance/errors';
import { savePlan } from '@platform/season/finance/budget';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { performPlanAction } from '../src/components/finance/actions.ts';
import { hundredths } from '../src/components/finance/count-plan.ts';
import { rateLine } from '../src/components/finance/rates/line.ts';
import { carriedIn } from '../src/components/finance/season.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import { ORCHARD, SEASON } from './support/money-world.ts';

vi.mock('@platform/season/finance/budget', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  savePlan: vi.fn(),
}));

const CLIENT = { query: () => Promise.reject(new Error('The plan is written by savePlan alone')) };
const KIND = '5eed0005-0000-4000-8000-000000000001';
const post = (fields: Record<string, string>) =>
  performPlanAction(
    CLIENT,
    SEASON.id,
    new URLSearchParams({ action: 'plan.set', total: '12400', 'total-at': '4', ...fields }),
  );

beforeEach(() => {
  vi.mocked(savePlan).mockReset();
});

describe('performPlanAction', () => {
  test('reads the season’s sum, each team’s, the pot’s and each kind’s with the version it was read at', async () => {
    await expect(
      post({
        currency: 'EUR',
        note: ' For the summer ',
        [`team-${ORCHARD}`]: '1.500,50',
        [`team-${ORCHARD}-at`]: '2',
        'team-pot': '',
        'team-pot-at': '',
        [`kind-${KIND}`]: '300',
        [`kind-${KIND}-at`]: '1',
      }),
    ).resolves.toBe('plan.set');
    expect(savePlan).toHaveBeenCalledExactlyOnceWith(CLIENT, {
      season: SEASON.id,
      currency: 'EUR',
      totalMinor: 1_240_000,
      note: 'For the summer',
      reason: null,
      expected: 4,
      allocations: [
        { team: ORCHARD, amountMinor: 150_050, expected: 2 },
        // Nothing was typed for the pot, and nothing stands there: it has no sum.
        { team: null, amountMinor: null, expected: null },
      ],
      lines: [{ category: KIND, amountMinor: 30_000, expected: 1 }],
    });
  });

  test('every amount that is none is named at once, and nothing is written', async () => {
    const refused = post({ total: 'much', [`team-${ORCHARD}`]: '5x', [`kind-${KIND}`]: '-1' });
    await expect(refused).rejects.toBeInstanceOf(FinanceError);
    await expect(refused).rejects.toMatchObject({
      code: 'invalid',
      fields: ['total', `team-${ORCHARD}`, `kind-${KIND}`],
    });
    // One team's alone is enough.
    await expect(post({ [`team-${ORCHARD}`]: '5x' })).rejects.toMatchObject({
      fields: [`team-${ORCHARD}`],
    });
    expect(savePlan).not.toHaveBeenCalled();
  });

  test('takes no other action', async () => {
    await expect(post({ action: 'budget.set' })).rejects.toBeInstanceOf(UnknownAction);
  });
});

describe('hundredths, which counts while somebody types', () => {
  test.each([
    ['', 0],
    ['500', 50_000],
    ['500,5', 50_050],
    ['500.05', 50_005],
    ['1.234,50', 123_450],
    ['1,234.50', 123_450],
    [' 12 ', 1_200],
    ['12x', undefined],
    ['-3', undefined],
  ])('%s', (written, wanted) => {
    expect(hundredths(written)).toBe(wanted);
  });
});

describe('the figures beside the plan', () => {
  test('cash without a rate is told apart, by its currency, and counted in no sum', () => {
    const lei = (amountMinor: number) => ({ amountMinor, currency: 'MDL' as const });
    expect(
      carriedIn([
        { money: lei(100_000), minor: 5_714 },
        { money: { amountMinor: 200, currency: 'EUR' }, minor: undefined },
        { money: { amountMinor: 300, currency: 'EUR' }, minor: undefined },
      ]),
    ).toEqual({ minor: 5_714, unrated: [{ currency: 'EUR', amountMinor: 500 }] });
  });

  test('says what one unit of the plan’s currency is in the others, and only those that have a rate', () => {
    const t = translator('en');
    const rates = { USD: { mdlPerUnit: '17.5' }, RON: { mdlPerUnit: '3.8462' } };
    expect(rateLine(t, 'en', 'USD', rates)).toBe('$1 is 17.50\u00a0MDL, 4.55\u00a0RON');
    // A leu is too little to count by.
    expect(rateLine(t, 'en', 'MDL', { EUR: { mdlPerUnit: '19.91' } })).toBe('€1 is 19.91\u00a0MDL');
    expect(rateLine(t, 'en', 'USD', {})).toBeUndefined();
  });
});
