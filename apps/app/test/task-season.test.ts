// docs/hardening.md, review H4:
// - P3-05.2: the season's task tab passed every post to the manager's actions, so a hand-made `task.remove`
//   or `task.detach` posted there removed a task or cleared its file and left the file with nothing naming it.
//   A page now names the actions it draws; another is `UnknownAction`.
// - P3-05.4: a post to one season's task pages, and the panel's task file, acted on a task of another season
//   in the actor's reach. The season of the address is now compared inside the transaction: `not_found`.
//
// The task functions of @platform/season and the transaction are stand-ins: what is checked is which of them
// a post reaches. Every id is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { TaskError } from '@platform/season/tasks/errors';
import {
  attachmentOf,
  createTask,
  listTaskTeams,
  moveTask,
  removeTask,
  setAttachment,
  type TaskTeam,
} from '@platform/season/tasks/tasks';
import type { APIContext } from 'astro';

import { performManageAction } from '../src/components/tasks/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import { GET as getAttachment } from '../src/pages/admin/seasons/[season]/tasks/[task]/attachment.ts';

vi.mock('@platform/season/tasks/tasks', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    attachmentOf: vi.fn(),
    createTask: vi.fn(),
    listTaskTeams: vi.fn(),
    moveTask: vi.fn(),
    removeTask: vi.fn(),
    setAttachment: vi.fn(),
  };
});

const SEASON_A = '5ca1e000-0000-4000-8000-00000000000a';
const SEASON_B = '5ca1e000-0000-4000-8000-00000000000b';
const TEAM_B = '5ca1e000-0000-4000-8000-0000000000b2';
const TASK_OF_B = '7a5c0000-0000-4000-8000-0000000000b1';
const FILE = '7a5c0000-0000-4000-8000-00000000f11e';

/** A transaction whose `task` rows give each task's season. */
function clientOf(seasons: Record<string, string>): {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
} {
  return {
    query: (text, values) => {
      if (text.includes('from task where id = $1')) {
        const season = seasons[String(values?.[0])];
        return Promise.resolve({ rows: season === undefined ? [] : [{ season }] });
      }
      throw new Error(`Unexpected statement: ${text}`);
    },
  };
}

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asStaff: (
      _pool: unknown,
      _actor: unknown,
      _permission: unknown,
      work: (client: unknown) => unknown,
    ) => work(clientOf({ [TASK_OF_B]: SEASON_B })),
  };
});

const CLIENT = clientOf({ [TASK_OF_B]: SEASON_B });

/** The tab of the season's tasks: a card's move and a new task. */
const TAB = { actions: ['task.state', 'task.add'] as const, season: SEASON_A };

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields);
}

beforeEach(() => {
  vi.mocked(removeTask).mockResolvedValue([FILE]);
  vi.mocked(setAttachment).mockResolvedValue(FILE);
  vi.mocked(moveTask).mockResolvedValue(undefined);
  vi.mocked(createTask).mockResolvedValue(TASK_OF_B);
  vi.mocked(attachmentOf).mockResolvedValue({
    id: FILE,
    name: 'plan.pdf',
    contentType: 'application/pdf',
  });
  const teamOfB: TaskTeam = {
    id: TEAM_B,
    name: 'Team B',
    namesPeople: true,
    season: { id: SEASON_B, slug: 'season-b', name: { en: 'Season B' }, state: 'open' },
  };
  vi.mocked(listTaskTeams).mockImplementation((_client, season) =>
    Promise.resolve(season === SEASON_B ? [teamOfB] : []),
  );
});

describe("the season's tab takes the actions it draws (P3-05.2)", () => {
  test.each([
    ['task.remove', { action: 'task.remove', task: TASK_OF_B, expected: '1' }],
    ['task.detach', { action: 'task.detach', task: TASK_OF_B }],
  ])('%s is not an action of the tab: nothing is removed or cleared', async (_name, fields) => {
    await expect(
      performManageAction(CLIENT, form(fields), { ...TAB, season: SEASON_B }),
    ).rejects.toBeInstanceOf(UnknownAction);

    expect(removeTask).not.toHaveBeenCalled();
    expect(setAttachment).not.toHaveBeenCalled();
  });

  test('a page that names every action, as the task page, still removes and gives the file to discard', async () => {
    const done = await performManageAction(
      CLIENT,
      form({ action: 'task.remove', task: TASK_OF_B, expected: '1' }),
      { season: SEASON_B },
    );

    expect(done).toEqual({ done: 'task.remove', discard: [FILE] });
  });
});

describe("a post acts on a task of the address's season only (P3-05.4)", () => {
  test('a move of a task of season B posted to season A is not_found, and nothing moves', async () => {
    const posted = performManageAction(
      CLIENT,
      form({ action: 'task.state', task: TASK_OF_B, expected: '1', state: 'doing' }),
      TAB,
    );

    await expect(posted).rejects.toBeInstanceOf(TaskError);
    await expect(posted).rejects.toMatchObject({ code: 'not_found' });
    expect(moveTask).not.toHaveBeenCalled();
  });

  test('a new task for a team of season B posted to season A is not_found, and none is made', async () => {
    const posted = performManageAction(
      CLIENT,
      form({ action: 'task.add', team: TEAM_B, title: 'Paint the hall' }),
      TAB,
    );

    await expect(posted).rejects.toMatchObject({ code: 'not_found' });
    expect(createTask).not.toHaveBeenCalled();
  });

  test('the same move posted to season B goes through', async () => {
    const done = await performManageAction(
      CLIENT,
      form({ action: 'task.state', task: TASK_OF_B, expected: '1', state: 'doing' }),
      { ...TAB, season: SEASON_B },
    );

    expect(done).toEqual({ done: 'task.state', task: TASK_OF_B });
    expect(moveTask).toHaveBeenCalledOnce();
  });

  test("the panel's file of a task of season B, asked under season A, is 404 and is not read", async () => {
    const actor: Actor = {
      person: '5ca1e001-0000-4000-8000-000000000005',
      secondFactor: true,
      assignments: [],
    };
    const context = {
      params: { season: SEASON_A, task: TASK_OF_B },
      locals: {
        access: { actor },
        requestId: 'request-0001',
        services: () => ({ pool: {} }),
      },
    } as unknown as APIContext;

    const answer = await getAttachment(context);

    expect(answer.status).toBe(404);
    expect(attachmentOf).not.toHaveBeenCalled();
  });
});

// The second round of review H4: once the panel's file route read its task through `requireTaskOfSeason`,
// `loadManagedAttachment` of components/tasks/load.ts (a read of any task's file under `tasks.manage`, with no
// season) had no caller. It is taken out, so no later page reads a task's file past the season's check.
describe('the task pages read a managed task file through the season only', () => {
  test('components/tasks/load.ts gives no read of a task file under tasks.manage', async () => {
    const load: Record<string, unknown> = await import('../src/components/tasks/load.ts');

    expect(Object.keys(load)).not.toContain('loadManagedAttachment');
    expect(Object.keys(load)).toContain('loadOwnAttachment');
  });
});
