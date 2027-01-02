// docs/slices/P1-08.md, part 2: the materials as staff edit them (rulings 18 to 21, 25 and 27, acceptance tests 28
// and 31), drawn with the container API in their one place (docs/slices/P1-23.md, section 4 and picture 34): the list
// `/materials` and the page `/materials/[resource]`, whose forms post to the addresses of before, `/admin/resources`,
// `/admin/resources/new`, `/admin/resources/setlists` and `/admin/resources/[resource]`, which lead a read on.
//
// The store of packages/resources and its publication are stand-ins over rows held in memory. Each refuses
// what the real one refuses, with the same code and fields and with the real schemas (`resourceInput`,
// `seasonsInput`, `linkInput`), so that a test holds whether a page checks an input itself or leaves it to
// the store: what is read is the status, the page drawn and the rows afterwards. Each action is read from the
// forms the pages draw and posted as a browser posts it; a post no form offers is written by hand.
//
// A form is found by its `action` and the names the contract gives its fields; a fault by the element its control, or a
// group around it, is described by; a sentence by the live region it is said in. The integration test
// (resource-editor.integration.test.ts) runs the same pages over HTTP against the database.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { normalId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { NotWithdrawnError, ResourceError } from '@platform/resources/errors';
import {
  fieldsOf,
  isResourceLocale,
  linkInput,
  RESOURCE_KINDS,
  RESOURCE_LOCALES,
  resourceInput,
  type ResourceLocale,
  type ResourceValues,
  seasonsInput,
} from '@platform/resources/input';
import { DESCRIPTION_MAX, HREF_MAX, SEASONS_MAX, TITLE_MAX } from '@platform/resources/limits';
import { sizeLabel } from '@platform/resources/listing';
import {
  type ChangeResult,
  deleteResource,
  publishResource,
  removeItem,
  setAccess,
  setItem,
  unpublishResource,
} from '@platform/resources/publish';
import {
  addToSetlist,
  getSetlist,
  moveInSetlist,
  placeInSetlist,
  removeFromSetlist,
} from '@platform/resources/setlist';
import { getSong, type Song, songFacts, type SongFacts } from '@platform/resources/song';
import {
  createResource,
  getResource,
  hasLyrics,
  listResources,
  moveResource,
  type Resource,
  setSeasons,
  taggableSeasons,
  updateResource,
} from '@platform/resources/store';

import { DONE_LINE } from '../src/components/panel/record.ts';
import { loadResource } from '../src/components/portal-resources/load.ts';
import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ResourcePage from '../src/pages/admin/resources/[resource]/index.astro';
import ListPage from '../src/pages/admin/resources/index.astro';
import NewPage from '../src/pages/admin/resources/new.astro';
import SetlistsPage from '../src/pages/admin/resources/setlists.astro';
import MaterialPage from '../src/pages/materials/[resource].astro';
import MaterialsPage from '../src/pages/materials/index.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { FORM_MAX_BYTES } from '../src/staff.ts';
import { ownScripts } from './support/scripts.ts';

/**
 * The stand-ins: a connection inside a transaction, a second one that the pool hands out outside any,
 * whether a transaction under a context is running, and what the frame reads of the seasons, which is nothing unless a
 * test holds some.
 */
const standIn = vi.hoisted(() => {
  const empty = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  const client = { query: empty, release: (): void => undefined };
  const connected = { query: empty, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof connected> => Promise.resolve(connected),
    query: empty,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  /** What `panelFrame` answers while a test says so; else its own answer. */
  const frame: unknown = undefined;
  return { client, connected, pool, inTransaction: false, frame };
});

// The frame counts what waits for the person, in transactions of its own (src/panel/waiting.ts); these tests hold
// the readings of the page alone.
vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});

// What the readers' part of the place reads: the office opens a material with it too (`?read=1`).
vi.mock('../src/components/portal-resources/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadResource: vi.fn() };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/resources/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listResources: vi.fn(),
    getResource: vi.fn(),
    // docs/slices/P2-05.md: whether a song has lyrics, which the page of a resource reads.
    hasLyrics: vi.fn(),
    createResource: vi.fn(),
    updateResource: vi.fn(),
    setSeasons: vi.fn(),
    moveResource: vi.fn(),
    taggableSeasons: vi.fn(),
  };
});

vi.mock('@platform/resources/setlist', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    getSetlist: vi.fn(),
    addToSetlist: vi.fn(),
    moveInSetlist: vi.fn(),
    placeInSetlist: vi.fn(),
    removeFromSetlist: vi.fn(),
  };
});

vi.mock('@platform/resources/song', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSong: vi.fn(), songFacts: vi.fn() };
});

vi.mock('@platform/resources/publish', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    publishResource: vi.fn(),
    unpublishResource: vi.fn(),
    setAccess: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    deleteResource: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
/** The place, which is read, and the addresses of before, which take the posts. */
const PLACE = '/materials';
const LIST = '/admin/resources';
const NEW = `${LIST}/new`;
const SETLISTS = `${LIST}/setlists`;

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

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_editor',
  verifiedEmail: undefined,
};

/** The Editor of the access harness, with a second factor: `content.manage` for the organisation. */
function editorActor(): Actor {
  const who = PERSONAS.find((persona) => persona.name === 'editor');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no Editor');
  return { ...actor, secondFactor: true };
}

const ACTOR = editorActor();

const ACCESS: Access = {
  session: SESSION,
  person: ACTOR.person,
  actor: ACTOR,
  decision: undefined,
};

const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// The rows the stand-ins hold
// ---------------------------------------------------------------------------------------------------------

type SeasonChoice = Awaited<ReturnType<typeof taggableSeasons>>[number];

const OPEN = '5eed0097-0000-4000-8000-0000000000a1';
const DRAFT = '5eed0097-0000-4000-8000-0000000000a2';
const PAST = '5eed0097-0000-4000-8000-0000000000a3';
/** An id in form that names no season and no resource. */
const NOTHING = '5eed0097-0000-4000-8000-0000000000ff';

function seasonOf(id: string, slug: string, name: string, state: SeasonState): SeasonChoice {
  return { id, slug, name: { en: name }, state, startsOn: null };
}

const SEASONS: readonly SeasonChoice[] = [
  seasonOf(DRAFT, 'example-autumn', 'Example Autumn', 'draft'),
  seasonOf(OPEN, 'example-summer', 'Example Summer', 'registration_open'),
  seasonOf(PAST, 'example-winter', 'Example Winter', 'archived'),
];

/** The first lesson: published, under the open season, a PDF in English and a link in Romanian. */
const FIRST = '5eed0097-0000-4000-8000-000000000001';
/** The second lesson: not published, under the season in draft, a link in Romanian. */
const SECOND = '5eed0097-0000-4000-8000-000000000002';
/** The third lesson: not published, untagged, without an item. */
const THIRD = '5eed0097-0000-4000-8000-000000000003';
/** The only song: published, untagged, a link in Spanish. */
const SONG = '5eed0097-0000-4000-8000-000000000004';
/** The only planning document: not published, under the open season, a PDF in English, a link in Romanian. */
const PLAN = '5eed0097-0000-4000-8000-000000000005';
/** The id the stand-in of `createResource` gives. */
const CREATED = '5eed0097-0000-4000-8000-000000000009';

const FIRST_PDF = '5eed0097-0000-4000-8000-0000000000b1';
const PLAN_PDF = '5eed0097-0000-4000-8000-0000000000b2';

const TITLES: Readonly<Record<string, string>> = {
  [FIRST]: 'Example lesson of the sheep',
  [SECOND]: 'Example lesson of the sower',
  [THIRD]: 'Example lesson of the lamp',
  [SONG]: 'Example song of the morning',
  [PLAN]: 'Example plan of the week',
};

function row(id: string, overrides: Partial<Resource>): Resource {
  return {
    id,
    kind: 'lesson',
    title: { en: TITLES[id] ?? '' },
    description: null,
    position: 1,
    access: 'public',
    offline: false,
    version: 1,
    publishedAt: null,
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
    updatedAt: new Date('2026-12-02T09:00:00.000Z'),
    seasons: [],
    items: [],
    ...overrides,
  };
}

function tagOf(id: string): Resource['seasons'][number] {
  const season = SEASONS.find((each) => each.id === id);
  if (season === undefined) throw new Error(`No season ${id}`);
  return { id: season.id, slug: season.slug, name: season.name, state: season.state };
}

type Item = Resource['items'][number];

function link(locale: ResourceLocale, url: string): Item {
  return { locale, file: null, url };
}

function pdf(locale: ResourceLocale, asset: string, visibility: 'private' | 'public'): Item {
  return { locale, file: { asset, state: 'ready', byteSize: 1_234_567, visibility }, url: null };
}

const PUBLISHED = new Date('2026-12-03T09:00:00.000Z');

function fixture(): Resource[] {
  return [
    row(FIRST, {
      position: 1,
      version: 4,
      publishedAt: PUBLISHED,
      seasons: [tagOf(OPEN)],
      items: [pdf('en', FIRST_PDF, 'public'), link('ro', 'https://example.org/first-ro')],
    }),
    row(SECOND, {
      position: 2,
      version: 7,
      seasons: [tagOf(DRAFT)],
      items: [link('ro', 'https://example.org/second-ro')],
    }),
    row(THIRD, { position: 3, version: 2 }),
    row(SONG, {
      kind: 'song',
      version: 5,
      publishedAt: PUBLISHED,
      items: [link('es', 'https://example.org/song-es')],
    }),
    row(PLAN, {
      kind: 'planning',
      version: 6,
      description: { en: 'Example words about the week.' },
      seasons: [tagOf(OPEN)],
      items: [pdf('en', PLAN_PDF, 'private'), link('ro', 'https://example.org/plan-ro')],
    }),
  ];
}

/** The resources as the stand-ins hold them, by id. */
let rows = new Map<string, Resource>();
/** Each context a transaction was opened with, in turn. */
let contexts: unknown[] = [];
/** The songs of each season in their order, and what each song has besides its items. */
let sung = new Map<string, string[]>();
let songs = new Map<string, SongFacts>();
/** Each write asked of the store or the publication, with what it ran on. */
let writes: { name: string; inTransaction: boolean; outside: boolean }[] = [];

function held(id: string): Resource {
  const found = rows.get(id);
  if (found === undefined) throw new Error(`No resource ${id}`);
  return found;
}

/** The rows as they are, to compare with the rows after a refused post. */
function snapshot(): Resource[] {
  return structuredClone([...rows.values()]);
}

/** The resource at the version a caller read, or the refusal of the real store. */
function locked(id: string, expected: number): Resource {
  const found = rows.get(normalId(id) ?? '');
  if (found === undefined) throw new ResourceError('not_found');
  if (found.version !== expected) throw new ResourceError('stale');
  return found;
}

function written(next: Resource): Resource {
  const raised = { ...next, version: next.version + 1 };
  rows.set(raised.id, raised);
  return raised;
}

function record(name: string, client: unknown): void {
  writes.push({
    name,
    inTransaction: standIn.inTransaction,
    outside: client === standIn.connected,
  });
}

function valuesOf(input: unknown): ResourceValues {
  const parsed = resourceInput.safeParse(input);
  if (!parsed.success) throw new ResourceError('invalid', fieldsOf(parsed.error));
  return parsed.data;
}

function ordered(): Resource[] {
  return [...rows.values()].sort(
    (a, b) =>
      RESOURCE_KINDS.indexOf(a.kind) - RESOURCE_KINDS.indexOf(b.kind) || a.position - b.position,
  );
}

function changed(resource: Resource): ChangeResult {
  return { resource, published: [], withdrawn: [], notWithdrawn: [], deleted: [] };
}

const EMPTY_SONG: Song = { lyrics: [], audio: null, video: null };

/** The set list of a season as the store gives it. */
function entriesOf(season: string): Awaited<ReturnType<typeof getSetlist>> {
  return (sung.get(season) ?? []).map((id, index) => {
    const { title, access, publishedAt } = held(id);
    return { resource: id, position: index + 1, title, access, published: publishedAt !== null };
  });
}

/** Runs `work` so that what it throws comes back as a rejection, as from the real functions. */
function answer<T>(work: () => T): Promise<T> {
  return Promise.resolve().then(work);
}

