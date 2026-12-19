// docs/hardening.md, review H4 (third round): the leader's page of a task (/portal/team/tasks/<id>/edit)
// passed its post to every manager's action, so a hand-made `task.add` posted there (naming the page's task,
// which the page checks) made a task in the leader's reach. The page draws every manager's action but a new
// task, and now holds its post to those.
//
// The page is drawn with the container API; its loaders, its transaction and the task functions of
// @platform/season are stand-ins, so what is checked is which of them a post reaches. Every id and name is
// invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { TaskError } from '@platform/season/tasks/errors';
import { createTask, setAttachment } from '@platform/season/tasks/tasks';

import { discardAsset } from '../src/components/tasks/attachment.ts';
import { leaderRequest, loadManagedTask } from '../src/components/tasks/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import EditTaskPage from '../src/pages/portal/team/tasks/[task]/edit.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/season/tasks/tasks', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, createTask: vi.fn(), setAttachment: vi.fn() };
});

vi.mock('../src/components/tasks/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, leaderRequest: vi.fn(), loadManagedTask: vi.fn() };
});

vi.mock('../src/components/tasks/attachment.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, discardAsset: vi.fn() };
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
const OTHER = '7a5c0000-0000-4000-8000-0000000000a3';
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

/** Posts `fields` to the page of the task; the place the page leads to, if any. */
async function post(fields: Record<string, string>): Promise<{ seeOther: string | undefined }> {
  const actor = leader();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const body = new URLSearchParams(fields).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(EditTaskPage, {
    request: new Request(new URL(`/portal/team/tasks/${TASK}/edit`, APP_ORIGIN), {
      method: 'POST',
      headers: new Headers({
        'accept-language': 'en',
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(new TextEncoder().encode(body).byteLength),
      }),
      body,
    }),
    params: { task: TASK },
    locals,
    partial: false,
  });
  await response.text();
  return { seeOther: locals.seeOther };
}

beforeEach(() => {
  vi.clearAllMocks();
  const actor = leader();
  vi.mocked(leaderRequest).mockResolvedValue({
    session: SESSION,
    person: actor.person,
    email: undefined,
    locale: 'en',
    t: translator('en'),
    actor,
  });
  // The page reads its task again after a refusal: drawn here as a task out of reach (404), which leaves
  // the question of which task function the post reached.
  vi.mocked(loadManagedTask).mockRejectedValue(new TaskError('not_found'));
  vi.mocked(setAttachment).mockResolvedValue(FILE);
  vi.mocked(createTask).mockResolvedValue(OTHER);
  vi.mocked(discardAsset).mockResolvedValue(undefined);
});

describe("the leader's task page takes the actions it draws (H4, third round)", () => {
  test('a task.add posted to the page is refused, and no task is made', async () => {
    const answer = await post({
      action: 'task.add',
      task: TASK,
      team: TEAM,
      title: 'Paint the hall',
    });

    expect(createTask).not.toHaveBeenCalled();
    expect(answer.seeOther).toBeUndefined();
  });

  test('an action the page draws still reaches its task (the control)', async () => {
    const answer = await post({ action: 'task.detach', task: TASK });

    expect(setAttachment).toHaveBeenCalledOnce();
    expect(discardAsset).toHaveBeenCalledOnce();
    expect(answer.seeOther).toContain(TASK);
  });
});
