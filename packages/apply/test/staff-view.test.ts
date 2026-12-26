/**
 * Acceptance test 1 of docs/slices/P1-13.md (decisions 6, 7 and 27): the view of the staff table and its
 * address. `viewOf` reads an address and passes over what is out of form, `strictViewOf` refuses it,
 * `viewQuery` writes a view back in one order with its defaults left out, and `savedQuery` is the address a
 * saved view keeps.
 */
import { describe, expect, test } from 'vitest';

import {
  isNarrowed,
  savedQuery,
  strictViewOf,
  type View,
  viewOf,
  viewQuery,
} from '../src/staff/view.ts';

const SEASON = '11111111-2222-4333-8444-555555555555';
const OTHER_SEASON = '11111111-2222-4333-8444-666666666666';
const REGION_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const REGION_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const CHURCH = '0123456789abcdef';

const DEFAULT_COLUMNS = [
  'name',
  'status',
  'season',
  'region',
  'country',
  'church',
  'age',
  'flags',
  'submitted',
];

/** Every parameter of decision 7, and the two of docs/slices/P1-22.md, 3.4, with a value that is not its default. */
const FULL = [
  `season=${SEASON}`,
  'status=submitted',
  'status=waitlisted',
  `region=${REGION_A}`,
  'region=none',
  'country=RO',
  'country=ES',
  `church=${CHURCH}`,
  'age=under_18',
  'age=from_41',
  'flag=minor',
  'flag=dependents',
  'show=missing',
  'missing=travel',
  'missing=rules',
  'sort=-age',
  'cols=city',
  'cols=email',
  'page=7',
];

function view(query: string): View {
  return viewOf(new URLSearchParams(query));
}

