// The tasks as they are drawn (docs/plan/01-product.md, TSK-03; docs/slices/P1-22.md, 3.5; P1-23.md, section 4 and
// picture 33): the view Tasks of Calendar with its groups, the task given to several teams, the sheet of a new task, one
// task's page, the addresses of before, and the tasks of a person's own team, Mine and All, with a leader's new task. What the
// database lets whom read and change is tested in packages/season and packages/db; here it is given, and the functions
// that write are stand-ins which say what reached them. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Locale } from '@platform/i18n';
import { TaskError } from '@platform/season/tasks/errors';
import type * as TasksOf from '@platform/season/tasks/tasks';
import type { TaskDetail } from '@platform/season/tasks/tasks';

import type * as SyncOf from '../src/components/sync/actions.ts';
import type * as ActionsOf from '../src/components/tasks/actions.ts';
import type * as LoadOf from '../src/components/tasks/load.ts';
import type { SeasonTasksPage } from '../src/components/tasks/load.ts';
import OldTaskPage from '../src/pages/admin/seasons/[season]/tasks/[task]/index.astro';
import OldTasksPage from '../src/pages/admin/seasons/[season]/tasks/index.astro';
import TaskPage from '../src/pages/calendar/tasks/[task].astro';
import TasksPage from '../src/pages/calendar/tasks/index.astro';
import MyTasksPost from '../src/pages/portal/tasks.astro';
import OldTeamTaskPage from '../src/pages/portal/team/tasks/[task]/index.astro';
import OldTeamEditPage from '../src/pages/portal/team/tasks/[task]/edit.astro';
import OldTeamTasksPage from '../src/pages/portal/team/tasks/index.astro';
import NewTaskPost from '../src/pages/portal/team/tasks/new.astro';
import OwnTaskPage from '../src/pages/team/tasks/[task]/index.astro';
import OwnTasksPage from '../src/pages/team/tasks/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as StaffOf from '../src/staff.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  DIRECTOR,
  LAST_YEAR,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
} from './support/shell-world.ts';
import {
  BUS,
  DARIA,
  detailOf,
  INSURED,
  LETTER,
  LIVADA,
  MOARA,
  PAVEL,
  PODUL,
  PRINT,
  seasonPage,
  TASKS,
  TEAM_COLOURS,
  TEAMS,
  TENT,
} from './support/tasks-world.ts';

const world = vi.hoisted(
  (): {
    who: unknown;
    page: unknown;
    /** The season and the team the page asked for. */
    asked: unknown[];
    task: unknown;
    team: unknown;
    mine: unknown;
    /** What a leader's new task is given from. */
    give: unknown;
    made: unknown[];
    moved: unknown[];
    /** The tasks a page read. */
    read: unknown[];
    refuse: Error | undefined;
  } => ({
    who: undefined,
    page: undefined,
    asked: [],
    task: undefined,
    team: undefined,
    mine: undefined,
    give: undefined,
    made: [],
    moved: [],
    read: [],
    refuse: undefined,
  }),
);

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof StaffOf>();
  return {
    ...actual,
    asStaff: (_: unknown, __: unknown, ___: unknown, work: (client: unknown) => unknown) =>
      Promise.resolve(work({ query: () => Promise.resolve({ rows: [{ season: THIS_YEAR.id }] }) })),
  };
});
// The key of a device's write is the database's (sync.integration.test.ts); what the post does is the action's.
vi.mock('../src/components/sync/actions.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SyncOf>();
  const { performOwnTaskAction } = await vi.importActual<typeof ActionsOf>(
    '../src/components/tasks/actions.ts',
  );
  return {
    ...actual,
    ownTaskWrite: (_: unknown, __: unknown, form: URLSearchParams) =>
      performOwnTaskAction({ query: () => Promise.resolve({ rows: [] }) }, form),
  };
});
vi.mock('../src/components/tasks/load.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadOf>();
  return {
    ...actual,
    loadSeasonTasks: (_: unknown, __: unknown, season: string, team?: string) => {
      world.asked.push({ season, team });
      return Promise.resolve(world.page);
    },
    loadManagedTask: (_: unknown, __: unknown, task: string) => {
      world.read.push(task);
      return world.task === undefined
        ? Promise.reject(new TaskError('not_found'))
        : Promise.resolve(world.task);
    },
    loadTeamColours: () => Promise.resolve(TEAM_COLOURS),
    loadTeamTasks: () => Promise.resolve(world.team),
    loadMyTasks: () => Promise.resolve(world.mine),
    loadNewTask: () => Promise.resolve(world.give),
    loadOwnTask: (_: unknown, __: unknown, task: string) => {
      world.read.push(task);
      return world.task === undefined
        ? Promise.reject(new TaskError('not_found'))
        : Promise.resolve({ task: world.task, actor: undefined, manages: false });
    },
  };
});
vi.mock('@platform/season/tasks/tasks', async (importOriginal) => {
  const actual = await importOriginal<typeof TasksOf>();
  const written =
    (into: () => unknown[], answer: unknown) =>
    (_: unknown, input: unknown): Promise<unknown> => {
      if (world.refuse !== undefined) return Promise.reject(world.refuse);
      into().push(input);
      return Promise.resolve(answer);
    };
  return {
    ...actual,
    listTaskTeams: () => Promise.resolve(TEAMS),
    createTask: written(() => world.made, '7a5c0000-0000-4000-8000-0000000000ff'),
    moveTask: written(() => world.moved, undefined),
    saveTask: written(() => world.moved, undefined),
    removeTask: written(() => world.moved, []),
  };
});

