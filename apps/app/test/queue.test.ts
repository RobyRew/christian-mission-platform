// What waits for a person (src/panel/queue/; docs/slices/P1-22.md, 3.3): which kinds each role is asked, in which order
// and under which permission, a kind that cannot be read beside the others, what counts as one thing to do, the seasons
// left out, one transaction a permission for the numbers of the frame, and the one record of the names. That a number is
// the number of rows of the list its row opens is read against the seeded database in queue.integration.test.ts. The
// transaction is a stand-in that records its context and answers each statement; every name is invented.
import type { Actor } from '@platform/core/access/authorize';
import { PLACES } from '@platform/core/access/harness';
import { type Context, withContext } from '@platform/db/context';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { countQueue, QUEUE_KINDS, type QueueKind, readQueue } from '../src/panel/queue/queue.ts';
import { rememberWaits } from '../src/panel/queue/remembered.ts';
import { readBeside, readToday } from '../src/panel/queue/today.ts';
import type { FrameSeason } from '../src/panel/season.ts';
import { readWaits, waitsToday } from '../src/panel/waiting.ts';
import { actorNamed } from './support/shell-world.ts';

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));

const POOL = new pg.Pool({ max: 1 });
const SEASON = PLACES.seasonA;
const OTHER = PLACES.seasonB;

interface Call {
  context: Context;
  statements: { text: string; values: readonly unknown[] }[];
}

let calls: Call[];
/** The text of the statements that are refused. */
let failing: string | undefined;
/** What each count answers, for each of its seasons. */
let counted: { season: string; count: number }[];

