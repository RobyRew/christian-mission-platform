/**
 * Acceptance tests 23 and 24 of docs/slices/P1-13.md (decisions 2, 6, 7 and 8): the rows of the staff table,
 * its filters, its orders, its counts, and the search by a typed text, against applications written for each
 * of them. Every reading runs in a context made from the reader's actor for `applications.read`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { COLUMNS } from '../src/staff/columns.ts';
import { filterChoices, listApplications, searchApplications } from '../src/staff/list.ts';
import {
  NOBODY,
  type Row,
  type RowsSeason,
  type RowSpec,
  insertMany,
  insertRow,
  seedRowsSeason,
  viewAt,
} from './staff-rows.ts';
import {
  type Places,
  asStaff,
  insertNote,
  moveFirstDay,
  newMarks,
  sealGroups,
  seedRegions,
  seedStaff,
  staffErrorOf,
} from './staff-support.ts';
import { LONG_TIMEOUT, type World, adminRow, adminRows, makeWorld, seedPerson } from './support.ts';

let world: World;
let places: Places;
let director: string;

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  director = await seedStaff(world, [{ role: 'director' }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

type Listed = Awaited<ReturnType<typeof listApplications>>;

function list(query: string, by = director): Promise<Listed> {
  return asStaff(world, by, 'applications.read', (client) =>
    listApplications(client, viewAt(query)),
  );
}

function search(text: string, query = '', by = director): ReturnType<typeof searchApplications> {
  return asStaff(world, by, 'applications.read', (client) =>
    searchApplications(client, viewAt(query), text),
  );
}

/** The names the rows of a set were given, for a failure that can be read. */
class Named {
  readonly ids = new Map<string, string>();

  async add(name: string, spec: RowSpec): Promise<Row> {
    const row = await insertRow(world, spec);
    this.ids.set(row.id, name);
    return row;
  }

  of(rows: readonly { id: string }[]): string[] {
    return rows.map((row) => this.ids.get(row.id) ?? 'a row of no test');
  }

  set(rows: readonly { id: string }[]): string[] {
    return this.of(rows).sort();
  }
}

/** The key the address of a church filter holds, as the database writes it. */
async function churchKey(church: string): Promise<string> {
  const row = await adminRow<{ key: string }>(world, 'select church_key($1) as key', [church]);
  return row.key;
}

// ---------------------------------------------------------------------------------------------------------
// 23: what a row shows
// ---------------------------------------------------------------------------------------------------------