const ORIGIN = 'https://app.example.org';
const OLD = `/admin/seasons/${THIS_YEAR.id}/tasks`;

interface Ask {
  who?: Someone;
  path?: string;
  params?: Record<string, string>;
  pattern?: string;
  locale?: Locale;
  form?: readonly (readonly [string, string])[];
  seasons?: readonly object[];
}

async function draw(page: unknown, ask: Ask): Promise<{ body: string; status: number; led?: URL }> {
  const { who = DIRECTOR, path = '/calendar/tasks', params = {}, locale = 'en', form } = ask;
  world.who = who;
  const url = new URL(path, ORIGIN);
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = shellLocals(who, ask.seasons === undefined ? {} : { seasons: ask.seasons });
  const posted = form === undefined ? undefined : new URLSearchParams(form.map(([a, b]) => [a, b]));
  const body = posted?.toString();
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
                origin: ORIGIN,
              },
            },
      ),
      routePattern: ask.pattern ?? '/calendar/tasks',
      params,
      locals,
      partial: false,
    } as never,
  );
  const text = await response.text();
  return {
    body: text,
    status: response.status,
    ...(locals.seeOther === undefined ? {} : { led: new URL(locals.seeOther, ORIGIN) }),
  };
}

const list = (ask: Ask = {}): ReturnType<typeof draw> => draw(TasksPage, ask);
const oldList = (ask: Ask = {}): ReturnType<typeof draw> =>
  draw(OldTasksPage, {
    path: OLD,
    params: { season: THIS_YEAR.id },
    pattern: '/admin/seasons/[season]/tasks',
    ...ask,
  });
const one = (task: TaskDetail, ask: Ask = {}): ReturnType<typeof draw> => {
  world.task = task;
  return draw(TaskPage, {
    path: `/calendar/tasks/${task.id}`,
    params: { task: task.id },
    pattern: '/calendar/tasks/[task]',
    ...ask,
  });
};
const oldOne = (task: TaskDetail, ask: Ask = {}): ReturnType<typeof draw> => {
  world.task = task;
  return draw(OldTaskPage, {
    path: `${OLD}/${task.id}`,
    params: { season: THIS_YEAR.id, task: task.id },
    pattern: '/admin/seasons/[season]/tasks/[task]',
    ...ask,
  });
};

const groupsOf = (body: string): string[] =>
  [...body.matchAll(/<h2 class="tl-heading"[^>]*>[\s\S]*?<\/h2>/g)].map(([found]) =>
    wordsOf(found),
  );
const rowOf = (body: string, title: string): string =>
  [...body.matchAll(/<li class="tl-row[^>]*>[\s\S]*?<\/li>/g)]
    .map(([found]) => found)
    .find((found) => wordsOf(found).includes(title)) ?? '';
const sheetOf = (body: string): string => elementOf(body, 'dialog', 'aria-labelledby="new-task');
/** The values of the boxes and of the answers that are chosen; an empty one is drawn as no value. */
const chosenIn = (markup: string): string[] =>
  [...markup.matchAll(/<input\b[^>]*\bchecked\b[^>]*>/g)].map(
    ([found]) => /value="([^"]*)"/.exec(found)?.[1] ?? '',
  );

beforeEach(() => {
  world.page = seasonPage();
  world.asked = [];
  world.made = [];
  world.moved = [];
  world.read = [];
  world.refuse = undefined;
  world.task = undefined;
});