const isCount = (text: string): boolean => /^\s*select count\(|as season, count\(/.test(text);

function clientOf(call: Call) {
  return {
    query(text: string, values: readonly unknown[] = []): Promise<{ rows: unknown[] }> {
      call.statements.push({ text, values });
      if (failing !== undefined && text.includes(failing)) return Promise.reject(new Error('down'));
      if (!isCount(text)) {
        // Two people wait in every list that names somebody.
        return Promise.resolve({
          rows: text.includes('as "givenName"')
            ? ['one', 'two'].map((id) => ({ id, givenName: 'Ana', familyName: 'Exemplu' }))
            : [],
        });
      }
      return Promise.resolve({ rows: text.includes('as season,') ? counted : [{ count: 3 }] });
    },
  };
}

beforeEach(() => {
  calls = [];
  failing = undefined;
  counted = [{ season: SEASON, count: 3 }];
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(async (_pool, context, work) => {
    const call: Call = { context, statements: [] };
    calls.push(call);
    return work(clientOf(call));
  });
});

const kindsOf = async (actor: Actor, season: string = SEASON): Promise<string[]> =>
  Object.keys((await readQueue(POOL, actor, season, 'r')).queue);
const inOrder = (kinds: readonly string[]): string[] =>
  QUEUE_KINDS.filter((kind) => kinds.includes(kind));

const ADMIN = 'system admin';

describe('the kinds of what waits', () => {
  test('stand in the order of the document', () => {
    expect(QUEUE_KINDS).toEqual([
      'requests',
      'applications',
      'expenses',
      'messages',
      'parents',
      'cash',
      'travel',
      'unplaced',
      'opening',
      'contributions',
      'tasks',
      'testimonials',
      'pages',
      'materials',
      'jobs',
    ]);
  });

  test.each<[string, QueueKind[]]>([
    ['system admin', [...QUEUE_KINDS]],
    ['treasurer of the organisation', ['expenses', 'messages', 'cash', 'contributions']],
    ['editor', ['testimonials', 'pages', 'materials']],
    // No answer to give: only the leadership decides (section 2 of the document).
    ['regional coordinator of region A', ['messages', 'parents', 'travel']],
    ['missionary of season A', []],
    ['applicant of season A', []],
    ['coordinator without a second factor', []],
  ])('of a %s are those whose page opens for them', async (persona, kinds) => {
    const read = inOrder(await kindsOf(actorNamed(persona)));
    expect(read).toEqual(kinds);
  });

  test('of a Coordinator of one season are not those of another', async () => {
    const actor = actorNamed('coordinator of season A');
    counted = [
      { season: SEASON, count: 3 },
      { season: OTHER, count: 5 },
    ];
    const here = await readQueue(POOL, actor, SEASON, 'r');
    const { waits } = here;
    expect(here.queue.applications).toMatchObject({ count: 3 });
    expect(here.queue.tasks).toMatchObject({ count: 3 });
    // The database would not have counted them; what it is asked for is narrowed again by the page of the season.
    const there = (await readQueue(POOL, actor, OTHER, 'r')).queue;
    expect(there.applications).toBeUndefined();
    expect(there.tasks).toBeUndefined();
    expect(there.unplaced).toBeUndefined();
    expect(waits?.seasons.get(OTHER)).toBeLessThan(waits?.seasons.get(SEASON) ?? 0);
  });

  test('of the teams are not for whoever was handed the change of them and cannot open their page', async () => {
    const actor = actorNamed('coordinator of season A');
    const handed = (...permissions: string[]): Actor => ({
      ...actor,
      assignments: actor.assignments.map((one) => ({
        ...one,
        grants: one.grants.filter(({ permission }) => permissions.includes(permission)),
      })),
    });
    expect(await kindsOf(handed('teams.manage'))).toEqual([]);
    expect(await kindsOf(handed('teams.manage', 'teams.read'))).toEqual(['unplaced', 'opening']);
  });

  test('are read each under the permission of the page that answers it', async () => {
    const actor = actorNamed(ADMIN);
    await readQueue(POOL, actor, SEASON, 'r');
    const contextOf = (table: string): unknown[] =>
      calls
        .filter((call) => call.statements.some(({ text }) => isCount(text) && text.includes(table)))
        .map(({ context }) => ('actor' in context ? context.actor : undefined))
        .map((held) => [held?.permissions, held?.conditions]);
    expect(contextOf('from data_request r')).toEqual([[['exports.people'], []]]);
    expect(contextOf('from expense e')).toEqual([[['expenses.review'], expect.anything()]]);
    expect(contextOf('from cash_advance c')).toEqual([[['money.view'], []]]);
    expect(contextOf('team_candidates(')).toEqual([[['teams.manage'], []]]);
    expect(contextOf('team_opening_read(')).toEqual([[['teams.manage'], []]]);
    expect(contextOf('contribution_list(')).toEqual([[['contributions.set'], []]]);
    expect(contextOf('from task t')).toEqual([[['tasks.manage'], []]]);
    expect(contextOf('from testimonial t')).toEqual([[['testimonials.moderate'], []]]);
    expect(contextOf('from page_revision')).toEqual([[['content.manage'], []]]);
    expect(contextOf('from resource r')).toEqual([[['content.manage'], []]]);
    expect(contextOf('from job')).toEqual([[['system.manage'], []]]);
    expect(new Set(contextOf('from application a').map(String))).toEqual(
      new Set(['applications.read,']),
    );
  });

  test('of who holds a permission under a condition are read under that condition', async () => {
    await readQueue(POOL, actorNamed('director'), SEASON, 'r');
    const held = (table: string) => {
      const call = calls.find(({ statements }) =>
        statements.some(({ text }) => text.includes(table)),
      );
      return call !== undefined && 'actor' in call.context ? call.context.actor : undefined;
    };
    // A Director reviews what a Treasurer entered, and nothing else.
    expect(held('from expense e')).toMatchObject({
      permissions: ['expenses.review'],
      conditions: ['entered_by_treasurer'],
    });
    calls = [];
    await readQueue(POOL, actorNamed('treasurer of the organisation'), SEASON, 'r');
    expect(held('contact_message')).toMatchObject({
      permissions: ['inbox.manage'],
      conditions: ['addressed_to_actor'],
    });
  });

  test('that are none are left out, and one that cannot be read says so beside the others', async () => {
    const actor = actorNamed(ADMIN);
    counted = [];
    expect((await readQueue(POOL, actor, SEASON, 'r')).queue.applications).toBeUndefined();
    counted = [{ season: SEASON, count: 3 }];
    failing = 'from expense e';
    const { queue, waits } = await readQueue(POOL, actor, SEASON, 'r');
    expect(queue.expenses).toBe('failed');
    for (const kind of QUEUE_KINDS) {
      if (kind !== 'expenses') expect(queue[kind], kind).toMatchObject({ count: 3 });
    }
    // A number that is not whole is not said.
    expect(waits).toBeUndefined();
    await expect(countQueue(POOL, actor)).rejects.toThrow('down');
  });

  test('a season in the past asks for nothing, and what waits in the organisation does all the same', async () => {
    const read = await readQueue(POOL, actorNamed(ADMIN), undefined, 'r');
    expect(inOrder(Object.keys(read.queue))).toEqual([
      'requests',
      'messages',
      'testimonials',
      'pages',
      'materials',
      'jobs',
    ]);
    // No statement of a season counts one that is archived.
    const seasonal = calls.flatMap(({ statements }) =>
      statements.filter(({ text }) => text.includes('as season, count(')),
    );
    expect(seasonal).toHaveLength(9);
    for (const { text } of seasonal) {
      expect(text).toMatch(
        /s\.state (<> 'archived'|not in \(.*'archived'\)|in \('registration_open')/,
      );
    }
  });
});

describe('the number beside Today', () => {
  test('counts a thing for each application, expense or task, and one for a row that is about many', async () => {
    const { waits } = await readQueue(POOL, actorNamed(ADMIN), SEASON, 'r');
    // Three each of applications, expenses, contributions and tasks; parents, cash, travel, people without a team and
    // teams that are not opened.
    expect(waits?.seasons.get(SEASON)).toBe(3 * 4 + 5);
    // Three each of requests, messages, testimonials, pages and materials; the failed work of the server.
    expect(waits?.organisation).toBe(3 * 5 + 1);
    // The testimonials among them, which the frame says beside their view of Website.
    expect(waits?.testimonials).toBe(3);
    expect(waitsToday(waits, SEASON)).toBe(33);
    expect(waitsToday(waits, undefined)).toBe(16);
    expect(waitsToday(undefined, SEASON)).toBe(0);
  });

  test('is the same when it is counted alone, in one transaction for each permission', async () => {
    const actor = actorNamed(ADMIN);
    const { waits } = await readQueue(POOL, actor, SEASON, 'r');
    calls = [];
    expect(await countQueue(POOL, actor)).toEqual(waits);
    const permissions = calls.map(({ context }) =>
      'actor' in context ? String(context.actor.permissions) : '',
    );
    expect(new Set(permissions).size).toBe(permissions.length);
    // Nothing but counts: no name is read for a number.
    for (const { statements } of calls) {
      for (const { text } of statements) expect(isCount(text), text).toBe(true);
    }
  });

  test('is counted once for a request, whoever reads it first', async () => {
    const actor = actorNamed(ADMIN);
    const known = { seasons: new Map([[SEASON, 7]]), organisation: 2 };
    rememberWaits(actor, 'first', known);
    expect(await readWaits(POOL, actor, 'first')).toBe(known);
    expect(calls).toHaveLength(0);
    await readWaits(POOL, actor, 'second');
    const counts = calls.length;
    expect(counts).toBeGreaterThan(0);
    await readWaits(POOL, actor, 'second');
    expect(calls).toHaveLength(counts);
  });

  test('that could not be read is not said, and not asked for again in the request', async () => {
    const actor = actorNamed(ADMIN);
    failing = 'from expense e';
    expect(await readWaits(POOL, actor, 'third')).toBeUndefined();
    // The counts that had begun beside it come to their end.
    await new Promise((resolve) => setImmediate(resolve));
    const counts = calls.length;
    expect(await readWaits(POOL, actor, 'third')).toBeUndefined();
    expect(calls).toHaveLength(counts);
  });
});

const FRAME = (state: FrameSeason['state']): FrameSeason => ({
  id: SEASON,
  slug: 'example-2027',
  name: { en: 'Example Camps 2027' },
  state,
  featured: true,
  today: '2027-05-07',
  days: {
    registration_opens_on: null,
    registration_closes_on: null,
    training_day: null,
    starts_on: null,
    ends_on: null,
    evaluation_day: null,
  },
});

describe('one opening of Today', () => {
  const records = () =>
    calls.flatMap(({ context, statements }) =>
      statements
        .filter(({ text }) => text.includes('insert into data_access_event'))
        .map(({ values }) => ({ context, values })),
    );
  /** The records of names: the budget keeps a record of its own, of figures, wherever it is read. */
  const named = () => records().filter(({ values }) => values[1] !== 'budget');

  test('is one record of the names that are drawn, written before they are', async () => {
    const actor = actorNamed(ADMIN);
    const read = await readToday(POOL, actor, FRAME('registration_open'), 'r');
    expect(read?.queue.applications).toMatchObject({ count: 3 });
    const [record, ...others] = named();
    expect(others).toEqual([]);
    const [kind, subject, filter, names] = record?.values ?? [];
    expect([kind, subject]).toEqual(['read', 'waiting']);
    expect(String(filter)).toContain(SEASON);
    // Two each of the applications, the parents, the leaders with cash, the travellers, those without a team, those who
    // owe, and those a late task was given to.
    expect(names).toBe(14);
    // Only the days of the season are read after it.
    const last = calls.at(-1);
    expect(last?.statements[0]?.text).toContain('insert into data_access_event');
  });

  test('draws nobody when the record cannot be written', async () => {
    failing = 'insert into data_access_event';
    const season = FRAME('registration_open');
    expect(await readToday(POOL, actorNamed(ADMIN), season, 'r')).toBeUndefined();
    expect(await readBeside(POOL, actorNamed(ADMIN), season, 'r', 'one')).toBeUndefined();
  });

  test('that names nobody writes no record', async () => {
    counted = [];
    const read = await readToday(POOL, actorNamed('editor'), FRAME('archived'), 'r');
    expect(read?.queue.pages).toMatchObject({ count: 3 });
    expect(named()).toEqual([]);
  });

  test('beside an open record reads what waits alone, with a record of its own', async () => {
    const actor = actorNamed(ADMIN);
    const queue = await readBeside(POOL, actor, FRAME('registration_open'), 'r', 'OPEN-one');
    expect(queue?.applications).toMatchObject({ count: 3 });
    expect(named()).toHaveLength(1);
    const texts = calls.flatMap(({ statements }) => statements.map(({ text }) => text));
    expect(texts.filter((text) => text.includes('from season_transition'))).toEqual([]);
    // The open one is asked for with the first of its kind, and Today asks for none.
    const asked = () =>
      calls.flatMap(({ statements }) =>
        statements
          .filter(({ text }) => text.includes('over (order by a.submitted_at, a.id)'))
          .map(({ values }) => values),
      );
    expect(asked()).toHaveLength(1);
    expect(asked()[0]?.at(-1)).toBe('open-one');
    calls = [];
    await readToday(POOL, actor, FRAME('registration_open'), 'r');
    expect(asked().map((values) => values.at(-1))).toEqual([null]);
  });

  test('of an archived season asks nothing of it', async () => {
    const read = await readToday(POOL, actorNamed(ADMIN), FRAME('archived'), 'r');
    expect(read?.queue.applications).toBeUndefined();
    expect(read?.queue.requests).toMatchObject({ count: 3 });
  });
});
