// Rules of P1-18 (docs/hardening.md, "the control panel") for src/panel/overview.ts: which numbers the
// overview asks, a failed read told as such beside the others, the inbox count under addressed_to_actor and
// the expenses' under entered_by_treasurer, the permission of every other number, and the order of the seasons
// by state. That each number is the number of rows of the list it leads to is read against the seeded database
// in overview.integration.test.ts. The transaction is a stand-in that records the context and answers
// each statement by its table; no database is opened. Every name is invented.
import type { Actor, HeldGrant } from '@platform/core/access/authorize';
import { type Context, withContext } from '@platform/db/context';
import { SEASON_STATES } from '@platform/core/season/states';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  advancesToConfirm,
  applicationsOf,
  CONSENT_MISSING,
  expensesToReview,
  openRequests,
  overdueTasks,
  type OverviewNumbers,
  readOverview,
  SEASON_TASKS,
  seasonsByState,
  TO_DECIDE,
} from '../src/panel/overview.ts';

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));

const PERSON = '5eed0018-0000-4000-8000-000000000001';
const POOL = new pg.Pool({ max: 1 });

const PLAIN = (permission: string): HeldGrant => ({
  permission,
  conditions: [],
  reach: 'org',
});
const ADDRESSED: HeldGrant = {
  permission: 'inbox.manage',
  conditions: ['addressed_to_actor'],
  reach: 'org',
};

const ACTOR: Actor = {
  person: PERSON,
  secondFactor: true,
  assignments: [
    {
      role: 'director',
      staff: true,
      scope: { type: 'org' },
      grants: [
        PLAIN('seasons.manage'),
        PLAIN('content.manage'),
        PLAIN('applications.read'),
        PLAIN('exports.people'),
        PLAIN('money.view'),
        PLAIN('tasks.manage'),
        PLAIN('testimonials.moderate'),
        PLAIN('system.manage'),
      ],
    },
    {
      role: 'treasurer',
      staff: true,
      scope: { type: 'org' },
      grants: [
        ADDRESSED,
        { permission: 'expenses.review', conditions: ['entered_by_treasurer'], reach: 'org' },
      ],
    },
  ],
};

interface Call {
  context: Context;
  statements: string[];
}

let calls: Call[];
let failing: string | undefined;

/** A client that answers `season` with two states out of order, no season in progress, and a count of 3 else. */
function clientOf(call: Call) {
  return {
    query(text: string): Promise<{ rows: unknown[] }> {
      call.statements.push(text);
      if (failing !== undefined && text.includes(failing)) return Promise.reject(new Error('down'));
      if (text.includes('from season s')) return Promise.resolve({ rows: [] });
      if (text.includes('from season group')) {
        return Promise.resolve({
          rows: [
            { state: LAST_STATE, count: 2 },
            { state: SEASON_STATES[0], count: 1 },
          ],
        });
      }
      return Promise.resolve({ rows: [{ count: 3 }] });
    },
  };
}

beforeEach(() => {
  calls = [];
  failing = undefined;
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation((_pool, context, work) => {
    const call: Call = { context, statements: [] };
    calls.push(call);
    return Promise.resolve(work(clientOf(call) as never));
  });
});

const ALL = () => true;
/** What an overview holds when nothing is asked. */
const NOTHING: Record<keyof OverviewNumbers, undefined> = {
  seasons: undefined,
  current: undefined,
  toDecide: undefined,
  consentMissing: undefined,
  newMessages: undefined,
  expenses: undefined,
  requests: undefined,
  advances: undefined,
  tasks: undefined,
  testimonials: undefined,
  pageDrafts: undefined,
  unpublishedResources: undefined,
  failedJobs: undefined,
};
const LAST_STATE = SEASON_STATES[SEASON_STATES.length - 1] ?? 'draft';