describe('the tasks of a season', () => {
  test('stand under Late with its number, This week and Later, and what is done is folded', async () => {
    const { body, status } = await list();
    expect(status).toBe(200);
    expect(groupsOf(body)).toEqual(['Late 3', 'This week', 'Later']);
    const done = elementOf(body, 'details', 'class="tl-group tl-done"');
    expect(done).not.toMatch(/^<details[^>]*\bopen\b/);
    expect(wordsOf(done)).toMatch(/^Done 1 /);
    expect(done).toContain(TENT.title);
  });

  test('a late one says by how many days, and one that is begun says so in a word', async () => {
    const { body } = await list();
    expect(wordsOf(rowOf(body, BUS.title))).toContain('Sofía , 3 days late');
    const letter = wordsOf(rowOf(body, LETTER.title));
    expect(letter).toContain('Letter to the parents Begun');
    expect(letter).toContain('You , 1 day late');
    expect(wordsOf(rowOf(body, BUS.title))).not.toContain('Begun');
    expect(wordsOf(rowOf(body, PRINT.title))).toContain('Nobody yet');
  });

  test('a task of several teams is one line that counts them, and has no box of its own', async () => {
    const { body } = await list();
    const line = rowOf(body, 'Names for the insurance');
    expect(wordsOf(line)).toContain('5 of 7 teams have done it');
    expect(line).not.toContain('<form');
    expect(body.split('Names for the insurance')).toHaveLength(2);
    expect(rowOf(body, BUS.title)).toContain(`action="${OLD}"`);
  });

  test('are narrowed to a team by a link, and the season is said only when it is another one', async () => {
    const { body } = await list();
    const chips = linksOf(body).filter((href) => href.startsWith('/calendar/tasks?team='));
    expect(chips).toHaveLength(TEAMS.length);
    for (const href of chips) expect(href).not.toContain('season=');

    world.page = seasonPage({ team: PODUL, tasks: [] });
    const narrow = await list({ path: `/calendar/tasks?team=${PODUL.id}` });
    expect(world.asked.at(-1)).toEqual({ season: THIS_YEAR.id, team: PODUL.id });
    expect(wordsOf(narrow.body)).toContain('Podul Vechi has no tasks');
    expect(linksOf(narrow.body)).toContain('/calendar/tasks');

    const before = await list({ path: `/calendar/tasks?season=${LAST_YEAR.id}` });
    expect(world.asked.at(-1)).toEqual({ season: LAST_YEAR.id, team: undefined });
    expect(linksOf(before.body)).toContain(
      `/calendar/tasks?season=${LAST_YEAR.id}&team=${PODUL.id}`,
    );
  });

  test('of an archived season have neither a box nor a new task', async () => {
    const page: SeasonTasksPage = seasonPage();
    world.page = { ...page, season: { ...page.season, state: 'archived' } };
    const { body } = await list();
    expect(body).not.toContain('class="tk-tick"');
    expect(body).not.toContain('new-title');
    expect(groupsOf(body)).toEqual(['Late 3', 'This week', 'Later']);
  });

  test('a press on a box leads back with Undo, which puts the task where it was', async () => {
    const done = await oldList({
      form: [
        ['action', 'task.state'],
        ['task', TENT.id],
        ['expected', '3'],
        ['from', 'todo'],
        ['state', 'done'],
      ],
    });
    expect(world.moved).toEqual([{ id: TENT.id, expected: 3, state: 'done' }]);
    expect(done.led?.pathname).toBe('/calendar/tasks');

    const { body } = await list({ path: `${done.led?.pathname ?? ''}${done.led?.search ?? ''}` });
    const said = elementOf(body, 'div', 'class="pk-done');
    expect(wordsOf(said)).toContain('Borrow the big tent');
    expect(wordsOf(said)).toContain('Undo');
    expect(said).toContain('name="state" value="todo"');
  });
});