function address(query: string): string {
  return viewQuery(view(query)).toString();
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

/** The columns beside the name, which is always shown and may or may not be listed. */
function chosen(of: View): string[] {
  return of.columns.filter((key) => key !== 'name');
}

describe('1. the address and the view', () => {
  test('an empty address is every sent application, the newest first, with the default columns', () => {
    const read = view('');
    expect(read.season).toBeUndefined();
    expect(read.status).toEqual([]);
    expect(read.region).toEqual([]);
    expect(read.country).toEqual([]);
    expect(read.church).toBeUndefined();
    expect(read.age).toEqual([]);
    expect(read.flag).toEqual([]);
    expect(read.sort).toEqual({ column: 'submitted', descending: true });
    expect(sorted(chosen(read))).toEqual(sorted(DEFAULT_COLUMNS.filter((key) => key !== 'name')));
    expect(read.page).toBe(1);
  });

  test('a full address is read whole', () => {
    const read = view(FULL.join('&'));
    expect(read.season).toBe(SEASON);
    expect(sorted(read.status)).toEqual(['submitted', 'waitlisted']);
    expect(sorted(read.region)).toEqual(sorted([REGION_A, 'none']));
    expect(sorted(read.country)).toEqual(['ES', 'RO']);
    expect(read.church).toBe(CHURCH);
    expect(sorted(read.age)).toEqual(['from_41', 'under_18']);
    expect(sorted(read.flag)).toEqual(['dependents', 'minor']);
    expect(read.show).toBe('missing');
    expect(read.missing).toEqual(['travel', 'rules']);
    expect(read.sort).toEqual({ column: 'age', descending: true });
    expect(sorted(chosen(read))).toEqual(['city', 'email']);
    expect(read.page).toBe(7);
  });

  test('a view written and read again is itself, for a view with every parameter', () => {
    const read = view(FULL.join('&'));
    expect(viewOf(viewQuery(read))).toEqual(read);
    expect([...new Set(viewQuery(read).keys())]).toHaveLength(11 + 1);
  });

  test('each parameter alone, written and read again, is itself and is in the address', () => {
    for (const one of FULL) {
      const read = view(one);
      expect(viewOf(viewQuery(read)), one).toEqual(read);
      expect(viewQuery(read).toString(), one).toBe(one);
    }
  });

  test('a view made of any mix of the parameters is itself once written and read', () => {
    // A generator of the test's own, so that a failure names an address that fails again.
    let state = 20_261_212;
    const next = (): number => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
    const pool = [
      ...FULL,
      'status=in_review',
      'status=accepted',
      'status=declined',
      'status=withdrawn',
      `region=${REGION_B}`,
      'country=DE',
      'age=from_18',
      'age=from_26',
      'flag=returning',
      'flag=consent_missing',
      'missing=contribution',
      'missing=guardian',
      'cols=name',
      'cols=season',
      'cols=status',
      'cols=phone',
    ];
    for (let round = 0; round < 300; round += 1) {
      const query = pool.filter(() => next() < 0.3).join('&');
      const read = view(query);
      const written = viewQuery(read);
      expect(viewOf(written), query).toEqual(read);
      expect(viewQuery(viewOf(written)).toString(), query).toBe(written.toString());
    }
  });

  test('defaults are left out of an address', () => {
    expect(address('')).toBe('');
    expect(address('sort=-submitted')).toBe('');
    expect(address('page=1')).toBe('');
    expect(address(DEFAULT_COLUMNS.map((key) => `cols=${key}`).join('&'))).toBe('');
  });
});

describe('1. two spellings of one view give one address', () => {
  test.each([
    ['the order of the parameters', FULL.join('&'), [...FULL].reverse().join('&')],
    ['repeated statuses', 'status=accepted&status=submitted', 'status=submitted&status=accepted'],
    ['a status twice', 'status=accepted', 'status=accepted&status=accepted'],
    [
      'the order of the regions',
      `region=${REGION_B}&region=none&region=${REGION_A}`,
      `region=none&region=${REGION_A}&region=${REGION_B}`,
    ],
    ['a region twice', 'region=none', 'region=none&region=none'],
    ['the order of the countries', 'country=RO&country=ES', 'country=ES&country=RO'],
    ['a country twice', 'country=RO', 'country=RO&country=RO'],
    ['the order of the bands', 'age=from_41&age=under_18', 'age=under_18&age=from_41'],
    ['the order of the flags', 'flag=returning&flag=minor', 'flag=minor&flag=returning'],
    [
      'the order of what is missing',
      'missing=rules&missing=travel',
      'missing=travel&missing=rules',
    ],
    ['a thing missing twice', 'missing=rules', 'missing=rules&missing=rules'],
    ['a column twice', 'cols=city', 'cols=city&cols=city'],
    ['the name named among the columns', 'cols=city', 'cols=name&cols=city'],
  ])('%s', (_what, one, other) => {
    expect(address(one)).not.toBe('');
    expect(address(other)).toBe(address(one));
    expect(view(other)).toEqual(view(one));
  });

  test('the order of the columns', () => {
    expect(address('cols=email&cols=city')).toBe(address('cols=city&cols=email'));
  });

  test('an id written in capitals is no second address of the same view', () => {
    expect(['', `season=${REGION_A}`]).toContain(address(`season=${REGION_A.toUpperCase()}`));
    expect(['', `region=${REGION_A}`]).toContain(address(`region=${REGION_A.toUpperCase()}`));
  });
});

/** One parameter out of its form each, as decision 7 gives the forms. */
const OUT_OF_FORM = [
  'season=summer',
  'season=none',
  `season=${SEASON}x`,
  `season=${SEASON}&season=${OTHER_SEASON}`,
  'status=draft',
  'status=Submitted',
  'region=all',
  `region=${REGION_A.slice(1)}`,
  'country=ro',
  'country=ROU',
  'country=ZZ',
  'church=0123456789ABCDEF',
  'church=0123456789abcde',
  'church=0123456789abcdef0',
  'church=Biserica',
  'age=18',
  'age=from_19',
  'flag=returnee',
  'flag=has_medical_needs',
  'show=everyone',
  'show=ready&show=missing',
  'missing=notes',
  'sort=flags',
  'sort=languages',
  'sort=email',
  'sort=--name',
  'sort=+name',
  'sort=medical',
  'cols=medical',
  'cols=pastor',
  'cols=notes',
  'page=0',
  'page=-1',
  'page=1.5',
  'page=10000',
  'page=two',
];

/** What a form of the table sends for a control left empty: no filter was asked for, so none is ignored. */
const LEFT_EMPTY = ['season=', 'status=', 'region=', 'country=', 'church=', 'cols=', 'page='];

describe('1. a value out of form', () => {
  test.each(LEFT_EMPTY)('%s, a control left empty, is absent in viewOf', (query) => {
    expect(view(query)).toEqual(view(''));
    expect(address(query)).toBe('');
  });

  test.each(OUT_OF_FORM)('%s is absent in viewOf', (query) => {
    expect(view(query)).toEqual(view(''));
    expect(address(query)).toBe('');
  });

  test.each(OUT_OF_FORM)('%s refuses in strictViewOf', (query) => {
    expect(strictViewOf(new URLSearchParams(query))).toBeUndefined();
  });

  test('a value in form beside one out of form stays', () => {
    expect(view('status=draft&status=accepted').status).toEqual(['accepted']);
    expect(view(`region=nowhere&region=${REGION_A}`).region).toEqual([REGION_A]);
    expect(chosen(view('cols=medical&cols=city'))).toEqual(['city']);
    expect(strictViewOf(new URLSearchParams('status=draft&status=accepted'))).toBeUndefined();
  });

  test('an address in form is the same view to strictViewOf', () => {
    for (const query of ['', FULL.join('&'), ...FULL]) {
      expect(strictViewOf(new URLSearchParams(query)), query).toEqual(view(query));
    }
    expect(strictViewOf(new URLSearchParams('page=9999'))?.page).toBe(9999);
  });

  test('"all" in the place of a season is every season, in form and out of an address', () => {
    expect(view('season=all&status=accepted')).toEqual(view('status=accepted'));
    expect(strictViewOf(new URLSearchParams('season=all'))).toEqual(view(''));
    expect(address('season=all')).toBe('');
  });

  test('a season in form that may name nothing is kept, never dropped', () => {
    expect(view(`season=${OTHER_SEASON}`).season).toBe(OTHER_SEASON);
  });

  test('a parameter nobody knows is passed over', () => {
    expect(view('team=north&status=accepted')).toEqual(view('status=accepted'));
    expect(address('team=north&status=accepted')).toBe('status=accepted');
  });
});

describe('1. the columns of a view', () => {
  test('with one season named, the season leaves the default columns and no other', () => {
    const read = view(`season=${SEASON}`);
    expect(sorted(chosen(read))).toEqual(
      sorted(DEFAULT_COLUMNS.filter((key) => key !== 'name' && key !== 'season')),
    );
    expect(viewQuery(read).toString()).toBe(`season=${SEASON}`);
  });

  test('a season column asked for stays beside a season named', () => {
    const read = view(`season=${SEASON}&cols=season&cols=city`);
    expect(sorted(chosen(read))).toEqual(['city', 'season']);
    expect(viewOf(viewQuery(read))).toEqual(read);
  });

  test('the whole default set asked for beside a season named keeps its season column', () => {
    const all = DEFAULT_COLUMNS.map((key) => `cols=${key}`).join('&');
    const read = view(`season=${SEASON}&${all}`);
    expect(chosen(read)).toContain('season');
    expect(chosen(viewOf(viewQuery(read)))).toContain('season');
  });

  test('the name alone is a choice of its own, not the default set', () => {
    const read = view('cols=name');
    expect(chosen(read)).toEqual([]);
    expect(viewQuery(read).toString()).not.toBe('');
    expect(chosen(viewOf(viewQuery(read)))).toEqual([]);
  });

  test('the name, where it is listed, is first', () => {
    for (const query of ['', 'cols=city&cols=name&cols=status', 'cols=name']) {
      expect([0, -1], query).toContain(view(query).columns.indexOf('name'));
    }
  });
});

describe('1. savedQuery', () => {
  test('holds neither page, lang, select, open nor done, and keeps the rest', () => {
    const query = [...FULL, 'lang=ro', 'select=page', 'open=notes', 'open=health', 'done=status'];
    const saved = new URLSearchParams(savedQuery(view(query.join('&'))));
    for (const left of ['page', 'lang', 'select', 'open', 'done']) {
      expect(saved.has(left), left).toBe(false);
    }
    expect(viewOf(saved)).toEqual({ ...view(FULL.join('&')), page: 1 });
  });

  test('is the same text for two spellings and for two pages of one view', () => {
    const saved = savedQuery(view(FULL.join('&')));
    expect(saved).not.toBe('');
    expect(savedQuery(view([...FULL].reverse().join('&')))).toBe(saved);
    expect(savedQuery(view(FULL.map((one) => one.replace('page=7', 'page=2')).join('&')))).toBe(
      saved,
    );
    expect(savedQuery(view('page=3&lang=es'))).toBe('');
  });
});

describe('isNarrowed', () => {
  test('a filter narrows a view; its order, its columns and its page do not', () => {
    for (const one of FULL) {
      const narrows = !/^(sort|cols|page)=/.test(one);
      expect(isNarrowed(view(one)), one).toBe(narrows);
    }
    expect(isNarrowed(view(''))).toBe(false);
  });
});
