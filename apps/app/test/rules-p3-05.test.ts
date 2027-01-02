// The rules of P3-05 that live in the app (docs/hardening.md, "The rules their builders named", P3-05): the
// due line of a card, what a portal post may do, the status and words of each TaskError code, and the answers
// of a task's file that has none. The functions of @platform/season that move a task are stand-ins: what is
// checked is which of them a post reaches. Every id is invented.
import type { Actor } from '@platform/core/access/authorize';
import { translator } from '@platform/i18n';
import { deleteAsset, type MediaAsset } from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from '@platform/media/kinds';
import { acceptUpload } from '@platform/media/upload';
import { TaskError, type TaskErrorCode } from '@platform/season/tasks/errors';
import {
  addItem,
  assignTask,
  createTask,
  moveTask,
  readTask,
  removeItem,
  removeTask,
  saveTask,
  setAttachment,
  tickItem,
  unassignTask,
} from '@platform/season/tasks/tasks';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { UnknownAction } from '../src/components/staff/form.ts';
import {
  discardAsset,
  receiveAttachment,
  serveAttachment,
  TASK_UPLOAD_MAX_BYTES,
} from '../src/components/tasks/attachment.ts';
import { performOwnTaskAction } from '../src/components/tasks/actions.ts';
import { loadManagedTask } from '../src/components/tasks/load.ts';
import { refusalOf } from '../src/components/tasks/refusal.ts';
import { dueOf, refusalText } from '../src/components/tasks/words.ts';

vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, deleteAsset: vi.fn() };
});
vi.mock('@platform/media/upload', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, acceptUpload: vi.fn() };
});
const store = vi.hoisted(() => ({
  /** What the private store holds, by key, and every key that was asked for. */
  files: new Map<string, string>(),
  asked: [] as string[],
}));
vi.mock('../src/stores.ts', () => ({
  appStores: () => ({
    private: {
      get: (key: string) => {
        store.asked.push(key);
        const held = store.files.get(key);
        return Promise.resolve(
          held === undefined ? null : { body: new Response(held).body, size: held.length },
        );
      },
    },
  }),
}));
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asStaff: (
      _pool: unknown,
      _actor: unknown,
      _purpose: unknown,
      work: (client: unknown) => unknown,
    ) => work(CLIENT),
  };
});
vi.mock('@platform/season/tasks/tasks', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    addItem: vi.fn(),
    assignTask: vi.fn(),
    createTask: vi.fn(),
    moveTask: vi.fn(),
    readTask: vi.fn(),
    removeItem: vi.fn(),
    removeTask: vi.fn(),
    saveTask: vi.fn(),
    setAttachment: vi.fn(),
    tickItem: vi.fn(),
    unassignTask: vi.fn(),
  };
});

const TASK = '7a5c0000-0000-4000-8000-0000000000a1';
const ITEM = '7a5c0000-0000-4000-8000-0000000000b1';
const PERSON = '7a5c0000-0000-4000-8000-0000000000c1';
const CLIENT = { query: () => Promise.reject(new Error('No statement is expected')) };
const en = translator('en');

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields);
}

beforeEach(() => {
  vi.mocked(moveTask).mockResolvedValue(undefined);
  vi.mocked(tickItem).mockResolvedValue(undefined);
});

