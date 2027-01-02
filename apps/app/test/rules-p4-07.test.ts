// The rules of P4-07 (docs/hardening.md, "The rules their builders named", P4-07) that live in the code of
// `app`: when the event's page offers the newsletter notice (offersNotice), the switch of campaign emails
// (switchNotice), the post of several pictures (takePictures) and the answer of the gallery's upload route.
// Each test is written from the sentence of the rule and sets the control beside it. The storing of a picture
// and the rows that name it are stand-ins that keep their calls; every id and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import { deleteAsset } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import { MAX_IMAGE_BYTES } from '@platform/media/kinds';
import type { EventNotice } from '@platform/season/events/newsletter';
import type pg from 'pg';

import { offersNotice } from '../src/components/events/load.ts';
import { switchNotice } from '../src/components/notifications/notices.ts';
import { withSessionFactor } from '../src/components/portal/load.ts';
import { picturePath, PICTURES_PATH } from '../src/components/showcase/paths.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import {
  MOST_PICTURES,
  PICTURES_MAX_BYTES,
  takePictures,
} from '../src/components/showcase/pictures.ts';
import { LARGE_BODIES_AT_ONCE } from '../src/limit.ts';
import { POST as uploadRoute } from '../src/pages/admin/gallery/upload.ts';
import { acceptImage, FORM_OVERHEAD_BYTES, UPLOAD_BUCKET } from '../src/upload.ts';

const stand = vi.hoisted(() => ({
  setCampaigns: vi.fn<(...given: unknown[]) => Promise<void>>(),
  setReminders: vi.fn<(...given: unknown[]) => Promise<void>>(),
}));

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('@platform/email/campaigns/choice', () => ({
  campaignsOn: () => Promise.resolve(true),
  remindersOn: () => Promise.resolve(true),
  setCampaigns: (...given: unknown[]) => stand.setCampaigns(...given),
  setReminders: (...given: unknown[]) => stand.setReminders(...given),
}));

vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, deleteAsset: vi.fn(() => Promise.resolve()) };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    withContext: (
      _client: unknown,
      _context: unknown,
      work: (inner: unknown) => Promise<unknown>,
    ) => work({}),
  };
});

vi.mock('@platform/showcase/gallery', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    addGalleryItem: (_client: unknown, asset: string) => Promise.resolve(`item-of-${asset}`),
  };
});

vi.mock('../src/stores.ts', () => ({ appStores: () => ({ private: {}, public: {} }) }));

vi.mock('../src/upload.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    acceptImage: vi.fn(),
    onConnection: (_pool: unknown, work: (client: unknown) => Promise<unknown>) => work({}),
  };
});

// ---------------------------------------------------------------------------------------------------------
// offersNotice
// ---------------------------------------------------------------------------------------------------------

