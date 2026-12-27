// Hardening review H2, P3-04.3: the season an export names. `askedMoneySeason` gives the asked season only
// when it is listed; the export used `chosenMoneySeason`, which answers a season out of the list with the
// featured one, and so gave another season's file. `chosenMoneySeason` keeps that fallback for the pages
// that only read. Every id and name is invented.
import { describe, expect, test } from 'vitest';

import { askedMoneySeason, chosenMoneySeason, type MoneySeason } from '../src/finance/money.ts';

const LISTED: MoneySeason = {
  id: '5eed0304-0000-4000-8000-00000000000a',
  slug: 'season-listed',
  name: { en: 'Listed season' },
  state: 'in_mission',
  featured: false,
};
const FEATURED: MoneySeason = {
  id: '5eed0304-0000-4000-8000-00000000000b',
  slug: 'season-featured',
  name: { en: 'Featured season' },
  state: 'in_mission',
  featured: true,
};
const OUT_OF_REACH = '5eed0304-0000-4000-8000-00000000000c';
const SEASONS = [LISTED, FEATURED];

describe('askedMoneySeason', () => {
  test('gives the asked season when it is listed', () => {
    expect(askedMoneySeason(SEASONS, LISTED.id)).toBe(LISTED);
    expect(askedMoneySeason(SEASONS, LISTED.id.toUpperCase())).toBe(LISTED);
  });

  test('gives nothing for an asked season out of the list, not the featured one', () => {
    expect(askedMoneySeason(SEASONS, OUT_OF_REACH)).toBeUndefined();
    expect(askedMoneySeason(SEASONS, 'no-id')).toBeUndefined();
    expect(askedMoneySeason([], OUT_OF_REACH)).toBeUndefined();
  });

  test('falls back as a page does only for an address that asks no season', () => {
    expect(askedMoneySeason(SEASONS, null)).toBe(FEATURED);
    expect(askedMoneySeason([], null)).toBeUndefined();
  });
});

describe('chosenMoneySeason', () => {
  test('keeps its fallback to the featured season for the pages that only read', () => {
    expect(chosenMoneySeason(SEASONS, OUT_OF_REACH)).toBe(FEATURED);
    expect(chosenMoneySeason(SEASONS, LISTED.id)).toBe(LISTED);
    // The frame reads `?season=` by its slug too, and what stands under it is of the season it says.
    expect(chosenMoneySeason(SEASONS, LISTED.slug)).toBe(LISTED);
  });
});
