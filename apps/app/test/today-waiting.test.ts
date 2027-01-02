// The words and the ways of what waits on Today, and the season's line (src/components/today/; docs/slices/P1-22.md,
// 3.3): what each kind says and which address its one button has, who is offered to remind, where today stands on the
// line, and on which days a person is needed for the season. Every name is invented.
import { translator } from '@platform/i18n';
import type { ReadinessItem } from '@platform/season/readiness';
import { describe, expect, test } from 'vitest';

import { expensesHome } from '../src/components/finance/reach.ts';
import { materialsHome } from '../src/components/resource-editor/reach.ts';
import { daysAhead, needOf, stepsOf } from '../src/components/today/line.ts';
import {
  remindAddress,
  remindedFrom,
  type WaitingContext,
  type WaitingRow,
  waitingKinds,
} from '../src/components/today/waiting.ts';
import { daysText, namesText, sinceText, weekdayText } from '../src/components/today/words.ts';
import type { SeasonFacts } from '../src/panel/queue/course.ts';
import { type Queue, QUEUE_KINDS } from '../src/panel/queue/queue.ts';
import type { FrameSeason } from '../src/panel/season.ts';
import { standInFor } from './support/expenses-world.ts';
import { actorNamed } from './support/shell-world.ts';

const t = translator('en');
const NOW = new Date('2027-05-07T12:00:00Z');
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const at = (day: string): Date => new Date(`${day}T09:00:00Z`);
const named = (givenName: string) => ({ givenName, familyName: 'Exemplu' });
const people = (names: readonly string[], askedOn: Date | null = null) => ({
  people: names.map((name) => ({ ...named(name), id: name })),
  applications: [...names],
  askedOn,
});

const context = (more: Partial<WaitingContext> = {}, address = '/'): WaitingContext => ({
  t,
  locale: 'en',
  url: new URL(address, 'https://app.example.org'),
  season: { id: SEASON, carried: false },
  reminds: true,
  expenses: expensesHome(actorNamed('treasurer of the organisation')),
  materials: materialsHome(actorNamed('editor')),
  now: NOW,
  ...more,
});

/** Where the button of a row leads, or what it posts to. */
const wayOf = ({ does }: WaitingRow): string => ('href' in does ? does.href : does.post.action);

/** Each row of `queue` as it is said: its name, its detail, its end, and its button with where it leads. */
const said = (queue: Queue, more?: Partial<WaitingContext>, address?: string): unknown[] =>
  waitingKinds(queue, QUEUE_KINDS, context(more, address)).flatMap(({ rows }) =>
    rows.map((row) => [
      row.name,
      row.detail,
      row.end === undefined ? undefined : [row.end, row.weight ?? 'plain'],
      row.does.label,
      wayOf(row),
    ]),
  );