describe('a new task is one sheet', () => {
  test('that its button opens without a script, and asks what, for whom and by when', async () => {
    const { body } = await list();
    const sheet = sheetOf(body);
    const id = /\bid="([^"]*)"/.exec(sheet)?.[1] ?? '';
    expect(body).toContain(`popovertarget="${id}"`);
    expect(sheet).toMatch(/^<dialog[^>]*\bpopover/);
    expect(sheet).not.toMatch(/^<dialog[^>]*\bopen\b/);
    const words = wordsOf(sheet);
    for (const asked of ['What', 'For whom', 'Or one person', 'By when', 'Give the task'])
      expect(words).toContain(asked);
    expect(words).toContain('Every team Livada Veche Podul Vechi');
    expect(words).toContain('Friday 14 May Training, 10 July Mission, 2 August Another day No day');
    expect(sheet).toContain(`action="${OLD}"`);
    // Nothing leads to a page of its own.
    expect(linksOf(body).filter((href) => /tasks.*new/.test(href))).toEqual([]);
  });

  test('a link elsewhere finds it open, and a narrowed list has its team chosen', async () => {
    world.page = seasonPage({ team: PODUL });
    const { body } = await list({ path: `/calendar/tasks?team=${PODUL.id}&new=yes` });
    const sheet = sheetOf(body);
    expect(sheet).toMatch(/^<dialog[^>]*\bopen\b/);
    expect(chosenIn(sheet)).toEqual([PODUL.id, '']);
    expect(linksOf(sheet)).toEqual([`/calendar/tasks?team=${PODUL.id}`]);
  });

  test('given to every team, to several, or to one person reaches the store as such', async () => {
    const given = (...more: [string, string][]): ReturnType<typeof draw> =>
      oldList({
        form: [['action', 'task.add'], ['title', 'Paint the hall'], ...more, ['by', '2027-05-14']],
      });
    const { led } = await given(['team', 'every']);
    expect(led?.pathname).toBe('/calendar/tasks');
    expect(led?.searchParams.get('done')).toBe('task.add');
    await given(['team', PODUL.id], ['team', MOARA.id]);
    await given(['person', DARIA.person]);
    expect(
      world.made.map((made) => {
        const { teams, people, values } = made as {
          teams: string[];
          people: string[];
          values: { dueOn: string };
        };
        return { teams, people, dueOn: values.dueOn };
      }),
    ).toEqual([
      { teams: TEAMS.map(({ id }) => id), people: [], dueOn: '2027-05-14' },
      { teams: [PODUL.id, MOARA.id], people: [], dueOn: '2027-05-14' },
      { teams: [], people: [DARIA.person], dueOn: '2027-05-14' },
    ]);
  });

  test('refused, it is drawn open again with what was typed, and names what to correct', async () => {
    world.refuse = new TaskError('invalid', ['team']);
    const { body, status, led } = await oldList({
      form: [
        ['action', 'task.add'],
        ['title', 'Paint the "hall"'],
        ['by', '2027-07-10'],
        ['description', 'Two pots.'],
      ],
    });
    expect(led).toBeUndefined();
    expect(status).toBe(422);
    const sheet = sheetOf(body);
    expect(sheet).toMatch(/^<dialog[^>]*\bopen\b/);
    expect(sheet).toMatch(/value="Paint the &(#34|quot);hall&(#34|quot);"/);
    expect(sheet).toContain('Two pots.');
    expect(chosenIn(sheet)).toEqual(['2027-07-10']);
    expect(wordsOf(sheet)).toContain('Choose a team or a person');
    expect(sheet).toContain('aria-invalid="true"');
  });

  test('“Another day” without a day is asked for again, and nothing is made', async () => {
    const { body, status } = await oldList({
      form: [
        ['action', 'task.add'],
        ['title', 'Paint the hall'],
        ['team', PODUL.id],
        ['by', 'other'],
        ['dueOn', ''],
      ],
    });
    expect(status).toBe(422);
    expect(world.made).toEqual([]);
    const sheet = sheetOf(body);
    expect(chosenIn(sheet)).toEqual([PODUL.id, 'other']);
    // The field is at fault, and not the answer that asks for it.
    const faulty = [...sheet.matchAll(/<input\b[^>]*aria-invalid="true"[^>]*>/g)];
    expect(faulty.map(([found]) => /id="([^"]*)"/.exec(found)?.[1])).toEqual(['new-day']);
  });

  test('a form with nothing in it is told everything at once, and nothing is made', async () => {
    const { body, status } = await oldList({
      form: [
        ['action', 'task.add'],
        ['title', '  '],
        ['person', ''],
        ['by', 'other'],
        ['dueOn', ''],
      ],
    });
    expect(status).toBe(422);
    expect(world.made).toEqual([]);
    const words = wordsOf(sheetOf(body));
    for (const asked of [
      'Write what has to be done.',
      'Choose a team or a person.',
      'Choose a day.',
    ])
      expect(words).toContain(asked);
  });
});

