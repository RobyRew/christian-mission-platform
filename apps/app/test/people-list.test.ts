// The rules behind the list of people that need no database (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, section
// 4): where an address saved before leads on, which season an address names, what an address may ask that its reader
// may not know, and what the export holds then. The frame and the reads are stand-ins; every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';

import { parseExport } from '../src/components/applications/actions.ts';
import { leadOn, tableAddress, ticksOf } from '../src/components/applications/paths.ts';
import {
  type Beside,
  heldBy,
  knownOf,
  owes,
  peopleView,
  toldOf,
} from '../src/components/applications/people.ts';
import { panelFrame } from '../src/panel/season.ts';
import { asStaff } from '../src/staff.ts';
import { LAST_YEAR, THIS_YEAR } from './support/shell-world.ts';

vi.mock('../src/panel/season.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, panelFrame: vi.fn() };
});
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, asStaff: vi.fn() };
});

const SEASON = PLACES.seasonA;
const at = (path: string): URL => new URL(path, 'https://app.example.org');
const viewIn = (query: string) => viewOf(new URLSearchParams(query));
const WHERE = { requestId: 'example-request', page: 'applications.list' };

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const KNOWN: Beside = {
  teams: new Map([['person-1', {} as never]]),
  contributions: new Map([
    ['application-1', { state: 'pending', expected: { amountMinor: 50_000, currency: 'RON' } }],
    ['application-2', { state: 'paid', expected: { amountMinor: 50_000, currency: 'RON' } }],
  ]) as never,
};
const UNKNOWN: Beside = { teams: null, contributions: null };

beforeEach(() => {
  vi.resetAllMocks();
});

describe('an address of the list from before', () => {
  test.each([
    ['alone is the season in the frame', '', '/people'],
    [
      'that narrowed no season was of every season',
      '?status=submitted',
      '/people?season=all&status=submitted',
    ],
    [
      'of a season keeps it',
      `?season=${SEASON}&status=submitted`,
      `/people?season=${SEASON}&status=submitted`,
    ],
    [
      'with a season by its slug keeps the word',
      '?season=example-2027',
      '/people?season=example-2027',
    ],
    [
      'with columns of its own keeps them',
      `?season=${SEASON}&cols=status&cols=church`,
      `/people?season=${SEASON}&cols=status&cols=church`,
    ],
    ['keeps the language', '?lang=ro', '/people?lang=ro'],
  ])('%s', (_, query, to) => {
    expect(leadOn(at(`/admin/applications${query}`))).toBe(to);
  });

  test('takes what it is led on for', () => {
    expect(leadOn(at('/admin/applications/export?status=accepted'), { export: '1' })).toBe(
      '/people?season=all&status=accepted&export=1',
    );
  });
});

test('a list of every season says so in the addresses it makes, and one of a season names it', () => {
  expect(tableAddress(at('/people?season=all'), viewIn('status=accepted'))).toBe(
    '/people?season=all&status=accepted',
  );
  expect(tableAddress(at('/people'), viewIn(`season=${SEASON}&show=missing`))).toBe(
    `/people?season=${SEASON}&show=missing`,
  );
});

test('an address of ticked people holds those in form, each once and fifty at most, and never everybody', () => {
  const id = (number: number) => `5eed0b2a-0000-4000-8000-${String(number).padStart(12, '0')}`;
  expect(ticksOf(at('/people?export=1'))).toBeUndefined();
  expect(ticksOf(at(`/people?tick=${id(1)}&tick=${id(1).toUpperCase()}&tick=all`))).toEqual([
    id(1),
  ]);
  // None in form is nobody, not a list of its own accord: the page opens no sheet for it.
  expect(ticksOf(at('/people?tick=all'))).toEqual([]);
  const many = Array.from({ length: 60 }, (_, index) => `tick=${id(index)}`).join('&');
  expect(ticksOf(at(`/people?${many}`))).toHaveLength(50);
});

