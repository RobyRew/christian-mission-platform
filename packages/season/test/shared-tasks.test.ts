/**
 * What a task's page is told of a task given to several teams (packages/season/src/tasks/tasks.ts, `readTask`): how many
 * of its teams a change of the words and the day reaches. The database is a stand-in here; which rows a context reaches,
 * and what `saveTask` then changes, is asked of the real one in shared-tasks.integration.test.ts. Names are invented.
 */
import { describe, expect, test } from 'vitest';

import type { Queryable } from '../../db/src/context.ts';
import { readTask } from '../src/tasks/tasks.ts';

const SHARED = '5a4ed000-0000-4000-8000-000000000001';
const idOf = (last: number): string => `7a5c0000-0000-4000-8000-00000000000${String(last)}`;

interface Words {
  title: string;
  description: string | null;
  due_on: string | null;
}

const WORDS: Words = { title: 'Order the shirts', description: null, due_on: '2027-05-14' };

/** A database whose shared task has a row for each of `rows`, the first of them the one that is read. */
function databaseOf(rows: readonly Words[]): Queryable {
  const cards = rows.map((words, index) => ({
    ...words,
    id: idOf(index + 1),
    team: idOf(index + 1),
    season: idOf(9),
    state: 'todo',
    version: 1,
    overdue: false,
    due_today: false,
    assignees: [],
    checks_done: 0,
    checks_all: 0,
    attachment: false,
    attachment_id: null,
    attachment_name: null,
    content_type: null,
    group: 'later',
    days: 7,
    shared: rows.length > 1 ? SHARED : null,
    shared_done: 0,
    shared_all: rows.length,
    season_name: { en: 'Example Camps' },
    season_state: 'open',
    done_at: null,
  }));
  return {
    query: (text: string) =>
      Promise.resolve({
        rows: text.includes('join season s')
          ? cards.slice(0, 1)
          : text.includes('t.shared_id = $1')
            ? cards.slice(1)
            : [],
      }),
  };
}

const alikeOf = async (...rows: Words[]): Promise<number> =>
  (await readTask(databaseOf(rows), idOf(1), undefined)).alike;

describe('how many teams a change of a shared task reaches', () => {
  test('is every one that still has its words and its day', async () => {
    expect(await alikeOf(WORDS, WORDS, WORDS)).toBe(3);
    expect(await alikeOf(WORDS)).toBe(1);
  });

  test.each([
    ['title', { ...WORDS, title: 'Order the shirts, in green' }],
    ['note', { ...WORDS, description: 'Twelve of them.' }],
    ['day', { ...WORDS, due_on: '2027-05-21' }],
  ])('leaves out a team with a %s of its own', async (_name, own) => {
    expect(await alikeOf(WORDS, own, WORDS)).toBe(2);
    expect(await alikeOf(own, WORDS, WORDS)).toBe(1);
  });
});