describe('offersNotice offers only for a public, not cancelled, future event with no notice', () => {
  const NOW = new Date('2031-05-01T12:00:00Z');
  const FUTURE = new Date('2031-05-02T12:00:00Z');
  const NOTICE: EventNotice = {
    state: 'scheduled',
    scheduledAt: NOW,
    sentAt: null,
    recipients: 0,
  };
  const OFFERED = { visibility: 'public', cancelled: false, startsAt: FUTURE } as const;

  test('the control: a public, live, future event without a notice is offered', () => {
    expect(offersNotice(OFFERED, null, NOW)).toBe(true);
  });

  test.each([
    ['a season event', { ...OFFERED, visibility: 'season' }, null],
    ['a role event', { ...OFFERED, visibility: 'role' }, null],
    ['a cancelled event', { ...OFFERED, cancelled: true }, null],
    ['an event that began', { ...OFFERED, startsAt: new Date('2031-05-01T11:00:00Z') }, null],
    ['an event that begins now', { ...OFFERED, startsAt: NOW }, null],
    ['an event with a notice already', OFFERED, NOTICE],
  ] as const)('%s is not offered', (_name, event, notice) => {
    expect(offersNotice(event, notice, NOW)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// switchNotice
// ---------------------------------------------------------------------------------------------------------

describe("switchNotice accepts 'campaigns' for any person and refuses the staff kinds a person does not receive", () => {
  const CLIENT = { query: () => Promise.resolve({ rows: [] }) } as unknown as pg.PoolClient;

  /** A person with no role at all: the account without a role of the harness. */
  function roleless(): Actor {
    const persona = PERSONAS.find((each) => each.name === 'account without a role');
    const actor = persona === undefined ? undefined : actorOf(persona);
    if (actor === undefined) throw new Error('The harness has no account without a role');
    return actor;
  }

  const PERSON = roleless();

  beforeEach(() => {
    stand.setCampaigns.mockReset();
    stand.setCampaigns.mockResolvedValue(undefined);
    stand.setReminders.mockReset();
    stand.setReminders.mockResolvedValue(undefined);
    vi.mocked(readActor).mockImplementation((_client, _id, options) =>
      Promise.resolve({ ...PERSON, secondFactor: options.secondFactor }),
    );
  });

  const post = (form: Record<string, string>) =>
    withSessionFactor(
      () => Promise.resolve(true),
      () => switchNotice(CLIENT, PERSON.person, new URLSearchParams(form)),
    );

  test.each([
    ['off', 'false', false],
    ['on', 'true', true],
  ])('a person with no role switches campaign emails %s', async (_name, text, enabled) => {
    const choice = await post({ kind: 'campaigns', enabled: text });

    expect(choice).toEqual({ kind: 'campaigns', enabled });
    expect(stand.setCampaigns).toHaveBeenCalledTimes(1);
    expect(stand.setCampaigns).toHaveBeenCalledWith(CLIENT, PERSON.person, enabled);
    expect(stand.setReminders).not.toHaveBeenCalled();
  });

  test.each([
    ['off', 'false', false],
    ['on', 'true', true],
  ])('and the reminders of their own trip %s (P1-22)', async (_name, text, enabled) => {
    const choice = await post({ kind: 'trip_reminder', enabled: text });

    expect(choice).toEqual({ kind: 'trip_reminder', enabled });
    expect(stand.setReminders).toHaveBeenCalledTimes(1);
    expect(stand.setReminders).toHaveBeenCalledWith(CLIENT, PERSON.person, enabled);
    expect(stand.setCampaigns).not.toHaveBeenCalled();
  });

  test('a staff kind the person does not receive is refused, and nothing is written', async () => {
    await expect(post({ kind: 'application_digest', enabled: 'false' })).rejects.toBeInstanceOf(
      UnknownAction,
    );
    await expect(post({ kind: 'contact_alert', enabled: 'false' })).rejects.toBeInstanceOf(
      UnknownAction,
    );
    expect(stand.setCampaigns).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// takePictures
// ---------------------------------------------------------------------------------------------------------

describe('takePictures', () => {
  const PAGE = '/admin/gallery';
  let people = 0;

  /** A person with a bucket of their own. */
  function person(): Actor {
    people += 1;
    return { person: `5eed0000-0000-4000-8000-${String(people).padStart(12, '0')}` } as Actor;
  }

  /** A post of `count` files (or the parts given), as the request of a route sees it. */
  async function postOf(
    parts: { files?: number; named?: string; declared?: number; type?: string } = {},
  ): Promise<APIContext> {
    const form = new FormData();
    for (let index = 0; index < (parts.files ?? 0); index += 1) {
      form.append('file', new File([new Uint8Array([index + 1])], `example-${String(index)}.png`));
    }
    form.append('alt', 'Example');
    const wire = new Response(form);
    const bytes = new Uint8Array(await wire.arrayBuffer());
    const type = parts.type ?? wire.headers.get('content-type') ?? '';
    const request = {
      headers: new Headers({
        'content-type': type,
        'content-length': String(parts.declared ?? bytes.byteLength),
      }),
      body: new Response(bytes).body,
    } as unknown as Request;
    return {
      request,
      url: new URL(`https://app.example.org${PAGE}/upload`),
      locals: { services: () => ({ pool: {} }), requestId: 'example-request', seeOther: undefined },
    } as unknown as APIContext;
  }

  const attach = vi.fn<(client: unknown, asset: string) => Promise<string>>();

  beforeEach(() => {
    attach.mockReset();
    attach.mockImplementation((_client, asset) => Promise.resolve(`item-of-${asset}`));
    vi.mocked(acceptImage).mockReset();
    let stored = 0;
    vi.mocked(acceptImage).mockImplementation(() => {
      stored += 1;
      return Promise.resolve({ id: `asset-${String(stored)}` } as never);
    });
    vi.mocked(deleteAsset).mockClear();
  });

  const run = (context: APIContext, actor: Actor) =>
    takePictures({ context, actor, route: '/admin/gallery/upload', page: PAGE, attach });

  function location(answer: unknown): string | null {
    return answer instanceof Response ? answer.headers.get('Location') : null;
  }

  test('the control: two pictures are stored and named in their order', async () => {
    const answer = await run(await postOf({ files: 2 }), person());

    expect(answer).toEqual({ made: ['item-of-asset-1', 'item-of-asset-2'] });
    expect(attach).toHaveBeenCalledTimes(2);
  });

  // Twice one picture until docs/hardening.md, review H7, files: more than the room for every large body at once.
  test('a post declared above one picture and the form overhead is refused 413 with nothing stored', async () => {
    expect(PICTURES_MAX_BYTES).toBe(MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES);
    expect(PICTURES_MAX_BYTES).toBeLessThanOrEqual(LARGE_BODIES_AT_ONCE);
    const answer = await run(
      await postOf({ files: 1, declared: PICTURES_MAX_BYTES + 1 }),
      person(),
    );

    expect(answer).toBeInstanceOf(Response);
    expect((answer as Response).status).toBe(413);
    expect(acceptImage).not.toHaveBeenCalled();
  });

  test('a post with no file is sent back with upload.type and nothing stored', async () => {
    const answer = await run(await postOf({ files: 0 }), person());

    expect((answer as Response).status).toBe(303);
    expect(location(answer)).toContain('error=upload.type');
    expect(acceptImage).not.toHaveBeenCalled();
  });

  test('more than ten pictures are sent back with upload.many; ten are taken', async () => {
    expect(MOST_PICTURES).toBe(10);
    const refused = await run(await postOf({ files: 11 }), person());
    expect(location(refused)).toContain('error=upload.many');
    expect(acceptImage).not.toHaveBeenCalled();

    const taken = await run(await postOf({ files: 10 }), person());
    expect(taken).toEqual({ made: expect.any(Array) as string[] });
    expect(acceptImage).toHaveBeenCalledTimes(10);
  });

  test('429 when the bucket lacks one token per picture, with nothing stored; the same bucket takes fewer', async () => {
    const actor = person();
    // Capacity is 30: 28 taken leave two tokens. A post of three needs three, one of two needs two.
    expect(UPLOAD_BUCKET.take(actor.person, 28).allowed).toBe(true);
    const refused = await run(await postOf({ files: 3 }), actor);
    expect((refused as Response).status).toBe(429);
    expect((refused as Response).headers.get('Retry-After')).not.toBeNull();
    expect(acceptImage).not.toHaveBeenCalled();

    const allowed = await run(await postOf({ files: 2 }), person());
    expect(allowed).toEqual({ made: expect.any(Array) as string[] });
  });

  test('a picture the store refuses stops the post and keeps those before it', async () => {
    let stored = 0;
    vi.mocked(acceptImage).mockImplementation(() => {
      stored += 1;
      if (stored === 2) return Promise.reject(new UploadError('type'));
      return Promise.resolve({ id: `asset-${String(stored)}` } as never);
    });
    const answer = await run(await postOf({ files: 3 }), person());

    expect(location(answer)).toContain('error=upload.type');
    expect(acceptImage).toHaveBeenCalledTimes(2);
    // The first picture was named by its own row, and stays.
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledWith(expect.anything(), 'asset-1');
    expect(deleteAsset).not.toHaveBeenCalled();
  });

  test('a picture whose row is refused is deleted again, and the pictures before it stay', async () => {
    attach.mockImplementation((_client, asset) =>
      asset === 'asset-2'
        ? Promise.reject(new UploadError('type'))
        : Promise.resolve(`item-of-${asset}`),
    );
    const answer = await run(await postOf({ files: 3 }), person());

    expect(location(answer)).toContain('error=upload.type');
    expect(attach).toHaveBeenCalledTimes(2);
    expect(deleteAsset).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deleteAsset).mock.calls[0]?.[0]).toMatchObject({ id: 'asset-2' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The upload route
// ---------------------------------------------------------------------------------------------------------

describe('the gallery upload route sends one picture to its record and several to the library', () => {
  /** The coordinator of the organisation of the harness, who manages the content. */
  const ACTOR = ((): Actor => {
    const persona = PERSONAS.find((each) => each.name === 'coordinator of the organisation');
    const actor = persona === undefined ? undefined : actorOf(persona);
    if (actor === undefined) throw new Error('The harness has no coordinator');
    return actor;
  })();

  /** A post of `files` pictures to the route, whose rows are the stand-in's `item-of-<asset>`. */
  async function answerFor(files: number): Promise<Response> {
    const form = new FormData();
    for (let index = 0; index < files; index += 1) {
      form.append('file', new File([new Uint8Array([index + 1])], `example-${String(index)}.png`));
    }
    const wire = new Response(form);
    const bytes = new Uint8Array(await wire.arrayBuffer());
    let stored = 0;
    vi.mocked(acceptImage).mockImplementation(() => {
      stored += 1;
      return Promise.resolve({ id: `asset-${String(stored)}` } as never);
    });
    const context = {
      request: {
        headers: new Headers({
          'content-type': wire.headers.get('content-type') ?? '',
          'content-length': String(bytes.byteLength),
        }),
        body: new Response(bytes).body,
      },
      url: new URL('https://app.example.org/admin/gallery/upload'),
      locals: {
        access: { actor: ACTOR },
        services: () => ({ pool: {} }),
        requestId: 'example-request',
        seeOther: undefined,
      },
    } as unknown as Parameters<typeof uploadRoute>[0];
    return await uploadRoute(context);
  }

  test('one picture leads to its record, to write its words', async () => {
    const answer = await answerFor(1);

    expect(answer.status).toBe(303);
    const to = new URL(answer.headers.get('Location') ?? '', 'https://app.example.org');
    expect(to.pathname).toBe(picturePath('item-of-asset-1'));
    expect(to.searchParams.get('done')).toBe('gallery.upload');
    expect(to.searchParams.has('view')).toBe(false);
  });

  test('several pictures lead to the library, where they wait', async () => {
    const answer = await answerFor(3);

    expect(answer.status).toBe(303);
    const to = new URL(answer.headers.get('Location') ?? '', 'https://app.example.org');
    expect(to.pathname).toBe(PICTURES_PATH);
    expect(to.searchParams.get('done')).toBe('gallery.uploadMany');
    // What is not on the site is the first view of the library, which no address names.
    expect(to.searchParams.has('view')).toBe(false);
  });
});