describe('readOverview', () => {
  test('asks a number only when its page is seen', async () => {
    const some = await readOverview(POOL, ACTOR, (pattern) => pattern === '/admin/inbox', 'r1');
    expect(some).toEqual({ ...NOTHING, newMessages: 3 });
    expect(calls).toHaveLength(1);
    calls = [];
    const none = await readOverview(POOL, ACTOR, () => false, 'r2');
    expect(none).toEqual(NOTHING);
    expect(calls).toHaveLength(0);
    // The control: every page seen, every number read.
    const every = await readOverview(POOL, ACTOR, ALL, 'r3');
    expect(every.newMessages).toBe(3);
    expect(every.pageDrafts).toBe(3);
    expect(every.unpublishedResources).toBe(3);
    expect(every.testimonials).toBe(3);
    expect(every.failedJobs).toBe(3);
    expect(every.requests).toEqual({ count: 3, dueOn: null });
    for (const [name, value] of Object.entries(every)) expect(value, name).toBeDefined();
    expect(calls).toHaveLength(Object.keys(NOTHING).length);
  });

  test('asks each number only when the page its row opens is seen', async () => {
    const PAGES: Readonly<Record<string, (keyof OverviewNumbers)[]>> = {
      '/admin/applications': ['current', 'toDecide', 'consentMissing'],
      '/admin/seasons': ['seasons', 'current'],
      '/admin/inbox': ['newMessages'],
      '/admin/money/review': ['expenses'],
      '/admin/money/advances': ['advances'],
      '/admin/requests': ['requests'],
      [SEASON_TASKS]: ['tasks'],
      '/admin/testimonials': ['testimonials'],
      '/admin/pages': ['pageDrafts'],
      '/admin/resources': ['unpublishedResources'],
      '/admin/system': ['failedJobs'],
    };
    const covered = new Set<string>();
    for (const [page, asked] of Object.entries(PAGES)) {
      const numbers = await readOverview(POOL, ACTOR, (pattern) => pattern === page, 'r6');
      const read = Object.entries(numbers).flatMap(([name, value]) =>
        value === undefined ? [] : [name],
      );
      expect(read.sort(), page).toEqual([...asked].sort());
      for (const name of read) covered.add(name);
    }
    expect([...covered].sort()).toEqual(Object.keys(NOTHING).sort());
  });

  test('leaves out the tasks of a season whose page the person does not open', async () => {
    const season = '5eed0002-0000-4000-8000-000000000018';
    vi.mocked(withContext).mockImplementation((_pool, _context, work) =>
      Promise.resolve(
        work({
          query: () => Promise.resolve({ rows: [{ season, name: { en: 'Example' }, count: 2 }] }),
        }),
      ),
    );
    const seen = (opens: boolean) =>
      readOverview(
        POOL,
        ACTOR,
        (pattern, params) => pattern === SEASON_TASKS && (params === undefined || opens),
        'r7',
      );
    expect((await seen(true)).tasks).toEqual([{ season, name: { en: 'Example' }, count: 2 }]);
    expect((await seen(false)).tasks).toEqual([]);
  });

  test('tells a failed read as failed while the others are still returned', async () => {
    failing = 'from resource';
    const numbers = await readOverview(POOL, ACTOR, ALL, 'r4');
    expect(numbers.unpublishedResources).toBe('failed');
    expect(numbers.newMessages).toBe(3);
    expect(numbers.pageDrafts).toBe(3);
    expect(numbers.seasons).toEqual([
      { state: SEASON_STATES[0], count: 1 },
      { state: LAST_STATE, count: 2 },
    ]);
  });

  test('reads every number under the permission of its own page', async () => {
    await readOverview(POOL, ACTOR, ALL, 'r8');
    const permissionOf = (table: string): string[] =>
      calls
        .filter((call) => call.statements.some((text) => text.includes(table)))
        .flatMap((call) => ('actor' in call.context ? call.context.actor.permissions : []));
    expect(new Set(permissionOf('from application a'))).toEqual(new Set(['applications.read']));
    expect(permissionOf('from expense ')).toEqual(['expenses.review']);
    expect(permissionOf('from data_request')).toEqual(['exports.people']);
    expect(permissionOf('from cash_advance')).toEqual(['money.view']);
    expect(permissionOf('from task ')).toEqual(['tasks.manage']);
    expect(permissionOf('from testimonial')).toEqual(['testimonials.moderate']);
    expect(permissionOf('from job')).toEqual(['system.manage']);
    const review = calls.find((call) =>
      call.statements.some((text) => text.includes('from expense ')),
    );
    expect(
      review !== undefined && 'actor' in review.context && review.context.actor.conditions,
    ).toEqual(['entered_by_treasurer']);
  });

  test('counts the inbox under addressed_to_actor, and the other numbers plainly', async () => {
    await readOverview(POOL, ACTOR, ALL, 'r5');
    const inbox = calls.find((call) =>
      call.statements.some((text) => text.includes('contact_message')),
    );
    const pages = calls.find((call) =>
      call.statements.some((text) => text.includes('page_revision')),
    );
    if (inbox === undefined || pages === undefined) throw new Error('a number was not asked');
    const actorOf = (call: Call) => ('actor' in call.context ? call.context.actor : undefined);
    // The actor holds the inbox plainly nowhere: the only way is the one under the condition.
    expect(actorOf(inbox)).toMatchObject({
      permissions: ['inbox.manage'],
      conditions: ['addressed_to_actor'],
    });
    expect(actorOf(pages)).toMatchObject({ permissions: ['content.manage'], conditions: [] });
  });
});

