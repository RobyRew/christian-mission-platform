/**
 * The rules of the saved views of the staff table (docs/hardening.md, "P1-S3 and P1-S4"): the name of a view,
 * its refusals, and what a view is read back as. Each call runs in a context made from the actor of a staff
 * member for `applications.read`; names and addresses are invented.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  VIEW_NAME_MOST,
  VIEW_QUERY_MOST,
  VIEWS_PER_PERSON,
  ViewError,
  type ViewErrorReason,
  changeView,
  listViews,
  removeView,
  saveView,
  viewAddressOf,
  viewName,
} from '../src/staff/views.ts';
import { listApplications } from '../src/staff/list.ts';
import { type RowsSeason, insertRow, seedRowsSeason, viewAt } from './staff-rows.ts';
import { asStaff, seedStaff } from './staff-support.ts';
import { LONG_TIMEOUT, type World, adminRows, makeWorld } from './support.ts';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** The reason a call was refused with, or undefined when it went through. */
async function reasonOf(work: Promise<unknown>): Promise<ViewErrorReason | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    if (error instanceof ViewError) return error.reason;
    throw error;
  }
}

const reasonOfName = (value: unknown): ViewErrorReason | undefined => {
  try {
    viewName(value);
    return undefined;
  } catch (error) {
    return error instanceof ViewError ? error.reason : undefined;
  }
};

describe('P1-S4: viewName', () => {
  test('normalises a name and holds it to 1 to 80 code points', () => {
    // A letter and its combining mark are one letter after normalisation; the edges are trimmed.
    expect(viewName('  Café list  ')).toBe('Café list');
    expect(viewName('a')).toBe('a');
    expect(viewName('x'.repeat(VIEW_NAME_MOST))).toBe('x'.repeat(VIEW_NAME_MOST));
    // Code points, not UTF-16 units: 80 astral characters are 160 units.
    expect(viewName('\u{1F600}'.repeat(VIEW_NAME_MOST))).toBe('\u{1F600}'.repeat(VIEW_NAME_MOST));
    expect(reasonOfName('x'.repeat(VIEW_NAME_MOST + 1))).toBe('name');
    expect(reasonOfName('\u{1F600}'.repeat(VIEW_NAME_MOST + 1))).toBe('name');
    expect(reasonOfName('')).toBe('name');
    expect(reasonOfName('   ')).toBe('name');
    expect(reasonOfName(42)).toBe('name');
  });
});