describe('a row of what waits', () => {
  test('says who, what of and since when, and opens the thing itself', () => {
    expect(
      said({
        requests: {
          count: 2,
          part: [
            {
              id: 'one',
              kind: 'export',
              name: 'Mihai Exemplu',
              askedOn: at('2027-04-12'),
              dueOn: '2027-05-12',
            },
            {
              id: 'two',
              kind: 'erasure',
              name: 'Iris Exemplu',
              askedOn: at('2027-05-01'),
              dueOn: '2027-06-01',
            },
          ],
        },
        expenses: {
          count: 2,
          part: [
            {
              id: 'three',
              merchant: 'Example Shop',
              category: { en: 'Food' },
              team: 'Example Hill',
              amountMinor: 41_250,
              currency: 'MDL',
            },
            {
              id: 'four',
              merchant: null,
              category: { en: 'Transport' },
              team: null,
              amountMinor: 1_000,
              currency: 'EUR',
            },
          ],
        },
        messages: {
          count: 1,
          part: [
            {
              id: 'five',
              name: 'Lidia Exemplu',
              kind: 'location',
              route: 'places',
              label: null,
              place: 'Example Yard',
              sentOn: at('2027-05-07'),
            },
          ],
        },
        tasks: {
          count: 1,
          part: [
            {
              id: 'six',
              title: 'Book the bus',
              team: 'Example Hill',
              person: named('Nadia'),
              days: 3,
            },
          ],
        },
        testimonials: {
          count: 1,
          part: [
            {
              id: 'seven',
              name: 'Rut Exemplu',
              season: { en: 'Example Camps 2026' },
              sentOn: at('2027-05-06'),
            },
          ],
        },
        materials: { count: 1, part: [{ id: 'eight', title: { en: 'A song' }, kind: 'song' }] },
      }),
    ).toEqual([
      // A day of the law that is less than a week away is late in its look; its word is the day either way.
      [
        'Mihai Exemplu',
        'Asked for a copy of their data',
        ['By 12 May', 'late'],
        'Answer',
        '/settings/data?request=one#request-one',
      ],
      [
        'Iris Exemplu',
        'Asked to have their data deleted',
        ['By 1 June', 'plain'],
        'Answer',
        '/settings/data?request=two#request-two',
      ],
      [
        'Example Shop',
        'Example Hill, Food',
        ['MDL\u00a0412.50', 'figure'],
        'Review',
        '/money/expenses/three?from=today',
      ],
      [
        'Transport',
        'Season pot',
        ['€10.00', 'figure'],
        'Review',
        '/money/expenses/four?from=today',
      ],
      [
        'Lidia Exemplu',
        'Offers a place in Example Yard',
        ['Today', 'plain'],
        'Answer',
        '/messages/five?from=today',
      ],
      [
        'Book the bus',
        'Example Hill, Nadia Exemplu',
        ['3 days late', 'late'],
        'Open',
        '/calendar/tasks/six',
      ],
      [
        'Rut Exemplu',
        'A testimonial to read, Example Camps 2026',
        ['Yesterday', 'plain'],
        'Open',
        '/website/testimonials/seven?from=today',
      ],
      ['A song', 'A material not published', undefined, 'Open', '/materials/eight'],
    ]);
  });

  test('is one for the people of a kind, whom one press reminds', () => {
    const queue: Queue = {
      parents: { count: 1, part: people(['Ilinca']) },
      travel: { count: 6, part: people(['Carmen', 'Mihai', 'Iris'], at('2027-05-02')) },
    };
    expect(said(queue)).toEqual([
      ['One parent has not agreed', 'For Ilinca', undefined, 'Remind', '/?remind=parents'],
      [
        '6 people have not said how they arrive',
        'Asked last on 2 May',
        undefined,
        'Remind',
        '/?remind=travel',
      ],
    ]);
    // Who may not write to them opens their list instead.
    const read = said(queue, { reminds: false }) as string[][];
    expect(read.map((row) => row[3])).toEqual(['Open', 'Open']);
    expect(read.map((row) => row[4]?.split('?')[0])).toEqual(['/people', '/people/arrivals']);
  });

  test('is one for each contribution, with its sum and a button that marks it paid', () => {
    const owing = (id: string, version: number | null) => ({
      ...named(id),
      id,
      version,
      sum: { amountMinor: 50_000, currency: 'RON' },
    });
    const queue: Queue = {
      contributions: {
        count: 5,
        part: {
          people: [owing('Carmen', null), owing('Mihai', 3)],
          applications: ['Carmen', 'Mihai', 'Iris', 'Rut', 'Ada'],
        },
      },
    };
    expect(said(queue)).toEqual([
      [
        'Carmen Exemplu',
        'Contribution',
        ['500 RON', 'figure'],
        'Mark paid',
        '/admin/contributions',
      ],
      ['Mihai Exemplu', 'Contribution', ['500 RON', 'figure'], 'Mark paid', '/admin/contributions'],
    ]);
    const [kind] = waitingKinds(queue, QUEUE_KINDS, context());
    const [, second] = kind?.rows ?? [];
    // The version it was read with, and the page to come back to.
    expect(second?.does).toMatchObject({
      post: {
        fields: [
          ['action', 'contribution.paid'],
          ['item', 'Mihai:3'],
          ['from', '/admin'],
        ],
      },
    });
    // The rows are people, so the ways to all of them and to the reminder stand under them.
    expect(kind?.all).toMatchObject({ label: 'All 5' });
    expect(kind?.all?.href).toBe(`/money/contributions?season=${SEASON}`);
    expect(kind?.reminds).toEqual({ label: 'Remind', href: '/?remind=contributions' });
  });

  test('is one for the teams that nobody has opened, and leads to the sheet that opens them', () => {
    const queue = (startsOn: string | null, begun = false): Queue => ({
      opening: { count: 1, part: { startsOn, begun } },
    });
    expect(said(queue('2027-08-02'))).toEqual([
      [
        'The teams are not opened yet',
        'The first day is 2 August',
        undefined,
        'Open the teams',
        '/teams?opening=open',
      ],
    ]);
    // Nothing opens them by itself, so the row stands once the season has begun, and says so.
    expect((said(queue('2027-08-02', true)) as string[][])[0]?.[1]).toBe('The season has begun');
    const carried = said(queue(null), { season: { id: SEASON, carried: true } }) as string[][];
    expect(carried[0]?.[1]).toBeUndefined();
    expect(carried[0]?.[4]).toBe(`/teams?season=${SEASON}&opening=open`);
  });

  test('of the season names it in its address, and of the organisation only when it was chosen', () => {
    const queue: Queue = {
      requests: { count: 4, part: [] },
      expenses: { count: 4, part: [] },
      messages: { count: 4, part: [] },
      cash: { count: 1, part: { leaders: [named('Radu')], amounts: [] } },
    };
    const ways = (more: Partial<WaitingContext>, address: string): (string | undefined)[] =>
      waitingKinds(queue, QUEUE_KINDS, context(more, address)).map(
        ({ all, rows: [first] }) => all?.href ?? (first && wayOf(first)),
      );
    expect(ways({}, '/')).toEqual([
      '/settings/data',
      `/money/expenses?season=${SEASON}&state=submitted`,
      '/messages',
      `/money?season=${SEASON}`,
    ]);
    const chosen = ways({ season: { id: SEASON, carried: true } }, `/?season=${SEASON}&lang=ro`);
    for (const way of chosen) {
      expect(way).toContain(`season=${SEASON}`);
      expect(way).toMatch(/lang=ro$/);
    }
  });

  test('leads whoever reviews and sees no money to the expenses at the address of the review', () => {
    const [kind] = waitingKinds(
      {
        expenses: {
          count: 4,
          part: [
            {
              id: 'three',
              merchant: 'Example Shop',
              category: { en: 'Food' },
              team: null,
              amountMinor: 41_250,
              currency: 'MDL',
            },
          ],
        },
      },
      QUEUE_KINDS,
      context({ expenses: expensesHome(standInFor('treasurer', 'expenses.review')) }),
    );
    expect(kind?.rows.map(wayOf)).toEqual(['/admin/money/review/three?from=today']);
    expect(kind?.all?.href).toBe(`/admin/money/review?season=${SEASON}&state=submitted`);
  });

  test('leads to the materials that are not published, at the address of before for whoever only changes them', () => {
    const queue: Queue = {
      materials: { count: 9, part: [{ id: 'eight', kind: 'song', title: { en: 'A song' } }] },
    };
    const all = (more: Partial<WaitingContext> = {}): (string | undefined)[] =>
      waitingKinds(queue, QUEUE_KINDS, context(more)).flatMap((kind) => [
        kind.all?.href,
        ...kind.rows.map(wayOf),
      ]);
    expect(all()).toEqual(['/materials?all=1&published=no', '/materials/eight']);
    expect(all({ materials: materialsHome(standInFor('editor', 'content.manage')) })).toEqual([
      '/admin/resources?all=1&published=no',
      '/admin/resources/eight',
    ]);
  });

  test('leads to the applications as the table draws them: the columns are named by nobody', () => {
    const rows = ['one', 'two', 'three'].map((id) => ({
      ...named('Daria'),
      id,
      age: 22,
      returning: false,
      sentOn: at('2027-05-01'),
    }));
    const kinds = (count: number, address = '/'): [string | undefined, string | undefined][] =>
      waitingKinds(
        {
          applications: { count, part: rows.slice(0, count) },
          parents: { count: 1, part: people(['Ilinca']) },
        },
        QUEUE_KINDS,
        context({}, address),
      ).map(({ all, rows: [first] }) => [all?.href, first?.list ?? (first && wayOf(first))]);
    const list = `season=${SEASON}&status=submitted&status=in_review`;
    const all = `/people?${list}&sort=submitted`;
    expect(kinds(7)).toEqual([
      [all, `/people/one?${list}&sort=submitted&from=today`],
      [
        undefined,
        `/people?season=${SEASON}&status=submitted&status=in_review&status=accepted&status=waitlisted&flag=consent_missing`,
      ],
    ]);
    // Three of three are all of them; so are four, once the open one is the fourth.
    expect(kinds(3)[0]?.[0]).toBeUndefined();
    rows.push({ ...named('Rut'), id: 'four', age: 30, returning: true, sentOn: at('2027-05-02') });
    expect(kinds(4)[0]?.[0]).toBeUndefined();
  });

  test('a reminder is asked over Today and comes back to it, in the season it was asked in', () => {
    const url = new URL(`https://app.example.org/?season=${SEASON}&lang=es&done=reminded`);
    const season = { id: SEASON, carried: true };
    expect(remindAddress('travel', url, season)).toBe(`/?season=${SEASON}&remind=travel&lang=es`);
    expect(remindedFrom(url, season)).toBe(`/admin?season=${SEASON}&lang=es`);
  });

  test('names three people and counts the others, in each language', () => {
    const three = ['Carmen', 'Ilinca', 'Iris'].map(named);
    expect(namesText(t, 'en', three, 3)).toBe('Carmen, Ilinca and Iris');
    expect(namesText(translator('ro'), 'ro', three, 6)).toBe('Carmen, Ilinca, Iris și încă 3');
    expect(namesText(translator('es'), 'es', three, 4)).toBe('Carmen, Ilinca, Iris y 1 más');
  });

  test('counts the days it waits by the calendar', () => {
    // The day is the organisation's: at 21:00 of UTC it is the next one there.
    expect(sinceText(t, 'en', new Date('2027-05-06T20:59:00Z'), NOW)).toBe('Yesterday');
    expect(sinceText(t, 'en', new Date('2027-05-06T21:00:00Z'), NOW)).toBe('Today');
    expect(sinceText(t, 'en', at('2027-04-28'), NOW)).toBe('9 days');
    expect(sinceText(translator('ro'), 'ro', at('2027-04-15'), NOW)).toBe('22 de zile');
    expect(weekdayText('ro', '2027-08-03')).toBe('Marți, 3 august');
    expect(daysText('en', '2027-08-02', '2027-08-13')).toMatch(/^2\s?–\s?13 August$/);
  });
});

