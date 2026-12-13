/**
 * Acceptance test 26 of docs/slices/P1-13.md (decisions 21 to 23 and 25): `exportRows`, in a context made
 * from the reader's actor for `exports.people`. The rows of the view over all its pages or of a selection,
 * under the same filters and the same reach; the columns asked for as typed cells, with no sensitive value
 * and no question marked sensitive; the limits; and the record, which is written before the rows are given.
 *
 * The keys of the columns are read from `EXPORT_COLUMNS`: the tests find a value among the cells of a row,
 * and a column by the words its key must hold.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Cell } from '../../sheet/src/sheet.ts';
import { longText, shortText, text as words } from '../../forms/test/support/store.ts';
import { EXPORT_COLUMNS, type ExportKey, exportRows } from '../src/staff/export.ts';
import { listApplications } from '../src/staff/list.ts';
import {
  type Row,
  type RowsSeason,
  insertMany,
  insertRow,
  putOwnConsent,
  seedRowsSeason,
  viewAt,
  whileRefused,
} from './staff-rows.ts';
import {
  type Places,
  accessDuring,
  asStaff,
  insertNote,
  newMarks,
  sealGroups,
  seedRegions,
  seedStaff,
  staffErrorOf,
} from './staff-support.ts';
import {
  LONG_TIMEOUT,
  Q_SENSITIVE,
  Q_SHORT,
  type World,
  adminRow,
  insertDefinition,
  makeWorld,
  rejectionOf,
} from './support.ts';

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

type Exported = Awaited<ReturnType<typeof exportRows>>;

/** Keys as the export takes them: those of `EXPORT_COLUMNS`, and a question's. */
function keys(...names: string[]): ExportKey[] {
  return names as ExportKey[];
}

const EVERY: readonly ExportKey[] = EXPORT_COLUMNS.map((column) => column.key);

interface Asked {
  query?: string;
  ids?: readonly string[];
  columns?: readonly ExportKey[];
  locale?: 'en' | 'ro' | 'es';
  format?: 'xlsx' | 'csv';
}

function exported(asked: Asked, by = director): Promise<Exported> {
  return asStaff(world, by, 'exports.people', (client) =>
    exportRows(client, {
      view: viewAt(asked.query ?? ''),
      ...(asked.ids === undefined ? {} : { ids: asked.ids }),
      columns: asked.columns ?? EVERY,
      locale: asked.locale ?? 'en',
      format: asked.format ?? 'xlsx',
    }),
  );
}

/** The key of the one export column whose letters hold each of the words. */
function keyWith(...parts: string[]): ExportKey {
  const found = EVERY.filter((key) => parts.every((part) => key.includes(part)));
  expect(found, parts.join(' ')).toHaveLength(1);
  const [key] = found;
  if (key === undefined) throw new Error('no such column');
  return key;
}

function valueOf(cell: Cell | undefined): string | number | null {
  return cell?.value ?? null;
}

/** The addresses of the applicants in the rows, in order: what tells the rows of a test apart. */
async function peopleOf(asked: Asked, by = director): Promise<(string | number | null)[]> {
  const { rows } = await exported({ ...asked, columns: [keyWith('email')] }, by);
  return rows.map((row) => valueOf(row[0]));
}

async function churchKey(church: string): Promise<string> {
  const row = await adminRow<{ key: string }>(world, 'select church_key($1) as key', [church]);
  return row.key;
}

// ---------------------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------------------

