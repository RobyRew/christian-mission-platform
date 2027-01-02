// docs/hardening.md, review H4, P3-05.2: the address a leader's new task is posted to (/portal/team/tasks/new) passed its
// post to every manager's action, so a hand-made `task.remove` or `task.detach` posted there removed a task or
// cleared its file and left the file with nothing naming it. The form is of `task.add` alone, and the post is held to
// that action.
//
// docs/slices/P1-23.md, section 4: the page became a sheet over the team's tasks (/team/tasks). A new task leads back to
// that list, where a made one led to a page of its own, for whom it is given to is in the same form.
//
// The page is drawn with the container API; its loaders, its transaction and the task functions of
// @platform/season are stand-ins, so what is checked is which of them a post reaches. Every id and name is
// invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { createTask, removeTask, setAttachment } from '@platform/season/tasks/tasks';

import {
  leaderRequest,
  loadMyTasks,
  loadNewTask,
  loadTeamTasks,
} from '../src/components/tasks/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import NewTaskPage from '../src/pages/portal/team/tasks/new.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/season/tasks/tasks', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, createTask: vi.fn(), removeTask: vi.fn(), setAttachment: vi.fn() };
});

vi.mock('../src/components/tasks/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    leaderRequest: vi.fn(),
    loadMyTasks: vi.fn(),
    loadNewTask: vi.fn(),
    loadTeamTasks: vi.fn(),
  };
});

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asStaff: (
      _pool: unknown,
      _actor: unknown,
      _permission: unknown,
      work: (client: unknown) => unknown,
    ) => work({ query: () => Promise.reject(new Error('No statement is expected')) }),
  };
});

const APP_ORIGIN = 'https://app.example.org';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const TEAM = '7a5c0000-0000-4000-8000-0000000000a2';
const TASK = '7a5c0000-0000-4000-8000-0000000000a1';
const FILE = '7a5c0000-0000-4000-8000-00000000f11e';

function leader(): Actor {
  const who = PERSONAS.find((each) => each.name === 'coordinator of the organisation');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no coordinator');
  return actor;
}

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_leader',
  verifiedEmail: undefined,
};

/** Posts `fields` to the page; the page's answer and the place it leads to, if any. */
async function post(
  fields: Record<string, string>,
): Promise<{ status: number; seeOther: string | undefined }> {
  const actor = leader();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const body = new URLSearchParams(fields).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(NewTaskPage, {
    request: new Request(new URL('/portal/team/tasks/new', APP_ORIGIN), {
      method: 'POST',
      headers: new Headers({
        'accept-language': 'en',
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(new TextEncoder().encode(body).byteLength),
      }),
      body,
    }),
    locals,
    partial: false,
  });
  await response.text();
  return { status: response.status, seeOther: locals.seeOther };
}

beforeEach(() => {
  const actor = leader();
  vi.mocked(leaderRequest).mockResolvedValue({
    session: SESSION,
    person: actor.person,
    email: undefined,
    locale: 'en',
    t: translator('en'),
    actor,
  });
  vi.mocked(loadTeamTasks).mockResolvedValue({
    teams: [],
    team: undefined,
    tasks: [],
    actor,
    manages: false,
  });
  vi.mocked(loadMyTasks).mockResolvedValue({ tasks: [], actor });
  vi.mocked(loadNewTask).mockResolvedValue({ teams: [], people: new Map(), days: [] });
  vi.mocked(removeTask).mockResolvedValue([FILE]);
  vi.mocked(setAttachment).mockResolvedValue(FILE);
  vi.mocked(createTask).mockResolvedValue(TASK);
});

describe("the post of a leader's new task takes the one action it is of (P3-05.2)", () => {
  test.each([
    ['task.remove', { action: 'task.remove', task: TASK, expected: '1' }],
    ['task.detach', { action: 'task.detach', task: TASK }],
  ])(
    '%s posted to the page is refused, and nothing is removed or cleared',
    async (_name, fields) => {
      const answer = await post(fields);

      expect(answer.status).toBe(400);
      expect(answer.seeOther).toBeUndefined();
      expect(removeTask).not.toHaveBeenCalled();
      expect(setAttachment).not.toHaveBeenCalled();
    },
  );

  test('a new task is still made and leads to the list it is on (the control)', async () => {
    const answer = await post({ action: 'task.add', team: TEAM, title: 'Paint the hall' });

    expect(createTask).toHaveBeenCalledOnce();
    expect(answer.seeOther).toBe('/team/tasks?show=all&done=task.add');
  });
});