describe('seasonsByState', () => {
  test('lists the states in the order of SEASON_STATES and leaves out a state with no season', async () => {
    const first = SEASON_STATES[0];
    const skipped = SEASON_STATES[1];
    const last = SEASON_STATES[SEASON_STATES.length - 1];
    const client = {
      query: () =>
        Promise.resolve({
          rows: [
            { state: last, count: 4 },
            { state: first, count: 1 },
          ],
        }),
    };
    const counts = await seasonsByState(client);
    expect(counts).toEqual([
      { state: first, count: 1 },
      { state: last, count: 4 },
    ]);
    expect(counts.map((entry) => entry.state)).not.toContain(skipped);
  });
});

describe('the numbers by season', () => {
  const rows = [
    { season: 'one', name: { en: 'One' }, count: 0 },
    { season: 'two', name: { en: 'Two' }, count: 4 },
  ];

  test('leave out a season with none, and an archived season’s rows', async () => {
    const statements: string[] = [];
    const client = {
      query: (text: string) => {
        statements.push(text);
        return Promise.resolve({ rows });
      },
    };
    for (const read of [
      () => applicationsOf(client, TO_DECIDE),
      () => applicationsOf(client, CONSENT_MISSING),
      () => expensesToReview(client, PERSON),
      () => advancesToConfirm(client),
      () => overdueTasks(client),
    ]) {
      expect(await read()).toEqual([rows[1]]);
    }
    // The review's queue holds what was submitted, whatever the state of its season.
    const reviewed = statements.filter((text) => text.includes('from expense '));
    expect(reviewed).toHaveLength(1);
    for (const text of statements) {
      if (!reviewed.includes(text)) expect(text).toContain("s.state <> 'archived'");
    }
  });
});

describe('openRequests', () => {
  test('gives the number and the day the first is due, and no day when none is open', async () => {
    const answering = (row: unknown) => ({ query: () => Promise.resolve({ rows: [row] }) });
    expect(await openRequests(answering({ count: 2, due_on: '2027-01-01' }))).toEqual({
      count: 2,
      dueOn: '2027-01-01',
    });
    expect(await openRequests(answering({ count: 0, due_on: null }))).toEqual({
      count: 0,
      dueOn: null,
    });
  });
});
