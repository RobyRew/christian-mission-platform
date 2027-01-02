// The contributions as they are drawn and posted (src/pages/money/contributions.astro, src/pages/admin/contributions.astro;
// docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, sections 4 and 6): the sums, the chips, the rows with their box and
// their button, the same on Today, Undo, the sheet of one person, the reminder that asks first, and the old address,
// which leads on. What the database lets whom read and set is tested in packages/db and packages/apply; here it is
// given. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type * as RemindOf from '@platform/apply/staff/remind';
import type * as StoreOf from '@platform/apply/trip/contributions';
import type { ContributionChange, ContributionRow } from '@platform/apply/trip/contributions';
import { TripError } from '@platform/apply/trip/errors';
import type { Assignment } from '@platform/core/access/authorize';
import type { Scope } from '@platform/core/access/scopes';
import type { Locale } from '@platform/i18n';

import { itemOf } from '../src/components/finance/contributions/items.ts';
import TodayPage from '../src/pages/admin/index.astro';
import PostPage from '../src/pages/admin/contributions.astro';
import ViewPage from '../src/pages/money/contributions.astro';
import type * as TodayOf from '../src/panel/queue/today.ts';
import type * as PersonOf from '../src/portal/person.ts';
import {
  DARIA,
  EAST,
  idOf,
  ILINCA,
  LINA,
  OWN,
  PAVEL,
  RADU,
  REGIONS,
  REMINDED,
  ROWS,
  SARA,
  TOMAS,
  TREASURER,
  WEST,
} from './support/contributions-world.ts';
import { elementOf, linksOf, todayOf, wordsOf } from './support/queue-world.ts';
import { DIRECTOR, LAST_YEAR, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const world = vi.hoisted(
  (): {
    who: unknown;
    today: unknown;
    rows: unknown[];
    set: unknown[];
    refuse: Map<string, Error>;
    now: Map<string, unknown>;
    asked: string[][];
    sent: string[];
    left: Set<string>;
  } => ({
    who: undefined,
    today: undefined,
    rows: [],
    set: [],
    refuse: new Map(),
    now: new Map(),
    asked: [],
    sent: [],
    left: new Set(),
  }),
);

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('../src/panel/queue/today.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TodayOf>();
  return { ...actual, readToday: () => Promise.resolve(world.today) };
});
vi.mock('@platform/apply/trip/contributions', async (importOriginal) => {
  const actual = await importOriginal<typeof StoreOf>();
  return {
    ...actual,
    readSeasonContributions: () => Promise.resolve(world.rows),
    readApplicationContribution: (_: unknown, __: string, id: string) =>
      Promise.resolve(world.now.get(id) ?? null),
    setContribution: (_: unknown, change: ContributionChange) => {
      const refused = world.refuse.get(change.application);
      if (refused !== undefined) return Promise.reject(refused);
      world.set.push(change);
      return Promise.resolve();
    },
  };
});
vi.mock('@platform/apply/staff/remind', async (importOriginal) => {
  const actual = await importOriginal<typeof RemindOf>();
  return {
    ...actual,
    lastReminders: () => Promise.resolve([...REMINDED]),
    askReminders: (_: unknown, { applications }: { applications: readonly string[] }) => {
      world.asked.push([...applications]);
      return Promise.resolve({
        people: applications.map((id) => ({
          id,
          givenName: 'Daria',
          familyName: 'Amsel',
          recipient: 'person',
          things: ['contribution'],
          left: world.left.has(id) ? 'today' : null,
          remindedAt: null,
        })),
        preview: null,
      });
    },
    sendReminder: (_: unknown, { application }: { application: string }) => {
      world.sent.push(application);
      return Promise.resolve({ left: null, guardian: null });
    },
  };
});

const POST = '/admin/contributions';
const VIEW = '/money/contributions';

interface Ask {
  who?: Someone;
  path?: string;
  locale?: Locale;
  seasons?: readonly object[];
  rows?: readonly ContributionRow[];
  form?: readonly (readonly [string, string])[];
  page?: unknown;
  /** Without the permission that marks a contribution. */
  reads?: boolean;
  /** The roles as the person holds them, in the place of the persona's. */
  holds?: (held: readonly Assignment[]) => readonly Assignment[];
}