describe('one task', () => {
  test('has its state on one control, its words, its list, its file and its people', async () => {
    const { body, status } = await one(detailOf(BUS));
    expect(status).toBe(200);
    const states = elementOf(body, 'fieldset', 'class="te-seg"');
    expect(wordsOf(states)).toBe('State To do Doing Done');
    expect(/<button\b[^>]*aria-pressed="true"[^>]*>/.exec(states)?.[0]).toContain('value="todo"');
    expect(wordsOf(elementOf(body, 'form', 'class="te-states"'))).toContain('3 days late');
    expect(body).toContain(`action="${OLD}/${BUS.id}"`);
    expect(body).not.toContain('name="everywhere"');
    // It is asked again before it is removed.
    expect(wordsOf(elementOf(body, 'dialog', 'id="task-remove'))).toContain('Remove the task');
  });

  test('of a team that is a secret to the reader says so, and never that nobody has it', async () => {
    const { body } = await one({
      ...detailOf(PRINT),
      assignees: [],
      people: [],
      namesPeople: false,
    });
    expect(wordsOf(body)).toContain('Who is in the team is still a secret');
    expect(wordsOf(elementOf(body, 'section', 'aria-labelledby="task-people"'))).not.toContain(
      'Nobody yet',
    );
  });

  test('given to several teams, names each with its own box, and a change says whom it is for', async () => {
    const [first] = INSURED;
    if (first === undefined) throw new Error('The world has no shared task');
    const { body } = await one(detailOf(first));
    const teams = elementOf(body, 'section', 'aria-labelledby="task-teams"');
    expect(wordsOf(teams)).toMatch(/^5 of 7 teams have done it /);
    for (const each of INSURED) {
      expect(teams).toContain(`action="${OLD}/${each.id}?of=${first.id}"`);
      expect(linksOf(teams)).toContain(`/calendar/tasks/${each.id}`);
    }
    const [save = '', remove = ''] = [
      ...body.matchAll(/<input\b[^>]*name="everywhere"[^>]*>/g),
    ].map(([found]) => found);
    expect(save).toMatch(/\bchecked\b/);
    expect(remove).not.toMatch(/\bchecked\b/);
    expect(wordsOf(body)).toContain('For all 7 teams');
  });

  test('a box of another team moves that team’s own, and leads back to the page it stands on', async () => {
    const [first, , , , , sixth] = INSURED;
    if (first === undefined || sixth === undefined) throw new Error('The world has no seven teams');
    const { led } = await oldOne(detailOf(sixth), {
      path: `${OLD}/${sixth.id}?of=${first.id}`,
      form: [
        ['action', 'task.state'],
        ['task', sixth.id],
        ['expected', '3'],
        ['from', 'todo'],
        ['state', 'done'],
      ],
    });
    expect(world.moved).toEqual([{ id: sixth.id, expected: 3, state: 'done' }]);
    expect(led?.pathname).toBe(`/calendar/tasks/${first.id}`);
    expect(led?.searchParams.get('task')).toBe(sixth.id);
  });

  test('a change says how many teams it reaches when some have words of their own by now', async () => {
    const [first] = INSURED;
    if (first === undefined) throw new Error('The world has no shared task');
    const everyone = async (alike: number): Promise<string[]> => {
      const { body } = await one(detailOf(first, { alike }));
      return [...body.matchAll(/<input\b[^>]*name="everywhere"[^>]*>[\s\S]*?<\/label>/g)].map(
        ([found]) => wordsOf(found),
      );
    };
    expect(await everyone(7)).toEqual(['For all 7 teams', 'For all 7 teams']);
    expect(await everyone(6)).toEqual(['For 6 teams', 'For all 7 teams']);
    // Its own words are of this team alone: only its removal may be for them all.
    expect(await everyone(1)).toEqual(['For all 7 teams']);
  });

  test('a refused box of another team is told on the page it stands on', async () => {
    const [first, , , , , sixth] = INSURED;
    if (first === undefined || sixth === undefined) throw new Error('The world has no seven teams');
    world.refuse = new TaskError('stale');
    const { body, status } = await oldOne(detailOf(first), {
      path: `${OLD}/${sixth.id}?of=${first.id}`,
      params: { season: THIS_YEAR.id, task: sixth.id },
      form: [
        ['action', 'task.state'],
        ['task', sixth.id],
        ['expected', '2'],
        ['from', 'todo'],
        ['state', 'done'],
      ],
    });
    expect(status).toBe(409);
    expect(world.read.at(-1)).toBe(first.id);
    expect(wordsOf(body)).toContain('Someone changed this task a moment ago.');
    expect(body).toContain(`action="${OLD}/${sixth.id}?of=${first.id}"`);
  });

  test('of an archived season is read: its state, its people and its list, and nothing to press', async () => {
    const { body } = await one(detailOf(LETTER, { seasonState: 'archived' }));
    const main = elementOf(body, 'main', '');
    expect(main).not.toContain('<form');
    expect(wordsOf(main)).toContain('Doing 1 day late');
    expect(wordsOf(main)).toContain('Checklist 1 of 2');
    // The facts are joined as a sentence joins them (docs/slices/P1-22.md, the rules of section 4).
    expect(wordsOf(main)).not.toContain('·');
  });

  test('a refused change keeps what was typed', async () => {
    world.refuse = new TaskError('stale');
    const { body, status } = await oldOne(detailOf(BUS), {
      form: [
        ['action', 'task.save'],
        ['task', BUS.id],
        ['expected', '3'],
        ['title', 'Two buses'],
        ['description', ''],
        ['dueOn', ''],
      ],
    });
    expect(status).toBe(409);
    expect(/<input\b[^>]*id="task-title"[^>]*>/.exec(body)?.[0]).toContain('value="Two buses"');
  });

  test('that is not there is 404, and leads to the list', async () => {
    const { body, status } = await draw(TaskPage, {
      path: `/calendar/tasks/${BUS.id}`,
      params: { task: BUS.id },
      pattern: '/calendar/tasks/[task]',
    });
    expect(status).toBe(404);
    expect(linksOf(body)).toContain('/calendar/tasks');
  });
});