describe('a portal session post accepts only task.state and task.item', () => {
  const OTHERS = [
    ['task.add', { team: PERSON, title: 'An invented task' }],
    ['task.save', { expected: '1', title: 'An invented task' }],
    ['task.assign', { person: PERSON }],
    ['task.unassign', { person: PERSON }],
    ['task.item.add', { label: 'An invented line' }],
    ['task.item.remove', { item: ITEM }],
    ['task.detach', { expected: '1' }],
    ['task.remove', { expected: '1' }],
    ['task.attach', {}],
    ['', {}],
  ] as const;

  test('task.state moves the task and task.item ticks the item', async () => {
    const moved = await performOwnTaskAction(
      CLIENT,
      form({ action: 'task.state', task: TASK, expected: '3', state: 'doing' }),
    );
    expect(moved).toEqual({ done: 'task.state', task: TASK });
    expect(moveTask).toHaveBeenCalledWith(CLIENT, { id: TASK, expected: 3, state: 'doing' });
    const ticked = await performOwnTaskAction(
      CLIENT,
      form({ action: 'task.item', task: TASK, item: ITEM, done: 'yes' }),
    );
    expect(ticked).toEqual({ done: 'task.item', task: TASK });
    expect(tickItem).toHaveBeenCalledWith(CLIENT, { task: TASK, item: ITEM, done: true });
    await performOwnTaskAction(CLIENT, form({ action: 'task.item', task: TASK, item: ITEM }));
    expect(tickItem).toHaveBeenLastCalledWith(CLIENT, { task: TASK, item: ITEM, done: false });
  });

  test.each(OTHERS)(
    '%s is UnknownAction and reaches no function of the tasks',
    async (action, rest) => {
      await expect(
        performOwnTaskAction(CLIENT, form({ ...rest, action, task: TASK })),
      ).rejects.toBeInstanceOf(UnknownAction);
      await expect(
        performOwnTaskAction(CLIENT, form({ ...rest, task: TASK })),
      ).rejects.toBeInstanceOf(UnknownAction);
      for (const reached of [
        addItem,
        assignTask,
        createTask,
        moveTask,
        removeItem,
        removeTask,
        saveTask,
        setAttachment,
        tickItem,
        unassignTask,
      ]) {
        expect(reached).not.toHaveBeenCalled();
      }
    },
  );
});

describe('a TaskError code maps to its HTTP status and words', () => {
  const where = { requestId: 'request-1', page: '/portal/team/tasks' };
  const STATUS: readonly [TaskErrorCode, number][] = [
    ['not_found', 404],
    ['invalid', 422],
    ['stale', 409],
    ['not_member', 409],
    ['assignee_only', 409],
    ['archived', 409],
  ];

  test.each(STATUS)('%s is answered %i with the fields it names', (code, status) => {
    expect(refusalOf(new TaskError(code, ['title']), where)).toEqual({
      kind: 'refused',
      code,
      fields: ['title'],
      status,
    });
    expect(refusalOf(new TaskError(code), where)).toMatchObject({ fields: [], status });
  });

  test('each code has its own words, none of them the key', () => {
    const texts = STATUS.map(([code]) => refusalText(en, code));
    for (const text of texts) expect(text).not.toMatch(/^tasks\.refused\./u);
    expect(new Set(texts).size).toBe(texts.length);
    expect(refusalText(en, 'form')).not.toBe(refusalText(en, 'failed'));
  });
});

describe('the due line of a card follows the card marks', () => {
  const card = (overdue: boolean, dueToday: boolean, dueOn: string | null = '2026-06-15') => ({
    dueOn,
    overdue,
    dueToday,
  });

  const now = new Date('2026-06-20T08:00:00Z');
  const later = new Date('2027-01-10T08:00:00Z');

  test('none without a date, danger when overdue, warn when due today, neutral otherwise', () => {
    expect(dueOf(en, card(false, false, null), 'en', now)).toBeUndefined();
    expect(dueOf(en, card(true, false), 'en', now)).toEqual({
      text: 'Overdue since 15 Jun',
      tone: 'danger',
    });
    expect(dueOf(en, card(false, true), 'en', now)).toEqual({ text: 'Due today', tone: 'warn' });
    expect(dueOf(en, card(false, false), 'en', now)).toEqual({
      text: 'Due 15 Jun',
      tone: 'neutral',
    });
  });

  test('a date of another year keeps its year', () => {
    expect(dueOf(en, card(true, false), 'en', later)).toEqual({
      text: 'Overdue since 15 Jun 2026',
      tone: 'danger',
    });
  });
});

describe("a task's file that is not there is a 404 without a read of the store", () => {
  const where = { route: '/portal/team/tasks/[task]/attachment', requestId: 'request-1' };

  test('no file and a task out of reach answer 404, a fault answers 503', async () => {
    const none = await serveAttachment(() => Promise.resolve(null), where);
    expect(none.status).toBe(404);
    const away = await serveAttachment(() => Promise.reject(new TaskError('not_found')), where);
    expect(away.status).toBe(404);
    const refused = await serveAttachment(() => Promise.reject(new Error('A fault')), where);
    expect(refused.status).toBe(503);
  });
});