const withoutSet = (held: readonly Assignment[]): Assignment[] =>
  held.map((each) => ({
    ...each,
    grants: each.grants.filter(({ permission }) => permission !== 'contributions.set'),
  }));
/** The same roles, as one of the role editor may be held: in another scope. */
const heldIn =
  (scope: Scope) =>
  (held: readonly Assignment[]): Assignment[] =>
    held.map((each) => ({ ...each, scope }));

interface Drawn {
  body: string;
  status: number;
  led: string | undefined;
}

async function draw(ask: Ask = {}): Promise<Drawn> {
  const { who = TREASURER, locale = 'en', seasons, form, rows = ROWS } = ask;
  const page = ask.page ?? (form === undefined ? ViewPage : PostPage);
  world.who = who;
  world.rows = [...rows];
  const url = new URL(ask.path ?? (form === undefined ? VIEW : POST), 'https://app.example.org');
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = shellLocals(who, seasons === undefined ? {} : { seasons });
  const holds = ask.reads === true ? withoutSet : ask.holds;
  if (holds !== undefined && locals.access.actor !== undefined) {
    const { actor } = locals.access;
    locals.access.actor = { ...actor, assignments: holds(actor.assignments) };
  }
  const { pool } = locals.services();
  const query = (text: string): Promise<unknown> =>
    text.includes('from region')
      ? Promise.resolve({ rows: REGIONS })
      : (pool.query(text) as Promise<unknown>);
  locals.services = () =>
    ({
      pool: { query, connect: () => Promise.resolve({ query, release: () => undefined }) },
    }) as never;
  const body = form === undefined ? undefined : new URLSearchParams(form as never).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    page as never,
    {
      request: new Request(
        url,
        body === undefined
          ? undefined
          : {
              method: 'POST',
              body,
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(body)),
                origin: 'https://app.example.org',
              },
            },
      ),
      routePattern: page === TodayPage ? '/admin' : url.pathname,
      locals,
      partial: false,
    } as never,
  );
  return { body: await response.text(), status: response.status, led: locals.seeOther };
}

const rowOf = (body: string, { application }: ContributionRow): string =>
  elementOf(body, 'li', `id="co-${application}"`);
const chipsOf = (body: string): string => elementOf(body, 'nav', 'class="ap-chips"');
const sheetOf = (body: string): string => elementOf(body, 'dialog', 'class="pk-question"');
/** Whom the one press reminds. */
const remindedIn = (body: string): (string | undefined)[] =>
  [...elementOf(body, 'form', 'id="co-remind"').matchAll(/name="item" value="([^"]+)"/g)].map(
    ([, id]) => id,
  );
/** The form that takes a mark back. */
const undoOf = (body: string): string | undefined =>
  [...body.matchAll(/<form\b[\s\S]*?<\/form>/g)]
    .map(([form]) => form)
    .find((form) => form.includes('contribution.unpaid'));
/** The people whose box is drawn ticked, by the application. */
const tickedIn = (body: string): (string | undefined)[] =>
  [...body.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)]
    .filter(([box]) => /\schecked/.test(box))
    .map(([box]) => /value="([^":]+):/.exec(box)?.[1]);