beforeEach(() => {
  rows = new Map(fixture().map((each) => [each.id, each]));
  contexts = [];
  writes = [];
  standIn.inTransaction = false;
  standIn.frame = undefined;

  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person, the seasons and what they have not read in their own context: nothing here unless a
    // test holds it, and no transaction of the page's.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(standIn.frame);
    contexts.push(context);
    standIn.inTransaction = true;
    try {
      return await work(standIn.client);
    } finally {
      standIn.inTransaction = false;
    }
  }) as unknown as typeof withContext);

  sung = new Map([[OPEN, [SONG]]]);
  songs = new Map();
  vi.mocked(songFacts).mockImplementation(() => Promise.resolve(songs));
  vi.mocked(getSong).mockImplementation(() => Promise.resolve(EMPTY_SONG));
  vi.mocked(getSetlist).mockImplementation((_client, season) => Promise.resolve(entriesOf(season)));
  vi.mocked(addToSetlist).mockImplementation((client, { season, resource }) =>
    answer(() => {
      record('addToSetlist', client);
      sung.set(season, [...(sung.get(season) ?? []), resource]);
      return entriesOf(season);
    }),
  );
  vi.mocked(placeInSetlist).mockImplementation((client, { season, resource, position }) =>
    answer(() => {
      record('placeInSetlist', client);
      const others = (sung.get(season) ?? []).filter((id) => id !== resource);
      sung.set(season, others.toSpliced(position - 1, 0, resource));
      return entriesOf(season);
    }),
  );
  vi.mocked(moveInSetlist).mockImplementation((client, { season, resource, direction }) =>
    answer(() => {
      record('moveInSetlist', client);
      const list = [...(sung.get(season) ?? [])];
      const at = list.indexOf(resource);
      if (at === -1) throw new ResourceError('not_found');
      list.splice(at, 1);
      list.splice(direction === 'up' ? at - 1 : at + 1, 0, resource);
      sung.set(season, list);
      return entriesOf(season);
    }),
  );
  vi.mocked(removeFromSetlist).mockImplementation((client, { season, resource }) =>
    answer(() => {
      record('removeFromSetlist', client);
      sung.set(
        season,
        (sung.get(season) ?? []).filter((id) => id !== resource),
      );
      return entriesOf(season);
    }),
  );
  vi.mocked(taggableSeasons).mockImplementation(() =>
    Promise.resolve(SEASONS.map((season) => ({ ...season }))),
  );
  vi.mocked(getResource).mockImplementation((_client, id) =>
    Promise.resolve(rows.get(normalId(id) ?? '') ?? null),
  );
  vi.mocked(hasLyrics).mockResolvedValue(false);
  vi.mocked(listResources).mockImplementation((_client, filter = {}) =>
    Promise.resolve(
      ordered().filter(
        (each) =>
          (filter.kind === undefined || each.kind === filter.kind) &&
          (filter.published === undefined || (each.publishedAt !== null) === filter.published) &&
          (filter.season === undefined ||
            (filter.season === 'none'
              ? each.seasons.length === 0
              : each.seasons.some(
                  (tag) => tag.id === filter.season || tag.slug === filter.season,
                ))),
      ),
    ),
  );
  vi.mocked(createResource).mockImplementation((client, input) =>
    answer(() => {
      record('createResource', client);
      const values = valuesOf(input);
      const made = row(CREATED, {
        ...values,
        position: ordered().filter((each) => each.kind === values.kind).length + 1,
      });
      rows.set(made.id, made);
      return made;
    }),
  );
  vi.mocked(updateResource).mockImplementation((client, options) =>
    answer(() => {
      record('updateResource', client);
      const values = valuesOf(options.input);
      return written({ ...locked(options.id, options.expected), ...values });
    }),
  );
  vi.mocked(setSeasons).mockImplementation((client, options) =>
    answer(() => {
      record('setSeasons', client);
      const parsed = seasonsInput.safeParse(options.seasons);
      if (!parsed.success) throw new ResourceError('invalid', ['seasons']);
      const current = locked(options.id, options.expected);
      if (parsed.data.some((id) => !SEASONS.some((season) => season.id === id))) {
        throw new ResourceError('invalid', ['seasons']);
      }
      const seasons = parsed.data.map(tagOf);
      if (
        current.publishedAt !== null &&
        seasons.length > 0 &&
        seasons.every((season) => season.state === 'draft')
      ) {
        throw new ResourceError('not_visible', ['seasons']);
      }
      return written({ ...current, seasons });
    }),
  );
  vi.mocked(moveResource).mockImplementation((client, options) =>
    answer(() => {
      record('moveResource', client);
      const direction: unknown = options.direction;
      if (normalId(options.id) === undefined) throw new ResourceError('not_found');
      if (direction !== 'up' && direction !== 'down') {
        throw new ResourceError('invalid', ['direction']);
      }
      const current = locked(options.id, options.expected);
      const place = current.position + (direction === 'up' ? -1 : 1);
      const neighbour = ordered().find(
        (each) => each.kind === current.kind && each.position === place,
      );
      if (neighbour === undefined) return current;
      written({ ...neighbour, position: current.position });
      return written({ ...current, position: place });
    }),
  );
  vi.mocked(setItem).mockImplementation((options) =>
    answer(() => {
      record('setItem', options.client);
      const locale: unknown = options.locale;
      if (!isResourceLocale(locale)) throw new ResourceError('invalid', ['locale']);
      if (!('url' in options.value)) throw new Error('These pages set no file');
      const parsed = linkInput.safeParse(options.value.url);
      if (!parsed.success) throw new ResourceError('invalid', ['url']);
      const current = locked(options.id, options.expected);
      const items = [
        ...current.items.filter((item) => item.locale !== locale),
        link(locale, parsed.data),
      ].sort((a, b) => RESOURCE_LOCALES.indexOf(a.locale) - RESOURCE_LOCALES.indexOf(b.locale));
      return changed(written({ ...current, items }));
    }),
  );
  vi.mocked(setAccess).mockImplementation((options) =>
    answer(() => {
      record('setAccess', options.client);
      const { level, offline } = options.input;
      return changed(written({ ...locked(options.id, options.expected), access: level, offline }));
    }),
  );
  vi.mocked(removeItem).mockImplementation((options) =>
    answer(() => {
      record('removeItem', options.client);
      const locale: unknown = options.locale;
      if (!isResourceLocale(locale)) throw new ResourceError('invalid', ['locale']);
      const current = locked(options.id, options.expected);
      const items = current.items.filter((item) => item.locale !== locale);
      if (items.length === current.items.length) throw new ResourceError('not_found');
      if (current.publishedAt !== null && items.length === 0) {
        throw new ResourceError('invalid', ['items']);
      }
      return changed(written({ ...current, items }));
    }),
  );
  vi.mocked(publishResource).mockImplementation((options) =>
    answer(() => {
      record('publishResource', options.client);
      const current = locked(options.id, options.expected);
      if (current.publishedAt !== null) return changed(current);
      if (
        current.seasons.length > 0 &&
        current.seasons.every((season) => season.state === 'draft')
      ) {
        throw new ResourceError('not_visible', ['seasons']);
      }
      if (current.items.length === 0) throw new ResourceError('invalid', ['items']);
      if (current.items.some((item) => item.file !== null && item.file.state !== 'ready')) {
        throw new ResourceError('not_ready', ['file']);
      }
      return changed(written({ ...current, publishedAt: new Date() }));
    }),
  );
  vi.mocked(unpublishResource).mockImplementation((options) =>
    answer(() => {
      record('unpublishResource', options.client);
      const current = locked(options.id, options.expected);
      if (current.publishedAt === null) return changed(current);
      return changed(written({ ...current, publishedAt: null }));
    }),
  );
  vi.mocked(deleteResource).mockImplementation((options) =>
    answer(() => {
      record('deleteResource', options.client);
      const current = locked(options.id, options.expected);
      if (current.publishedAt !== null) throw new ResourceError('published');
      rows.delete(current.id);
      return { deleted: [] };
    }),
  );
});

// ---------------------------------------------------------------------------------------------------------
// Drawing a page
// ---------------------------------------------------------------------------------------------------------

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/**
 * The answer of the page at `path` (with its query) to a read, or to a post of `body` there. The page and
 * its parameter are read from the path, as the router reads them.
 */
async function draw(
  path: string,
  options: {
    body?: URLSearchParams;
    /** The content type of the post; the one of a form when none is given. */
    contentType?: string;
    /** Sends the body without `Content-Length`. */
    unmeasured?: boolean;
    /** Sends the fields as the form of a file does. */
    multipart?: boolean;
    /** Who asks; the Editor when nobody is named. */
    actor?: Actor;
  } = {},
): Promise<Drawn> {
  const url = new URL(path, APP_ORIGIN);
  const headers = new Headers();
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const parts = new FormData();
    for (const [name, value] of options.body) parts.append(name, value);
    const sent = new Response(options.multipart === true ? parts : options.body.toString());
    const type =
      options.multipart === true
        ? sent.headers.get('content-type')
        : 'application/x-www-form-urlencoded';
    const bytes = await sent.arrayBuffer();
    headers.set('content-type', options.contentType ?? type ?? '');
    if (options.unmeasured !== true) headers.set('content-length', String(bytes.byteLength));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: bytes };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { ...ACCESS, actor: options.actor ?? ACTOR },
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const pages = new Map([
    [PLACE, MaterialsPage],
    [LIST, ListPage],
    [NEW, NewPage],
    [SETLISTS, SetlistsPage],
  ]);
  const whole = pages.get(url.pathname);
  const base = url.pathname.startsWith(`${PLACE}/`) ? PLACE : LIST;
  const page = whole ?? (base === PLACE ? MaterialPage : ResourcePage);
  const params: Record<string, string> =
    whole === undefined
      ? { resource: decodeURIComponent(url.pathname.slice(base.length + 1)) }
      : {};
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, init),
    params,
    locals,
    partial: false,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.text(),
    seeOther: locals.seeOther,
  };
}

/** Where the forms of a material post, and the page they stand on. */
function pathOf(id: string): string {
  return `${LIST}/${id}`;
}

function placeOf(id: string): string {
  return `${PLACE}/${id}`;
}

/** The page on which the forms that post to `path` stand. */
function pageOf(path: string): string {
  return path.replace(LIST, PLACE);
}

/** Collects what the logger writes to the standard output while `work` runs. */
async function logged<T>(work: () => Promise<T>): Promise<{ result: T; lines: string }> {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  });
  try {
    const result = await work();
    return { result, lines: lines.join('') };
  } finally {
    write.mockRestore();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Reading the markup
// ---------------------------------------------------------------------------------------------------------

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** A tag's attributes, a quoted value holding any character but its quote. */
const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(new RegExp(`<${ATTRIBUTES}>`, 'g'), ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined) {
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
    }
  }
  return attributes;
}

/** An element of the markup: its tag, its attributes, its markup, what is inside it and what it is in. */
interface Element {
  tag: string;
  attributes: Map<string, string>;
  outer: string;
  inner: string;
  /** The elements around it, the nearest first. */
  around: Element[];
  at: number;
}