const season = (more: Partial<FrameSeason> = {}): FrameSeason =>
  ({
    id: SEASON,
    slug: 'example-2027',
    name: { en: 'Example Camps 2027' },
    state: 'registration_open',
    featured: true,
    today: '2027-05-07',
    days: {
      registration_opens_on: '2027-02-01',
      registration_closes_on: '2027-05-15',
      answers_on: '2027-06-01',
      contribution_due_on: null,
      travel_due_on: '2027-07-01',
      training_day: '2027-07-10',
      starts_on: '2027-08-02',
      ends_on: '2027-08-13',
      evaluation_day: null,
    },
    ...more,
  }) as FrameSeason;

describe('the season’s line', () => {
  test('has five steps, done, begun or to come by the state', () => {
    const states = (state: FrameSeason['state']): string[] =>
      stepsOf(t, 'en', season({ state }), '2027-01-20').map((step) => step.state);
    expect(states('draft')).toEqual(['next', 'next', 'next', 'next', 'next']);
    expect(states('registration_open')).toEqual(['done', 'now', 'next', 'next', 'next']);
    expect(states('in_mission')).toEqual(['done', 'done', 'done', 'now', 'next']);
    expect(states('archived')).toEqual(['done', 'done', 'done', 'done', 'done']);
  });

  test('has today on one step, and none before it is announced or once it is archived', () => {
    const on = (more: Partial<FrameSeason>): number[] =>
      stepsOf(t, 'en', season(more), '2027-01-20').flatMap(({ today }, index) =>
        today === undefined ? [] : [index],
      );
    expect(on({})).toEqual([1]);
    // It stands by the days, so that a season held back is seen to be.
    expect(on({ today: '2027-06-20' })).toEqual([2]);
    expect(on({ today: '2027-08-05', state: 'in_mission' })).toEqual([3]);
    expect(on({ state: 'draft' })).toEqual([]);
    expect(on({ state: 'archived' })).toEqual([]);
  });

  test('says under the step of now how long is left, or which day of the camp it is', () => {
    const note = (more: Partial<FrameSeason>): (string | undefined)[] =>
      stepsOf(t, 'en', season(more), null).map((step) => step.note);
    expect(note({ today: '2027-05-07' })[1]).toBe('8 days left');
    expect(note({ today: '2027-05-14' })[1]).toBe('1 day left');
    expect(note({ today: '2027-05-15' })[1]).toBe('Last day');
    expect(note({ state: 'in_mission', today: '2027-08-05' })[3]).toBe('Day 4 of 12');
    expect(note({ today: '2027-05-20' })).toEqual(Array(5).fill(undefined));
  });

  test('gives the days that are ahead, the nearest first', () => {
    const ahead = daysAhead(season({ today: '2027-05-16' }));
    expect(ahead.map(({ of }) => of)).not.toContain('registration_closes_on');
    expect(ahead.map(({ day }) => day)).toEqual(ahead.map(({ day }) => day).sort());
  });
});