const unescaped = (href: string): string => href.replaceAll('&amp;', '&');
const paidNow = (row: ContributionRow, version: number): ContributionRow => ({
  ...row,
  state: 'paid',
  version,
  setBy: { givenName: 'Teo', familyName: 'Exemplu', at: new Date() },
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-05-07T10:20:00Z'), toFake: ['Date'] });
  world.set = [];
  world.refuse = new Map();
  world.now = new Map();
  world.asked = [];
  world.sent = [];
  world.left = new Set();
  world.today = undefined;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the view', () => {
  test('says what is still to come and what came, one for each currency', async () => {
    const sums = wordsOf(elementOf((await draw()).body, 'ul', 'class="co-sums'));
    expect(sums).toBe(
      '120 EUR still to come 120 EUR came from one person ' +
        '1,750 RON still to come 1,000 RON came from 2 people',
    );
  });

  test('says what came alone once nobody still has to pay', async () => {
    const { body } = await draw({ rows: [RADU, SARA] });
    expect(wordsOf(elementOf(body, 'ul', 'class="co-sums'))).toBe('1,000 RON came from 2 people');
    expect(wordsOf(body)).toContain('Nobody has anything left to pay');
  });

  test('has four chips with how many, each an address of its own, and To pay first', async () => {
    const chips = chipsOf((await draw()).body);
    expect(wordsOf(chips)).toBe('To pay 5 Paid 3 Scholarship 1 Waived 1');
    expect(linksOf(chips)).toEqual([
      VIEW,
      `${VIEW}?state=paid`,
      `${VIEW}?state=scholarship`,
      `${VIEW}?state=waived`,
    ]);
    expect(wordsOf(elementOf(chips, 'a', 'aria-current="true"'))).toBe('To pay 5');
  });

  test('has a box and a button on the row of whoever still has to pay, with the version it was read with', async () => {
    const { body } = await draw();
    const row = rowOf(body, TOMAS);
    expect(wordsOf(row)).toContain('120 EUR');
    expect(wordsOf(row)).toContain('Reminded 24 April');
    expect(row).toMatch(new RegExp(`type="checkbox"[^>]*value="${itemOf(TOMAS)}"`));
    expect(elementOf(row, 'button', 'form="co-one"')).toContain(`value="${itemOf(TOMAS)}"`);
    for (const id of ['co-one', 'co-ticked']) {
      expect(elementOf(body, 'form', `id="${id}"`)).toContain(`action="${POST}"`);
    }
    const ofTicked = [...body.matchAll(/<button\b[^>]*form="co-ticked"[^>]*>/g)].map(
      ([button]) => /value="([^"]+)"/.exec(button)?.[1],
    );
    expect(ofTicked).toEqual(['contribution.remind', 'contribution.paid']);
  });

  test('tells the bar how many one post takes, for the list has no pages and holds more', async () => {
    const { body } = await draw();
    expect(elementOf(body, 'div', 'data-pick-bar')).toContain('data-most="50"');
    expect(wordsOf(elementOf(body, 'p', 'data-pick-most hidden'))).toBe('No more than 50 at once');
  });

  test('gives the reader nothing to press on their own row', async () => {
    const row = rowOf((await draw()).body, OWN);
    expect(wordsOf(row)).toContain('Teo Exemplu');
    expect(row).not.toMatch(/<button|<input|<a /);
  });

  test('gives whoever may only read the figures, and no box, button, sheet or reminder', async () => {
    for (const ask of [
      { reads: true },
      { who: DIRECTOR, path: `${VIEW}?season=${LAST_YEAR.id}` },
    ] satisfies Ask[]) {
      const { body } = await draw(ask);
      expect(wordsOf(rowOf(body, DARIA))).toContain('500 RON');
      expect(rowOf(body, DARIA)).not.toMatch(/<button|<input|<a /);
      expect(body).not.toContain('co-ticked');
      expect(body).not.toContain('id="co-remind"');
    }
    const open = await draw({ reads: true, path: `${VIEW}?open=${DARIA.application}` });
    expect(open.body).not.toContain('class="pk-question"');
  });

  test('gives a role held in a region what it may change of that region, and of the others the figures', async () => {
    const inEast = heldIn({ type: 'region', id: EAST });
    /** Reads the season, and marks in one region alone. */
    const wide = (held: readonly Assignment[]): readonly Assignment[] => [
      ...withoutSet(held),
      ...inEast(held),
    ];
    for (const holds of [inEast, wide]) {
      const { body } = await draw({ holds });
      expect(rowOf(body, DARIA)).toContain(`value="${itemOf(DARIA)}"`);
      expect(elementOf(rowOf(body, DARIA), 'button', 'form="co-one"')).not.toBe('');
      // Of the west, and of no region.
      for (const row of [TOMAS, LINA]) {
        expect(wordsOf(rowOf(body, row))).toContain(row.familyName);
        expect(rowOf(body, row)).not.toMatch(/<button|<input|<a /);
      }
      expect(remindedIn(body)).toEqual([DARIA, PAVEL, ILINCA].map((row) => row.application));
      const sheet = async (row: ContributionRow): Promise<boolean> =>
        (await draw({ holds, path: `${VIEW}?open=${row.application}` })).body.includes(
          'class="pk-question"',
        );
      expect([await sheet(DARIA), await sheet(TOMAS)]).toEqual([true, false]);
      const line = await draw({
        holds,
        path: `${VIEW}?paid=${DARIA.application},${TOMAS.application}`,
        rows: [paidNow(DARIA, 1), paidNow(TOMAS, 3)],
      });
      const undo = undoOf(line.body);
      expect(undo).toContain(`value="${DARIA.application}:1"`);
      expect(undo).not.toContain(TOMAS.application);
    }
  });

  test('has neither boxes nor their bar where the reader alone still has to pay', async () => {
    const { body } = await draw({ rows: [OWN, RADU] });
    expect(wordsOf(rowOf(body, OWN))).toContain('500 RON');
    expect(body).not.toContain('data-pick-bar');
  });

  test('says of the paid who marked them and when, with what they paid then', async () => {
    const { body } = await draw({ path: `${VIEW}?state=paid` });
    const row = wordsOf(rowOf(body, SARA));
    expect(row).toContain('Marked by Teo Exemplu, 5 May');
    expect(row).toContain('500 RON');
    expect(row).not.toContain('700');
    expect(rowOf(body, SARA)).not.toContain('<button');
  });

  test('has whoever is asked no sum folded under To pay, each with a sum to write down', async () => {
    const { body } = await draw();
    const fold = elementOf(body, 'details', 'class="co-wish"');
    expect(wordsOf(elementOf(fold, 'summary', ''))).toBe('They give what they wish 2');
    expect(linksOf(rowOf(fold, LINA)).map(unescaped)).toContain(`${VIEW}?open=${LINA.application}`);
    expect((await draw({ path: `${VIEW}?state=paid` })).body).not.toContain('co-wish');
  });

  test('narrows to a region, which the chips and the posts keep', async () => {
    const { body } = await draw({ path: `${VIEW}?region=${WEST}` });
    expect(wordsOf(chipsOf(body))).toBe('To pay 1 Paid 1 Scholarship 0 Waived 0');
    for (const href of linksOf(chipsOf(body))) expect(href).toContain(`region=${WEST}`);
    expect(elementOf(body, 'form', 'id="co-one"')).toContain(`region=${WEST}`);
    expect(elementOf(body, 'button', 'popovertarget="co-narrow"')).toContain('ap-narrowed');
    // One region alone is nothing to narrow to.
    expect((await draw({ rows: [DARIA, ILINCA] })).body).not.toContain('id="co-narrow"');
  });

  test('reminds everybody who still has to pay but the reader, whoever was never reminded first', async () => {
    expect(remindedIn((await draw()).body)).toEqual(
      [DARIA, PAVEL, TOMAS, ILINCA].map(({ application }) => application),
    );
  });

  test('says that the contributions begin with the first person accepted, and nothing else', async () => {
    const { body } = await draw({ rows: [] });
    expect(wordsOf(body)).toContain('Contributions begin with the first person accepted');
    expect(body).not.toContain('ap-chips');
  });

  test('has the sheet of one person open over it, with the sum staff set and what an empty one means', async () => {
    const sheet = sheetOf((await draw({ path: `${VIEW}?open=${ILINCA.application}` })).body);
    expect(wordsOf(sheet)).toContain('What is asked of Ilinca Crai');
    expect(sheet).toMatch(/name="amount"[^>]*value="250"/);
    expect(wordsOf(sheet)).toContain('Empty means the season’s sum for Example East, 500 RON.');
    expect(sheet).toContain('name="expected" value="1"');
  });

  test('has no line that joins facts by dots', async () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const { body } = await draw({ locale });
      expect(wordsOf(elementOf(body, 'main', ''))).not.toContain('·');
    }
  });
});

