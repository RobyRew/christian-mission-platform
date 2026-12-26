/**
 * What waits and what stands beside it, as the readings of Today give them (src/panel/queue/), for the pages that draw
 * them: today-office.render.test.ts and today-record.render.test.ts. Every name is invented.
 */
import { PLACES } from '@platform/core/access/harness';

import type { Course, CourseTeam } from '../../src/panel/queue/course.ts';
import type { Queue } from '../../src/panel/queue/queue.ts';
import type { ApplicationRow, Named } from '../../src/panel/queue/rows.ts';
import type { Today } from '../../src/panel/queue/today.ts';

const DAY = 86_400_000;
export const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY);

const named = (givenName: string): Named => ({ givenName, familyName: 'Exemplu' });

export const APPLICATIONS = ['Daria', 'Pavel', 'Rut'].map((given, index): ApplicationRow => ({
  ...named(given),
  id: `5eed0118-0000-4000-8000-00000000000${String(index + 1)}`,
  age: 19 + index,
  returning: index === 1,
  sentOn: daysAgo(9 - index),
}));

/** The first kinds of the queue and two of the last, in no order at all: the page gives them theirs. */
export const QUEUE: Queue = {
  pages: { count: 1, part: [{ key: 'mission' }] },
  travel: {
    count: 5,
    part: {
      people: ['Carmen', 'Ilinca', 'Iris'].map((given) => ({ ...named(given), id: given })),
      applications: ['one', 'two', 'three', 'four', 'five'],
      askedOn: null,
    },
  },
  applications: { count: 7, part: APPLICATIONS },
  requests: {
    count: 1,
    part: [
      {
        id: '5eed0118-0000-4000-8000-0000000000b1',
        kind: 'export',
        name: 'Mihai Exemplu',
        askedOn: daysAgo(3),
        dueOn: daysAgo(-27).toISOString().slice(0, 10),
      },
    ],
  },
};

const team = (name: string, order: number, people: number, leader?: string): CourseTeam => ({
  id: `5eed0118-0000-4000-8000-0000000000c${String(order)}`,
  name,
  order,
  people,
  leader:
    leader === undefined ? null : { ...named(leader), person: `5eed0118-0000-4000-8000-${leader}` },
});

export const TEAMS = [team('Example Hill', 0, 4, 'Nadia'), team('Example Lake', 1, 2)];

export const COURSE: Course = {
  coming: { coming: 9, placed: 6, teams: TEAMS, leaderless: 0 },
  money: {
    left: { amountMinor: 918_000, currency: 'USD' },
    total: { amountMinor: 1_200_000, currency: 'USD' },
  },
  events: [],
  facts: undefined,
  camp: undefined,
  named: 1,
};

export function todayOf(more: Partial<Today> = {}): Today {
  return {
    queue: QUEUE,
    course: COURSE,
    days: { announced: '2027-01-20', trainingHour: '10:00', trainingVenue: 'Example Hall' },
    ...more,
  };
}

/** The page without its styles and drawings, its texts on one line. */
export function wordsOf(markup: string): string {
  return markup
    .replace(/<(style|script|svg)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, '’')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The element whose tag holds `mark`, up to its own closing tag. */
export function elementOf(body: string, tag: string, mark: string): string {
  const from = body.search(new RegExp(`<${tag}\\b[^>]*${mark}`));
  if (from === -1) return '';
  let depth = 0;
  for (const found of body.slice(from).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g'))) {
    depth += found[1] === '/' ? -1 : 1;
    if (depth === 0) return body.slice(from, from + found.index + found[0].length);
  }
  return '';
}

export const linksOf = (markup: string): string[] =>
  [...markup.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((found) =>
    (found[1] ?? '').replace(/&amp;/g, '&'),
  );

export const SEASON = PLACES.seasonA;