describe('what a person must do for the season', () => {
  const facts = (state: string, due: unknown, more: object = {}): SeasonFacts =>
    ({ season: { state, evaluationDay: null, endsOn: '2027-08-13', ...more }, due }) as SeasonFacts;
  const NONE = { kind: 'none' };

  test('is nothing on most days, since the worker moves it', () => {
    for (const state of ['announced', 'registration_open', 'preparation', 'in_mission']) {
      expect(needOf(t, facts(state, NONE), '2027-05-07'), state).toBeUndefined();
      expect(
        needOf(t, facts(state, { kind: 'due', due: 'preparation' }), '2027-05-07'),
      ).toBeUndefined();
    }
    expect(needOf(t, facts('thanks', NONE), '2027-08-13')).toBeUndefined();
    expect(needOf(t, facts('archived', NONE), '2028-01-01')).toBeUndefined();
  });

  test('is to announce a draft and to archive one that has said thank you', () => {
    expect(needOf(t, facts('draft', NONE), '2027-01-01')).toMatchObject({
      target: 'announced',
      label: 'Announce',
    });
    expect(needOf(t, facts('thanks', NONE), '2027-08-14')).toMatchObject({
      target: 'archived',
      label: 'Archive',
    });
    expect(
      needOf(t, facts('thanks', NONE, { evaluationDay: '2027-09-20' }), '2027-08-14'),
    ).toBeUndefined();
  });

  test('is what holds back a season whose day has come, and to move one that does not by itself', () => {
    const items = [{ kind: 'no_leader' }] as unknown as ReadinessItem[];
    expect(
      needOf(t, facts('preparation', { kind: 'held', due: 'in_mission', items }), '2027-08-02'),
    ).toEqual({
      label: 'Move it now',
      target: 'in_mission',
      said: 'By its dates the season is at “Mission”. This holds it back:',
      items,
    });
    expect(
      needOf(t, facts('preparation', { kind: 'off', due: 'in_mission' }), '2027-08-02'),
    ).toMatchObject({ target: 'in_mission', items: [] });
  });
});