describe('Mark paid', () => {
  const one = [
    ['action', 'contribution.paid'],
    ['item', itemOf(DARIA)],
  ] as const;

  test('says nothing of the sum, and leads back to the view with who was marked', async () => {
    const { led } = await draw({ path: `${POST}?region=${WEST}`, form: one });
    expect(world.set).toEqual([{ application: DARIA.application, expected: null, state: 'paid' }]);
    expect(led).toBe(`${VIEW}?region=${WEST}&paid=${DARIA.application}`);
  });

  test('of several leaves whoever changed meanwhile, and says so of them by name', async () => {
    world.refuse.set(TOMAS.application, new TripError('stale'));
    const { led } = await draw({
      form: [...one, ['item', itemOf(TOMAS)], ['item', itemOf(PAVEL)]],
    });
    const after = new URL(led ?? '', 'https://app.example.org');
    expect(after.searchParams.get('paid')).toBe(`${DARIA.application},${PAVEL.application}`);
    expect(after.searchParams.get('changed')).toBe(TOMAS.application);

    const { body } = await draw({
      path: after.pathname + after.search,
      rows: [paidNow(DARIA, 1), TOMAS, paidNow(PAVEL, 1)],
    });
    const line = wordsOf(body);
    expect(line).toContain('2 of 3 are marked paid.');
    expect(line).toContain('Someone changed Tomás Baltar since. Look again.');
  });

  test('that marked nobody is refused over the view, with its status', async () => {
    world.refuse.set(DARIA.application, new TripError('stale'));
    const { body, status, led } = await draw({ form: one });
    expect([status, led]).toEqual([409, undefined]);
    expect(wordsOf(body)).toContain('Someone changed this a moment ago. Look at it again.');
    expect(elementOf(body, 'form', 'id="co-one"')).toContain(`action="${POST}"`);
  });

  test('pressed twice at once is said as done: the first press made the change', async () => {
    world.refuse.set(DARIA.application, new TripError('stale'));
    world.now.set(DARIA.application, paidNow(DARIA, 1));
    expect((await draw({ form: one })).led).toBe(`${VIEW}?paid=${DARIA.application}`);
  });

  test('without anybody ticked says to tick somebody', async () => {
    const { body, status } = await draw({ form: [['action', 'contribution.paid']] });
    expect(status).toBe(422);
    expect(elementOf(body, 'div', 'role="alert"')).not.toBe('');
    expect(world.set).toEqual([]);
  });

  test('of more than one post takes marks nobody, and leaves them ticked to untick some', async () => {
    const many = Array.from({ length: 51 }, (_, index) => ['item', `${idOf(index + 1)}:1`]);
    const { body, status } = await draw({
      form: [['action', 'contribution.paid'], ...many] as [string, string][],
    });
    expect([status, world.set]).toEqual([422, []]);
    expect(tickedIn(body).length).toBe(4);
    expect(wordsOf(elementOf(body, 'b', 'data-pick-count'))).toBe('4 people');
  });

  test('has Undo for the half minute after it, with the version it left, and takes the press back', async () => {
    const path = `${VIEW}?paid=${DARIA.application}`;
    const { body } = await draw({ path, rows: [paidNow(DARIA, 1), TOMAS] });
    expect(wordsOf(body)).toContain('Daria Amsel is marked paid, 500 RON.');
    expect(undoOf(body)).toContain(`value="${DARIA.application}:1"`);
    // Opened later, the address says nothing.
    const late = { ...paidNow(DARIA, 1), setBy: RADU.setBy };
    expect((await draw({ path, rows: [late, TOMAS] })).body).not.toContain('contribution.unpaid');

    const { led } = await draw({
      form: [
        ['action', 'contribution.unpaid'],
        ['item', `${DARIA.application}:1`],
      ],
    });
    expect(world.set).toEqual([{ application: DARIA.application, expected: 1, state: 'pending' }]);
    expect(led).toBe(`${VIEW}?done=unpaid`);
  });

  test('taken back twice at once is said as done, and only where it was taken back', async () => {
    const undo = [
      ['action', 'contribution.unpaid'],
      ['item', `${DARIA.application}:1`],
    ] as const;
    world.refuse.set(DARIA.application, new TripError('stale'));
    world.now.set(DARIA.application, { ...paidNow(DARIA, 2), state: 'pending' });
    expect((await draw({ form: undo })).led).toBe(`${VIEW}?done=unpaid`);
    // Marked anew since, or changed more than once.
    for (const now of [paidNow(DARIA, 2), { ...paidNow(DARIA, 3), state: 'pending' as const }]) {
      world.now.set(DARIA.application, now);
      expect((await draw({ form: undo })).status).toBe(409);
    }
  });
});