describe('23. a row of the list', () => {
  test(
    'shows the answers as they were sent, the age, the flags, and the columns asked for',
    async () => {
      const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const row = await insertRow(world, {
        season,
        status: 'in_review',
        birthDate: '2013-01-02',
        givenName: 'Țuțeana',
        familyName: 'Exemplu-Unu',
        city: 'Câmpulung Exemplu',
        church: 'Biserica  Șase Exemplu',
        dependents: [
          { name: 'Mia Example', age: 3, size: '2-4' },
          { name: 'Leo Example', age: 10, size: '9-11' },
        ],
        submittedAt: '2029-11-02T08:00:00Z',
        updatedAt: '2029-11-05T09:30:00Z',
      });
      const every = COLUMNS.map((column) => `cols=${column.key}`).join('&');
      const { rows, total } = await list(`season=${season.id}&${every}`);
      expect(total).toBe(1);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: row.id,
        version: row.version,
        status: 'in_review',
        season: season.id,
        givenName: 'Țuțeana',
        familyName: 'Exemplu-Unu',
        region: places.regionA,
        country: 'RO',
        city: 'Câmpulung Exemplu',
        church: 'Biserica  Șase Exemplu',
        age: 17,
        minor: true,
        consentMissing: true,
        returning: false,
        dependents: 2,
        submittedAt: new Date('2029-11-02T08:00:00Z'),
        updatedAt: new Date('2029-11-05T09:30:00Z'),
        own: false,
        languages: ['ro', 'en'],
        tshirt: ['m', 'fitted'],
        email: row.email,
        phone: '+40722123456',
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'holds no address and no phone unless their columns are asked for, and no address that is not verified',
    async () => {
      const season = await seedRowsSeason(world);
      const row = await insertRow(world, { season, verified: false });
      const plain = await list(`season=${season.id}`);
      expect(plain.rows).toHaveLength(1);
      expect(JSON.stringify(plain.rows)).not.toContain(row.email);
      expect(JSON.stringify(plain.rows)).not.toContain('+40722123456');
      const asked = await list(`season=${season.id}&cols=email&cols=phone`);
      expect(asked.rows[0]?.email).toBeNull();
      expect(asked.rows[0]?.phone).toBe('+40722123456');
    },
    LONG_TIMEOUT,
  );

  test(
    'holds no answer a column does not show',
    async () => {
      const season = await seedRowsSeason(world);
      await insertRow(world, { season, core: { service: 'Quorvalin service' } });
      const every = COLUMNS.map((column) => `cols=${column.key}`).join('&');
      const { rows } = await list(`season=${season.id}&${every}`);
      expect(rows).toHaveLength(1);
      const text = JSON.stringify(rows);
      for (const hidden of ['Quorvalin', 'Maria Example', '+40733555012', 'Stored']) {
        expect(text).not.toContain(hidden);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    "marks the reader's own application, and shows no draft",
    async () => {
      const season = await seedRowsSeason(world);
      const reader = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
      const named = new Named();
      await named.add('own', { season, person: reader });
      await named.add('other', { season });
      await named.add('draft', { season, status: 'draft' });
      const { rows, total } = await list('', reader);
      expect(named.set(rows)).toEqual(['other', 'own']);
      expect(total).toBe(2);
      expect(named.of(rows.filter((row) => row.own))).toEqual(['own']);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 23: the age
// ---------------------------------------------------------------------------------------------------------

describe('23. the age and its bands', () => {
  test(
    'the bands at 17, 18, 25, 26, 40 and 41 on the first day, to the day',
    async () => {
      const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const named = new Named();
      const births = {
        '17': '2012-03-16',
        '18': '2012-03-15',
        '25': '2004-03-16',
        '26': '2004-03-15',
        '40': '1989-03-16',
        '41': '1989-03-15',
        none: null,
      } as const;
      for (const [name, birthDate] of Object.entries(births)) {
        await named.add(name, { season, birthDate });
      }
      const at = `season=${season.id}`;
      const all = await list(at);
      for (const row of all.rows) {
        const name = named.of([row])[0] ?? '';
        expect(row.age, name).toBe(name === 'none' ? null : Number(name));
        expect(row.minor, name).toBe(name === '17');
      }
      expect(named.set((await list(`${at}&age=under_18`)).rows)).toEqual(['17']);
      expect(named.set((await list(`${at}&age=from_18`)).rows)).toEqual(['18', '25']);
      expect(named.set((await list(`${at}&age=from_26`)).rows)).toEqual(['26', '40']);
      expect(named.set((await list(`${at}&age=from_41`)).rows)).toEqual(['41']);
      expect(named.set((await list(`${at}&age=from_41&age=under_18`)).rows)).toEqual(['17', '41']);
      expect(all.total).toBe(7);
    },
    LONG_TIMEOUT,
  );

  test(
    'a birthday of 29 February turns on 1 March in a common year',
    async () => {
      const eve = await seedRowsSeason(world, { startsOn: '2030-02-28' });
      const day = await seedRowsSeason(world, { startsOn: '2030-03-01' });
      const leap = await seedRowsSeason(world, { startsOn: '2032-02-29' });
      const expected: [RowsSeason, string, number, string][] = [
        [eve, '2012-02-29', 17, 'under_18'],
        [day, '2012-02-29', 18, 'from_18'],
        [eve, '2004-02-29', 25, 'from_18'],
        [day, '2004-02-29', 26, 'from_26'],
        [leap, '2012-02-29', 20, 'from_18'],
      ];
      for (const [season, birthDate, age, band] of expected) {
        const row = await insertRow(world, { season, birthDate });
        const { rows } = await list(`season=${season.id}&age=${band}`);
        expect(rows.find((each) => each.id === row.id)?.age, `${birthDate} ${band}`).toBe(age);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'is computed at reading: a first day moved after the sending moves the age, the band and the flag',
    async () => {
      const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const row = await insertRow(world, { season, birthDate: '2012-03-15' });
      const at = `season=${season.id}`;
      expect((await list(at)).rows[0]).toMatchObject({ age: 18, minor: false });
      expect((await list(`${at}&flag=minor`)).total).toBe(0);

      await moveFirstDay(world, season.id, '2030-03-14', director);

      expect((await list(at)).rows[0]).toMatchObject({
        id: row.id,
        age: 17,
        minor: true,
        consentMissing: true,
      });
      expect((await list(`${at}&flag=minor`)).total).toBe(1);
      expect((await list(`${at}&flag=consent_missing`)).total).toBe(1);
      expect((await list(`${at}&age=under_18`)).total).toBe(1);
      expect((await list(`${at}&age=from_18`)).total).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season without a first day gives no age, and its rows are in no band',
    async () => {
      const season = await seedRowsSeason(world, { startsOn: null });
      await insertRow(world, { season, birthDate: '2012-03-15' });
      const at = `season=${season.id}`;
      expect((await list(at)).rows).toMatchObject([{ age: null, minor: false }]);
      for (const band of ['under_18', 'from_18', 'from_26', 'from_41']) {
        expect((await list(`${at}&age=${band}`)).total, band).toBe(0);
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 23: the flags
// ---------------------------------------------------------------------------------------------------------

describe('23. the flags', () => {
  test(
    'each alone, and all that are asked for must hold',
    async () => {
      const earlier = await seedRowsSeason(world);
      const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const named = new Named();
      const YOUNG = '2014-01-01';
      const child = [{ name: 'Mia Example', age: 3, size: '2-4' }];
      const yes = { processing: true, rules: true };

      await named.add('adult', { season });
      await named.add('minor', { season, birthDate: YOUNG });
      await named.add('minor with consent', { season, birthDate: YOUNG, consents: [yes] });
      await named.add('minor, consent taken back', {
        season,
        birthDate: YOUNG,
        consents: [yes, { processing: false, rules: true }],
      });
      await named.add('minor, refused then given', {
        season,
        birthDate: YOUNG,
        consents: [{ processing: false, rules: false }, yes],
      });
      await named.add('minor, half a consent', {
        season,
        birthDate: YOUNG,
        consents: [{ processing: true }],
      });
      await named.add('with a child', { season, dependents: child });
      const back = await insertRow(world, { season: earlier });
      await named.add('returning', { season, person: back.person });
      const young = await insertRow(world, { season: earlier });
      await named.add('all four', {
        season,
        person: young.person,
        birthDate: YOUNG,
        dependents: child,
      });

      const missing = ['minor', 'minor, consent taken back', 'minor, half a consent', 'all four'];
      const minors = [...missing, 'minor with consent', 'minor, refused then given'];
      const at = (flags: string[]) =>
        `season=${season.id}${flags.map((flag) => `&flag=${flag}`).join('')}`;
      const cases: [string[], string[]][] = [
        [['minor'], minors],
        [['consent_missing'], missing],
        [['returning'], ['returning', 'all four']],
        [['dependents'], ['with a child', 'all four']],
        [['minor', 'consent_missing'], missing],
        [['minor', 'returning'], ['all four']],
        [['returning', 'dependents'], ['all four']],
        [['minor', 'consent_missing', 'returning', 'dependents'], ['all four']],
      ];
      for (const [flags, expected] of cases) {
        const { rows, total } = await list(at(flags));
        expect(named.set(rows), flags.join(' ')).toEqual([...expected].sort());
        expect(total, flags.join(' ')).toBe(expected.length);
      }

      for (const row of (await list(at([]))).rows) {
        const name = named.of([row])[0] ?? '';
        expect(row.minor, name).toBe(minors.includes(name));
        expect(row.consentMissing, name).toBe(missing.includes(name));
        expect(row.returning, name).toBe(['returning', 'all four'].includes(name));
        expect(row.dependents, name).toBe(['with a child', 'all four'].includes(name) ? 1 : 0);
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 23: the other filters, and all of them together
// ---------------------------------------------------------------------------------------------------------

describe('23. the filters', () => {
  test(
    'season, status, region, country and church, each alone',
    async () => {
      const one = await seedRowsSeason(world);
      const two = await seedRowsSeason(world);
      const reader = await seedStaff(world, [
        { role: 'coordinator', season: one.id },
        { role: 'coordinator', season: two.id },
      ]);
      const named = new Named();
      await named.add('a', { season: one, country: 'RO', church: 'Biserica  Șase Exemplu' });
      await named.add('b', {
        season: one,
        country: 'ES',
        status: 'accepted',
        church: 'biserica sase exemplu',
      });
      await named.add('c', {
        season: two,
        country: 'DE',
        status: 'declined',
        church: 'Altă Biserică',
      });
      await named.add('d', { season: two, country: 'AT', status: 'withdrawn', church: null });

      const key = await churchKey('BISERICA SASE EXEMPLU');
      const cases: [string, string[]][] = [
        ['', ['a', 'b', 'c', 'd']],
        [`season=${one.id}`, ['a', 'b']],
        [`season=${two.id}`, ['c', 'd']],
        ['status=accepted', ['b']],
        ['status=accepted&status=withdrawn', ['b', 'd']],
        [`region=${places.regionA}`, ['a']],
        [`region=${places.regionB}`, ['b']],
        ['region=none', ['c', 'd']],
        [`region=none&region=${places.regionA}`, ['a', 'c', 'd']],
        ['country=DE', ['c']],
        ['country=DE&country=RO', ['a', 'c']],
        [`church=${key}`, ['a', 'b']],
        [`church=${await churchKey('Altă Biserică')}`, ['c']],
        ['church=0000000000000000', []],
      ];
      for (const [query, expected] of cases) {
        const { rows, total } = await list(query, reader);
        expect(named.set(rows), query).toEqual(expected);
        expect(total, query).toBe(expected.length);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'all together give the one row that meets each of them, beside rows that miss one',
    async () => {
      const earlier = await seedRowsSeason(world);
      const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const other = await seedRowsSeason(world, { startsOn: '2030-03-15' });
      const named = new Named();
      const before = async (): Promise<string> =>
        (await insertRow(world, { season: earlier })).person;
      const whole = async (): Promise<RowSpec> => ({
        season,
        person: await before(),
        status: 'in_review',
        country: 'RO',
        church: 'Biserica Unică Exemplu',
        birthDate: '2014-01-01',
        dependents: [{ name: 'Mia Example', age: 3, size: '2-4' }],
      });
      await named.add('whole', await whole());
      await named.add('other season', { ...(await whole()), season: other });
      await named.add('other status', { ...(await whole()), status: 'submitted' });
      await named.add('other country', { ...(await whole()), country: 'ES' });
      await named.add('other church', { ...(await whole()), church: 'Biserica Exemplu' });
      await named.add('other age', { ...(await whole()), birthDate: '2000-01-01' });
      await named.add('with consent', {
        ...(await whole()),
        consents: [{ processing: true, rules: true }],
      });
      await named.add('no child', { ...(await whole()), dependents: [] });
      await named.add('first time', { ...(await whole()), person: await seedPerson(world) });

      const parts = [
        `season=${season.id}`,
        'status=in_review',
        'status=accepted',
        `region=${places.regionA}`,
        'country=RO',
        `church=${await churchKey('biserica unica exemplu')}`,
        'age=under_18',
        'flag=minor',
        'flag=consent_missing',
        'flag=returning',
        'flag=dependents',
      ];
      const { rows, total, counts } = await list(parts.join('&'));
      expect(named.of(rows)).toEqual(['whole']);
      expect(total).toBe(1);
      expect(counts.submitted).toBe(1);

      // Each filter left out lets in the row that missed it and no other.
      const without: [(part: string) => boolean, string][] = [
        [(part) => part.startsWith('season='), 'other season'],
        [(part) => part.startsWith('status='), 'other status'],
        [(part) => /^(region|country)=/.test(part), 'other country'],
        [(part) => part.startsWith('church='), 'other church'],
        [(part) => /^age=|^flag=(minor|consent_missing)$/.test(part), 'other age'],
        [(part) => part === 'flag=dependents', 'no child'],
        [(part) => part === 'flag=returning', 'first time'],
      ];
      for (const [left, name] of without) {
        const found = await list(parts.filter((part) => !left(part)).join('&'));
        const expected =
          name === 'other age' ? ['other age', 'whole', 'with consent'] : [name, 'whole'];
        expect(named.set(found.rows), name).toEqual(expected.sort());
      }
      const consent = await list(parts.filter((part) => part !== 'flag=consent_missing').join('&'));
      expect(named.set(consent.rows)).toEqual(['whole', 'with consent']);
    },
    LONG_TIMEOUT,
  );

  test(
    'the counts by status stand under the other filters and not under the status',
    async () => {
      const season = await seedRowsSeason(world);
      for (const [status, count] of [
        ['submitted', 3],
        ['in_review', 2],
        ['accepted', 1],
        ['withdrawn', 1],
      ] as const) {
        for (let index = 0; index < count; index += 1) {
          await insertRow(world, { season, status, country: index === 0 ? 'ES' : 'RO' });
        }
      }
      await insertRow(world, { season, status: 'draft' });
      const none = {
        submitted: 0,
        in_review: 0,
        accepted: 0,
        waitlisted: 0,
        declined: 0,
        withdrawn: 0,
      };
      const all = { ...none, submitted: 3, in_review: 2, accepted: 1, withdrawn: 1 };
      const at = `season=${season.id}`;
      expect((await list(at)).counts).toEqual(all);
      const accepted = await list(`${at}&status=accepted`);
      expect(accepted.counts).toEqual(all);
      expect(accepted.total).toBe(1);
      expect((await list(`${at}&country=RO`)).counts).toEqual({
        ...none,
        submitted: 2,
        in_review: 1,
      });
      expect((await list(`${at}&country=RO&status=accepted`)).total).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season out of reach gives no row, and not every row',
    async () => {
      const mine = await seedRowsSeason(world);
      const theirs = await seedRowsSeason(world);
      const reader = await seedStaff(world, [{ role: 'coordinator', season: mine.id }]);
      await insertRow(world, { season: mine });
      await insertRow(world, { season: theirs });
      expect((await list('', reader)).total).toBe(1);
      expect((await list(`season=${mine.id}`, reader)).total).toBe(1);
      for (const query of [
        `season=${theirs.id}`,
        `season=${NOBODY}`,
        `season=${mine.id}&region=${NOBODY}`,
      ]) {
        const { rows, total, counts } = await list(query, reader);
        expect(rows, query).toEqual([]);
        expect(total, query).toBe(0);
        expect(
          Object.values(counts).every((count) => count === 0),
          query,
        ).toBe(true);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the choices of the filters are those of the applications in reach, a church once for each folded name',
    async () => {
      const mine = await seedRowsSeason(world, { name: 'Example Mine' });
      const theirs = await seedRowsSeason(world, { name: 'Example Theirs' });
      const reader = await seedStaff(world, [{ role: 'coordinator', season: mine.id }]);
      await insertRow(world, { season: mine, church: 'Biserica  Aleasă', country: 'RO' });
      await insertRow(world, { season: mine, church: 'biserica aleasa', country: 'RO' });
      await insertRow(world, { season: mine, church: 'Altă Adunare', country: 'ES' });
      await insertRow(world, { season: mine, church: 'Adunarea Ciornă', status: 'draft' });
      await insertRow(world, { season: theirs, church: 'Biserica Străină', country: 'AT' });

      const choices = await asStaff(world, reader, 'applications.read', (client) =>
        filterChoices(client, viewAt('')),
      );
      const byKey = [...choices.churches].sort((a, b) => b.count - a.count);
      expect(byKey).toHaveLength(2);
      expect(byKey[0]).toMatchObject({ key: await churchKey('biserica aleasa'), count: 2 });
      expect(['Biserica  Aleasă', 'Biserica Aleasă', 'biserica aleasa']).toContain(byKey[0]?.name);
      expect(byKey[1]).toEqual({
        key: await churchKey('Altă Adunare'),
        name: 'Altă Adunare',
        count: 1,
      });
      const seasons = JSON.stringify(choices.seasons);
      expect(seasons).toContain(mine.id);
      expect(seasons).not.toContain(theirs.id);
      const countries = JSON.stringify(choices.countries);
      expect(countries).toContain('RO');
      expect(countries).toContain('ES');
      expect(countries).not.toContain('AT');
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 23: the orders
// ---------------------------------------------------------------------------------------------------------

/** The columns that sort, as decision 6 names them. */
const SORTING = [
  'name',
  'status',
  'season',
  'region',
  'country',
  'city',
  'church',
  'age',
  'submitted',
  'changed',
] as const;

describe('23. the orders', () => {
  test('the columns that sort are the ten of decision 6', () => {
    expect(
      COLUMNS.filter((column) => column.sorts)
        .map((column) => column.key)
        .sort(),
    ).toEqual([...SORTING].sort());
  });

  describe('each column, both ways', () => {
    const named = new Named();
    let reader = '';
    /** The rows from the least to the greatest under each column; a row without a value is in none. */
    const order: Record<(typeof SORTING)[number], string[]> = {
      // Family name, then given name; folded, so that neither a capital nor an accent counts.
      name: ['Álvarez A', 'bogdan A', 'Cezar a', 'Cezar B', 'Șerban A', 'Tudor A'],
      status: ['Cezar B', 'Tudor A', 'Álvarez A', 'Șerban A', 'Cezar a', 'bogdan A'],
      season: ['Álvarez A | bogdan A | Cezar a', 'Cezar B | Șerban A | Tudor A'],
      region: ['Cezar a | Tudor A', 'bogdan A'],
      country: ['Álvarez A', 'Cezar B', 'Șerban A', 'bogdan A', 'Cezar a | Tudor A'],
      city: ['Tudor A', 'Șerban A', 'Cezar B', 'Cezar a', 'bogdan A'],
      church: ['bogdan A', 'Cezar a', 'Cezar B', 'Șerban A', 'Tudor A'],
      age: ['Șerban A', 'Álvarez A', 'Tudor A', 'bogdan A', 'Cezar B'],
      submitted: ['Cezar a', 'Șerban A', 'Álvarez A', 'Tudor A', 'Cezar B', 'bogdan A'],
      changed: ['bogdan A', 'Cezar B', 'Tudor A', 'Álvarez A', 'Șerban A', 'Cezar a'],
    };

    beforeAll(async () => {
      const alpha = await seedRowsSeason(world, { name: 'Alpha Season', startsOn: '2030-03-15' });
      const beta = await seedRowsSeason(world, { name: 'Beta Season', startsOn: '2031-03-15' });
      reader = await seedStaff(world, [
        { role: 'coordinator', season: alpha.id },
        { role: 'coordinator', season: beta.id },
      ]);
      const add = async (name: string, spec: Omit<RowSpec, 'givenName' | 'familyName'>) => {
        const [familyName = '', givenName = ''] = name.split(' ');
        await named.add(name, { ...spec, familyName, givenName });
      };
      // The countries stand in the same order by their code and by their English name.
      await adminRows(world, `insert into country_region (country, region_id) values ('PT', $1)`, [
        places.regionB,
      ]);
      await add('Álvarez A', {
        season: alpha,
        status: 'accepted',
        country: 'AT',
        city: null,
        church: null,
        birthDate: '2005-01-01',
        submittedAt: '2029-03-03T00:00:00Z',
        updatedAt: '2029-07-04T00:00:00Z',
      });
      await add('bogdan A', {
        season: alpha,
        status: 'withdrawn',
        country: 'PT',
        city: 'Țara Exemplu',
        church: 'adunarea exemplu',
        birthDate: '1990-01-01',
        submittedAt: '2029-03-06T00:00:00Z',
        updatedAt: '2029-07-01T00:00:00Z',
      });
      await add('Cezar a', {
        season: alpha,
        status: 'declined',
        country: 'RO',
        city: 'Șase Exemplu',
        church: 'Biserica Exemplu',
        birthDate: null,
        submittedAt: '2029-03-01T00:00:00Z',
        updatedAt: '2029-07-06T00:00:00Z',
      });
      await add('Cezar B', {
        season: beta,
        status: 'submitted',
        country: 'DE',
        city: 'Dorna Exemplu',
        church: 'biserica  sperantei',
        birthDate: '1970-01-01',
        submittedAt: '2029-03-05T00:00:00Z',
        updatedAt: '2029-07-02T00:00:00Z',
      });
      await add('Șerban A', {
        season: beta,
        status: 'waitlisted',
        country: 'HU',
        city: 'câmpul exemplu',
        church: 'Începutul Exemplu',
        birthDate: '2015-01-01',
        submittedAt: '2029-03-02T00:00:00Z',
        updatedAt: '2029-07-05T00:00:00Z',
      });
      await add('Tudor A', {
        season: beta,
        status: 'in_review',
        country: 'RO',
        city: 'Âmbra Exemplu',
        church: 'Țesătura Exemplu',
        birthDate: '2001-01-01',
        submittedAt: '2029-03-04T00:00:00Z',
        updatedAt: '2029-07-03T00:00:00Z',
      });
    }, LONG_TIMEOUT);

    test.each(SORTING.flatMap((column) => [column, `-${column}`]))(
      'sort=%s',
      async (sort) => {
        const descending = sort.startsWith('-');
        const column = sort.replace('-', '') as (typeof SORTING)[number];
        const { rows, total } = await list(`sort=${sort}`, reader);
        expect(total).toBe(6);
        const found = named.of(rows);
        expect(new Set(found).size).toBe(6);

        const rank = new Map(
          order[column].flatMap((group, index) =>
            group.split(' | ').map((name) => [name, index] as const),
          ),
        );
        const ranks = found.flatMap((name) => rank.get(name) ?? []);
        expect(ranks).toEqual([...ranks].sort((a, b) => (descending ? b - a : a - b)));
        // The rows without a value stand together, before the others or after them.
        const without = found.map((name) => !rank.has(name));
        const count = without.filter(Boolean).length;
        const ends = [without.slice(0, count), without.slice(without.length - count)];
        expect(ends.some((end) => end.every(Boolean))).toBe(true);
        expect(ranks.length + count).toBe(6);
      },
      LONG_TIMEOUT,
    );

    test(
      'without `sort`, the newest sent is first',
      async () => {
        expect(named.of((await list('', reader)).rows)).toEqual([...order.submitted].reverse());
      },
      LONG_TIMEOUT,
    );
  });

  describe('equal values over two pages', () => {
    let season: RowsSeason;
    let ids: string[] = [];

    beforeAll(async () => {
      season = await seedRowsSeason(world);
      ids = await insertMany(world, season, 63);
    }, LONG_TIMEOUT);

    test.each(SORTING.flatMap((column) => [column, `-${column}`]))(
      'sort=%s gives each row once',
      async (sort) => {
        const at = `season=${season.id}&sort=${sort}`;
        const first = await list(at);
        const second = await list(`${at}&page=2`);
        expect(first.rows).toHaveLength(50);
        expect(second.rows).toHaveLength(13);
        expect(first.total).toBe(63);
        expect(second.total).toBe(63);
        const seen = [...first.rows, ...second.rows].map((row) => row.id);
        expect([...seen].sort()).toEqual([...ids].sort());
        expect((await list(at)).rows.map((row) => row.id)).toEqual(seen.slice(0, 50));
      },
      LONG_TIMEOUT,
    );

    test(
      'a page past the last is empty and still says how many there are',
      async () => {
        const { rows, total, counts } = await list(`season=${season.id}&page=9999`);
        expect(rows).toEqual([]);
        expect(total).toBe(63);
        expect(counts.submitted).toBe(63);
      },
      LONG_TIMEOUT,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// 24
// ---------------------------------------------------------------------------------------------------------

describe('24. the search', () => {
  const named = new Named();
  let season: RowsSeason;
  let other: RowsSeason;
  const marks = newMarks();

  beforeAll(async () => {
    season = await seedRowsSeason(world);
    other = await seedRowsSeason(world);
    const stefan = await named.add('stefan', {
      season,
      givenName: 'Ștefan',
      familyName: 'Țepeșescu',
      city: 'Vâlceaua Mare',
      church: 'Adunarea Nădejdea',
      email: 'quorvalin.marker@example.org',
      core: { service: 'Zanzibarine service', serveWith: 'Wistermark' },
    });
    await sealGroups(world, stefan.id, { ...marks, medical: 'Vexilline allergy' });
    await insertNote(world, stefan.id, director, 'Obeliskine note');
    await named.add('percent', { season, givenName: 'Per%ent', familyName: 'Plain' });
    await named.add('underscore', { season, givenName: 'Under_line', familyName: 'Plain' });
    await named.add('backslash', { season, givenName: 'Back\\slash', familyName: 'Plain' });
    await named.add('unverified', {
      season,
      givenName: 'Ion',
      email: 'zibelline.marker@example.org',
      verified: false,
    });
    await named.add('stefan elsewhere', {
      season: other,
      givenName: 'ȘTEFAN',
      familyName: 'Plain',
      status: 'accepted',
    });
    await named.add('draft', { season, givenName: 'Ștefan', status: 'draft' });
  }, LONG_TIMEOUT);

  test.each([
    ['a given name without its accents', 'stefan', ['stefan', 'stefan elsewhere']],
    ['a part of it', 'tef', ['stefan', 'stefan elsewhere']],
    ['in capitals with its accents', 'ȘTEFAN', ['stefan', 'stefan elsewhere']],
    ['with a cedilla', 'ştefan', ['stefan', 'stefan elsewhere']],
    ['with its accents taken apart', 'Ștefan'.normalize('NFD'), ['stefan', 'stefan elsewhere']],
    ['with blanks around it', '  stefan ', ['stefan', 'stefan elsewhere']],
    ['a family name', 'tepesescu', ['stefan']],
    ['a part of the address', 'valin.mark', ['stefan']],
    ['the address in capitals', 'QUORVALIN', ['stefan']],
    ['a part of the city', 'valceaua', ['stefan']],
    ['a part of the church', 'nadejdea', ['stefan']],
    ['a percent sign', '%', ['percent']],
    ['an underscore', '_', ['underscore']],
    ['a percent sign among letters', 'r%e', ['percent']],
    ['a backslash', '\\', ['backslash']],
  ])('finds %s', async (_what, text, expected) => {
    const { rows, total } = await search(text);
    expect(named.set(rows)).toEqual(expected);
    expect(total).toBe(expected.length);
  });

  test.each([
    ['a service text', 'zanzibarine'],
    ['another answer', 'wistermark'],
    ['a health answer', 'vexilline'],
    ['a note', 'obeliskine'],
    ['a phone', '722123456'],
    ['an address that is not verified', 'zibelline'],
    ["the person's own row", 'stored'],
    ['nothing', 'nobody at all'],
    ['a pattern', 's%n'],
    ['a pattern of one sign', 'stef_n'],
  ])('does not find a word that stands only in %s', async (_what, text) => {
    const { rows, total } = await search(text);
    expect(named.set(rows)).toEqual([]);
    expect(total).toBe(0);
  });

  test('keeps the filters of the view', async () => {
    expect(named.set((await search('stefan', `season=${other.id}`)).rows)).toEqual([
      'stefan elsewhere',
    ]);
    expect(named.set((await search('stefan', 'status=submitted')).rows)).toContain('stefan');
    expect(named.set((await search('stefan', 'status=submitted')).rows)).not.toContain(
      'stefan elsewhere',
    );
  });

  test('gives a Coordinator the rows of their season, and a Regional Coordinator those of theirs', async () => {
    const coordinator = await seedStaff(world, [{ role: 'coordinator', season: other.id }]);
    const regional = await seedStaff(world, [
      { role: 'regional_coordinator', region: places.regionB },
    ]);
    expect(named.set((await search('stefan', '', coordinator)).rows)).toEqual(['stefan elsewhere']);
    expect((await search('stefan', '', regional)).total).toBe(0);
  });

  test(
    'draws 50 rows by name and says how many there are, whatever the order and the page of the view',
    async () => {
      const crowd = await seedRowsSeason(world);
      await insertMany(world, crowd, 49, { core: { familyName: 'Multiplu', givenName: 'M' } });
      const ends = new Named();
      await ends.add('first', { season: crowd, familyName: 'ămultiplu', givenName: 'Ana' });
      await ends.add('second', { season: crowd, familyName: 'Amultiplu', givenName: 'Bogdan' });
      await ends.add('last', { season: crowd, familyName: 'Țmultiplu', givenName: 'Ana' });
      const { rows, total } = await search('multiplu', `season=${crowd.id}&sort=-name&page=2`);
      expect(total).toBe(52);
      expect(rows).toHaveLength(50);
      expect(ends.of(rows.slice(0, 2))).toEqual(['first', 'second']);
      expect(rows.slice(2).every((row) => row.familyName === 'Multiplu')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test('refuses a text of no character, of more than 100, or of two lines, and repeats none of it', async () => {
    for (const text of [
      '',
      '   ',
      `quorvalin${'x'.repeat(92)}`,
      'quor\nvalin',
      'quor\u0000valin',
    ]) {
      const error = await staffErrorOf(search(text));
      expect(error.reason, JSON.stringify(text)).toBe('invalid');
      expect(String(error)).not.toContain('quor');
    }
    expect((await search('😀'.repeat(100))).total).toBe(0);
  });
});
