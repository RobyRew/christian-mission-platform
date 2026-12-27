// The contributions of a season as their view reckons them (src/components/finance/contributions/; docs/slices/P1-22.md,
// 3.6): the four chips, whom no sum is asked of, what came and what is to come in each currency, whom one press
// reminds, what a press posts, and what an address of the view says. Every name and sum is invented.
import { describe, expect, test } from 'vitest';

import { TripError } from '@platform/apply/trip/errors';
import { translator } from '@platform/i18n';

import {
  groupsOf,
  inRegion,
  regionsAmong,
  remindedOn,
  sumsOf,
  toRemind,
} from '../src/components/finance/contributions/groups.ts';
import { itemOf, itemsOf } from '../src/components/finance/contributions/items.ts';
import {
  contributionsAddress,
  namedIn,
  PAID,
  shownOf,
} from '../src/components/finance/contributions/paths.ts';
import { sumText } from '../src/components/finance/contributions/ticked-sum.ts';
import { paidText, togetherText } from '../src/components/finance/contributions/words.ts';
import {
  DARIA,
  EAST,
  idOf,
  ILINCA,
  JOEL,
  LINA,
  MIHAI,
  NOEMI,
  OWN,
  PAVEL,
  RADU,
  REMINDED,
  ROWS,
  RUTH,
  SARA,
  TOMAS,
  WEST,
} from './support/contributions-world.ts';

const SEASON = idOf(900);

describe('the chips', () => {
  test('hold each person once, and whoever is asked no sum is not among those who still have to pay', () => {
    const groups = groupsOf(ROWS);
    expect(groups.pending).toEqual([DARIA, TOMAS, ILINCA, OWN, PAVEL]);
    expect(groups.wish).toEqual([LINA, JOEL]);
    expect(groups.scholarship).toEqual([NOEMI]);
    expect(groups.waived).toEqual([MIHAI]);
    const all = Object.values(groups).flat();
    expect(new Set(all).size).toBe(ROWS.length);
    expect(all).toHaveLength(ROWS.length);
  });

  test('have whoever was marked last first, but for those who still have to pay', () => {
    expect(groupsOf(ROWS).paid).toEqual([SARA, RADU, RUTH]);
  });
});

describe('the sums', () => {
  test('are one for each currency, what came with what was paid and not with what it costs today', () => {
    expect(sumsOf(groupsOf(ROWS))).toEqual([
      { currency: 'EUR', toComeMinor: 12_000, cameMinor: 12_000, from: 1 },
      // Sara paid 500 before the price became 700.
      { currency: 'RON', toComeMinor: 175_000, cameMinor: 100_000, from: 2 },
    ]);
  });

  test('count neither a scholarship, nor who is waived, nor a gift nobody wrote down', () => {
    expect(sumsOf(groupsOf([NOEMI, MIHAI, LINA, { ...LINA, state: 'paid' }]))).toEqual([]);
  });

  test('of a list are said side by side, by the script as by the page', () => {
    const amounts = [
      { amountMinor: 100_000, currency: 'RON' },
      { amountMinor: 12_050, currency: 'EUR' },
      { amountMinor: 25_000, currency: 'RON' },
    ];
    expect(togetherText('en', amounts)).toBe('120.50 EUR and 1,250 RON');
    for (const locale of ['en', 'ro', 'es'] as const) {
      const text = sumText(
        locale === 'en' ? 'en-GB' : locale,
        amounts.map(({ amountMinor, currency }) => ({ minor: amountMinor, currency })),
      );
      expect(text.replaceAll('\u00a0', ' ')).toBe(
        togetherText(locale, amounts).replaceAll('\u00a0', ' '),
      );
    }
    expect(sumText('en', [])).toBe('');
  });
});

describe('the regions', () => {
  test('to narrow to are those there are people of, and none is one of them', () => {
    expect(regionsAmong(ROWS).sort()).toEqual([EAST, WEST, 'none'].sort());
    expect(inRegion(ROWS, WEST)).toEqual([TOMAS, RUTH]);
    expect(inRegion(ROWS, 'none')).toEqual([LINA, JOEL]);
    expect(inRegion(ROWS, undefined)).toHaveLength(ROWS.length);
  });
});

describe('one press reminds', () => {
  const reminded = remindedOn(REMINDED);
  const isToday = (at: Date): boolean => at.toISOString().startsWith('2027-05-01');

  test('whoever was never reminded first, then the longest ago, and nobody twice in a day', () => {
    const rows = [ILINCA, TOMAS, DARIA, PAVEL];
    expect(toRemind(rows, reminded, 50, () => false)).toEqual(
      [DARIA, PAVEL, TOMAS, ILINCA].map(({ application }) => application),
    );
    expect(toRemind(rows, reminded, 50, isToday)).not.toContain(ILINCA.application);
  });

  test('as many as one post takes', () => {
    expect(toRemind([DARIA, PAVEL, TOMAS], reminded, 2, () => false)).toHaveLength(2);
  });
});

describe('what a box or a button posts', () => {
  const form = (...items: string[]): URLSearchParams =>
    new URLSearchParams(items.map((item) => ['item', item]));

  test('is the application with the version it was read with, or without one', () => {
    expect(itemsOf(form(itemOf(TOMAS), itemOf(DARIA)))).toEqual([
      { application: TOMAS.application, expected: 2 },
      { application: DARIA.application, expected: null },
    ]);
  });

  test.each([
    ['nobody', []],
    ['more than one post takes', Array.from({ length: 51 }, (_, index) => `${idOf(index)}:1`)],
    ['somebody twice', [itemOf(TOMAS), `${TOMAS.application}:7`]],
    ['no version sign', [TOMAS.application]],
    ['a version of nought', [`${TOMAS.application}:0`]],
    ['no id', ['somebody:1']],
  ])('is refused when it names %s', (_, items) => {
    expect(() => itemsOf(form(...items))).toThrow(TripError);
  });
});

describe('an address of the view', () => {
  const url = new URL('https://app.example.org/money/contributions?lang=ro');

  test('names what differs: the season when it was chosen, another chip, a region', () => {
    expect(contributionsAddress(url, { id: SEASON, carried: false })).toBe(
      '/money/contributions?lang=ro',
    );
    expect(
      contributionsAddress(url, { id: SEASON, carried: true }, { state: 'paid', region: WEST }),
    ).toBe(`/money/contributions?season=${SEASON}&state=paid&region=${WEST}&lang=ro`);
  });

  test('that names no chip, or every state as the old list did, is that of whoever still has to pay', () => {
    expect(shownOf(new URLSearchParams()).state).toBe('pending');
    expect(shownOf(new URLSearchParams('state=all')).state).toBe('pending');
    expect(shownOf(new URLSearchParams('state=waived')).state).toBe('waived');
  });

  test('names those just marked by id, each once, and nothing else it was given', () => {
    const after = new URL(
      `https://app.example.org/?paid=${DARIA.application},x,${DARIA.application}`,
    );
    expect(namedIn(after, PAID)).toEqual([DARIA.application]);
  });
});

test('the line after a mark says one by name and several by number, with what they paid', () => {
  const t = translator('en');
  expect(paidText(t, 'en', [RADU])).toBe('Radu Dobrin is marked paid, 500 RON.');
  expect(paidText(t, 'en', [RADU, SARA, RUTH])).toBe(
    '3 people are marked paid, 120 EUR and 1,000 RON.',
  );
  // Of a gift nobody wrote a sum for there is none to say.
  expect(paidText(t, 'en', [{ ...LINA, state: 'paid' }])).toBe(t('trip.done.contribution'));
});