describe('26. the rows of an export', () => {
  let season: RowsSeason;
  let rows: Row[] = [];

  beforeAll(async () => {
    season = await seedRowsSeason(world);
    rows = [];
    for (let index = 0; index < 57; index += 1) {
      const day = String((index % 28) + 1).padStart(2, '0');
      rows.push(
        await insertRow(world, {
          season,
          familyName: `Example ${String(index).padStart(2, '0')}`,
          status: index % 3 === 0 ? 'accepted' : 'submitted',
          country: index % 2 === 0 ? 'RO' : 'ES',
          submittedAt: `2029-${index < 28 ? '10' : '11'}-${day}T10:00:00Z`,
        }),
      );
    }
    await insertRow(world, { season, status: 'draft' });
  }, LONG_TIMEOUT);

  test(
    "are the rows of the list's view over all its pages, in its order, whatever page it names",
    async () => {
      for (const query of [
        `season=${season.id}`,
        `season=${season.id}&sort=name`,
        `season=${season.id}&sort=-name&status=submitted&country=RO&country=ES`,
      ]) {
        const listed: string[] = [];
        for (const page of [1, 2]) {
          const found = await asStaff(world, director, 'applications.read', (client) =>
            listApplications(client, viewAt(`${query}&cols=email&page=${page}`)),
          );
          listed.push(...found.rows.map((row) => row.email ?? ''));
        }
        expect(listed.length).toBeGreaterThan(30);
        expect(await peopleOf({ query }), query).toEqual(listed);
        expect(await peopleOf({ query: `${query}&page=2` }), query).toEqual(listed);
      }
      expect(await peopleOf({ query: `season=${season.id}` })).toHaveLength(57);
    },
    LONG_TIMEOUT,
  );

  test(
    'are those that meet every filter of the view',
    async () => {
      const expected = rows.filter((_row, index) => index % 3 === 0 && index % 2 === 0);
      const found = await peopleOf({
        query: `season=${season.id}&status=accepted&region=${places.regionA}`,
      });
      expect([...found].sort()).toEqual(expected.map((row) => row.email).sort());
    },
    LONG_TIMEOUT,
  );

  test(
    'of a selection are the ticked ones under the same reach and the same filters',
    async () => {
      const other = await seedRowsSeason(world);
      const outside = await insertRow(world, { season: other });
      const draft = await insertRow(world, { season, status: 'draft' });
      const reader = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
      const [first, second, , third] = rows;
      const ids = [first, second, third].map((row) => row?.id ?? '');
      const emails = [first, second, third].map((row) => row?.email ?? '').sort();

      const chosen = await peopleOf({ ids: [...ids, outside.id, draft.id] }, reader);
      expect([...chosen].sort()).toEqual(emails);
      // The Director reaches the other season too: it was the reach that left the row out.
      expect(await peopleOf({ ids: [outside.id] })).toEqual([outside.email]);
      expect(await peopleOf({ ids: [outside.id] }, reader)).toEqual([]);

      // Of the three, the second alone is `submitted`.
      expect(await peopleOf({ ids, query: 'status=submitted' }, reader)).toEqual([second?.email]);
    },
    LONG_TIMEOUT,
  );

  test(
    "of a Regional Coordinator are their region's, a selection included",
    async () => {
      const regional = await seedStaff(world, [
        { role: 'regional_coordinator', region: places.regionB },
      ]);
      const spain = rows.filter((_row, index) => index % 2 === 1).map((row) => row.email);
      const query = `season=${season.id}`;
      expect([...(await peopleOf({ query }, regional))].sort()).toEqual([...spain].sort());
      const ids = rows.slice(0, 4).map((row) => row.id);
      expect(await peopleOf({ query, ids }, regional)).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'are none under a context made for reading, which opens the same applications',
    async () => {
      const read = await asStaff(world, director, 'applications.read', (client) =>
        listApplications(client, viewAt(`season=${season.id}`)),
      );
      expect(read.total).toBe(57);
      const treasurer = await seedStaff(world, [{ role: 'treasurer' }]);
      const outcome = await exported({ query: `season=${season.id}` }, treasurer).then(
        (found) => found.rows,
        () => [],
      );
      expect(outcome).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The columns and the cells
// ---------------------------------------------------------------------------------------------------------

describe('26. the columns of an export', () => {
  const SECOND = shortText(4, { label: words('Second version', { ro: 'A doua versiune' }) });
  let season: RowsSeason;
  let whole: Row;
  let plain: Row;
  const marks = newMarks();

  beforeAll(async () => {
    season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
    const version2 = await insertDefinition(world, season.id, 2, [
      shortText(1),
      SECOND,
      longText(5, { class: 'C3' }),
    ]);
    whole = await insertRow(world, {
      season,
      birthDate: '2013-06-07',
      givenName: 'Ștefan',
      familyName: '=Exemplu',
      city: 'Câmpulung Exemplu',
      church: 'Biserica Întreagă',
      core: {
        postalAddress: 'Strada Exemplu 1\nCâmpulung',
        service: 'Service in the choir',
        experienceChildren: 'Experience with games',
        earlierTrips: 'Trips to the mountains',
        helpDuring: ['crafts', 'other'],
        helpDuringOther: 'Juggling help',
        helpBefore: ['skits', 'other'],
        helpBeforeOther: 'Baking help',
        serveWith: 'With my cousin',
        preferredLocation: 'Near the lake',
        consents: { privacy: true, conduct: true, photo: true, newsletter: true },
        emergency: {
          name: 'Maria Emergency',
          relationship: 'godmother',
          phone: '+40733555012',
          phoneCountry: 'RO',
        },
      },
      extra: { [Q_SHORT]: '+1 short answer' },
      dependents: [
        { name: 'Mia Childname', age: 3, size: '2-4' },
        { name: 'Leo Childname', age: 11, size: '9-11' },
      ],
      submittedAt: '2029-11-02T08:00:00Z',
    });
    await putOwnConsent(world, whole, 'photo', true);
    await putOwnConsent(world, whole, 'newsletter', true);
    await sealGroups(world, whole.id, marks);
    await insertNote(world, whole.id, director, marks.note);
    plain = await insertRow(world, {
      season: { ...season, definition: version2 },
      birthDate: '2013-06-07',
      familyName: 'Zet',
      extra: { [SECOND.key]: 'Answer to the second version' },
      consents: [{ processing: true, rules: true }],
    });
    await putOwnConsent(world, plain, 'photo', false);
    await putOwnConsent(world, plain, 'newsletter', false);
  }, LONG_TIMEOUT);

  /** The two rows with the columns asked for, the whole one first. */
  async function both(columns: readonly ExportKey[], locale: 'en' | 'ro' | 'es' = 'en') {
    const { columns: heads, rows } = await exported({
      query: `season=${season.id}&sort=name`,
      columns,
      locale,
    });
    expect(rows).toHaveLength(2);
    const at = rows.findIndex((row) => row.some((cell) => valueOf(cell) === 'Ștefan'));
    return { heads, whole: rows[at] ?? [], plain: rows[1 - at] ?? [] };
  }

  test(
    'are those asked for, each with a header, in every language, and each cell of its column’s type',
    async () => {
      const types = new Map(EXPORT_COLUMNS.map((column) => [column.key as string, column.type]));
      const headers: string[] = [];
      for (const locale of ['en', 'ro', 'es'] as const) {
        const { heads, whole: row, plain: other } = await both(EVERY, locale);
        expect(heads).toHaveLength(EVERY.length);
        expect(new Set(heads.map((head) => head.header)).size).toBe(EVERY.length);
        expect(heads.every((head) => head.header.trim() !== '')).toBe(true);
        headers.push(heads.map((head) => head.header).join());
        for (const cells of [row, other]) {
          expect(cells).toHaveLength(EVERY.length);
          for (const [index, cell] of cells.entries()) {
            const key = EVERY[index] ?? '';
            if (cell !== null) expect(cell.type, key).toBe(types.get(key));
          }
        }
      }
      expect(new Set(headers).size).toBe(3);

      const few = [keyWith('email'), keyWith('given')];
      const { columns: heads, rows } = await exported({
        query: `season=${season.id}`,
        columns: few,
      });
      expect(heads_(heads)).toHaveLength(2);
      expect(rows.every((row) => row.length === 2)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  function heads_(columns: Exported['columns']): string[] {
    return columns.map((column) => column.header);
  }

  test(
    'hold what decision 21 lists, each in a cell of its own, unchanged',
    async () => {
      const { whole: row } = await both(EVERY);
      const values = row.map(valueOf);
      for (const value of [
        'Ștefan',
        '=Exemplu',
        'Câmpulung Exemplu',
        'Biserica Întreagă',
        'Strada Exemplu 1\nCâmpulung',
        'Service in the choir',
        'Experience with games',
        'Trips to the mountains',
        'With my cousin',
        'Near the lake',
        'Maria Emergency',
        'godmother',
        '+40733555012',
        '+40722123456',
        whole.email,
        16,
        2,
      ]) {
        expect(values, String(value)).toContain(value);
      }
      expect(row).toContainEqual({ type: 'date', value: '2013-06-07' });
      expect(row).toContainEqual({ type: 'date', value: '2029-11-02' });
      const all = values.join('\n');
      for (const part of ['Juggling help', 'Baking help']) expect(all).toContain(part);
    },
    LONG_TIMEOUT,
  );

  test(
    "say of the dependents their number, their ages and their sizes, and no child's name",
    async () => {
      const { whole: row } = await both(EVERY);
      const texts = row.map(valueOf).filter((value) => typeof value === 'string');
      const sizes = texts.filter((value) => value.includes('2-4') && value.includes('9-11'));
      expect(sizes, texts.join(' / ')).toHaveLength(1);
      expect(sizes[0]).toMatch(/\b3\b/);
      expect(sizes[0]).toMatch(/\b11\b/);
      expect(texts.join('\n')).not.toContain('Childname');
    },
    LONG_TIMEOUT,
  );

  test(
    "tell a consent given from one refused, and a guardian's in force from one missing",
    async () => {
      for (const key of [keyWith('photo'), keyWith('newsletter'), keyWith('guardian')]) {
        const found = await both([keyWith('given'), key]);
        const [mine, other] = [valueOf(found.whole[1]), valueOf(found.plain[1])];
        expect(mine, key).not.toBeNull();
        expect(other, key).not.toBeNull();
        expect(mine, key).not.toEqual(other);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a consent to photographs taken back since is refused: the latest row counts, as the answers stay',
    async () => {
      const at = await seedRowsSeason(world);
      const row = await insertRow(world, {
        season: at,
        status: 'accepted',
        core: { consents: { privacy: true, conduct: true, photo: true, newsletter: true } },
      });
      await putOwnConsent(world, row, 'photo', true);
      const asked = { query: `season=${at.id}`, columns: [keyWith('photo')] };
      const given = valueOf((await exported(asked)).rows[0]?.[0]);
      // Once review has started the answers no longer change (0021's guard): what is taken back is a row.
      await putOwnConsent(world, row, 'photo', false);
      const refused = valueOf((await exported(asked)).rows[0]?.[0]);
      expect(given).not.toBeNull();
      expect(refused).not.toBeNull();
      expect(refused).not.toEqual(given);
    },
    LONG_TIMEOUT,
  );

  test(
    'have one for each question of the versions of the season, by key, when the view names the season',
    async () => {
      const columns = [...keys(keyWith('given')), ...keys(Q_SHORT, SECOND.key)];
      const found = await both(columns, 'ro');
      expect(heads_(found.heads).slice(1)).toEqual(['Întrebarea 1', 'A doua versiune']);
      expect(found.whole.slice(1).map(valueOf)).toEqual(['+1 short answer', null]);
      expect(found.plain.slice(1).map(valueOf)).toEqual([null, 'Answer to the second version']);

      const without = await exported({ query: 'status=submitted', columns });
      expect(heads_(without.columns)).toHaveLength(1);
      expect(JSON.stringify(without.rows)).not.toContain('short answer');
    },
    LONG_TIMEOUT,
  );

  test(
    'have none for a question marked sensitive, though its key is asked for',
    async () => {
      const sensitive = [Q_SENSITIVE, longText(5).key];
      const { columns, rows } = await exported({
        query: `season=${season.id}`,
        columns: keys(keyWith('email'), ...sensitive, Q_SHORT),
        locale: 'en',
      });
      expect(heads_(columns)).toHaveLength(2);
      expect(heads_(columns)[1]).toBe('Question 1');
      expect(JSON.stringify(columns)).not.toMatch(/Question [35]/);
      expect(rows.every((row) => row.length === 2)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'hold no value of class C3 and no trace of one',
    async () => {
      const everything = await exported({
        query: `season=${season.id}`,
        columns: [...EVERY, ...keys(Q_SHORT, Q_SENSITIVE)],
      });
      const all = JSON.stringify(everything);
      for (const [kind, mark] of Object.entries(marks)) expect(all, kind).not.toContain(mark);
      expect(all).toContain('+1 short answer');
    },
    LONG_TIMEOUT,
  );

  test(
    'a key of nothing is refused or left out, and never a fault that repeats it',
    async () => {
      const outcome = await exported({
        query: `season=${season.id}`,
        columns: keys(keyWith('email'), 'q000000zzzz'),
      }).then(
        (found) => found.columns.length,
        (error: unknown) => (error as { reason?: unknown }).reason,
      );
      expect([1, 'invalid']).toContain(outcome);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------------------------------------

describe('26. the record of an export', () => {
  const SECRET_CHURCH = 'Biserica Quorvalin';
  let season: RowsSeason;
  let rows: Row[] = [];

  beforeAll(async () => {
    season = await seedRowsSeason(world, {
      questions: Array.from({ length: 40 }, (_, index) => shortText(index + 1)),
    });
    rows = [];
    for (let index = 0; index < 50; index += 1) {
      rows.push(await insertRow(world, { season, church: SECRET_CHURCH, familyName: 'Vexillon' }));
    }
  }, LONG_TIMEOUT);

  test(
    'is one `export` of `application` by its person, with the filters, the format, the columns and the number of rows',
    async () => {
      const church = await churchKey(SECRET_CHURCH);
      const columns = [keyWith('email'), keyWith('given')];
      const records = await accessDuring(world, () =>
        exported({
          query: `season=${season.id}&status=submitted&church=${church}&country=RO`,
          columns,
          format: 'csv',
        }),
      );
      expect(records).toHaveLength(1);
      const [record] = records;
      expect(record).toMatchObject({
        kind: 'export',
        subject: 'application',
        row_count: 50,
        actor: director,
      });
      expect(record?.filter).toMatchObject({ church: true });
      const filter = JSON.stringify(record?.filter);
      for (const part of [season.id, 'submitted', '"csv"', ...columns]) {
        expect(filter).toContain(part);
      }
      for (const part of ['xlsx', church, 'Quorvalin', 'Vexillon', 'example.org', 'RO"']) {
        expect(filter).not.toContain(part);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'holds the ids of a selection, with 50 ids and 75 columns',
    async () => {
      const questions = Array.from({ length: 40 }, (_, index) => shortText(index + 1).key);
      const columns = keys(...EVERY, ...questions).slice(0, 75);
      const ids = rows.map((row) => row.id);
      const records = await accessDuring(world, async () => {
        const found = await exported({ query: `season=${season.id}`, ids, columns });
        expect(found.rows).toHaveLength(50);
        expect(found.columns).toHaveLength(columns.length);
      });
      expect(records).toHaveLength(1);
      const filter = JSON.stringify(records[0]?.filter);
      for (const part of [...ids, ...columns]) expect(filter).toContain(part);
      expect(records[0]?.row_count).toBe(50);
    },
    LONG_TIMEOUT,
  );

  test(
    'is written for an export of no row too',
    async () => {
      const records = await accessDuring(world, () =>
        exported({ query: `season=${season.id}&status=declined` }),
      );
      expect(records.map((record) => record.row_count)).toEqual([0]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is there before the rows are given: when they are, its insert was sent, and it goes with the transaction',
    async () => {
      const sent: string[] = [];
      const records = await accessDuring(world, async () => {
        const undone = await rejectionOf(
          asStaff(world, director, 'exports.people', async (client) => {
            const query = client.query.bind(client) as (...args: unknown[]) => unknown;
            const spied = new Proxy(client, {
              get(target, name) {
                if (name === 'query') {
                  return (...args: unknown[]) => {
                    const [first] = args;
                    sent.push(
                      typeof first === 'string' ? first : ((first as { text?: string }).text ?? ''),
                    );
                    return query(...args);
                  };
                }
                const value: unknown = Reflect.get(target, name, target);
                return typeof value === 'function' ? (value.bind(target) as unknown) : value;
              },
            });
            const found = await exportRows(spied, {
              view: viewAt(`season=${season.id}`),
              columns: [keyWith('email')],
              locale: 'en',
              format: 'xlsx',
            });
            expect(found.rows).toHaveLength(50);
            expect(sent.filter((each) => each.includes('data_access_event'))).toHaveLength(1);
            throw new Error('undone by the test');
          }),
        );
        expect(String(undone)).toContain('undone by the test');
      });
      expect(records).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'that fails gives no row',
    async () => {
      const query = `season=${season.id}`;
      const error = await whileRefused(world, 'data_access_event', `new.kind = 'export'`, () =>
        rejectionOf(exported({ query })),
      );
      expect(error).toBeDefined();
      const said = String(error);
      for (const row of rows.slice(0, 3)) expect(said).not.toContain(row.email);
      expect((await exported({ query })).rows).toHaveLength(50);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The limits
// ---------------------------------------------------------------------------------------------------------

describe('26. the limits of an export', () => {
  test(
    '5,000 rows are given and 5,001 are refused, with no record',
    async () => {
      const season = await seedRowsSeason(world);
      await insertMany(world, season, 5000);
      await insertRow(world, { season, status: 'declined' });
      const columns = [keyWith('given')];
      const query = `season=${season.id}`;

      const full = await exported({ query: `${query}&status=submitted`, columns });
      expect(full.rows).toHaveLength(5000);

      const records = await accessDuring(world, async () => {
        const error = await staffErrorOf(exported({ query, columns }));
        expect(error.reason).toBe('too_many');
      });
      expect(records).toEqual([]);
    },
    LONG_TIMEOUT * 2,
  );

  test(
    'more than 20 MiB of text is refused, and the same rows with fewer columns are given',
    async () => {
      const season = await seedRowsSeason(world);
      const long = 'x'.repeat(2000);
      // 3,600 rows of more than 6,000 characters of one byte: over 20 MiB however a text is measured.
      await insertMany(world, season, 3600, {
        core: { service: long, experienceChildren: long, earlierTrips: long },
      });
      const query = `season=${season.id}`;
      const records = await accessDuring(world, async () => {
        const error = await staffErrorOf(exported({ query }));
        expect(error.reason).toBe('too_many');
      });
      expect(records).toEqual([]);
      const few = await exported({ query, columns: [keyWith('given'), keyWith('service')] });
      expect(few.rows).toHaveLength(3600);
    },
    LONG_TIMEOUT * 2,
  );

  test(
    'more than 75 columns are refused, and so are none, with no record',
    async () => {
      const season = await seedRowsSeason(world, {
        questions: Array.from({ length: 40 }, (_, index) => shortText(index + 1)),
      });
      await insertDefinition(
        world,
        season.id,
        2,
        Array.from({ length: 40 }, (_, index) => shortText(index + 41)),
      );
      await insertRow(world, { season });
      const questions = Array.from({ length: 80 }, (_, index) => shortText(index + 1).key);
      const query = `season=${season.id}`;
      const at = await exported({ query, columns: keys(...questions.slice(0, 75)) });
      expect(at.columns).toHaveLength(75);
      const records = await accessDuring(world, async () => {
        await staffErrorOf(exported({ query, columns: keys(...questions.slice(0, 76)) }));
        await staffErrorOf(exported({ query, columns: [] }));
      });
      expect(records).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