describe('the addresses of before', () => {
  test('lead on in one step, with what they asked for', async () => {
    const plain = await oldList();
    expect(`${plain.led?.pathname ?? ''}${plain.led?.search ?? ''}`).toBe('/calendar/tasks');
    expect(plain.body).not.toContain('<h1');

    const { led } = await oldList({ path: `${OLD}?team=${PODUL.id}&new=yes`, locale: 'ro' });
    expect(led?.pathname).toBe('/calendar/tasks');
    expect(Object.fromEntries(led?.searchParams ?? [])).toEqual({
      team: PODUL.id,
      new: 'yes',
      lang: 'ro',
    });

    const last = await oldList({
      path: `/admin/seasons/${LAST_YEAR.id}/tasks`,
      params: { season: LAST_YEAR.id },
    });
    expect(last.led?.searchParams.get('season')).toBe(LAST_YEAR.id);

    const task = await oldOne(detailOf(BUS));
    expect(`${task.led?.pathname ?? ''}${task.led?.search ?? ''}`).toBe(
      `/calendar/tasks/${BUS.id}`,
    );
  });

  test('whoever gives the tasks of a team alone is led to that team’s, and reads no other', async () => {
    const { led, body } = await list({ who: LEADER });
    expect(led?.pathname).toBe('/team/tasks');
    expect(world.asked).toEqual([]);
    for (const { name } of TEAMS) expect(body).not.toContain(name);

    const task = await one(detailOf(LETTER), { who: LEADER });
    expect(task.led?.pathname).toBe(`/team/tasks/${LETTER.id}/edit`);
    expect(task.body).not.toContain(LETTER.title);
  });
});