// docs/hardening.md, review H7, files: the original of a picture was served, with the place, the hour and the phone.
describe('a picture of a task is served as its copy, without what the phone wrote into it', () => {
  const where = { route: '/portal/team/tasks/[task]/attachment', requestId: 'request-1' };
  const FILE = '7a5c0000-0000-4000-8000-00000000f11f';
  const ORIGINAL = 'the original: Exif GPSLatitude';

  function assetOf(over: Partial<MediaAsset>): MediaAsset {
    return {
      id: FILE,
      kind: 'image',
      contentType: 'image/jpeg',
      name: 'the list.jpg',
      state: 'ready',
      variants: [
        { format: 'avif', width: 1600, height: 1200, bytes: 9 },
        { format: 'webp', width: 640, height: 480, bytes: 9 },
        { format: 'webp', width: 1600, height: 1200, bytes: 9 },
      ],
      ...over,
    } as MediaAsset;
  }

  beforeEach(() => {
    store.asked.length = 0;
    store.files.clear();
    store.files.set(`${FILE}/original`, ORIGINAL);
    store.files.set(`${FILE}/640.webp`, 'the copy at 640');
    store.files.set(`${FILE}/1600.webp`, 'the copy at 1600');
  });

  test('the largest WebP copy, and the original is not read', async () => {
    const answer = await serveAttachment(() => Promise.resolve(assetOf({})), where);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('image/webp');
    expect(answer.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(await answer.text()).toBe('the copy at 1600');
    expect(store.asked).toEqual([`${FILE}/1600.webp`]);
  });

  test('a picture whose copies are not made yet is 409, one that failed or lost its copy 404; none gives the original', async () => {
    const status = async (over: Partial<MediaAsset>): Promise<number> =>
      (await serveAttachment(() => Promise.resolve(assetOf(over)), where)).status;
    expect(await status({ state: 'pending', variants: [] })).toBe(409);
    expect(await status({ state: 'failed', variants: [] })).toBe(404);
    expect(await status({ variants: [] })).toBe(404);
    store.files.delete(`${FILE}/1600.webp`);
    expect(await status({})).toBe(404);
    expect(store.asked).not.toContain(`${FILE}/original`);
  });

  test('a PDF is served as it was uploaded, under the name the task gives it', async () => {
    const pdf = assetOf({
      kind: 'pdf',
      contentType: 'application/pdf',
      name: 'plan.pdf',
      variants: [],
    });
    const answer = await serveAttachment(() => Promise.resolve(pdf), where);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('application/pdf');
    expect(answer.headers.get('content-disposition')).toContain('filename="plan.pdf"');
    expect(await answer.text()).toBe(ORIGINAL);
  });
});

describe("a panel task page reads a task of the address's season only", () => {
  const SEASON_A = '5ca1e000-0000-4000-8000-00000000000a';
  const SEASON_B = '5ca1e000-0000-4000-8000-00000000000b';
  const ACTOR = { person: PERSON } as unknown as Actor;
  const POOL = {} as never;

  function detail(season: string) {
    return { id: TASK, season } as unknown as Awaited<ReturnType<typeof readTask>>;
  }

  test('a task of another season is not_found; of the same season, or with no season named, it is read', async () => {
    vi.mocked(readTask).mockResolvedValue(detail(SEASON_B));
    await expect(loadManagedTask(POOL, ACTOR, TASK, SEASON_A)).rejects.toMatchObject({
      code: 'not_found',
    });
    expect((await loadManagedTask(POOL, ACTOR, TASK, SEASON_B)).season).toBe(SEASON_B);
    expect((await loadManagedTask(POOL, ACTOR, TASK)).season).toBe(SEASON_B);
  });
});

describe("a task's file is one image or PDF, and the file it replaces is discarded", () => {
  const FILE = '7a5c0000-0000-4000-8000-00000000f11e';
  const OLD = '7a5c0000-0000-4000-8000-00000000f11d';
  const ROUTE = '/portal/team/tasks/[task]/attachment';
  const where = { route: ROUTE, requestId: 'request-1' };

  function pool() {
    const released: boolean[] = [];
    const given = {
      connect: () =>
        Promise.resolve({
          query: () => Promise.resolve({ rows: [] }),
          release: () => released.push(true),
        }),
    };
    return { given: given as never, released };
  }

  function contextOf(request: Request, given: never, requestId = 'request-1') {
    return {
      request,
      url: new URL('https://app.example.org/portal/team/tasks/x/attachment'),
      locals: { requestId, services: () => ({ pool: given }) },
    } as unknown as Parameters<typeof receiveAttachment>[0];
  }

  async function upload(name: string, type: string, size: number): Promise<Request> {
    const body = new FormData();
    body.set('file', new File([new Uint8Array(size)], name, { type }));
    const probe = new Request('https://app.example.org/', { method: 'POST', body });
    const bytes = new Uint8Array(await probe.arrayBuffer());
    return new Request('https://app.example.org/', {
      method: 'POST',
      body: bytes,
      headers: {
        'content-type': probe.headers.get('content-type') ?? '',
        'content-length': String(bytes.byteLength),
      },
    });
  }

  test('the cap is the larger of the image limit and the PDF limit, refused before the type is read', async () => {
    const { given } = pool();
    const attach = vi.fn();
    // The larger of the two limits and the form's 64 KiB, written out here and not read from the module.
    const LARGEST = Math.max(MAX_IMAGE_BYTES, MAX_PDF_BYTES) + 65_536;
    expect(TASK_UPLOAD_MAX_BYTES).toBe(LARGEST);
    const request = (length: number) =>
      new Request('https://app.example.org/', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': String(length) },
      });
    const options = { route: ROUTE, person: PERSON, back: '/portal/team/tasks/x/edit', attach };
    const within = await receiveAttachment(contextOf(request(LARGEST), given), options);
    expect(within.status).toBe(415);
    const over = await receiveAttachment(contextOf(request(LARGEST + 1), given), options);
    expect(over.status).toBe(413);
    expect(attach).not.toHaveBeenCalled();
  });

  test("a file is stored as an image or a PDF and made the task's; the file it replaced is deleted", async () => {
    const { given, released } = pool();
    vi.mocked(acceptUpload).mockResolvedValue({ id: FILE } as never);
    vi.mocked(deleteAsset).mockResolvedValue(true);
    const attach = vi.fn().mockResolvedValue(OLD);
    const answer = await receiveAttachment(
      contextOf(await upload('plan.pdf', 'application/pdf', 20), given),
      { route: ROUTE, person: PERSON, back: '/portal/team/tasks/x/edit', attach },
    );
    expect(answer.status).toBe(303);
    expect(answer.headers.get('Location')).toBe('/portal/team/tasks/x/edit?done=task.attach');
    expect(vi.mocked(acceptUpload).mock.calls[0]?.[0]).toMatchObject({
      kinds: ['image', 'pdf'],
      uploadedBy: PERSON,
    });
    expect(attach).toHaveBeenCalledWith(FILE, 'plan.pdf');
    expect(vi.mocked(deleteAsset).mock.calls.map(([call]) => call.id)).toEqual([OLD]);
    expect(released).toHaveLength(2);
  });

  test('a file the task could not take is deleted again, and the old file is kept', async () => {
    const { given } = pool();
    vi.mocked(acceptUpload).mockResolvedValue({ id: FILE } as never);
    vi.mocked(deleteAsset).mockResolvedValue(true);
    const attach = vi.fn().mockRejectedValue(new TaskError('not_found'));
    const answer = await receiveAttachment(
      contextOf(await upload('plan.pdf', 'application/pdf', 20), given),
      { route: ROUTE, person: PERSON, back: '/portal/team/tasks/x/edit', attach },
    );
    expect(answer.headers.get('Location')).toBe('/portal/team/tasks/x/edit?error=upload.not_found');
    expect(vi.mocked(deleteAsset).mock.calls.map(([call]) => call.id)).toEqual([FILE]);
  });

  test('a file something still names is kept, with no refusal; one nothing names is deleted', async () => {
    const { given } = pool();
    const lines = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(deleteAsset).mockRejectedValueOnce(new AssetError('in_use', OLD));
    await expect(discardAsset(given, OLD, where)).resolves.toBeUndefined();
    expect(lines).not.toHaveBeenCalled();
    // A failure of another kind is logged, still not thrown.
    vi.mocked(deleteAsset).mockRejectedValueOnce(new Error('A fault'));
    await expect(discardAsset(given, OLD, where)).resolves.toBeUndefined();
    expect(String(lines.mock.calls[0]?.[0])).toContain('task file not deleted');
    lines.mockClear();
    vi.mocked(deleteAsset).mockResolvedValueOnce(true);
    await discardAsset(given, FILE, where);
    await discardAsset(given, null, where);
    await discardAsset(given, undefined, where);
    expect(vi.mocked(deleteAsset).mock.calls.map(([call]) => call.id)).toEqual([OLD, OLD, FILE]);
  });
});