describe('P1-S4: the refusals of a view', () => {
  test(
    'a name taken, compared without case, is taken for its owner and free for another person',
    async () => {
      const first = await seedStaff(world, [{ role: 'director' }]);
      const second = await seedStaff(world, [{ role: 'director' }]);
      const save = (person: string, name: string) =>
        asStaff(world, person, 'applications.read', (client) =>
          saveView(client, { name, view: viewAt('status=submitted'), shared: false }),
        );
      await save(first, 'Example Open');
      expect(await reasonOf(save(first, 'EXAMPLE open'))).toBe('taken');
      expect(await reasonOf(save(second, 'EXAMPLE open'))).toBeUndefined();
      // A rename onto a name of one's own is taken too.
      const other = await save(first, 'Example Other');
      expect(
        await reasonOf(
          asStaff(world, first, 'applications.read', (client) =>
            changeView(client, { id: other, name: 'example OPEN', shared: false }),
          ),
        ),
      ).toBe('taken');
    },
    LONG_TIMEOUT,
  );

  test(
    'the fifty-first view of one person on one screen is over the limit; the fiftieth is not',
    async () => {
      const person = await seedStaff(world, [{ role: 'director' }]);
      const save = (name: string) =>
        asStaff(world, person, 'applications.read', (client) =>
          saveView(client, { name, view: viewAt(''), shared: false }),
        );
      for (let index = 1; index < VIEWS_PER_PERSON; index += 1) await save(`Example ${index}`);
      expect(await reasonOf(save(`Example ${VIEWS_PER_PERSON}`))).toBeUndefined();
      expect(await reasonOf(save('Example one too many'))).toBe('limit');
    },
    LONG_TIMEOUT,
  );

  test('a saved address over 2,000 characters is query; one at the edge is kept', () => {
    const regions = (count: number) => ({
      ...viewAt(''),
      region: Array.from({ length: count }, () => randomUUID()),
    });
    expect(viewAddressOf(regions(3)).length).toBeLessThan(VIEW_QUERY_MOST);
    let reason: ViewErrorReason | undefined;
    try {
      viewAddressOf(regions(80));
    } catch (error) {
      if (error instanceof ViewError) reason = error.reason;
    }
    expect(reason).toBe('query');
  });

  test(
    'changing or removing a view that is not one’s own, shared or not, is not_found; one’s own goes through',
    async () => {
      const owner = await seedStaff(world, [{ role: 'director' }]);
      const stranger = await seedStaff(world, [{ role: 'director' }]);
      const made = (shared: boolean, name: string) =>
        asStaff(world, owner, 'applications.read', (client) =>
          saveView(client, { name, view: viewAt(''), shared }),
        );
      const mine = await made(false, 'Example private');
      const open = await made(true, 'Example shared');
      for (const id of [mine, open]) {
        expect(
          await reasonOf(
            asStaff(world, stranger, 'applications.read', (client) =>
              changeView(client, { id, name: 'Example taken over', shared: false }),
            ),
          ),
        ).toBe('not_found');
        expect(
          await reasonOf(
            asStaff(world, stranger, 'applications.read', (client) => removeView(client, id)),
          ),
        ).toBe('not_found');
      }
      expect(
        await reasonOf(
          asStaff(world, owner, 'applications.read', (client) =>
            changeView(client, { id: open, name: 'Example renamed', shared: true }),
          ),
        ),
      ).toBeUndefined();
      expect(
        await reasonOf(
          asStaff(world, owner, 'applications.read', (client) => removeView(client, mine)),
        ),
      ).toBeUndefined();
      expect(
        await reasonOf(
          asStaff(world, owner, 'applications.read', (client) => removeView(client, mine)),
        ),
      ).toBe('not_found');
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S4: a view read back', () => {
  let seasonA: RowsSeason;
  let seasonB: RowsSeason;

  test(
    'listViews gives a saved address through viewOf, with what the version no longer knows left out',
    async () => {
      const owner = await seedStaff(world, [{ role: 'director' }]);
      await adminRows(
        world,
        `insert into saved_view (owner_id, screen, query, name)
         values ($1, 'applications', 'status=submitted&gone=1&flag=no-such-flag&sort=-nothing', 'Example old')`,
        [owner],
      );
      const [view] = await asStaff(world, owner, 'applications.read', (client) =>
        listViews(client),
      );
      expect(view?.name).toBe('Example old');
      expect(view?.view).toEqual(viewAt('status=submitted'));
      expect(view?.own).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'a shared view of a season opens under the reader’s own reach: the owner’s rows are not the reader’s',
    async () => {
      seasonA = await seedRowsSeason(world, { name: 'Example Season A' });
      seasonB = await seedRowsSeason(world, { name: 'Example Season B' });
      await insertRow(world, { season: seasonA, status: 'submitted' });
      await insertRow(world, { season: seasonB, status: 'submitted' });
      const director = await seedStaff(world, [{ role: 'director' }]);
      const coordinatorB = await seedStaff(world, [{ role: 'coordinator', season: seasonB.id }]);
      await asStaff(world, director, 'applications.read', (client) =>
        saveView(client, {
          name: 'Example season A',
          view: viewAt(`season=${seasonA.id}`),
          shared: true,
        }),
      );
      const open = (person: string) =>
        asStaff(world, person, 'applications.read', async (client) => {
          const shared = (await listViews(client)).find((one) => one.name === 'Example season A');
          if (shared === undefined) throw new Error('The shared view is not listed');
          return { shared, rows: await listApplications(client, shared.view) };
        });
      const byOwner = await open(director);
      const byReader = await open(coordinatorB);
      expect(byOwner.shared.own).toBe(true);
      expect(byReader.shared.own).toBe(false);
      expect(byOwner.rows.rows.length).toBeGreaterThan(0);
      expect(byReader.rows.rows).toHaveLength(0);
    },
    LONG_TIMEOUT,
  );
});