describe('the tasks of a person’s own team', () => {
  const portal = (page: unknown, path: string, more: Ask = {}): ReturnType<typeof draw> => {
    const { pathname } = new URL(path, ORIGIN);
    return draw(page, { who: LEADER, path, pattern: pathname, ...more });
  };
  const own = (search = '', more: Ask = {}): ReturnType<typeof draw> =>
    portal(OwnTasksPage, `/team/tasks${search}`, more);
  const { person = '' } = shellLocals(LEADER).access;
  const LETTER_OWN = {
    ...LETTER,
    assignees: LETTER.assignees.map((each) => ({ ...each, person })),
  };
  const chips = (body: string): string[] =>
    [
      ...elementOf(body, 'nav', 'aria-label="Whose tasks"').matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g),
    ].map(([found]) => `${found.includes('aria-current') ? '* ' : ''}${wordsOf(found)}`);
  /** Livada Veche as somebody of it reads it. */
  const teamOf = (more: object = {}): object => ({
    teams: [LIVADA],
    team: LIVADA,
    tasks: TASKS.filter((task) => task.team === LIVADA.id).map((task) =>
      task.id === LETTER.id ? LETTER_OWN : task,
    ),
    actor: shellLocals(LEADER).access.actor,
    manages: false,
    ...more,
  });

  beforeEach(() => {
    world.team = teamOf();
    world.mine = { tasks: [LETTER_OWN], actor: undefined };
    world.give = { teams: [LIVADA], people: new Map([[LIVADA.id, [PAVEL]]]), days: [] };
  });

  test('are one page: Mine and All with how many are to do, a member on Mine and a leader on All', async () => {
    const member = await own();
    expect(wordsOf(elementOf(member.body, 'h1', ''))).toBe('Tasks');
    expect(chips(member.body)).toEqual(['* Mine 1', 'All 2']);
    expect(member.body).not.toContain(PRINT.title);

    world.team = teamOf({ manages: true });
    const leader = await own();
    expect(chips(leader.body)).toEqual(['Mine 1', '* All 2']);
    expect(groupsOf(leader.body)).toEqual(['Late 1', 'Later']);
    // The address says which, whoever reads.
    expect(chips((await own('?show=mine')).body)).toEqual(['* Mine 1', 'All 2']);
    // One team is not named: the page is of it.
    expect(leader.body).not.toContain('aria-label="Team"');
  });

  test('All names who has each, with a box on the reader’s own alone', async () => {
    const { body } = await own('?show=all');
    expect(wordsOf(rowOf(body, LETTER.title))).toContain('You , 1 day late');
    expect(rowOf(body, LETTER.title)).toContain('class="tk-tick"');
    expect(rowOf(body, PRINT.title)).not.toMatch(/tk-tick|ck-box/);
    expect(linksOf(body)).toContain(`/team/tasks/${PRINT.id}`);
  });

  test('a row says nothing of who has it while the team is a secret to the reader', async () => {
    world.team = teamOf({ tasks: [{ ...PRINT, namesPeople: false }] });
    const { body } = await own('?show=all');
    expect(wordsOf(rowOf(body, PRINT.title))).not.toContain('Nobody yet');
    expect(rowOf(body, PRINT.title)).not.toMatch(/tl-face|tl-who/);
  });

  test('Mine names the team of each, and each of their teams has its line', async () => {
    const mine = [LETTER, ...INSURED.slice(4, 6)].map((task) => ({ ...task, mine: true }));
    world.mine = { tasks: mine, actor: undefined };
    const { body } = await own('?show=mine');
    expect(groupsOf(body)).toEqual(['Late 2']);
    expect(wordsOf(rowOf(body, LETTER.title))).toContain('Livada Veche , 1 day late');
    expect(wordsOf(rowOf(body, LETTER.title))).not.toContain('You');
    expect(body.match(/<a class="tl-title"[^>]*>\s*Names for the insurance/g)).toHaveLength(2);
    expect(wordsOf(body)).not.toContain('teams have done it');
  });

  test('a press on either list is one a device may keep, and leads back to it with Undo', async () => {
    const { body } = await own('?show=all');
    const row = rowOf(body, LETTER.title);
    expect(row).toContain(`data-write="task:${LETTER.id}"`);
    expect(row).toContain('action="/portal/tasks?show=all"');

    const { led } = await portal(MyTasksPost, '/portal/tasks?show=all', {
      form: [
        ['action', 'task.state'],
        ['task', TENT.id],
        ['expected', '3'],
        ['from', 'todo'],
        ['state', 'done'],
      ],
    });
    expect(world.moved).toEqual([{ id: TENT.id, expected: 3, state: 'done' }]);
    expect(led?.pathname).toBe('/team/tasks');
    const after = await own(led?.search);
    const said = elementOf(after.body, 'div', 'class="pk-done');
    expect(wordsOf(said)).toContain('“Borrow the big tent” is done.');
    expect(said).toContain('name="state" value="todo"');
    expect(said).toContain(`value="${person}"`);
  });

  test('a refused press has the list drawn where it was posted, with why', async () => {
    world.refuse = new TaskError('stale');
    const { body, status, led } = await portal(MyTasksPost, '/portal/tasks', {
      form: [
        ['action', 'task.state'],
        ['task', LETTER.id],
        ['expected', '2'],
        ['from', 'doing'],
        ['state', 'done'],
      ],
    });
    expect(led).toBeUndefined();
    expect(status).toBe(409);
    expect(wordsOf(body)).toContain('Someone changed this task a moment ago.');
    expect(chips(body)).toEqual(['* Mine 1', 'All 2']);
  });

  test('a member has no new task, and neither has the leader of an archived season', async () => {
    expect((await own('?new=yes')).body).not.toContain('new-title');
    const [team] = [{ ...LIVADA, season: { ...LIVADA.season, state: 'archived' } }];
    world.team = teamOf({ manages: true, team, teams: [team] });
    const { body } = await own('?new=yes');
    expect(body).not.toContain('new-title');
    expect(body).not.toContain('class="tk-tick"');
  });

  test('a leader has one sheet that asks what, for whom and by when, saved by one post', async () => {
    world.team = teamOf({ manages: true });
    const { body } = await own();
    const sheet = sheetOf(body);
    const id = /\bid="([^"]*)"/.exec(sheet)?.[1] ?? '';
    expect(body).toContain(`popovertarget="${id}"`);
    expect(sheet).not.toMatch(/^<dialog[^>]*\bopen\b/);
    expect(sheet).toContain('action="/portal/team/tasks/new"');
    // Of one team the question is only which person.
    expect(sheet).toMatch(new RegExp(`name="team" value="${LIVADA.id}"`));
    expect(wordsOf(elementOf(sheet, 'select', 'id="new-person"'))).toContain('Pavel Corn');
    // A link of Today finds it open.
    expect(sheetOf((await own('?new=yes')).body)).toMatch(/^<dialog[^>]*\bopen\b/);

    const { led } = await portal(NewTaskPost, '/portal/team/tasks/new?show=mine', {
      form: [
        ['action', 'task.add'],
        ['title', 'Paint the hall'],
        ['team', LIVADA.id],
        ['person', PAVEL.person],
        ['by', ''],
      ],
    });
    expect(world.made).toMatchObject([{ teams: [LIVADA.id], people: [PAVEL.person] }]);
    expect(`${led?.pathname ?? ''}${led?.search ?? ''}`).toBe('/team/tasks?show=all&done=task.add');
  });

  test('a refused new task is drawn open again with what was typed', async () => {
    world.team = teamOf({ manages: true });
    const { body, status, led } = await portal(NewTaskPost, '/portal/team/tasks/new', {
      form: [
        ['action', 'task.add'],
        ['title', ' '],
        ['team', LIVADA.id],
        ['person', PAVEL.person],
        ['description', 'Two pots.'],
        ['by', ''],
      ],
    });
    expect(led).toBeUndefined();
    expect(status).toBe(422);
    const sheet = sheetOf(body);
    expect(sheet).toMatch(/^<dialog[^>]*\bopen\b/);
    expect(wordsOf(sheet)).toContain('Write what has to be done.');
    expect(sheet).toContain('Two pots.');
    expect(sheet).toMatch(new RegExp(`value="${PAVEL.person}"[^>]*\\bselected\\b`));
    expect(linksOf(sheet)).toEqual(['/team/tasks']);
  });

  test('one of them posts where it did, and one the person does not read is 404', async () => {
    world.task = { ...detailOf(LETTER), mine: true };
    const at = `/team/tasks/${LETTER.id}`;
    const params = { task: LETTER.id };
    const { body } = await portal(OwnTaskPage, at, { params, pattern: '/team/tasks/[task]' });
    expect(wordsOf(elementOf(body, 'h1', ''))).toBe(LETTER.title);
    expect(body).toContain(`action="/portal/team/tasks/${LETTER.id}"`);

    // The container takes the address for the route, so the frame reads its place from the pattern itself.
    const placed = await portal(OwnTaskPage, '/team/tasks/[task]', { params });
    expect(placed.body).toMatch(/<a class="pn-back" href="\/team\/tasks"/);

    world.task = undefined;
    const none = await portal(OwnTaskPage, at, { params, pattern: '/team/tasks/[task]' });
    expect(none.status).toBe(404);
    expect(linksOf(none.body)).toContain('/team/tasks');
  });

  test('the addresses of before lead on in one step, with what they asked for', async () => {
    const path = (led: URL | undefined): string => `${led?.pathname ?? ''}${led?.search ?? ''}`;
    const old = async (page: unknown, from: string, more: Ask = {}): Promise<string> => {
      const { led, body } = await portal(page, from, more);
      expect(body).not.toContain('<h1');
      return path(led);
    };
    expect(await old(MyTasksPost, '/portal/tasks')).toBe('/team/tasks?show=mine');
    expect(await old(OldTeamTasksPage, `/portal/team/tasks?team=${LIVADA.id}`)).toBe(
      `/team/tasks?show=all&team=${LIVADA.id}`,
    );
    expect(await old(NewTaskPost, '/portal/team/tasks/new', { locale: 'ro' })).toBe(
      '/team/tasks?new=yes&lang=ro',
    );
    const params = { task: LETTER.id };
    const at = `/portal/team/tasks/${LETTER.id}`;
    expect(await old(OldTeamTaskPage, at, { params })).toBe(`/team/tasks/${LETTER.id}`);
    expect(await old(OldTeamEditPage, `${at}/edit?error=upload.type`, { params })).toBe(
      `/team/tasks/${LETTER.id}/edit?error=upload.type`,
    );
    expect(world.read).toEqual([]);
  });
});

test('every page is drawn in Romanian and Spanish without an English word of its own', async () => {
  for (const locale of ['ro', 'es'] as const) {
    const lists = wordsOf((await list({ locale })).body);
    const task = wordsOf((await one(detailOf(INSURED[0] ?? BUS), { locale })).body);
    for (const word of [
      'Late',
      'This week',
      'Later',
      'Begun',
      'Nobody yet',
      'days late',
      'teams',
    ]) {
      expect(lists).not.toContain(` ${word} `);
      expect(task).not.toContain(` ${word} `);
    }
  }
});