const VOID = new Set(['br', 'col', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea']);

/** Every element of the markup, in the order their tags open. */
function elementsOf(markup: string): Element[] {
  const found: Element[] = [];
  const open: { element: Element; inner: number }[] = [];
  const pattern = new RegExp(`<!--[\\s\\S]*?-->|<(/?)([a-z][a-z0-9-]*)${ATTRIBUTES}>`, 'gi');
  const close = (tag: string, start: number, end: number): void => {
    const at = open.findLastIndex((each) => each.element.tag === tag);
    if (at === -1) return;
    for (const { element, inner } of open.splice(at)) {
      element.inner = markup.slice(inner, start);
      element.outer = markup.slice(element.at, element.tag === tag ? end : start);
    }
  };
  for (let match = pattern.exec(markup); match !== null; match = pattern.exec(markup)) {
    const tag = match[2]?.toLowerCase();
    if (tag === undefined) continue;
    const end = match.index + match[0].length;
    if (match[1] === '/') {
      close(tag, match.index, end);
      continue;
    }
    const element: Element = {
      tag,
      attributes: attributesOf(match[3] ?? ''),
      outer: match[0],
      inner: '',
      around: open.map((each) => each.element).reverse(),
      at: match.index,
    };
    found.push(element);
    if (VOID.has(tag) || match[0].endsWith('/>')) continue;
    open.push({ element, inner: end });
    if (!RAW.has(tag)) continue;
    const ending = markup.toLowerCase().indexOf(`</${tag}`, end);
    if (ending !== -1) pattern.lastIndex = ending;
  }
  return found;
}

interface Control {
  name: string | undefined;
  /** `text`, `hidden`, `checkbox`, `submit`, `file`, …; `select` and `textarea` for those. */
  type: string;
  value: string;
  checked: boolean;
  /** The values a select offers. */
  options: string[];
  element: Element;
}

interface Form {
  element: Element;
  controls: Control[];
}

function controlOf(element: Element): Control {
  const { tag, attributes } = element;
  const base = {
    name: attributes.get('name'),
    checked: attributes.has('checked'),
    options: [] as string[],
    element,
  };
  if (tag === 'textarea') {
    return { ...base, type: tag, value: decoded(element.inner.replace(/^\r?\n/, '')) };
  }
  if (tag === 'select') {
    const options = elementsOf(element.inner).filter((each) => each.tag === 'option');
    const valueIn = (option: Element): string =>
      option.attributes.get('value') ?? textOf(option.inner);
    const chosen = options.find((option) => option.attributes.has('selected')) ?? options[0];
    return {
      ...base,
      type: tag,
      value: chosen === undefined ? '' : valueIn(chosen),
      options: options.map(valueIn),
    };
  }
  const type = attributes.get('type')?.toLowerCase() ?? (tag === 'button' ? 'submit' : 'text');
  const unnamed = type === 'checkbox' || type === 'radio' ? 'on' : '';
  return { ...base, type, value: attributes.get('value') ?? unnamed };
}

/** The forms of the markup, each with the controls a browser gives it: inside it, or naming it by its id. */
function formsOf(markup: string): Form[] {
  const elements = elementsOf(markup);
  const controls = elements
    .filter((each) => ['input', 'select', 'textarea', 'button'].includes(each.tag))
    .map(controlOf);
  return elements
    .filter((each) => each.tag === 'form')
    .map((element) => ({
      element,
      controls: controls.filter((control) => {
        const named = control.element.attributes.get('form');
        return named === undefined
          ? control.element.around.includes(element)
          : named === element.attributes.get('id');
      }),
    }));
}

/** What a form holds under `name`: the value chosen, the radio checked; `undefined` without such a control. */
function valueOf(form: Form, name: string): string | undefined {
  const controls = form.controls.filter((control) => control.name === name);
  if (controls.length === 0) return undefined;
  const choices = controls.filter((control) => control.type === 'radio');
  if (choices.length > 0) return choices.find((control) => control.checked)?.value ?? '';
  return controls[0]?.value;
}

/** The forms that post `action`, the ones whose field each key of `where` names holds that value. */
function formsFor(
  markup: string,
  action: string,
  where: Readonly<Record<string, string>> = {},
): Form[] {
  return formsOf(markup).filter(
    (form) =>
      form.element.attributes.get('method')?.toLowerCase() === 'post' &&
      form.controls.some((control) => control.name === 'action' && control.value === action) &&
      Object.entries(where).every(([name, value]) => valueOf(form, name) === value),
  );
}

/** The one form of `formsFor`; fails unless there is exactly one. */
function formFor(
  markup: string,
  action: string,
  where: Readonly<Record<string, string>> = {},
): Form {
  const found = formsFor(markup, action, where);
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(
      `${String(found.length)} forms post ${action} ${JSON.stringify(where)}, not one`,
    );
  }
  return form;
}

type Changes = Readonly<Record<string, string | readonly string[] | null>>;

/**
 * What a browser posts from `form` by the first of its buttons `press` picks (the first one when it is not
 * given), then `changes` over it: a value in place of the field's, several, or the field left out.
 */
function bodyOf(
  form: Form,
  changes: Changes = {},
  press: (button: Control) => boolean = () => true,
): URLSearchParams {
  const body = new URLSearchParams();
  const pressed = form.controls.find((control) => control.type === 'submit' && press(control));
  for (const control of form.controls) {
    if (control.name === undefined || control.element.attributes.has('disabled')) continue;
    if (control.type === 'submit' && control !== pressed) continue;
    if (['button', 'reset', 'file', 'image'].includes(control.type)) continue;
    if ((control.type === 'checkbox' || control.type === 'radio') && !control.checked) continue;
    body.append(control.name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    if (value === null) continue;
    for (const each of typeof value === 'string' ? [value] : value) body.append(name, each);
  }
  return body;
}

/** The address a form leads to from the page at `path`: its `action` attribute against the page's own. */
function targetOf(form: Form, path: string): string {
  const url = new URL(form.element.attributes.get('action') ?? path, new URL(path, APP_ORIGIN));
  expect(url.origin, 'a form that leaves the service').toBe(APP_ORIGIN);
  return `${url.pathname}${url.search}`;
}

/** Reads the page whose forms post to `path`, and posts its form of `action` (the one `where` picks) with `changes`. */
async function submit(
  path: string,
  action: string,
  changes: Changes = {},
  where: Readonly<Record<string, string>> = {},
): Promise<Drawn> {
  const page = await draw(pageOf(path));
  expect(page.status, `the read of ${path} before ${action}`).toBe(200);
  const form = formFor(page.body, action, where);
  const target = targetOf(form, path);
  expect(new URL(target, APP_ORIGIN).pathname, `where ${action} posts`).toBe(
    new URL(path, APP_ORIGIN).pathname,
  );
  return draw(target, { body: bodyOf(form, changes) });
}

/** Posts fields written by hand to the page at `path`: a post that no form of the page offers. */
function forge(path: string, fields: Readonly<Record<string, string>>): Promise<Drawn> {
  return draw(path, { body: new URLSearchParams(fields) });
}

/** What the page says of a post: its live regions, and the line of what was just done. */
function said(markup: string): string {
  return elementsOf(markup)
    .filter(
      (each) =>
        ['alert', 'status'].includes(each.attributes.get('role') ?? '') ||
        each.attributes.get('id') === DONE_LINE,
    )
    .map((each) => textOf(each.inner))
    .filter((text) => text !== '')
    .join(' ');
}

/** The texts that describe `control`: those its own `aria-describedby` names, and those of a group around it. */
function descriptions(markup: string, control: Control): string[] {
  const elements = elementsOf(markup);
  return [control.element, ...control.element.around]
    .flatMap((each) => (each.attributes.get('aria-describedby') ?? '').split(/\s+/))
    .filter((id) => id !== '')
    .map((id) => textOf(elements.find((each) => each.attributes.get('id') === id)?.inner ?? ''))
    .filter((text) => text !== '');
}

/** The control `name` of `form`, the one that holds `value` when one is named. */
function controlIn(form: Form, name: string, value?: string): Control {
  const control = form.controls.find(
    (each) => each.name === name && (value === undefined || each.value === value),
  );
  if (control === undefined) throw new Error(`The form has no control ${name} ${value ?? ''}`);
  return control;
}

/**
 * The faults a refused page draws beside a control: what describes it now and did not before the post, so
 * that a hint is no fault.
 */
function faultsBeside(
  before: { markup: string; control: Control },
  after: { markup: string; control: Control },
): string[] {
  const hints = descriptions(before.markup, before.control);
  return descriptions(after.markup, after.control).filter((text) => !hints.includes(text));
}

/** The links of the markup, each by its address against the service. */
function linksOf(markup: string): URL[] {
  return elementsOf(markup)
    .filter((each) => each.tag === 'a')
    .map((each) => each.attributes.get('href') ?? '')
    .filter((href) => href !== '')
    .map((href) => new URL(href, APP_ORIGIN));
}

/** The ids of the resources the list links to, each once, in the order of the page. */
function listed(markup: string): string[] {
  const ids = linksOf(markup)
    .map((url) => url.pathname)
    .filter((path) => path.startsWith(`${PLACE}/`))
    .map((path) => path.slice(PLACE.length + 1))
    .filter((id) => normalId(id) !== undefined);
  return [...new Set(ids)];
}

/** The path and the parameters of what the page left for the 303. */
function redirectOf(drawn: Drawn): URL {
  if (drawn.seeOther === undefined) {
    throw new Error(`No redirect was left (${String(drawn.status)}): ${said(drawn.body)}`);
  }
  return new URL(drawn.seeOther, APP_ORIGIN);
}

/** Expects an action done: the redirect to `path` with `?done=<action>` and no error. */
function expectDone(drawn: Drawn, path: string, action: string): URL {
  const url = redirectOf(drawn);
  expect(url.pathname).toBe(path);
  expect(url.searchParams.get('done')).toBe(action);
  expect(url.searchParams.get('error')).toBeNull();
  return url;
}

/** Expects a refusal: its status, no redirect, the rows as `before`. */
function expectRefused(drawn: Drawn, status: number, before: Resource[], what = ''): void {
  expect(drawn.status, `${what}: ${said(drawn.body)}`).toBe(status);
  expect(drawn.seeOther, what).toBeUndefined();
  expect(snapshot(), `${what}: the rows`).toEqual(before);
}

/** Expects every transaction so far to have been opened for `content.manage` and nothing else. */
function expectContentManage(): void {
  expect(contexts.length).toBeGreaterThan(0);
  for (const context of contexts) {
    expect(context).toMatchObject({
      actor: {
        person: ACTOR.person,
        purpose: 'content.manage',
        permissions: ['content.manage'],
      },
    });
  }
}

/** Someone else's save of the resource after the page was read: another title, the version raised. */
function overtake(id: string): Resource {
  const current = held(id);
  const newer = {
    ...current,
    version: current.version + 3,
    title: { en: 'Example title by someone else' },
  };
  rows.set(id, newer);
  return newer;
}

/** A text of `length` characters. */
function letters(length: number, character = 'x'): string {
  return character.repeat(length);
}

/** A whole input of the form within its lengths. */
const GOOD = {
  kind: 'song',
  'title.en': 'Example song of the evening',
  'title.ro': 'Cântec exemplu de seară',
  'title.es': 'Canción de ejemplo',
  'description.en': 'Example words about the song.',
  'description.ro': 'Cuvinte exemplu despre cântec.',
  'description.es': 'Palabras de ejemplo.',
} as const;

// ---------------------------------------------------------------------------------------------------------
// 31. The place: the materials of a season, and those of every year (docs/slices/P1-23.md, picture 34)
// ---------------------------------------------------------------------------------------------------------

/** The season's materials, by its id: these rows hold no season for the frame. */
const SEASON = `${PLACE}?season=${OPEN}`;
const EVERY = `${PLACE}?all=1`;

/** The part of the list that says one material: its row. */
function rowMarkup(markup: string, id: string): string {
  const row = elementsOf(markup).find(
    (each) => each.tag === 'li' && each.outer.includes(`id="material-${id}"`),
  );
  if (row === undefined) throw new Error(`The list has no row of ${id}`);
  return row.outer;
}

/** The languages a row offers to add, each with the address that adds it. */
function missingIn(row: string): Map<string | null, URL> {
  return new Map(
    linksOf(row)
      .filter((url) => url.searchParams.has('add'))
      .map((url) => [url.searchParams.get('locale'), url]),
  );
}

/** Posts the one form of `action` in the row of `id`, drawn at `address`. */
async function pressRow(address: string, id: string, action: string): Promise<Drawn> {
  const form = formFor(rowMarkup((await draw(address)).body, id), action);
  return draw(targetOf(form, address), { body: bodyOf(form) });
}

describe('31. the materials of a season', () => {
  test('are its songs in their order, then its lessons, documents and games with those of no season', async () => {
    const drawn = await draw(SEASON);
    expect(drawn.status).toBe(200);
    // The second lesson is tagged with another season alone.
    expect(listed(drawn.body)).toEqual([SONG, FIRST, THIRD, PLAN]);
    for (const id of [SONG, FIRST, THIRD, PLAN]) {
      expect(textOf(rowMarkup(drawn.body, id))).toContain(TITLES[id]);
    }
    expectContentManage();
    expect(writes).toEqual([]);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
  });

  test('a row says which languages it has, and leads each missing one to the strip with both chosen', async () => {
    const { body } = await draw(SEASON);
    const row = rowMarkup(body, FIRST);
    expect(textOf(row)).toContain(t('materials.in', { languages: 'English and Romanian' }));
    const missing = missingIn(row);
    expect([...missing.keys()]).toEqual(['es']);
    expect(missing.get('es')?.searchParams.get('to')).toBe(FIRST);

    const opened = await draw(`${missing.get('es')?.pathname}${missing.get('es')?.search}`);
    const strip = formsOf(opened.body).find((form) =>
      form.controls.some((control) => control.name === 'to'),
    );
    if (strip === undefined) throw new Error('The list has no strip');
    expect(strip.element.attributes.has('hidden')).toBe(false);
    expect(valueOf(strip, 'to')).toBe(`${FIRST}.4`);
    expect(valueOf(strip, 'locale')).toBe('es');
    expect(textOf(strip.element.inner)).toContain(
      t('materials.missing', { language: 'Spanish', title: TITLES[FIRST] ?? '' }),
    );

    // A link in place of a file is for the same material and the same language.
    const other = linksOf(strip.element.inner).find(
      (url) => url.searchParams.get('add') === 'link',
    );
    expect(other?.searchParams.get('to')).toBe(FIRST);
    expect(other?.searchParams.get('locale')).toBe('es');
  });

  test('a song with its words in a language misses nothing in it', async () => {
    songs.set(SONG, { words: ['en', 'ro'], audioBytes: null });
    expect(missingIn(rowMarkup((await draw(SEASON)).body, SONG)).size).toBe(0);
  });

  test('a material of draft seasons only says so in place of Publish, until another season is told of', async () => {
    const draft = { ...held(SECOND), publishedAt: null, items: held(FIRST).items };
    rows.set(SECOND, { ...draft, seasons: [tagOf(DRAFT)] });
    const waiting = rowMarkup((await draw(EVERY)).body, SECOND);
    expect(formsFor(waiting, 'publish')).toEqual([]);
    expect(textOf(waiting)).toContain(t('materials.row.draft'));

    rows.set(SECOND, { ...draft, seasons: [tagOf(DRAFT), tagOf(OPEN)] });
    const told = rowMarkup((await draw(EVERY)).body, SECOND);
    expect(formsFor(told, 'publish')).toHaveLength(1);
    expect(textOf(told)).toContain(t('resources.admin.state.unpublished'));
  });

  test('a material nobody sees yet says so, and is published by one button where it can be', async () => {
    rows.set(PLAN, { ...held(PLAN), publishedAt: null });
    const { body } = await draw(SEASON);
    expect(textOf(rowMarkup(body, PLAN))).toContain(t('resources.admin.state.unpublished'));
    expect(textOf(rowMarkup(body, FIRST))).not.toContain(t('resources.admin.state.unpublished'));
    expect(textOf(rowMarkup(body, THIRD))).toContain(t('materials.row.noFile'));
    expect([...missingIn(rowMarkup(body, THIRD)).keys()]).toEqual(['en', 'ro', 'es']);
    // The song and the first lesson are published; the third lesson has nothing to open.
    expect(formsFor(body, 'publish').map((form) => targetOf(form, SEASON).split('?')[0])).toEqual([
      pathOf(PLAN),
    ]);

    const drawn = await pressRow(SEASON, PLAN, 'publish');
    const back = expectDone(drawn, PLACE, 'publish');
    expect(back.searchParams.get('season')).toBe(OPEN);
    expect(back.searchParams.get('row')).toBe(PLAN);
    expect(held(PLAN).publishedAt).not.toBeNull();

    // The line of what was done holds Undo, the same post the page of the material has.
    const page = await draw(`${back.pathname}${back.search}`);
    expect(said(page.body)).toContain(TITLES[PLAN]);
    const undo = formFor(page.body, 'unpublish');
    expectDone(await draw(targetOf(undo, SEASON), { body: bodyOf(undo) }), PLACE, 'unpublish');
    expect(held(PLAN).publishedAt).toBeNull();
  });

  test('21. a row pressed after somebody else changed it is 409: the list as it is now, nothing written', async () => {
    const form = formFor(rowMarkup((await draw(SEASON)).body, PLAN), 'publish');
    overtake(PLAN);
    const before = snapshot();
    const drawn = await draw(targetOf(form, SEASON), { body: bodyOf(form) });
    expectRefused(drawn, 409, before);
    expect(said(drawn.body)).toContain(t('resources.admin.refused.stale'));
    expect(textOf(rowMarkup(drawn.body, PLAN))).toContain('Example title by someone else');
  });

  test('a box says whether phones keep a material, and turns it with its readers left as they are', async () => {
    rows.set(FIRST, { ...held(FIRST), access: 'leaders' });
    const boxOf = (body: string): string | undefined =>
      formFor(rowMarkup(body, FIRST), 'access')
        .controls.find((control) => control.type === 'submit')
        ?.element.attributes.get('aria-pressed');
    expect(boxOf((await draw(SEASON)).body)).toBe('false');
    const back = expectDone(await pressRow(SEASON, FIRST, 'access'), PLACE, 'access');
    expect(held(FIRST)).toMatchObject({ offline: true, access: 'leaders' });

    const page = await draw(`${back.pathname}${back.search}`);
    expect(boxOf(page.body)).toBe('true');
    // The first form that asks for it is the one of the line above the list.
    const [undo] = formsFor(page.body, 'access');
    if (undo === undefined) throw new Error('The line of what was done holds no Undo');
    expectDone(await draw(targetOf(undo, SEASON), { body: bodyOf(undo) }), PLACE, 'access');
    expect(held(FIRST)).toMatchObject({ offline: false, access: 'leaders' });
  });

  test('says what phones keep, counted over what is published', async () => {
    expect((await draw(SEASON)).body).not.toContain('ma-kept');
    for (const id of [FIRST, PLAN]) rows.set(id, { ...held(id), offline: true });
    songs.set(SONG, { words: ['en'], audioBytes: 2_000_000 });
    rows.set(SONG, { ...held(SONG), offline: true });
    const { body } = await draw(SEASON);
    const kept = elementsOf(body).find((each) => each.attributes.get('class') === 'ma-kept');
    // The planning document is kept too, once it is published.
    expect(textOf(kept?.inner ?? '')).toBe(
      `${t('materials.size', { size: sizeLabel(1_234_567 + 2_000_000, 'en') })} 1 song, 1 lesson`,
    );
  });

  test('without any material the strip stands open over an invitation, with no way to put it away', async () => {
    const closes = (body: string): boolean =>
      elementsOf(body).some((each) => each.attributes.has('data-strip-close'));
    expect(closes((await draw(`${SEASON}&add=1`)).body)).toBe(true);
    rows.clear();
    sung.clear();
    const { body } = await draw(SEASON);
    expect(textOf(body)).toContain(t('materials.empty'));
    expect(textOf(body)).toContain(t('materials.emptyText'));
    expect(body).toMatch(/<form[^>]*data-strip/);
    expect(body).not.toMatch(/<form[^>]*data-strip[^>]*\shidden/);
    expect(closes(body)).toBe(false);
  });

  test('a song that has nothing yet misses its words, and any other material its file', async () => {
    rows.set(SONG, { ...held(SONG), publishedAt: null, items: [] });
    const { body } = await draw(SEASON);
    expect(textOf(rowMarkup(body, SONG))).toContain(t('materials.row.noWords'));
    expect(textOf(rowMarkup(body, THIRD))).toContain(t('materials.row.noFile'));
  });

  test('what was done is said while it holds: not for one taken back since, whose Undo would do the opposite', async () => {
    const line = async (address: string): Promise<string> => said((await draw(address)).body);
    expect(await line(`${SEASON}&done=publish&row=${FIRST}`)).toContain(TITLES[FIRST]);
    expect(await line(`${SEASON}&done=publish&row=${PLAN}`)).toBe('');
    expect(await line(`${SEASON}&done=unpublish&row=${PLAN}`)).toContain(TITLES[PLAN]);
    expect(await line(`${SEASON}&done=unpublish&row=${FIRST}`)).toBe('');
    expect(await line(`${SEASON}&done=setlist.add&row=${SONG}`)).toContain(TITLES[SONG]);
    expect(await line(`${SEASON}&done=setlist.remove&row=${SONG}`)).toBe('');
    sung.set(OPEN, []);
    expect(await line(`${SEASON}&done=setlist.add&row=${SONG}`)).toBe('');
    expect(await line(`${SEASON}&done=setlist.remove&row=${SONG}`)).toContain(TITLES[SONG]);
    expect(await line(`${placeOf(FIRST)}?done=publish`)).toContain(TITLES[FIRST]);
    expect(await line(`${placeOf(PLAN)}?done=publish`)).toBe('');
    expect(await line(`${placeOf(FIRST)}?done=unpublish`)).toBe('');
  });
});

describe('POR-03. the songs of a season in their order', () => {
  /** A second song, which no season sings yet. */
  const EVENING = '5eed0097-0000-4000-8000-000000000006';
  beforeEach(() => {
    rows.set(
      EVENING,
      row(EVENING, { kind: 'song', title: { en: 'Example song of the evening' }, position: 2 }),
    );
  });

  /** The songs of the open season as they are held. */
  const inOrder = (): string[] => sung.get(OPEN) ?? [];
  /** Follows the redirect of a post, and gives the Undo its line holds. */
  async function undoOf(url: URL): Promise<Form> {
    const { body } = await draw(`${url.pathname}${url.search}`);
    const line = elementsOf(body).find((each) =>
      (each.attributes.get('class') ?? '').includes('pk-done'),
    );
    const [form] = formsOf(line?.outer ?? '');
    if (form === undefined) throw new Error('The line of what was done holds no Undo');
    return form;
  }

  test('a song beside the list is put in, and Undo takes it out again', async () => {
    const { body } = await draw(SEASON);
    expect(textOf(body)).toContain('1 song not in the list');
    const back = expectDone(await pressRow(SEASON, EVENING, 'add'), PLACE, 'setlist.add');
    expect(inOrder()).toEqual([SONG, EVENING]);
    const undo = await undoOf(back);
    expectDone(await draw(targetOf(undo, SEASON), { body: bodyOf(undo) }), PLACE, 'setlist.remove');
    expect(inOrder()).toEqual([SONG]);
  });

  test('the address after a post names the season where another would stand without it, and only there', async () => {
    const seasonOf = (id: string, featured: boolean) => ({
      id,
      slug: `example-${id.slice(-1)}`,
      name: { en: 'Example season' },
      state: 'registration_open',
      featured,
      today: '2026-06-01',
      days: { starts_on: featured ? '2026-07-10' : '2026-08-10' },
    });
    const posted = async (address: string): Promise<string | null> => {
      const fields = { action: 'add', season: OPEN, resource: EVENING };
      const back = expectDone(await forge(address, fields), PLACE, 'setlist.add');
      await forge(SETLISTS, { ...fields, action: 'remove' });
      return back.searchParams.get('season');
    };
    standIn.frame = { name: undefined, seasons: [seasonOf(OPEN, true), seasonOf(PAST, false)] };
    expect(await posted(SETLISTS)).toBeNull();
    // An address that named it keeps it, as it does after every other post of the list.
    expect(await posted(`${SETLISTS}?season=${OPEN}`)).toBe(OPEN);
    standIn.frame = { name: undefined, seasons: [seasonOf(PAST, true), seasonOf(OPEN, false)] };
    expect(await posted(SETLISTS)).toBe(OPEN);
  });

  test('a song of other seasons is given the season with its place in the list, and Undo takes both back', async () => {
    rows.set(EVENING, { ...held(EVENING), publishedAt: PUBLISHED, seasons: [tagOf(PAST)] });
    const back = expectDone(await pressRow(SEASON, EVENING, 'add'), PLACE, 'setlist.add');
    const seasons = (): string[] => held(EVENING).seasons.map((season) => season.id);
    expect(inOrder()).toEqual([SONG, EVENING]);
    expect(seasons()).toEqual([PAST, OPEN]);
    const undo = await undoOf(back);
    expectDone(await draw(targetOf(undo, SEASON), { body: bodyOf(undo) }), PLACE, 'setlist.remove');
    expect(inOrder()).toEqual([SONG]);
    expect(seasons()).toEqual([PAST]);
  });

  test('a song of the season or of none is put in as it is, and one that only leaves the list keeps its seasons', async () => {
    const added = await forge(SETLISTS, { action: 'add', season: OPEN, resource: EVENING });
    expect(expectDone(added, PLACE, 'setlist.add').searchParams.has('also')).toBe(false);
    expect(held(EVENING).seasons).toEqual([]);
    rows.set(EVENING, { ...held(EVENING), seasons: [tagOf(PAST), tagOf(OPEN)] });
    await forge(SETLISTS, { action: 'remove', season: OPEN, resource: EVENING });
    expect(held(EVENING).seasons.map((season) => season.id)).toEqual([PAST, OPEN]);
    expect(writes.map((write) => write.name)).toEqual(['addToSetlist', 'removeFromSetlist']);
  });

  test('a song in the list that the season does not read says so', async () => {
    rows.set(EVENING, { ...held(EVENING), publishedAt: PUBLISHED, seasons: [tagOf(PAST)] });
    sung.set(OPEN, [SONG, EVENING]);
    const { body } = await draw(SEASON);
    expect(textOf(rowMarkup(body, EVENING))).toContain(t('materials.row.elsewhere'));
    expect(textOf(rowMarkup(body, SONG))).not.toContain(t('materials.row.elsewhere'));
  });

  test('a song let go over a place takes it, and Undo gives it the place it had', async () => {
    sung.set(OPEN, [SONG, EVENING]);
    // The script puts the song that was let go into the form of the place (components/panel/drag.ts).
    const [place] = formsFor((await draw(SEASON)).body, 'place', { position: '1' });
    if (place === undefined) throw new Error('The first place takes no song');
    const posted = bodyOf(place);
    posted.set('resource', EVENING);
    const back = expectDone(
      await draw(targetOf(place, SEASON), { body: posted }),
      PLACE,
      'setlist.place',
    );
    expect(inOrder()).toEqual([EVENING, SONG]);
    expect(back.searchParams.get('was')).toBe('2');
    const undo = await undoOf(back);
    await draw(targetOf(undo, SEASON), { body: bodyOf(undo) });
    expect(inOrder()).toEqual([SONG, EVENING]);
  });

  test('the same is said in words: up, down and out, without up on the first or down on the last', async () => {
    sung.set(OPEN, [SONG, EVENING]);
    const ways = (body: string, id: string): string[] =>
      formsOf(rowMarkup(body, id))
        .filter((form) => ['move', 'remove'].includes(valueOf(form, 'action') ?? ''))
        .map((form) => valueOf(form, 'direction') ?? valueOf(form, 'action') ?? '');
    const { body } = await draw(SEASON);
    expect(ways(body, SONG)).toEqual(['down', 'remove']);
    expect(ways(body, EVENING)).toEqual(['up', 'remove']);
    expectDone(await pressRow(SEASON, EVENING, 'move'), PLACE, 'setlist.move');
    expect(inOrder()).toEqual([EVENING, SONG]);
  });

  test('a song taken out goes back to its own place by Undo', async () => {
    sung.set(OPEN, [EVENING, SONG]);
    const back = expectDone(await pressRow(SEASON, EVENING, 'remove'), PLACE, 'setlist.remove');
    expect(inOrder()).toEqual([SONG]);
    const undo = await undoOf(back);
    expect(valueOf(undo, 'position')).toBe('1');
    await draw(targetOf(undo, SEASON), { body: bodyOf(undo) });
    expect(inOrder()).toEqual([EVENING, SONG]);
  });

  test('a place out of its form is 422 and an action of no set list 400; the order stays', async () => {
    for (const [fields, status] of [
      [{ action: 'place', season: OPEN, resource: SONG, position: '0' }, 422],
      [{ action: 'place', season: OPEN, resource: SONG }, 422],
      [{ action: 'move', season: OPEN, resource: SONG, direction: 'sideways' }, 422],
      [{ action: 'remove', season: OPEN, resource: SONG, position: '1' }, 422],
      [{ action: 'publish', season: OPEN, resource: SONG }, 400],
    ] as const) {
      const drawn = await forge(SETLISTS, fields);
      expectRefused(drawn, status, snapshot(), JSON.stringify(fields));
      expect(inOrder()).toEqual([SONG]);
    }
    expect(writes).toEqual([]);
  });
});

describe('31. the materials of every year live in the address', () => {
  test('are all of them, by their kind and their places, each with its seasons', async () => {
    const { body } = await draw(EVERY);
    expect(listed(body)).toEqual([FIRST, SECOND, THIRD, SONG, PLAN]);
    expect(textOf(rowMarkup(body, FIRST))).toContain('Example Summer');
    expect(textOf(rowMarkup(body, SECOND))).toContain(t('materials.row.draft'));
    expect(textOf(rowMarkup(body, SONG))).toContain(t('panel.tab.everySeason'));
  });

  test('are rows at every width, as those of the season are, and no table', async () => {
    for (const path of [SEASON, EVERY]) expect((await draw(path)).body).not.toContain('<table');
  });

  test('the chips lead to the kinds there are, and to what is not published', async () => {
    const { body } = await draw(EVERY);
    // What stands in no form: the strip has links of its own.
    const chips = elementsOf(body)
      .filter((each) => each.tag === 'a' && !each.around.some(({ tag }) => tag === 'form'))
      .map((each) => new URL(each.attributes.get('href') ?? '', APP_ORIGIN))
      .filter(
        (url) =>
          url.pathname === PLACE &&
          url.searchParams.get('all') === '1' &&
          !url.searchParams.has('add'),
      );
    expect(
      chips.map((url) => url.searchParams.get('kind') ?? url.searchParams.get('published')),
    ).toEqual([null, 'lesson', 'song', 'planning', 'no']);
  });

  test.each<[string, string, string[]]>([
    ['a kind', 'kind=lesson', [FIRST, SECOND, THIRD]],
    ['a kind without a material', 'kind=game', []],
    ['published', 'published=yes', [FIRST, SONG]],
    ['not published', 'published=no', [SECOND, THIRD, PLAN]],
    ['a kind outside the five', 'kind=poem', [FIRST, SECOND, THIRD, SONG, PLAN]],
    [
      'the name of a property every object has',
      'kind=constructor',
      [FIRST, SECOND, THIRD, SONG, PLAN],
    ],
    [
      'a published that is neither yes nor no',
      'published=true',
      [FIRST, SECOND, THIRD, SONG, PLAN],
    ],
  ])('31. %s: the same rows each time the address is opened', async (_name, query, expected) => {
    for (const time of ['once', 'again']) {
      const { status, body } = await draw(`${EVERY}&${query}`);
      expect(status, time).toBe(200);
      expect(listed(body), time).toEqual(expected);
    }
  });
});

describe('P1-23, section 4. the addresses of before lead on in one step', () => {
  test.each<[string, string]>([
    [LIST, PLACE],
    [`${LIST}?lang=ro`, `${PLACE}?lang=ro`],
    [`${LIST}?season=${OPEN}`, `${PLACE}?season=${OPEN}`],
    [`${LIST}?season=none`, `${PLACE}?all=1`],
    [`${LIST}?kind=song`, `${PLACE}?all=1&kind=song`],
    [`${LIST}?published=no`, `${PLACE}?all=1&published=no`],
    [NEW, `${PLACE}?add=1#material-new`],
    [`${SETLISTS}?season=${OPEN}`, `${PLACE}?season=${OPEN}`],
    [pathOf(PLAN), placeOf(PLAN)],
    [`${pathOf(PLAN)}?lang=es`, `${placeOf(PLAN)}?lang=es`],
  ])('%s leads to %s', async (from, to) => {
    expect((await draw(from)).seeOther).toBe(to);
    expect(writes).toEqual([]);
  });

  test('whoever changes the materials and reads no page of theirs has them at the address of before', async () => {
    const alone: Actor = {
      ...ACTOR,
      assignments: ACTOR.assignments.map((each) => ({
        ...each,
        grants: each.grants.filter((grant) => grant.permission === 'content.manage'),
      })),
    };
    const list = await draw(`${LIST}?season=${OPEN}`, { actor: alone });
    expect(list.seeOther).toBeUndefined();
    expect(linksOf(list.body).map((url) => url.pathname)).toContain(pathOf(FIRST));
    expect(linksOf(list.body).map((url) => url.pathname)).not.toContain(placeOf(FIRST));
    const one = await draw(pathOf(PLAN), { actor: alone });
    expect(one.seeOther).toBeUndefined();
    expect(formsFor(one.body, 'publish')).toHaveLength(1);
  });
});

describe('P1-23, section 4. the office reads a material as its readers do', () => {
  const LYRICS = 'Example words of a song';
  const reads = (body: string): URL[] =>
    linksOf(body).filter((url) => url.searchParams.get('read') === '1');
  const persona = (name: string): Actor => {
    const who = PERSONAS.find((each) => each.name === name);
    const actor = who === undefined ? undefined : actorOf(who);
    if (actor === undefined) throw new Error(`The harness has no ${name}`);
    return { ...actor, secondFactor: true };
  };

  beforeEach(() => {
    vi.mocked(loadResource).mockImplementation((_pool, _actor, id) => {
      const found = rows.get(id);
      if (found === undefined || found.publishedAt === null) return Promise.resolve(null);
      const { kind, title, description, position, access, offline, version } = found;
      return Promise.resolve({
        resource: {
          ...{ id, kind, title, description, position, access, offline, version },
          items: [],
          song: { lyrics: ['en'], audio: null },
        },
        song: {
          audio: null,
          video: null,
          lyrics: [{ locale: 'en', lyrics: LYRICS, chords: null }],
        },
      });
    });
  });

  test('a published one leads to its words, which lead back to the page it is changed on', async () => {
    const [way] = reads((await draw(`${placeOf(SONG)}?lang=en`)).body);
    if (way === undefined) throw new Error('The page of a published song leads to no reading');
    expect(way.pathname).toBe(placeOf(SONG));
    expect(way.searchParams.get('lang')).toBe('en');

    const { status, body } = await draw(`${way.pathname}${way.search}`);
    expect(status).toBe(200);
    expect(textOf(body)).toContain(LYRICS);
    expect(formsOf(body).filter((form) => valueOf(form, 'expected') !== undefined)).toEqual([]);
    const back = linksOf(body).filter((url) => url.pathname === placeOf(SONG));
    expect(back.length).toBeGreaterThan(0);
    expect(back.some((url) => url.searchParams.has('read'))).toBe(false);
  });

  test('one that is not published has no such way, and its address stays the page it is changed on', async () => {
    expect(reads((await draw(placeOf(PLAN))).body)).toEqual([]);
    const { status, body } = await draw(`${placeOf(PLAN)}?read=1`);
    expect(status).toBe(200);
    expect(formsFor(body, 'publish')).toHaveLength(1);
  });

  test('one for leaders has it for whoever holds the permission of a leader, which an Editor does not', async () => {
    rows.set(SONG, { ...held(SONG), access: 'leaders' });
    expect(reads((await draw(placeOf(SONG))).body)).toEqual([]);
    const director = persona('director');
    expect(reads((await draw(placeOf(SONG), { actor: director })).body)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 18. The moves among a kind
// ---------------------------------------------------------------------------------------------------------

/** Each move the list offers, as `id direction expected`, in the order of the page. */
function movesOf(markup: string): string[] {
  return formsFor(markup, 'move').flatMap((form) =>
    form.controls
      .filter((control) => control.name === 'direction')
      .map(
        (control) =>
          `${valueOf(form, 'id') ?? '?'} ${control.value} ${valueOf(form, 'expected') ?? '?'}`,
      ),
  );
}

/** Posts the list's button that moves `id` one place in `direction`, from the list opened at `path`. */
async function move(
  path: string,
  id: string,
  direction: 'up' | 'down',
  changes: Changes = {},
  between: () => unknown = () => undefined,
): Promise<Drawn> {
  const page = await draw(path);
  const form = formsFor(page.body, 'move', { id }).find((each) =>
    each.controls.some((control) => control.name === 'direction' && control.value === direction),
  );
  if (form === undefined) throw new Error(`The list offers no move ${direction} of ${id}`);
  between();
  const body = bodyOf(
    form,
    changes,
    (button) => button.name !== 'direction' || button.value === direction,
  );
  return draw(targetOf(form, path), { body });
}

describe('18. the buttons of a move', () => {
  test('18. the first of a kind has no up, the last no down, an only one neither; each carries its version', async () => {
    const all = [`${FIRST} down 4`, `${SECOND} up 7`, `${SECOND} down 7`, `${THIRD} up 2`];
    expect(movesOf((await draw(EVERY)).body).sort()).toEqual([...all].sort());
    // The kind alone hides no neighbour.
    expect(movesOf((await draw(`${EVERY}&kind=lesson`)).body).sort()).toEqual([...all].sort());
    expect(movesOf((await draw(`${EVERY}&kind=song`)).body)).toEqual([]);
  });

  test('18. no button is drawn where a neighbour may be hidden: in a season, and among what is not published', async () => {
    for (const address of [
      SEASON,
      `${EVERY}&published=yes`,
      `${EVERY}&published=no`,
      `${EVERY}&kind=lesson&published=no`,
    ]) {
      const { body } = await draw(address);
      expect(listed(body).length, address).toBeGreaterThan(0);
      expect(movesOf(body), address).toEqual([]);
    }
  });

  test('18. a move swaps the two through the store in a transaction and comes back to the list with done=move', async () => {
    const drawn = await move(EVERY, SECOND, 'up');
    expectDone(drawn, PLACE, 'move');
    expect(ordered().map((each) => each.id)).toEqual([SECOND, FIRST, THIRD, SONG, PLAN]);
    expect(writes).toEqual([{ name: 'moveResource', inTransaction: true, outside: false }]);
    expectContentManage();
  });

  test('18. the redirect of a move keeps the view the list was opened with, and its language', async () => {
    const url = expectDone(
      await move(`${EVERY}&kind=lesson&lang=ro`, FIRST, 'down'),
      PLACE,
      'move',
    );
    expect(url.searchParams.get('all')).toBe('1');
    expect(url.searchParams.get('kind')).toBe('lesson');
    expect(url.searchParams.get('lang')).toBe('ro');
    expect(held(FIRST).position).toBe(2);
  });

  test('21. a move of a material changed since is 409: nothing moves, the list drawn with the newer row', async () => {
    let before: Resource[] = [];
    const drawn = await move(EVERY, SECOND, 'up', {}, () => {
      overtake(SECOND);
      before = snapshot();
    });
    expectRefused(drawn, 409, before);
    expect(said(drawn.body)).not.toBe('');
    expect(textOf(rowMarkup(drawn.body, SECOND))).toContain('Example title by someone else');
    expect(movesOf(drawn.body)).toContain(`${SECOND} up 10`);
  });

  test('21. a direction that is neither up nor down is 422, an id of no resource or out of form 404; nothing moves', async () => {
    const before = snapshot();
    expectRefused(await move(EVERY, SECOND, 'up', { direction: 'sideways' }), 422, before);
    expectRefused(await move(EVERY, SECOND, 'up', { id: NOTHING }), 404, before, 'no resource');
    expectRefused(await move(EVERY, SECOND, 'up', { id: 'not-an-id' }), 404, before, 'no id');
  });

  test('17. a post to the list that names no action of it is 400, and the store is not asked', async () => {
    const before = snapshot();
    for (const action of ['', 'delete', 'constructor']) {
      expectRefused(
        await forge(LIST, { action, id: SECOND, direction: 'up', expected: '7' }),
        400,
        before,
        action,
      );
    }
    expect(writes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 19 and 28. A new material, and a language that is missing
// ---------------------------------------------------------------------------------------------------------

/** The strip of the list, which takes a file or, opened for one, a link. */
async function stripOf(address: string): Promise<Form> {
  const found = formsOf((await draw(address)).body).find((form) =>
    form.controls.some((control) => control.name === 'to'),
  );
  if (found === undefined) throw new Error(`No strip at ${address}`);
  return found;
}

/** Posts the strip opened for a link with `changes`; a file is the integration test's. */
async function addLink(changes: Changes, address = `${SEASON}&add=link`): Promise<Drawn> {
  const strip = await stripOf(address);
  const target = targetOf(strip, address);
  expect(new URL(target, APP_ORIGIN).pathname).toBe(NEW);
  expect(strip.element.attributes.get('enctype')).toBe('multipart/form-data');
  return draw(target, { body: bodyOf(strip, changes), multipart: true });
}

const LINK = 'https://example.org/example-lesson';

describe('19. the strip adds a material', () => {
  test('is closed until it is asked for, and then takes a file or a link', async () => {
    expect((await stripOf(SEASON)).element.attributes.has('hidden')).toBe(true);
    const file = await stripOf(`${SEASON}&add=1`);
    expect(file.element.attributes.has('hidden')).toBe(false);
    expect(file.controls.some((control) => control.type === 'file')).toBe(true);
    expect(file.controls.some((control) => control.name === 'url')).toBe(false);
    const link = await stripOf(`${SEASON}&add=link`);
    expect(link.controls.some((control) => control.name === 'url')).toBe(true);
  });

  test('opened for a link holds the field of a file that is let go over the page, unseen and unsent until then', async () => {
    const strip = await stripOf(`${SEASON}&add=link`);
    const field = strip.controls.find((control) => control.type === 'file');
    const held = field?.element.around.find((each) => each.tag === 'fieldset');
    expect(held?.attributes.has('hidden')).toBe(true);
    expect(held?.attributes.has('disabled')).toBe(true);
    // The marks by which the script (strip.ts) finds the field, and the link that leads back to a link.
    expect(held?.attributes.has('data-strip-file')).toBe(true);
    expect(strip.element.inner).toMatch(/<a\b[^>]*data-strip-other/);
    // The link's own parts are marked, for the script to take them away with what was typed in them.
    const url = strip.controls.find((control) => control.name === 'url');
    expect(url?.element.around.some((each) => each.attributes.has('data-strip-link'))).toBe(true);
    const words = JSON.parse(strip.element.attributes.get('data-words') ?? '{}') as {
      link?: { words: string; href: string };
    };
    expect(words.link?.words).toBe(t('materials.useLink'));
    expect(words.link?.href).toContain('add=link');
    const file = await stripOf(`${SEASON}&add=1`);
    expect(JSON.parse(file.element.attributes.get('data-words') ?? '{}')).not.toHaveProperty(
      'link',
    );
  });

  test('a lesson has a number in the strip where the list writes it, and none in the list of every year', async () => {
    const numbers = async (address: string): Promise<(string | undefined)[]> =>
      elementsOf((await stripOf(address)).element.inner)
        .map((each) => each.attributes.get('data-number'))
        .filter((number) => number !== undefined);
    // The first lesson is whole but for its Spanish; the third, second of the list, has nothing yet.
    expect(await numbers(`${SEASON}&add=1`)).toEqual(['1', '2']);
    expect(await numbers(`${EVERY}&add=1`)).toEqual([]);
  });

  test('a new lesson is made with its link and its season, stays unpublished, and the list says so', async () => {
    const drawn = await addLink({
      to: 'new.lesson',
      locale: 'ro',
      title: 'Lecția pildă',
      url: LINK,
    });
    const back = expectDone(drawn, PLACE, 'add');
    expect(back.searchParams.get('row')).toBe(CREATED);
    expect(held(CREATED)).toMatchObject({
      kind: 'lesson',
      // Every title has English, which is the base: until somebody writes it, it is the one given.
      title: { en: 'Lecția pildă', ro: 'Lecția pildă' },
      description: null,
      publishedAt: null,
      items: [{ locale: 'ro', url: LINK, file: null }],
    });
    expect(held(CREATED).seasons.map((season) => season.id)).toEqual([OPEN]);
    expect(writes.map((write) => write.name)).toEqual(['createResource', 'setSeasons', 'setItem']);
    expectContentManage();
    const page = await draw(`${back.pathname}${back.search}`);
    expect(said(page.body)).toContain('Lecția pildă');
    expect(said(page.body)).toContain(t('materials.done.unseen'));
  });

  test('a new song goes to the end of the songs of the season', async () => {
    await addLink({ to: 'new.song', locale: 'en', title: 'Example song', url: LINK });
    expect(sung.get(OPEN)).toEqual([SONG, CREATED]);
  });

  test('from the list of every year a new material belongs to every season', async () => {
    await addLink(
      { to: 'new.game', locale: 'en', title: 'Example game', url: LINK },
      `${EVERY}&add=link`,
    );
    expect(held(CREATED).seasons).toEqual([]);
  });

  test('a language that is missing is added to its material, and nothing else of it changes', async () => {
    const address = `${SEASON}&add=link&to=${FIRST}&locale=es`;
    const { items, title } = structuredClone(held(FIRST));
    expectDone(await addLink({ url: LINK }, address), PLACE, 'add');
    expect(held(FIRST).title).toEqual(title);
    expect(held(FIRST).items).toEqual([...items, { locale: 'es', file: null, url: LINK }]);
    expect(writes.map((write) => write.name)).toEqual(['setItem']);
  });

  test.each<[string, Record<string, string>, number, string]>([
    ['neither a file nor a link', { url: '' }, 422, 'materials.fault.none'],
    ['a link out of form', { url: 'http://example.org/x' }, 422, 'resources.admin.fault.link'],
    ['no title', { title: ' ' }, 422, 'materials.fault.title'],
    ['a title too long', { title: letters(TITLE_MAX + 1) }, 422, 'resources.admin.fault.too_long'],
    [
      'a title with the start of a tag',
      { title: 'Example <b>' },
      422,
      'resources.admin.fault.markup',
    ],
    ['a kind there is not', { to: 'new.poem' }, 422, 'materials.fault.where'],
    ['a language there is not', { locale: 'fr' }, 422, 'materials.fault.where'],
    [
      'a language the material has',
      { to: `${FIRST}.4`, locale: 'ro' },
      409,
      'materials.fault.held',
    ],
    [
      'a material changed since',
      { to: `${FIRST}.3`, locale: 'es' },
      409,
      'resources.admin.refused.stale',
    ],
    [
      'a material that is gone',
      { to: `${NOTHING}.1`, locale: 'es' },
      404,
      'resources.admin.refused.not_found',
    ],
  ])(
    '28. %s is refused in the strip, with what was typed kept',
    async (_name, changes, status, key) => {
      const before = snapshot();
      const typed = {
        to: 'new.lesson',
        locale: 'en',
        title: 'Example lesson',
        url: LINK,
        ...changes,
      };
      const drawn = await addLink(typed);
      expectRefused(drawn, status, before);
      expect(writes).toEqual([]);
      const strip = formsOf(drawn.body).find((form) =>
        form.controls.some((control) => control.name === 'to'),
      );
      if (strip === undefined) throw new Error('The refused page has no strip');
      expect(strip.element.attributes.has('hidden')).toBe(false);
      expect(valueOf(strip, 'title')).toBe(typed.title);
      expect(valueOf(strip, 'url')).toBe(typed.url);
      const languages: Record<string, string> = { ro: 'Romanian', es: 'Spanish' };
      expect(textOf(strip.element.inner)).toContain(
        t(key as Parameters<typeof t>[0], { language: languages[typed.locale] ?? 'English' }).split(
          '{',
        )[0],
      );
    },
  );

  test('a new material whose file cannot be set is taken away again', async () => {
    vi.mocked(setItem).mockRejectedValueOnce(new Error('example failure of the store'));
    const before = snapshot();
    const { result } = await logged(() =>
      addLink({ to: 'new.lesson', locale: 'en', title: 'Example lesson', url: LINK }),
    );
    expect(result.status).toBe(500);
    expect(result.seeOther).toBeUndefined();
    expect(snapshot()).toEqual(before);
    expect(writes.map((write) => write.name)).toEqual([
      'createResource',
      'setSeasons',
      'deleteResource',
    ]);
  });

  /** Posts the strip opened for a file, with none in it. */
  async function addNoFile(changes: Changes): Promise<Drawn> {
    const address = `${SEASON}&add=1`;
    const strip = await stripOf(address);
    return draw(targetOf(strip, address), { body: bodyOf(strip, changes), multipart: true });
  }

  test('a new song may have its words alone, which are written on its page', async () => {
    const drawn = await addNoFile({ to: 'new.song', locale: 'ro', title: 'Cântec pildă' });
    const back = expectDone(drawn, placeOf(CREATED), 'create');
    expect(held(CREATED)).toMatchObject({ kind: 'song', publishedAt: null, items: [] });
    expect(held(CREATED).seasons.map((season) => season.id)).toEqual([OPEN]);
    expect(sung.get(OPEN)).toEqual([SONG, CREATED]);
    expect(back.hash).toBe('#song-ro');
    // The words of that language stand open.
    const page = await draw(`${back.pathname}${back.search}`);
    const open = elementsOf(page.body).filter(
      (each) => each.tag === 'details' && each.attributes.has('open'),
    );
    expect(open.map((each) => each.around[0]?.attributes.get('id'))).toEqual(['song-ro']);
  });

  test.each<[string, Record<string, string>, 'materials.fault.title' | 'materials.fault.none']>([
    ['a song without a title', { to: 'new.song', title: ' ' }, 'materials.fault.title'],
    ['a lesson with its title alone', { title: 'Example lesson' }, 'materials.fault.none'],
  ])('%s and without a file is refused', async (_name, changes, key) => {
    const before = snapshot();
    const drawn = await addNoFile({ to: 'new.lesson', locale: 'en', ...changes });
    expectRefused(drawn, 422, before);
    expect(said(drawn.body)).toContain(t(key));
    expect(writes).toEqual([]);
  });

  describe('with a title that names a secret village (P1-24, rule 6)', () => {
    const SECRET = 'How to reach Livada Veche';
    let query: { mockRestore: () => void };
    beforeEach(() => {
      const names = [{ kind: 'place', name: 'Livada Veche', written: ['Livada Veche'] }];
      query = vi
        .spyOn(standIn.client, 'query')
        .mockImplementation(((text: unknown) =>
          Promise.resolve(
            String(text).includes('secret_names')
              ? { rows: names, rowCount: 1 }
              : { rows: [], rowCount: 0 },
          )) as never);
    });
    afterEach(() => {
      query.mockRestore();
    });

    /** Answers the question a page drew, as a browser posts its form. */
    async function answered(drawn: Drawn, confirm: 'yes' | 'no'): Promise<Drawn> {
      expect(writes).toEqual([]);
      const form = formsOf(drawn.body).find((each) =>
        each.element.around.some(
          (around) => around.tag === 'dialog' && around.attributes.has('open'),
        ),
      );
      if (form === undefined) throw new Error('The page drew no question');
      expect(textOf(drawn.body)).toContain('Livada Veche');
      return draw(targetOf(form, NEW), {
        body: bodyOf(form, {}, (button) => button.value === confirm),
        multipart: form.element.attributes.get('enctype') === 'multipart/form-data',
      });
    }

    test('a link is asked about first, and is added at one press', async () => {
      const typed = { to: 'new.lesson', locale: 'en', title: SECRET, url: LINK };
      const back = await answered(await addLink(typed), 'no');
      expect(back.status).toBe(200);
      const strip = formsOf(back.body).find((form) =>
        form.controls.some((control) => control.name === 'to'),
      );
      expect(strip === undefined ? undefined : valueOf(strip, 'title')).toBe(SECRET);
      expect(strip === undefined ? undefined : valueOf(strip, 'url')).toBe(LINK);

      const done = await answered(await addLink(typed), 'yes');
      expectDone(done, PLACE, 'add');
      expect(held(CREATED)).toMatchObject({ title: { en: SECRET }, items: [{ url: LINK }] });
    });

    test('a song without a file is asked about, and no file is asked for', async () => {
      const asked = await addNoFile({ to: 'new.song', locale: 'en', title: SECRET });
      expect(asked.body).not.toContain('id="material-again"');
      expectDone(await answered(asked, 'yes'), placeOf(CREATED), 'create');
    });
  });

  test('the form of before still makes a material from an open page of it', async () => {
    const drawn = await forge(NEW, GOOD);
    expectDone(drawn, placeOf(CREATED), 'create');
    expect(held(CREATED)).toMatchObject({
      kind: 'song',
      title: { en: GOOD['title.en'], ro: GOOD['title.ro'], es: GOOD['title.es'] },
      description: { en: GOOD['description.en'] },
    });
    const before = snapshot();
    expectRefused(await forge(NEW, { ...GOOD, 'title.en': '' }), 422, before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 20. The page of a resource
// ---------------------------------------------------------------------------------------------------------

/** The upload form of a language: the one that posts a file. */
function uploadForm(markup: string, locale: ResourceLocale): Form {
  const found = formsOf(markup).filter(
    (form) =>
      form.controls.some((control) => control.type === 'file') &&
      valueOf(form, 'locale') === locale,
  );
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} forms upload in ${locale}, not one`);
  }
  return form;
}

/** What the page says in the part of a language: the row that opens its upload form. */
function partText(markup: string, locale: ResourceLocale): string {
  const part = uploadForm(markup, locale).element.around.find((each) => each.tag === 'details');
  if (part === undefined) throw new Error(`The upload form in ${locale} is in no row`);
  return textOf(part.inner);
}

/** One press of the seasons: what it is called, whether it is on, and the form that turns it. */
interface SeasonPress {
  words: string;
  on: boolean;
  form: Form;
}

/** The presses of the seasons, in the order of the page: "Every season", then a season each. */
function seasonPresses(markup: string): SeasonPress[] {
  return formsFor(markup, 'seasons').map((form) => {
    const button = form.controls.find((control) => control.element.tag === 'button');
    return {
      words: textOf(button?.element.inner ?? ''),
      on: button?.element.attributes.get('aria-pressed') === 'true',
      form,
    };
  });
}

/** The press of the season called `name`. */
function pressOf(markup: string, name: string): SeasonPress {
  const press = seasonPresses(markup).find(({ words }) => words.startsWith(name));
  if (press === undefined) throw new Error(`No press of ${name}`);
  return press;
}

describe('20. the page of a resource holds a form per action', () => {
  test('20. not published, with a PDF and a link: every form with the version read, and no unpublish', async () => {
    const drawn = await draw(placeOf(PLAN));
    expect(drawn.status).toBe(200);
    const { body } = drawn;
    const save = formFor(body, 'save');
    expect(valueOf(save, 'kind')).toBe('planning');
    expect(valueOf(save, 'title.en')).toBe(TITLES[PLAN]);
    expect(valueOf(save, 'description.en')).toBe('Example words about the week.');

    // A link is set where there is none or a link; the PDF in English is removed before one takes its place.
    expect(formsFor(body, 'link.set').map((form) => valueOf(form, 'locale'))).toEqual(['ro', 'es']);
    expect(valueOf(formFor(body, 'link.set', { locale: 'ro' }), 'url')).toBe(
      'https://example.org/plan-ro',
    );
    expect(valueOf(formFor(body, 'link.set', { locale: 'es' }), 'url')).toBe('');
    expect(formsFor(body, 'item.remove').map((form) => valueOf(form, 'locale'))).toEqual([
      'en',
      'ro',
    ]);
    expect(formsFor(body, 'publish')).toHaveLength(1);
    expect(formsFor(body, 'unpublish')).toEqual([]);
    expect(formsFor(body, 'delete')).toHaveLength(1);

    for (const action of ['save', 'seasons', 'link.set', 'item.remove', 'publish', 'delete']) {
      const forms = formsFor(body, action);
      expect(forms, action).not.toEqual([]);
      for (const form of forms) {
        expect(valueOf(form, 'expected'), action).toBe('6');
        expect(new URL(targetOf(form, pathOf(PLAN)), APP_ORIGIN).pathname, action).toBe(
          pathOf(PLAN),
        );
      }
    }
    expectContentManage();
    expect(writes).toEqual([]);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    // The one script beside the frame's writes the name of a chosen file into its field.
    expect(ownScripts(body).filter((script) => !script.includes('/FileField.astro'))).toEqual([]);
  });

  test('20. published: unpublish is offered; publish and delete are not', async () => {
    const { body } = await draw(placeOf(FIRST));
    expect(formsFor(body, 'unpublish')).toHaveLength(1);
    expect(formsFor(body, 'publish')).toEqual([]);
    expect(formsFor(body, 'delete')).toEqual([]);
  });

  test('30. publish is drawn only where it would be taken; otherwise a sentence says what to do', async () => {
    const needsItem = t('materials.needsFile');
    const needsSeason = t('materials.row.draft');
    /** Whether the page offers `publish`, and which of the two sentences it says. */
    const offered = async (id: string): Promise<[boolean, boolean, boolean]> => {
      const { body } = await draw(placeOf(id));
      const text = textOf(body);
      return [
        formsFor(body, 'publish').length === 1,
        text.includes(needsItem),
        text.includes(needsSeason),
      ];
    };
    // An item and a season out of draft; an item and no season; drafts only; a draft beside another; no item.
    expect(await offered(PLAN)).toEqual([true, false, false]);
    rows.set(PLAN, { ...held(PLAN), seasons: [] });
    expect(await offered(PLAN)).toEqual([true, false, false]);
    expect(await offered(SECOND)).toEqual([false, false, true]);
    rows.set(SECOND, { ...held(SECOND), seasons: [tagOf(DRAFT), tagOf(OPEN)] });
    expect(await offered(SECOND)).toEqual([true, false, false]);
    expect(await offered(THIRD)).toEqual([false, true, false]);
  });

  test("27. a published resource's only item has no remove, and its part says why", async () => {
    const reason = t('resources.admin.item.last');
    const only = await draw(placeOf(SONG));
    expect(formsFor(only.body, 'item.remove')).toEqual([]);
    expect(partText(only.body, 'es')).toContain(reason);
    for (const locale of ['en', 'ro'] as const) {
      expect(partText(only.body, locale), `${locale}, which holds nothing`).not.toContain(reason);
    }

    // With two items, or not published, each item has its remove and no part gives the reason.
    rows.set(PLAN, { ...held(PLAN), items: [pdf('en', PLAN_PDF, 'private')] });
    for (const [id, locales] of [
      [FIRST, ['en', 'ro']],
      [PLAN, ['en']],
    ] as const) {
      const { body } = await draw(placeOf(id));
      expect(formsFor(body, 'item.remove').map((form) => valueOf(form, 'locale'))).toEqual(locales);
      for (const locale of RESOURCE_LOCALES) {
        expect(partText(body, locale), `${id} ${locale}`).not.toContain(reason);
      }
    }
  });

  test('20. the upload form is drawn for every language, to /upload with its locale, the version and a file', async () => {
    for (const id of [PLAN, FIRST, THIRD]) {
      const { body } = await draw(placeOf(id));
      for (const locale of RESOURCE_LOCALES) {
        const form = uploadForm(body, locale);
        expect(form.element.attributes.get('method')?.toLowerCase()).toBe('post');
        expect(form.element.attributes.get('enctype')).toBe('multipart/form-data');
        expect(new URL(targetOf(form, pathOf(id)), APP_ORIGIN).pathname).toBe(
          `${pathOf(id)}/upload`,
        );
        expect(valueOf(form, 'expected')).toBe(String(held(id).version));
        expect(form.controls.find((control) => control.type === 'file')?.name).toBe('file');
      }
    }
  });

  test('20. a press per season a material may belong to and one for every season, its own on, the draft marked', async () => {
    const { body } = await draw(placeOf(PLAN));
    expect(seasonPresses(body).map(({ words, on }) => [words, on])).toEqual([
      [t('materials.everySeason'), false],
      ...SEASONS.filter(({ state }) => state !== 'archived').map(({ id, name, state }) => [
        state === 'draft' ? `${name.en} ${t('season.state.draft')}` : name.en,
        id === OPEN,
      ]),
      // Those that are over stand folded behind the others.
      ...SEASONS.filter(({ state }) => state === 'archived').map(({ name }) => [name.en, false]),
    ]);
    rows.set(PLAN, { ...held(PLAN), seasons: [] });
    const [every, ...others] = seasonPresses((await draw(placeOf(PLAN))).body);
    expect(every?.on).toBe(true);
    expect(others.some(({ on }) => on)).toBe(false);
  });

  test('20, 24. a PDF is offered from the private route with its size as the public page writes it', async () => {
    const { body } = await draw(placeOf(PLAN));
    const files = linksOf(body).filter((url) => url.pathname.startsWith(`${pathOf(PLAN)}/files/`));
    expect(files.map((url) => url.pathname)).toEqual([`${pathOf(PLAN)}/files/${PLAN_PDF}`]);
    expect(textOf(body).replace(/\s+/g, ' ')).toContain(
      sizeLabel(1_234_567, 'en').replace(/\s+/g, ' '),
    );
  });

  test('21. an id that names no resource, or is out of form, is 404 to a read and to a post; nothing is written', async () => {
    const before = snapshot();
    for (const id of [NOTHING, 'not-an-id', `${PLAN}0`, 'constructor']) {
      expect((await draw(placeOf(id))).status, `GET ${id}`).toBe(404);
      for (const action of ['save', 'publish', 'delete']) {
        const drawn = await forge(pathOf(id), {
          ...GOOD,
          action,
          expected: '1',
          confirm: 'yes',
        });
        expectRefused(drawn, 404, before, `${action} ${id}`);
      }
    }
  });
});

describe('21. an action done leaves ?done=<action> for the 303', () => {
  test('21. save writes the kind, the title and the description', async () => {
    const drawn = await submit(pathOf(PLAN), 'save', GOOD);
    expectDone(drawn, placeOf(PLAN), 'save');
    expect(held(PLAN)).toMatchObject({
      kind: 'song',
      title: { en: GOOD['title.en'], ro: GOOD['title.ro'], es: GOOD['title.es'] },
      version: 7,
    });
    expect(writes).toEqual([{ name: 'updateResource', inTransaction: true, outside: false }]);
    expectContentManage();
  });

  test('21. a press puts a material in a season beside its others, takes it out, or gives it to every season', async () => {
    const press = async (name: string): Promise<string[]> => {
      const { form } = pressOf((await draw(placeOf(PLAN))).body, name);
      expectDone(
        await draw(targetOf(form, placeOf(PLAN)), { body: bodyOf(form) }),
        placeOf(PLAN),
        'seasons',
      );
      return held(PLAN).seasons.map((season) => season.id);
    };
    const nameOf = (id: string): string =>
      SEASONS.find((season) => season.id === id)?.name.en ?? '';
    expect(await press(nameOf(PAST))).toEqual([OPEN, PAST]);
    expect(await press(nameOf(OPEN))).toEqual([PAST]);
    expect(await press(t('materials.everySeason'))).toEqual([]);
    expect(writes.every((write) => write.inTransaction)).toBe(true);
  });

  test("21. link.set writes the address of its language and no other language's item", async () => {
    const drawn = await submit(
      pathOf(PLAN),
      'link.set',
      { url: 'https://example.org/plan-es' },
      { locale: 'es' },
    );
    expectDone(drawn, placeOf(PLAN), 'link.set');
    expect(held(PLAN).items.map((item) => [item.locale, item.url])).toEqual([
      ['en', null],
      ['ro', 'https://example.org/plan-ro'],
      ['es', 'https://example.org/plan-es'],
    ]);
  });

  test('21. publish and unpublish mark the resource', async () => {
    expectDone(await submit(pathOf(PLAN), 'publish'), placeOf(PLAN), 'publish');
    expect(held(PLAN).publishedAt).not.toBeNull();
    expectDone(await submit(pathOf(PLAN), 'unpublish'), placeOf(PLAN), 'unpublish');
    expect(held(PLAN).publishedAt).toBeNull();
  });

  test('17. what begins its own transactions runs on a connection outside one, with the context of content.manage', async () => {
    await submit(pathOf(PLAN), 'link.set', { url: '/example' }, { locale: 'es' });
    await submit(pathOf(PLAN), 'item.remove', {}, { locale: 'ro' });
    await submit(pathOf(PLAN), 'publish');
    await submit(pathOf(PLAN), 'unpublish');
    await submit(pathOf(PLAN), 'delete', { confirm: 'yes' });
    expect(writes).toEqual(
      ['setItem', 'removeItem', 'publishResource', 'unpublishResource', 'deleteResource'].map(
        (name) => ({ name, inTransaction: false, outside: true }),
      ),
    );
    for (const called of [
      setItem,
      removeItem,
      publishResource,
      unpublishResource,
      deleteResource,
    ]) {
      const [options] = vi.mocked(called).mock.calls[0] ?? [];
      expect(options?.context).toMatchObject({
        actor: {
          person: ACTOR.person,
          purpose: 'content.manage',
          permissions: ['content.manage'],
        },
      });
    }
  });

  test('21. the page says what was done, each action in its own words; an unknown one says nothing', async () => {
    const lines: string[] = [];
    for (const done of [
      'create',
      'save',
      'seasons',
      'link.set',
      'upload',
      'item.remove',
      'publish',
      'unpublish',
    ]) {
      // The first lesson is published and the document is not: what was done is said while it holds.
      const place = placeOf(done === 'publish' ? FIRST : PLAN);
      const line = said((await draw(`${place}?done=${done}`)).body);
      expect(line, done).not.toBe('');
      lines.push(line);
    }
    expect(new Set(lines).size, lines.join(' | ')).toBeGreaterThan(1);
    expect(said((await draw(`${PLACE}?all=1&done=move&row=${FIRST}`)).body)).not.toBe('');
    expect(said((await draw(`${PLACE}?done=delete`)).body)).not.toBe('');
    expect(said((await draw(`${placeOf(PLAN)}?done=nothing-of-the-kind`)).body)).toBe('');
    expect(said((await draw(`${PLACE}?done=nothing-of-the-kind`)).body)).toBe('');
  });

  test('22. the page says why an upload was refused: type, stale, not_found, failed; any other value says nothing', async () => {
    const lines: string[] = [];
    for (const code of ['type', 'stale', 'not_found', 'failed']) {
      const line = said((await draw(`${placeOf(PLAN)}?error=upload.${code}`)).body);
      expect(line, code).not.toBe('');
      lines.push(line);
    }
    expect(new Set(lines).size, lines.join(' | ')).toBe(4);
    for (const error of ['upload.nothing', 'elsewhere.type', 'type']) {
      expect(said((await draw(`${placeOf(PLAN)}?error=${error}`)).body), error).toBe('');
    }
  });

  test('17. the language the page was opened in is kept by the redirect', async () => {
    const drawn = await submit(`${pathOf(PLAN)}?lang=es`, 'publish');
    expect(expectDone(drawn, placeOf(PLAN), 'publish').searchParams.get('lang')).toBe('es');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 20. What removes a file or a record for good asks first
// ---------------------------------------------------------------------------------------------------------

describe('20. item.remove of a PDF and delete ask first', () => {
  test.each<[string, Record<string, string>, string, () => boolean]>([
    ['item.remove', { locale: 'en' }, placeOf(PLAN), () => held(PLAN).items.length === 1],
    ['delete', {}, PLACE, () => !rows.has(PLAN)],
  ])(
    '20. %s: the page holds the question, a post without its answer draws it and changes nothing, yes acts',
    async (action, where, after, done) => {
      const before = snapshot();
      const page = await draw(placeOf(PLAN));
      // The one form of the act stands in a sheet that is closed until its button opens it.
      const folded = formFor(page.body, action, where);
      const sheet = folded.element.around.find((each) => each.tag === 'dialog');
      expect(sheet?.attributes.get('popover')).toBe('auto');
      expect(sheet?.attributes.has('open')).toBe(false);
      expect(page.body).toContain(`popovertarget="${sheet?.attributes.get('id') ?? '?'}"`);

      const asked = await forge(pathOf(PLAN), { action, expected: '6', ...where });
      expectRefused(asked, 200, before, 'the first post');
      expect(writes).toEqual([]);
      const confirming = formsFor(asked.body, action, { ...where, confirm: 'yes' }).find((form) =>
        form.element.around.some((each) => each.tag === 'dialog' && each.attributes.has('open')),
      );
      if (confirming === undefined) throw new Error('The question is not drawn open');
      expect(valueOf(confirming, 'expected')).toBe('6');

      const acted = await draw(targetOf(confirming, pathOf(PLAN)), {
        body: bodyOf(confirming, {}, (button) => button.value === 'yes'),
      });
      expectDone(acted, after, action);
      expect(done(), `${action} acted`).toBe(true);
    },
  );

  test('20. a confirm that is not yes does not act', async () => {
    const before = snapshot();
    for (const confirm of ['', 'no', 'YES', 'true']) {
      for (const [action, where] of [
        ['item.remove', { locale: 'en' }],
        ['delete', {}],
      ] as const) {
        const drawn = await submit(pathOf(PLAN), action, { confirm }, where);
        expect(drawn.seeOther, `${action} confirm=${confirm}`).toBeUndefined();
        expect(snapshot(), `${action} confirm=${confirm}`).toEqual(before);
      }
    }
    expect(writes).toEqual([]);
  });

  test('20. item.remove of a link acts at its first post', async () => {
    const drawn = await submit(pathOf(PLAN), 'item.remove', {}, { locale: 'ro' });
    expectDone(drawn, placeOf(PLAN), 'item.remove');
    expect(held(PLAN).items.map((item) => item.locale)).toEqual(['en']);
  });

  test('21. the first post of a page read before a change is 409, and no question is asked', async () => {
    for (const [action, where] of [
      ['item.remove', { locale: 'en' }],
      ['delete', {}],
    ] as const) {
      const { version } = held(PLAN);
      const newer = overtake(PLAN);
      const before = snapshot();
      const drawn = await forge(pathOf(PLAN), { action, expected: String(version), ...where });
      expectRefused(drawn, 409, before, action);
      expect(drawn.body, action).not.toMatch(/<dialog[^>]*\sopen/);
      expect(valueOf(formFor(drawn.body, 'save'), 'expected')).toBe(String(newer.version));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. Each action's input
// ---------------------------------------------------------------------------------------------------------

/** The form of the page that holds the kind, the title and the description. */
function textsForm(markup: string): Form {
  const found = formsOf(markup).filter(
    (form) =>
      form.element.attributes.get('method')?.toLowerCase() === 'post' &&
      form.controls.some((control) => control.name === 'title.en'),
  );
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} forms hold a title, not one`);
  }
  return form;
}

const TEXT_FIELDS = [
  'title.en',
  'title.ro',
  'title.es',
  'description.en',
  'description.ro',
  'description.es',
] as const;

/** Each fault of the texts: what is posted over `GOOD`, and the field the fault is beside. */
const TEXT_FAULTS: readonly [string, Record<string, string>, string][] = [
  ['a title without English', { 'title.en': '' }, 'title.en'],
  ['a title blank in English', { 'title.en': '   ' }, 'title.en'],
  ['an English title one too long', { 'title.en': letters(TITLE_MAX + 1) }, 'title.en'],
  ['a Romanian title one too long', { 'title.ro': letters(TITLE_MAX + 1, 'ă') }, 'title.ro'],
  ['a Spanish title one too long', { 'title.es': letters(TITLE_MAX + 1, 'ñ') }, 'title.es'],
  ['a title with the start of a tag', { 'title.en': 'Example <b>title' }, 'title.en'],
  ['a title with a control character', { 'title.ro': 'Exemplu \u0007' }, 'title.ro'],
  ['a title with a direction control', { 'title.es': 'Ejemplo ‮' }, 'title.es'],
  [
    'an English description one too long',
    { 'description.en': letters(DESCRIPTION_MAX + 1) },
    'description.en',
  ],
  [
    'a Romanian description one too long',
    { 'description.ro': letters(DESCRIPTION_MAX + 1, 'ș') },
    'description.ro',
  ],
  [
    'a Spanish description one too long',
    { 'description.es': letters(DESCRIPTION_MAX + 1, 'ñ') },
    'description.es',
  ],
  ['a description without English', { 'description.en': '' }, 'description.en'],
];

/**
 * Posts `changes` over `GOOD` through the texts' form at `path` and expects 422: the rows as they were, a
 * fault beside `field` and beside no field of the other text, and every value posted drawn again.
 */
async function expectTextRefused(
  path: string,
  changes: Record<string, string>,
  field: string,
): Promise<void> {
  const page = await draw(pageOf(path));
  const form = textsForm(page.body);
  const posted: Record<string, string> = { ...GOOD, ...changes };
  const before = snapshot();
  const drawn = await draw(targetOf(form, path), { body: bodyOf(form, posted) });
  expectRefused(drawn, 422, before);
  const redrawn = textsForm(drawn.body);
  const beside = (name: string): string[] =>
    faultsBeside(
      { markup: page.body, control: controlIn(form, name) },
      { markup: drawn.body, control: controlIn(redrawn, name) },
    );
  expect(beside(field), `a fault beside ${field}`).not.toEqual([]);
  const other = field.startsWith('title') ? 'description.en' : 'title.en';
  expect(beside(other), `a fault beside ${other}, which has none`).toEqual([]);
  for (const name of ['kind', ...TEXT_FIELDS]) {
    expect(valueOf(redrawn, name), `the value posted in ${name}`).toBe(posted[name]);
  }
}

/**
 * Posts a title blank in English and one too long in Romanian through the texts' form at `path` and expects
 * 422 with a fault beside each of the two, and beside no other title.
 */
async function expectBothTitlesNamed(path: string): Promise<void> {
  const page = await draw(pageOf(path));
  const form = textsForm(page.body);
  const posted = { ...GOOD, 'title.en': ' ', 'title.ro': letters(TITLE_MAX + 1, 'ă') };
  const before = snapshot();
  const drawn = await draw(targetOf(form, path), { body: bodyOf(form, posted) });
  expectRefused(drawn, 422, before);
  const redrawn = textsForm(drawn.body);
  const beside = (name: string): string[] =>
    faultsBeside(
      { markup: page.body, control: controlIn(form, name) },
      { markup: drawn.body, control: controlIn(redrawn, name) },
    );
  expect(beside('title.ro'), 'the fault beside the Romanian title').not.toEqual([]);
  expect(beside('title.en'), 'the fault beside the blank English title').not.toEqual([]);
  expect(beside('title.es'), 'a fault beside the Spanish title, which has none').toEqual([]);
}

describe('28. the input of save', () => {
  test.each(TEXT_FAULTS)(
    '28. %s is 422: the fault beside its field, the values kept, the resource as it was',
    async (_name, changes, field) => {
      await expectTextRefused(pathOf(PLAN), changes, field);
    },
  );

  test('27. a blank English title is named at once with a Romanian one too long', async () => {
    await expectBothTitlesNamed(pathOf(PLAN));
  });

  test('28. a kind outside the four is 422, the texts kept', async () => {
    const before = snapshot();
    const drawn = await submit(pathOf(PLAN), 'save', { ...GOOD, kind: 'poem' });
    expectRefused(drawn, 422, before);
    expect(valueOf(formFor(drawn.body, 'save'), 'title.en')).toBe(GOOD['title.en']);
  });
});

describe('28. the input of seasons', () => {
  const many = Array.from(
    { length: SEASONS_MAX + 1 },
    (_, index) => `5eed0097-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
  );

  test.each<[string, string[]]>([
    ['one season more than a resource takes', many],
    ['a season that does not exist', [PAST, NOTHING]],
    ['a text that is no id', [PAST, 'not-an-id']],
  ])('28. %s is 422: the fault leads to the seasons, the tags as they were', async (_name, ids) => {
    const before = snapshot();
    const body = new URLSearchParams({ action: 'seasons', expected: '6' });
    for (const id of ids) body.append('seasons', id);
    const drawn = await draw(pathOf(PLAN), { body });
    expectRefused(drawn, 422, before);
    const alerts = elementsOf(drawn.body).filter((each) => each.attributes.get('role') === 'alert');
    const [fault] = alerts.flatMap((each) => linksOf(each.inner));
    expect(fault?.hash).toBe('#material-seasons');
    expect(drawn.body).toContain('id="material-seasons"');
    expect(seasonPresses(drawn.body).filter(({ on }) => on)).toHaveLength(1);
  });
});

describe('28. the input of link.set', () => {
  test.each<[string, string]>([
    ['an empty address', ''],
    ['an address of http', 'http://example.org/plan'],
    ['an address of script', 'javascript:alert(1)'],
    ['an address of another host written as a path', '//example.org/plan'],
    ['an address with a user name', 'https://someone@example.org/plan'],
    ['an address with a space', 'https://example.org/the plan'],
    ['an address one too long', `https://example.org/${letters(HREF_MAX - 19)}`],
  ])(
    '28. %s is 422: the fault beside the address of its language alone, the value kept',
    async (_name, url) => {
      const before = snapshot();
      const page = await draw(placeOf(PLAN));
      const drawn = await submit(pathOf(PLAN), 'link.set', { url }, { locale: 'es' });
      expectRefused(drawn, 422, before);
      const beside = (locale: ResourceLocale): string[] =>
        faultsBeside(
          {
            markup: page.body,
            control: controlIn(formFor(page.body, 'link.set', { locale }), 'url'),
          },
          {
            markup: drawn.body,
            control: controlIn(formFor(drawn.body, 'link.set', { locale }), 'url'),
          },
        );
      expect(beside('es'), 'the fault beside the address posted').not.toEqual([]);
      expect(beside('ro'), 'a fault beside the address of another language').toEqual([]);
      expect(valueOf(formFor(drawn.body, 'link.set', { locale: 'es' }), 'url')).toBe(url);
      expect(valueOf(formFor(drawn.body, 'link.set', { locale: 'ro' }), 'url')).toBe(
        'https://example.org/plan-ro',
      );
    },
  );

  test.each<[string, string]>([
    ['not published', PLAN],
    ['published', FIRST],
  ])(
    '27. a link posted over a PDF (%s) is 422 with the fault that leads to it; the PDF stays the item',
    async (_name, id) => {
      const before = snapshot();
      // No form of the page offers this post: the language that holds a PDF has no link form.
      const drawn = await forge(pathOf(id), {
        action: 'link.set',
        expected: String(held(id).version),
        locale: 'en',
        url: 'https://example.org/over-the-pdf',
      });
      expectRefused(drawn, 422, before, 'a link over a PDF');
      expect(writes, 'the writes asked of the store').toEqual([]);
      expect(said(drawn.body)).toContain(t('resources.admin.fault.pdf'));
      // Each language is a row of its own (components/resource-editor/RecordRow.astro).
      const part = uploadForm(drawn.body, 'en').element.around.find((each) => each.tag === 'li');
      const alerts = elementsOf(drawn.body).filter(
        (each) => each.attributes.get('role') === 'alert',
      );
      expect(alerts.flatMap((each) => linksOf(each.inner)).map((url) => url.hash)).toContain(
        `#${part?.attributes.get('id') ?? ''}`,
      );
    },
  );

  test('28. an address at the limit and a path of the site are taken', async () => {
    const longest = `https://example.org/${letters(HREF_MAX - 20)}`;
    expect(longest).toHaveLength(HREF_MAX);
    for (const url of [longest, '/mission']) {
      const drawn = await submit(pathOf(PLAN), 'link.set', { url }, { locale: 'es' });
      expectDone(drawn, placeOf(PLAN), 'link.set');
      expect(held(PLAN).items.find((item) => item.locale === 'es')?.url).toBe(url);
    }
  });

  test('28. a language outside the three is 422 to link.set and to item.remove; nothing changes', async () => {
    const before = snapshot();
    const fields = { expected: '6', url: 'https://example.org/plan-fr', confirm: 'yes' };
    for (const locale of ['fr', 'EN', 'constructor', '']) {
      for (const action of ['link.set', 'item.remove']) {
        const { url, ...without } = fields;
        const posted = action === 'link.set' ? { ...without, url } : without;
        const drawn = await forge(pathOf(PLAN), { ...posted, action, locale });
        expectRefused(drawn, 422, before, `${action} ${locale}`);
      }
    }
  });
});

describe('21. posts the page does not read', () => {
  test('17. an action the page does not know, or none, is 400, and the store is not asked', async () => {
    const before = snapshot();
    for (const action of ['', 'move', 'upload', 'constructor']) {
      expectRefused(await forge(pathOf(PLAN), { action, expected: '6' }), 400, before, action);
    }
    expect(writes).toEqual([]);
  });

  test('17. a body above the limit or without a length is 413, one of another type 415; nothing is written', async () => {
    const before = snapshot();
    const addresses: [string, URLSearchParams][] = [
      [pathOf(PLAN), new URLSearchParams({ action: 'publish', expected: '6' })],
      [NEW, new URLSearchParams(GOOD)],
      [LIST, new URLSearchParams({ action: 'move', id: SECOND, direction: 'up', expected: '7' })],
    ];
    for (const [path, body] of addresses) {
      const large = new URLSearchParams(body);
      large.set('padding', letters(FORM_MAX_BYTES));
      expectRefused(await draw(path, { body: large }), 413, before, `${path}, too large`);
      expectRefused(
        await draw(path, { body, unmeasured: true }),
        413,
        before,
        `${path}, no length`,
      );
      const typed = await draw(path, { body, contentType: 'text/plain' });
      expectRefused(typed, 415, before, `${path}, another type`);
    }
    expect(writes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 21. The refusals of the store
// ---------------------------------------------------------------------------------------------------------

describe('21. stale is 409 with the newer row', () => {
  test.each<[string, string, Record<string, string>, Changes]>([
    ['save', PLAN, {}, GOOD],
    ['link.set', PLAN, { locale: 'es' }, { url: 'https://example.org/example-of-mine' }],
    ['item.remove', PLAN, { locale: 'ro' }, {}],
    ['item.remove', PLAN, { locale: 'en' }, { confirm: 'yes' }],
    ['publish', PLAN, {}, {}],
    ['unpublish', FIRST, {}, {}],
    ['delete', PLAN, {}, { confirm: 'yes' }],
  ])(
    '21. %s of %s read before a change: the newer title and version drawn, nothing of the post kept',
    async (action, id, where, changes) => {
      const form = formFor((await draw(placeOf(id))).body, action, where);
      const newer = overtake(id);
      const before = snapshot();
      const drawn = await draw(pathOf(id), { body: bodyOf(form, changes) });
      expectRefused(drawn, 409, before, action);
      expect(said(drawn.body)).not.toBe('');
      const save = formFor(drawn.body, 'save');
      expect(valueOf(save, 'title.en')).toBe('Example title by someone else');
      for (const each of formsOf(drawn.body)) {
        const expected = valueOf(each, 'expected');
        if (expected !== undefined) expect(expected).toBe(String(newer.version));
      }
      expect(drawn.body).not.toContain(GOOD['title.en']);
      expect(drawn.body).not.toContain('example-of-mine');
    },
  );

  test('21. a press of a season read before a change is 409, the seasons as somebody else left them', async () => {
    const { form } = pressOf((await draw(placeOf(PLAN))).body, t('materials.everySeason'));
    const newer = overtake(PLAN);
    const before = snapshot();
    const drawn = await draw(targetOf(form, placeOf(PLAN)), { body: bodyOf(form) });
    expectRefused(drawn, 409, before);
    expect(valueOf(formFor(drawn.body, 'save'), 'expected')).toBe(String(newer.version));
  });

  test('21. an expected that is no version is stale', async () => {
    const before = snapshot();
    for (const expected of ['', '0', '-6', '6.0', 'six', '99999999999999999999']) {
      const drawn = await submit(pathOf(PLAN), 'publish', { expected });
      expectRefused(drawn, 409, before, expected);
    }
  });
});

describe('21. not_ready, not_visible and published are 409, each with its own sentence', () => {
  /** What the page says of a refused action over a resource whose plain page says nothing. */
  async function refusal(
    id: string,
    fields: Readonly<Record<string, string>>,
    status: number,
  ): Promise<string> {
    const before = snapshot();
    expect(said((await draw(placeOf(id))).body), 'the page before the post').toBe('');
    const drawn = await forge(pathOf(id), { ...fields, expected: String(held(id).version) });
    expectRefused(drawn, status, before, fields['action']);
    const line = said(drawn.body);
    expect(line, fields['action']).not.toBe('');
    return line;
  }

  test('21. publish for tags of draft seasons only, and with a file not ready; delete while published', async () => {
    const notVisible = await refusal(SECOND, { action: 'publish' }, 409);
    const plan = held(PLAN);
    rows.set(PLAN, {
      ...plan,
      items: plan.items.map((item) =>
        item.file === null ? item : { ...item, file: { ...item.file, state: 'pending' } },
      ),
    });
    const notReady = await refusal(PLAN, { action: 'publish' }, 409);
    const published = await refusal(FIRST, { action: 'delete', confirm: 'yes' }, 409);
    const lines = [notVisible, notReady, published];
    expect(new Set(lines).size, lines.join(' | ')).toBe(3);
    // Each is another sentence than the one of a page read before a change.
    const stale = await submit(pathOf(PLAN), 'save', { ...GOOD, expected: '1' });
    expect(stale.status).toBe(409);
    expect(lines).not.toContain(said(stale.body));
  });

  test('21. delete of a published resource without confirm is not asked about either: 409', async () => {
    const before = snapshot();
    const drawn = await forge(pathOf(FIRST), { action: 'delete', expected: '4' });
    expectRefused(drawn, 409, before);
    expect(formsFor(drawn.body, 'delete')).toEqual([]);
  });

  test('21. seasons of a published resource left with draft seasons only is 409, the tags as they were', async () => {
    rows.set(FIRST, { ...held(FIRST), seasons: [tagOf(OPEN), tagOf(DRAFT)] });
    const open = SEASONS.find((season) => season.id === OPEN)?.name.en ?? '';
    const { form } = pressOf((await draw(placeOf(FIRST))).body, open);
    const before = snapshot();
    const drawn = await draw(targetOf(form, placeOf(FIRST)), { body: bodyOf(form) });
    expectRefused(drawn, 409, before);
    expect(said(drawn.body)).not.toBe('');
  });

  test('21. publish of a resource without an item is 422, and the page says so', async () => {
    await refusal(THIRD, { action: 'publish' }, 422);
  });

  test('21. item.remove of the last item of a published resource is 422, the item as it was', async () => {
    await refusal(SONG, { action: 'item.remove', locale: 'es' }, 422);
  });

  test('27. the last PDF of a published resource is refused at the first post, with no question', async () => {
    const [file] = held(FIRST).items;
    if (file === undefined || file.file === null) {
      throw new Error('The first item of the first lesson is a PDF');
    }
    rows.set(FIRST, { ...held(FIRST), items: [file] });
    const before = snapshot();
    const drawn = await forge(pathOf(FIRST), {
      action: 'item.remove',
      expected: '4',
      locale: 'en',
    });
    expectRefused(drawn, 422, before);
    expect(formsFor(drawn.body, 'item.remove', { confirm: 'yes' })).toEqual([]);
    expect(writes).toEqual([]);
  });

  test('21. an action posted with a field of another one is 422, and nothing changes', async () => {
    for (const [action, others] of [
      ['publish', { locale: 'en' }],
      ['delete', { url: 'https://example.org/other' }],
      ['link.set', { locale: 'ro', url: 'https://example.org/other', confirm: 'yes' }],
    ] as const) {
      const before = snapshot();
      const drawn = await forge(pathOf(PLAN), { action, expected: '6', ...others });
      expectRefused(drawn, 422, before, action);
    }
    expect(writes).toEqual([]);
  });
});

describe('21. the other answers', () => {
  test('21. a resource gone between the read and the post is 404', async () => {
    const form = formFor((await draw(placeOf(PLAN))).body, 'save');
    rows.delete(PLAN);
    const before = snapshot();
    expectRefused(await draw(pathOf(PLAN), { body: bodyOf(form, GOOD) }), 404, before);
  });

  test('21. a context that may not act is 403, on the page, the form and the list', async () => {
    const refused = Object.assign(new Error('permission denied for table resource'), {
      code: '42501',
    });
    vi.mocked(updateResource).mockRejectedValue(refused);
    vi.mocked(createResource).mockRejectedValue(refused);
    vi.mocked(moveResource).mockRejectedValue(refused);
    const before = snapshot();
    expectRefused(await submit(pathOf(PLAN), 'save', GOOD), 403, before, 'save');
    expectRefused(await forge(NEW, GOOD), 403, before, 'create');
    const moved = await move(EVERY, SECOND, 'up');
    expectRefused(moved, 403, before, 'move');
    expect(moved.body).not.toContain('permission denied');
  });

  test("21. any other failure is logged by its name and code and answered 500 with the frame's sentence", async () => {
    const failure = Object.assign(new Error('example failure at db.example.org'), {
      code: 'ECONNREFUSED',
    });
    vi.mocked(updateResource).mockRejectedValue(failure);
    vi.mocked(publishResource).mockRejectedValue(failure);
    vi.mocked(createResource).mockRejectedValue(failure);
    vi.mocked(moveResource).mockRejectedValue(failure);
    const posts: [string, () => Promise<Drawn>][] = [
      ['save', () => submit(pathOf(PLAN), 'save', GOOD)],
      ['publish', () => submit(pathOf(PLAN), 'publish')],
      ['create', () => forge(NEW, GOOD)],
      ['move', () => move(EVERY, SECOND, 'up')],
    ];
    for (const [name, post] of posts) {
      const { result, lines } = await logged(post);
      expect(result.status, name).toBe(500);
      expect(result.seeOther, name).toBeUndefined();
      expect(textOf(result.body), name).toContain(t('error.server.text'));
      expect(result.body, name).not.toContain('db.example.org');
      expect(lines, name).toContain('ECONNREFUSED');
      expect(lines, name).not.toContain('example failure');
    }
  });

  test('21. the files a change that stands left public are logged by their ids, and the change is done', async () => {
    const left = '5eed0097-0000-4000-8000-0000000000d1';
    vi.mocked(unpublishResource).mockImplementation((options) =>
      Promise.resolve({
        ...changed(written({ ...locked(options.id, options.expected), publishedAt: null })),
        notWithdrawn: [left],
      }),
    );
    const { result, lines } = await logged(() => submit(pathOf(FIRST), 'unpublish'));
    expect(lines).toContain(left);
    expectDone(result, placeOf(FIRST), 'unpublish');
  });

  test('21. a NotWithdrawnError is logged with the ids it left public and answered as its cause', async () => {
    const left = '5eed0097-0000-4000-8000-0000000000d2';
    vi.mocked(publishResource).mockRejectedValue(
      new NotWithdrawnError(new ResourceError('not_ready', ['file']), [left]),
    );
    const before = snapshot();
    const { result, lines } = await logged(() => submit(pathOf(PLAN), 'publish'));
    expect(lines).toContain(left);
    expectRefused(result, 409, before);
  });
});