describe('the sheet', () => {
  const fields = (amount: string): [string, string][] => [
    ['action', 'contribution.set'],
    ['application', ILINCA.application],
    ['state', 'pending'],
    ['expected', '1'],
    ['amount', amount],
    ['currency', 'RON'],
  ];

  test('saved without a sum follows the season’s, whatever currency its list stands on', async () => {
    const { led } = await draw({ form: fields('') });
    expect(world.set).toEqual([
      { application: ILINCA.application, state: 'pending', amount: null, expected: 1 },
    ]);
    expect(led).toBe(`${VIEW}?done=contribution.set#co-${ILINCA.application}`);
  });

  test('refused is open again, with what was typed and the fault by its field', async () => {
    const { body, status } = await draw({ form: fields('much') });
    expect(status).toBe(422);
    const sheet = sheetOf(body);
    expect(sheet).toMatch(/name="amount"[^>]*value="much"/);
    expect(sheet).toContain('aria-invalid="true"');
    expect(wordsOf(sheet)).toContain('Write the sum in figures, such as 150 or 150.50.');
  });
});

describe('Remind', () => {
  const asked: [string, string][] = [
    ['action', 'contribution.remind'],
    ['item', DARIA.application],
    ['item', PAVEL.application],
  ];

  test('asks first, and sends nothing before the answer', async () => {
    const { body, led } = await draw({ form: asked });
    expect(led).toBeUndefined();
    expect(world.sent).toEqual([]);
    const sheet = sheetOf(body);
    expect(sheet).toContain(`action="${POST}"`);
    expect(sheet).toContain('name="action" value="contribution.remind"');
  });

  test('takes the ticked rows as they are posted, with their versions', async () => {
    await draw({
      form: [
        ['action', 'contribution.remind'],
        ['item', itemOf(TOMAS)],
      ],
    });
    expect(world.asked).toEqual([[TOMAS.application]]);
  });

  test('of nobody, or of more than one post takes, says how many can be ticked and sends nothing', async () => {
    const many = Array.from({ length: 51 }, (_, index) => ['item', `${idOf(index + 1)}:1`]);
    for (const items of [[], many] as [string, string][][]) {
      const { body, status } = await draw({
        form: [['action', 'contribution.remind'], ['confirm', 'yes'], ...items],
      });
      expect(status).toBe(422);
      expect(wordsOf(elementOf(body, 'div', 'role="alert"'))).toContain(
        'Tick between 1 and 50 people, each once.',
      );
      // Whoever ticked too many unticks some, and does not begin anew.
      expect(tickedIn(body).length).toBe(items.length === 0 ? 0 : 4);
    }
    expect([world.asked, world.sent]).toEqual([[], []]);
  });

  test('of ticked rows leaves them ticked under the question, and after "Not now"', async () => {
    const ticked: [string, string][] = [
      ['action', 'contribution.remind'],
      ['item', itemOf(DARIA)],
      ['item', itemOf(TOMAS)],
    ];
    world.left = new Set([TOMAS.application]);
    const { body } = await draw({ form: ticked });
    expect(tickedIn(body)).toEqual([DARIA.application, TOMAS.application]);
    const sheet = sheetOf(body);
    expect(sheet).toContain(`name="item" value="${itemOf(DARIA)}"`);
    expect(sheet).toContain(`name="left" value="${itemOf(TOMAS)}"`);
    expect(elementOf(sheet, 'button', 'value="no"')).not.toBe('');

    const back = await draw({
      form: [
        ['action', 'contribution.remind'],
        ['item', itemOf(DARIA)],
        ['left', itemOf(TOMAS)],
        ['confirm', 'no'],
      ],
    });
    expect([back.status, back.led]).toEqual([200, undefined]);
    expect(back.body).not.toContain('class="pk-question"');
    expect(tickedIn(back.body)).toEqual([DARIA.application, TOMAS.application]);
    expect(world.sent).toEqual([]);
  });

  test('that reaches nobody says why, and asks nothing', async () => {
    world.left = new Set([DARIA.application, PAVEL.application]);
    const { body, status } = await draw({ form: asked });
    expect(status).toBe(409);
    expect(body).not.toContain('class="pk-question"');
  });
});