describe('the season of an address', () => {
  const frame = { ...THIS_YEAR, days: THIS_YEAR };
  const other = { ...LAST_YEAR, days: LAST_YEAR };
  const read = async (query: string) => {
    vi.mocked(panelFrame).mockResolvedValue({ season: frame, seasons: [frame, other] } as never);
    const { view, season } = await peopleView({} as never, {} as never, at(`/people${query}`));
    return [view.season, season?.id];
  };

  test.each([
    ['is that of the frame when it says nothing', '', [THIS_YEAR.id, THIS_YEAR.id]],
    ['is the one it names by its id', `?season=${LAST_YEAR.id}`, [LAST_YEAR.id, LAST_YEAR.id]],
    ['is the one it names by its slug', '?season=example-2026', [LAST_YEAR.id, LAST_YEAR.id]],
    ['is every season for "all"', '?season=all', [undefined, undefined]],
    [
      'is that of the frame for a word that is none',
      '?season=example',
      [THIS_YEAR.id, THIS_YEAR.id],
    ],
  ])('%s', async (_, query, expected) => {
    expect(await read(query)).toEqual(expected);
  });

  test('posted by the sheet is the one the frame is read with', async () => {
    vi.mocked(panelFrame).mockResolvedValue({ season: frame, seasons: [frame, other] } as never);
    const url = at(`/admin/applications?season=${THIS_YEAR.id}`);
    const query = new URLSearchParams({ season: LAST_YEAR.id, filters: 'yes' });
    const { season } = await peopleView({} as never, {} as never, url, query);
    expect(season?.id).toBe(LAST_YEAR.id);
    expect(vi.mocked(panelFrame).mock.calls[0]?.[3].searchParams.get('season')).toBe(LAST_YEAR.id);
  });

  test('stays that of an id out of reach, whose list is empty: never another one in its place', async () => {
    const unknown = '5ca1e000-0000-4000-8000-0000000000ff';
    expect(await read(`?season=${unknown}`)).toEqual([unknown, undefined]);
  });
});

describe('what an address asks', () => {
  test('is told whole to whoever reads the teams and the contributions', () => {
    const view = viewIn(`season=${SEASON}&show=teamless&missing=contribution&missing=travel`);
    expect(toldOf(view, KNOWN)).toEqual(view);
  });

  test('loses what the reader may not know, and keeps the rest', () => {
    const told = toldOf(
      viewIn(`season=${SEASON}&show=teamless&missing=contribution&missing=travel&status=accepted`),
      UNKNOWN,
    );
    expect(told.show).toBeUndefined();
    expect(told.missing).toEqual(['travel']);
    expect(told.status).toEqual(['accepted']);
  });

  test('loses the groups of a season over every season', () => {
    expect(toldOf(viewIn('show=ready&missing=travel'), KNOWN)).not.toMatchObject({ show: 'ready' });
    expect(toldOf(viewIn('missing=travel'), KNOWN).missing).toBeUndefined();
    expect(toldOf(viewIn('show=decide'), KNOWN).show).toBe('decide');
  });

  test('counts as owing a pending contribution of a known amount only', () => {
    const of = (state: string, amountMinor: number | null) =>
      owes({
        state,
        expected: amountMinor === null ? null : { amountMinor, currency: 'RON' },
      } as never);
    expect(of('pending', 50_000)).toBe(true);
    expect([of('pending', null), of('pending', 0), of('paid', 50_000)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(knownOf(KNOWN)).toEqual({ placed: ['person-1'], owing: ['application-1'] });
    expect(knownOf(UNKNOWN)).toEqual({ placed: undefined, owing: undefined });
  });
});

describe('the export of a list that names a group', () => {
  /** The read is a stand-in, which asks nothing of it. */
  const pool = undefined as never;
  const director = (): Actor => ({ ...persona('director'), secondFactor: true });

  test('is held to those of the group, read under the permission of the list', async () => {
    vi.mocked(asStaff).mockImplementation(
      (_pool, _actor, permission) =>
        Promise.resolve(
          permission === 'applications.read' ? ['application-1'] : new Map(),
        ) as never,
    );
    expect(await heldBy(pool, director(), viewIn(`season=${SEASON}&show=missing`), WHERE)).toEqual([
      'application-1',
    ]);
    expect(await heldBy(pool, director(), viewIn(`season=${SEASON}`), WHERE)).toBeUndefined();
  });

  test('is of nobody when it names what the reader may not know: a filter left out would hold more', async () => {
    vi.mocked(asStaff).mockImplementation((_pool: unknown, _actor: unknown, permission: string) =>
      permission === 'applications.read'
        ? Promise.resolve(['application-1'])
        : Promise.reject(new Error('Not read')),
    );
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await heldBy(pool, director(), viewIn(`season=${SEASON}&show=teamless`), WHERE)).toEqual(
      [],
    );
    expect(
      await heldBy(pool, director(), viewIn(`season=${SEASON}&missing=contribution`), WHERE),
    ).toEqual([]);
    expect(await heldBy(pool, director(), viewIn('show=ready'), WHERE)).toEqual([]);
  });
});

test('the columns of an export are those of its choice, and those ticked by hand for the empty one', () => {
  const post = (query: string) => parseExport(new URLSearchParams(query)).columns;
  expect(post('format=csv&separator=,&columns=name,status&column=email')).toEqual([
    'name',
    'status',
  ]);
  expect(post('format=csv&separator=,&columns=&column=name&column=email')).toEqual([
    'name',
    'email',
  ]);
});