describe('the old address', () => {
  test('leads on to the view in one step, with what it names', async () => {
    const leads = async (search: string): Promise<string | undefined> =>
      (await draw({ page: PostPage, path: `${POST}${search}` })).led;
    expect(await leads('')).toBe(VIEW);
    expect(await leads(`?state=all&lang=ro`)).toBe(`${VIEW}?lang=ro`);
    expect(await leads(`?state=paid&region=${WEST}&open=${idOf(6)}`)).toBe(
      `${VIEW}?state=paid&region=${WEST}&open=${idOf(6)}`,
    );
  });
});

describe('on Today', () => {
  const owing = {
    count: 5,
    part: {
      people: [DARIA, TOMAS, ILINCA].map((row) => ({
        id: row.application,
        version: row.version,
        givenName: row.givenName,
        familyName: row.familyName,
        sum: row.expected ?? { amountMinor: 0, currency: 'RON' },
      })),
      applications: [DARIA, TOMAS, ILINCA, PAVEL].map(({ application }) => application),
    },
  };
  const waiting = (body: string): string =>
    elementOf(body, 'section', 'aria-labelledby="today-waiting"');

  test('each row has the sum and a button that posts, and says that the press came from Today', async () => {
    world.today = todayOf({ queue: { contributions: owing } });
    const { body } = await draw({ page: TodayPage, path: '/' });
    const rows = waiting(body);
    expect(wordsOf(rows)).toContain('Tomás Baltar Contribution 120 EUR Mark paid');
    const [form = ''] = [...rows.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([each]) => each);
    expect(form).toContain(`action="${POST}"`);
    expect(form).toContain('name="action" value="contribution.paid"');
    expect(form).toContain(`name="item" value="${itemOf(DARIA)}"`);
    expect(form).toContain('name="from" value="/admin"');
    expect(linksOf(rows)).toContain('/?remind=contributions');
  });

  test('draws a person there with the initials they have among the contributions', async () => {
    const ana = { ...DARIA, givenName: 'Ana Maria', familyName: 'Pop Exemplu' };
    const { application: id, version, givenName, familyName } = ana;
    const sum = { amountMinor: 50000, currency: 'RON' };
    const people = [{ id, version, givenName, familyName, sum }];
    world.today = todayOf({
      queue: { contributions: { count: 1, part: { people, applications: [id] } } },
    });
    const faceIn = (body: string): string => wordsOf(elementOf(body, 'span', 'class="pk-face"'));
    const today = faceIn(waiting((await draw({ page: TodayPage, path: '/' })).body));
    expect(today).toBe('AP');
    expect(faceIn(rowOf((await draw({ rows: [ana] })).body, ana))).toBe(today);
  });

  test('leads the press back to Today, and nowhere it does not know', async () => {
    const press = (from: string): Promise<Drawn> =>
      draw({
        form: [
          ['action', 'contribution.paid'],
          ['item', itemOf(DARIA)],
          ['from', from],
        ],
      });
    expect((await press('/admin')).led).toBe(`/admin?paid=${DARIA.application}`);
    for (const from of ['https://elsewhere.example.org/', '//elsewhere.example.org', '/you']) {
      expect((await press(from)).led).toBe(`${VIEW}?paid=${DARIA.application}`);
    }
  });

  test('says there who was marked, with an Undo that comes back there', async () => {
    world.today = todayOf({ queue: {} });
    const { body } = await draw({
      page: TodayPage,
      path: `/?paid=${DARIA.application}`,
      rows: [paidNow(DARIA, 1), TOMAS],
    });
    expect(wordsOf(body)).toContain('Daria Amsel is marked paid, 500 RON.');
    expect(undoOf(body)).toContain('name="from" value="/admin"');
  });

  test('asks there before it reminds of the contribution alone, and says nothing to who sets none', async () => {
    world.today = todayOf({ queue: { contributions: owing } });
    const path = '/?remind=contributions';
    const { body } = await draw({ page: TodayPage, path });
    expect(world.asked).toEqual([owing.part.applications]);
    const sheet = sheetOf(body);
    expect(sheet).toContain(`action="${POST}"`);
    expect(sheet).toContain('name="action" value="contribution.remind"');
    expect(sheet).toContain('name="from" value="/admin"');

    world.asked = [];
    await draw({ page: TodayPage, path, reads: true });
    expect(world.asked).toEqual([]);
  });

  test('says and asks the same there of a role held in a region', async () => {
    const holds = heldIn({ type: 'region', id: EAST });
    world.today = todayOf({ queue: { contributions: owing } });
    await draw({ page: TodayPage, path: '/?remind=contributions', holds });
    expect(world.asked).toEqual([owing.part.applications]);
    const { body } = await draw({
      page: TodayPage,
      path: `/?paid=${DARIA.application}`,
      rows: [paidNow(DARIA, 1)],
      holds,
    });
    expect(wordsOf(body)).toContain('Daria Amsel is marked paid, 500 RON.');
    expect(undoOf(body)).toContain('name="from" value="/admin"');
  });
});
