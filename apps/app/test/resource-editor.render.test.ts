// docs/slices/P1-08.md, part 2: the resources of the public site as staff edit them (rulings 18 to 21, 25
// and 27, acceptance tests 28 and 31), drawn with the container API: the list `/admin/resources`, the form
// `/admin/resources/new` and the page `/admin/resources/[resource]`, `GET` and `POST`.
//
// The store of packages/resources and its publication are stand-ins over rows held in memory. Each refuses
// what the real one refuses, with the same code and fields and with the real schemas (`resourceInput`,
// `seasonsInput`, `linkInput`), so that a test holds whether a page checks an input itself or leaves it to
// the store: what is read is the status, the page drawn and the rows afterwards. Each action is read from the
// forms the pages draw and posted as a browser posts it; a post no form offers is written by hand.
//
// The tests were written from the contract, before the pages. A form is found by its `action` and the names
// the contract gives its fields; a fault by the element its control, or a group around it, is described by;
// a sentence by the live region it is said in. The only words named are those ruling 18 quotes. The
// integration test (resource-editor.integration.test.ts) runs the same pages over HTTP against the database.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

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
  setItem,
  unpublishResource,
} from '@platform/resources/publish';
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

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ResourcePage from '../src/pages/admin/resources/[resource]/index.astro';
import ListPage from '../src/pages/admin/resources/index.astro';
import NewPage from '../src/pages/admin/resources/new.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { FORM_MAX_BYTES } from '../src/staff.ts';
import { ownScripts } from './support/scripts.ts';

/**
 * The stand-ins: a connection inside a transaction, a second one that the pool hands out outside any, and
 * whether a transaction under a context is running.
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
  return { client, connected, pool, inTransaction: false };
});

// The frame counts what waits for the person, in transactions of its own (src/panel/waiting.ts); these tests hold
// the readings of the page alone.
vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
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

vi.mock('@platform/resources/publish', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    publishResource: vi.fn(),
    unpublishResource: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    deleteResource: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const LIST = '/admin/resources';
const NEW = `${LIST}/new`;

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

/** Runs `work` so that what it throws comes back as a rejection, as from the real functions. */
function answer<T>(work: () => T): Promise<T> {
  return Promise.resolve().then(work);
}

beforeEach(() => {
  rows = new Map(fixture().map((each) => [each.id, each]));
  contexts = [];
  writes = [];
  standIn.inTransaction = false;

  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here, and
    // no transaction of the page's.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    contexts.push(context);
    standIn.inTransaction = true;
    try {
      return await work(standIn.client);
    } finally {
      standIn.inTransaction = false;
    }
  }) as unknown as typeof withContext);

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
  } = {},
): Promise<Drawn> {
  const url = new URL(path, APP_ORIGIN);
  const headers = new Headers();
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const text = options.body.toString();
    headers.set('content-type', options.contentType ?? 'application/x-www-form-urlencoded');
    if (options.unmeasured !== true) {
      headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    }
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  let page = ResourcePage;
  let params: Record<string, string> = {};
  if (url.pathname === LIST) page = ListPage;
  else if (url.pathname === NEW) page = NewPage;
  else params = { resource: decodeURIComponent(url.pathname.slice(LIST.length + 1)) };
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

function pathOf(id: string): string {
  return `${LIST}/${id}`;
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

/** Reads the page at `path` and posts its form of `action` (the one `where` picks) with `changes`. */
async function submit(
  path: string,
  action: string,
  changes: Changes = {},
  where: Readonly<Record<string, string>> = {},
): Promise<Drawn> {
  const page = await draw(path);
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

/** What the live regions of the page say. */
function said(markup: string): string {
  return elementsOf(markup)
    .filter((each) => ['alert', 'status'].includes(each.attributes.get('role') ?? ''))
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
    .filter((path) => path.startsWith(`${LIST}/`))
    .map((path) => path.slice(LIST.length + 1))
    .filter((id) => normalId(id) !== undefined);
  return [...new Set(ids)];
}

/** What the list says of one resource: the largest element that names it and no other of the list. */
function entryOf(markup: string, id: string): string {
  const others = listed(markup).filter((other) => other !== id);
  expect(others, 'a list of one resource has no entry to tell apart').not.toEqual([]);
  const entry = elementsOf(markup)
    .filter(
      (each) => each.outer.includes(id) && !others.some((other) => each.outer.includes(other)),
    )
    .reduce<string>(
      (largest, each) => (each.outer.length > largest.length ? each.outer : largest),
      '',
    );
  if (entry === '') throw new Error(`The list names no resource ${id}`);
  return textOf(entry);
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

// ---------------------------------------------------------------------------------------------------------
// 31. The list and its filters (ruling 18)
// ---------------------------------------------------------------------------------------------------------

/** The form of the list's filters: the one that holds `season`. */
function filterForm(markup: string): Form {
  const found = formsOf(markup).filter((form) =>
    form.controls.some((control) => control.name === 'season'),
  );
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} forms filter by season, not one`);
  }
  return form;
}

function chosen(markup: string): Record<'season' | 'kind' | 'published', string | undefined> {
  const form = filterForm(markup);
  return {
    season: valueOf(form, 'season'),
    kind: valueOf(form, 'kind'),
    published: valueOf(form, 'published'),
  };
}

/** The values the form offers for `name`, those of a select or of its radios. */
function offered(form: Form, name: string): string[] {
  return form.controls
    .filter((control) => control.name === name)
    .flatMap((control) => (control.type === 'select' ? control.options : [control.value]));
}

describe('18. the list shows the resources by kind and position', () => {
  test('18. each resource once, in the order of the kinds and of their places, read under content.manage', async () => {
    const drawn = await draw(LIST);
    expect(drawn.status).toBe(200);
    expect(listed(drawn.body)).toEqual([FIRST, SECOND, THIRD, SONG, PLAN]);
    for (const id of [FIRST, SECOND, THIRD, SONG, PLAN]) {
      expect(entryOf(drawn.body, id)).toContain(TITLES[id]);
    }
    expectContentManage();
    expect(writes).toEqual([]);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(ownScripts(drawn.body)).toEqual([]);
  });

  test('18. an entry names its seasons, the one in draft marked "not shown until announced" and no other', async () => {
    const { body } = await draw(LIST);
    expect(entryOf(body, FIRST)).toContain('Example Summer');
    expect(entryOf(body, FIRST)).not.toMatch(/not shown until announced/i);
    expect(entryOf(body, SECOND)).toContain('Example Autumn');
    expect(entryOf(body, SECOND)).toMatch(/not shown until announced/i);
    expect(entryOf(body, THIRD)).not.toContain('Example Summer');
    expect(entryOf(body, THIRD)).not.toMatch(/not shown until announced/i);
  });

  test('18. an entry names the languages it has an item in, and whether it is published', async () => {
    const { body } = await draw(LIST);
    const named = (id: string): ResourceLocale[] =>
      RESOURCE_LOCALES.filter((locale) =>
        new RegExp(
          `\\b(${t(`resources.admin.language.${locale}`)}|${locale.toUpperCase()})\\b`,
        ).test(entryOf(body, id)),
      );
    expect(named(FIRST)).toEqual(['en', 'ro']);
    expect(named(SECOND)).toEqual(['ro']);
    expect(named(SONG)).toEqual(['es']);
    const unpublished = /\b(not (yet )?published|unpublished)\b/i;
    expect(entryOf(body, FIRST)).toMatch(/\bpublished\b/i);
    expect(entryOf(body, FIRST)).not.toMatch(unpublished);
    expect(entryOf(body, SECOND)).toMatch(unpublished);
  });
});

describe('31. the filters of the list live in its address', () => {
  test('18. the filters are a GET form to the list: every season by its id and none, yes and no, and the kind in use', async () => {
    const { body } = await draw(LIST);
    const form = filterForm(body);
    expect(form.element.attributes.get('method')?.toLowerCase() ?? 'get').toBe('get');
    expect(new URL(targetOf(form, LIST), APP_ORIGIN).pathname).toBe(LIST);
    expect(offered(form, 'season')).toEqual(
      expect.arrayContaining(['none', ...SEASONS.map((season) => season.id)]),
    );
    expect(offered(form, 'published')).toEqual(expect.arrayContaining(['yes', 'no']));
    const songs = filterForm((await draw(`${LIST}?kind=song`)).body);
    expect(valueOf(songs, 'kind')).toBe('song');
  });

  test('18. the kinds are links to the list, one each and one for all, which keep the other filters', async () => {
    const { body } = await draw(`${LIST}?published=yes`);
    const kinds = linksOf(body).filter(
      (url) => url.pathname === LIST && url.searchParams.get('published') === 'yes',
    );
    expect(new Set(kinds.map((url) => url.searchParams.get('kind')))).toEqual(
      new Set([null, ...RESOURCE_KINDS]),
    );
  });

  test.each<[string, Record<string, string>, string[]]>([
    ['a season', { season: OPEN }, [FIRST, PLAN]],
    ['a season in draft', { season: DRAFT }, [SECOND]],
    ['none, the untagged', { season: 'none' }, [THIRD, SONG]],
    ['a kind', { kind: 'lesson' }, [FIRST, SECOND, THIRD]],
    ['a kind without a resource', { kind: 'game' }, []],
    ['published', { published: 'yes' }, [FIRST, SONG]],
    ['not published', { published: 'no' }, [SECOND, THIRD, PLAN]],
    ['the three together', { season: OPEN, kind: 'planning', published: 'no' }, [PLAN]],
  ])(
    '31. %s: posted by the form, kept in the address, and the same view when it is opened again',
    async (_name, filter, expected) => {
      const form = filterForm((await draw(LIST)).body);
      const address = `${LIST}?${bodyOf(form, filter).toString()}`;
      const first = await draw(address);
      expect(first.status).toBe(200);
      expect(listed(first.body)).toEqual(expected);
      expect(chosen(first.body)).toMatchObject(filter);
      const again = await draw(address);
      expect(listed(again.body)).toEqual(expected);
      expect(chosen(again.body)).toEqual(chosen(first.body));
    },
  );

  test.each<[string, Record<string, string>]>([
    ['a season no row has', { season: NOTHING }],
    ['a season out of form', { season: 'not-an-id' }],
    ['an empty season', { season: '' }],
    ['a kind outside the four', { kind: 'poem' }],
    ['a kind in capitals', { kind: 'Lesson' }],
    ['the name of a property every object has', { kind: 'constructor' }],
    ['a published that is neither yes nor no', { published: 'true' }],
    ['all three at once', { season: 'not-an-id', kind: 'poem', published: 'maybe' }],
  ])(
    '18. %s is read as absent: the whole list, and the form shows no filter there',
    async (_name, filter) => {
      const plain = await draw(LIST);
      const drawn = await draw(`${LIST}?${new URLSearchParams(filter).toString()}`);
      expect(drawn.status).toBe(200);
      expect(listed(drawn.body)).toEqual([FIRST, SECOND, THIRD, SONG, PLAN]);
      expect(chosen(drawn.body)).toEqual(chosen(plain.body));
      // Nothing is on, so the buttons of a move are there as on the plain list.
      expect(formsFor(drawn.body, 'move').length).toBe(formsFor(plain.body, 'move').length);
      expect(formsFor(plain.body, 'move')).not.toEqual([]);
    },
  );

  test('18. a value that names nothing leaves the other filters as they are', async () => {
    const drawn = await draw(`${LIST}?season=not-an-id&kind=song`);
    expect(listed(drawn.body)).toEqual([SONG]);
    expect(chosen(drawn.body).kind).toBe('song');
    expect(chosen(drawn.body).season).toBe(chosen((await draw(LIST)).body).season);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 18. The moves of the list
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

/** The texts a page says in its elements, each long enough to be a sentence and short enough to be one or two. */
function sentencesOf(markup: string): Set<string> {
  return new Set(
    elementsOf(markup)
      .map((each) => textOf(each.inner))
      .filter((text) => text.length >= 20 && text.length <= 400),
  );
}

describe('18. the buttons of a move', () => {
  test('18. the first of a kind has no up, the last no down, an only one neither; each carries its version', async () => {
    const all = [`${FIRST} down 4`, `${SECOND} up 7`, `${SECOND} down 7`, `${THIRD} up 2`];
    expect(movesOf((await draw(LIST)).body).sort()).toEqual([...all].sort());
    // The kind alone hides no neighbour.
    expect(movesOf((await draw(`${LIST}?kind=lesson`)).body).sort()).toEqual([...all].sort());
    expect(movesOf((await draw(`${LIST}?kind=song`)).body)).toEqual([]);
  });

  test('18. no button is drawn while the season or the published filter is on, and a sentence says so', async () => {
    const plain = await draw(LIST);
    const kind = await draw(`${LIST}?kind=lesson`);
    const addresses = [
      `${LIST}?season=${OPEN}`,
      `${LIST}?season=none`,
      `${LIST}?published=yes`,
      `${LIST}?published=no`,
      `${LIST}?kind=lesson&published=no`,
    ];
    let shared: Set<string> | undefined;
    for (const address of addresses) {
      const { body } = await draw(address);
      expect(listed(body).length, address).toBeGreaterThan(0);
      expect(movesOf(body), address).toEqual([]);
      const sentences = sentencesOf(body);
      shared = shared === undefined ? sentences : shared.intersection(sentences);
    }
    // The sentence is said under each of these filters and under none of the lists that offer a move.
    const said = [...(shared ?? [])].filter(
      (text) => !sentencesOf(plain.body).has(text) && !sentencesOf(kind.body).has(text),
    );
    expect(said, 'a sentence of every list without moves').not.toEqual([]);
  });

  test('18. a move swaps the two through the store in a transaction and comes back to the list with done=move', async () => {
    const drawn = await move(LIST, SECOND, 'up');
    expectDone(drawn, LIST, 'move');
    expect(ordered().map((each) => each.id)).toEqual([SECOND, FIRST, THIRD, SONG, PLAN]);
    expect(writes).toEqual([{ name: 'moveResource', inTransaction: true, outside: false }]);
    expectContentManage();
  });

  test('18. the redirect of a move keeps the filter the list was opened with, and its language', async () => {
    const url = expectDone(await move(`${LIST}?kind=lesson&lang=ro`, FIRST, 'down'), LIST, 'move');
    expect(url.searchParams.get('kind')).toBe('lesson');
    expect(url.searchParams.get('lang')).toBe('ro');
    expect(held(FIRST).position).toBe(2);
  });

  test('21. a move of a resource changed since is 409: nothing moves, the list drawn with the newer row', async () => {
    let before: Resource[] = [];
    const drawn = await move(LIST, SECOND, 'up', {}, () => {
      overtake(SECOND);
      before = snapshot();
    });
    expectRefused(drawn, 409, before);
    expect(said(drawn.body)).not.toBe('');
    expect(entryOf(drawn.body, SECOND)).toContain('Example title by someone else');
    expect(movesOf(drawn.body)).toContain(`${SECOND} up 10`);
  });

  test('21. a direction that is neither up nor down is 422, an id of no resource or out of form 404; nothing moves', async () => {
    const before = snapshot();
    expectRefused(await move(LIST, SECOND, 'up', { direction: 'sideways' }), 422, before);
    expectRefused(await move(LIST, SECOND, 'up', { id: NOTHING }), 404, before, 'no resource');
    expectRefused(await move(LIST, SECOND, 'up', { id: 'not-an-id' }), 404, before, 'no id');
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
// 19 and 28. A new resource
// ---------------------------------------------------------------------------------------------------------

/** The form that holds the kind, the title and the description: the new resource's, and the page's `save`. */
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
  const page = await draw(path);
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
  const page = await draw(path);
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

describe('19. a new resource', () => {
  test('19. the form asks for the kind among the four, the title and the description, each language a field', async () => {
    const drawn = await draw(NEW);
    expect(drawn.status).toBe(200);
    const form = textsForm(drawn.body);
    expect(new URL(targetOf(form, NEW), APP_ORIGIN).pathname).toBe(NEW);
    expect(offered(form, 'kind')).toEqual(expect.arrayContaining([...RESOURCE_KINDS]));
    for (const name of TEXT_FIELDS) expect(valueOf(form, name), name).toBe('');
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(ownScripts(drawn.body)).toEqual([]);
    expect(writes).toEqual([]);
  });

  test('19. created, it answers 303 to its page with done=create, the row as typed', async () => {
    const form = textsForm((await draw(NEW)).body);
    const drawn = await draw(targetOf(form, NEW), { body: bodyOf(form, GOOD) });
    expectDone(drawn, pathOf(CREATED), 'create');
    expect(held(CREATED)).toMatchObject({
      kind: 'song',
      title: { en: GOOD['title.en'], ro: GOOD['title.ro'], es: GOOD['title.es'] },
      description: {
        en: GOOD['description.en'],
        ro: GOOD['description.ro'],
        es: GOOD['description.es'],
      },
    });
    expect(writes).toEqual([{ name: 'createResource', inTransaction: true, outside: false }]);
    expectContentManage();
  });

  test('28. the texts at their limits are taken, counted in code points, and the description may be absent', async () => {
    const form = textsForm((await draw(NEW)).body);
    // Each of these characters is two UTF-16 units and one code point.
    const title = letters(TITLE_MAX, '\u{1f411}');
    const atLimit = await draw(targetOf(form, NEW), {
      body: bodyOf(form, {
        kind: 'game',
        'title.en': title,
        'description.en': letters(DESCRIPTION_MAX),
      }),
    });
    expectDone(atLimit, pathOf(CREATED), 'create');
    expect(held(CREATED).title).toEqual({ en: title });
    expect(held(CREATED).description).toEqual({ en: letters(DESCRIPTION_MAX) });

    const short = await draw(targetOf(form, NEW), {
      body: bodyOf(form, { kind: 'game', 'title.en': 'Example game' }),
    });
    expectDone(short, pathOf(CREATED), 'create');
    expect(held(CREATED).description).toBeNull();
  });

  test.each(TEXT_FAULTS)(
    '28. %s is 422: the fault beside its field, the values kept, nothing created',
    async (_name, changes, field) => {
      await expectTextRefused(NEW, changes, field);
    },
  );

  test('27. a blank English title is named at once with a Romanian one too long', async () => {
    await expectBothTitlesNamed(NEW);
  });

  test('28. a kind outside the four is 422 with the fault beside the kind, the texts kept, nothing created', async () => {
    const page = await draw(NEW);
    const form = textsForm(page.body);
    const before = snapshot();
    for (const kind of ['poem', 'constructor', '']) {
      const drawn = await draw(targetOf(form, NEW), { body: bodyOf(form, { ...GOOD, kind }) });
      expectRefused(drawn, 422, before, kind);
      const redrawn = textsForm(drawn.body);
      const beside = faultsBeside(
        { markup: page.body, control: controlIn(form, 'kind') },
        { markup: drawn.body, control: controlIn(redrawn, 'kind') },
      );
      expect(beside, kind).not.toEqual([]);
      expect(valueOf(redrawn, 'title.en'), kind).toBe(GOOD['title.en']);
    }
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

/** The checkboxes of the seasons' form, by the season each holds. */
function seasonBoxes(form: Form): Map<string, Control> {
  const boxes = form.controls.filter(
    (control) => control.type === 'checkbox' && normalId(control.value) !== undefined,
  );
  return new Map(boxes.map((box) => [box.value, box]));
}

/** What a checkbox is called: its label, and what describes it. */
function wordsOf(markup: string, control: Control): string {
  const id = control.element.attributes.get('id');
  const labels = elementsOf(markup).filter(
    (each) =>
      each.tag === 'label' &&
      ((id !== undefined && each.attributes.get('for') === id) ||
        each.outer.includes(control.element.outer)),
  );
  const described = (control.element.attributes.get('aria-describedby') ?? '').split(/\s+/);
  const notes = elementsOf(markup).filter((each) =>
    described.some((name) => name !== '' && each.attributes.get('id') === name),
  );
  return [...labels, ...notes].map((each) => textOf(each.inner)).join(' ');
}

describe('20. the page of a resource holds a form per action', () => {
  test('20. not published, with a PDF and a link: every form with the version read, and no unpublish', async () => {
    const drawn = await draw(pathOf(PLAN));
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
    expect(ownScripts(body)).toEqual([]);
  });

  test('20. published: unpublish is offered; publish and delete are not', async () => {
    const { body } = await draw(pathOf(FIRST));
    expect(formsFor(body, 'unpublish')).toHaveLength(1);
    expect(formsFor(body, 'publish')).toEqual([]);
    expect(formsFor(body, 'delete')).toEqual([]);
  });

  test('30. publish is drawn only where it would be taken; otherwise a sentence says what to do', async () => {
    const needsItem = t('resources.admin.publication.needsItem');
    const needsSeason = t('resources.admin.publication.needsSeason');
    /** Whether the page offers `publish`, and which of the two sentences it says. */
    const offered = async (id: string): Promise<[boolean, boolean, boolean]> => {
      const { body } = await draw(pathOf(id));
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
    const only = await draw(pathOf(SONG));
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
      const { body } = await draw(pathOf(id));
      expect(formsFor(body, 'item.remove').map((form) => valueOf(form, 'locale'))).toEqual(locales);
      for (const locale of RESOURCE_LOCALES) {
        expect(partText(body, locale), `${id} ${locale}`).not.toContain(reason);
      }
    }
  });

  test('20. the upload form is drawn for every language, to /upload with its locale, the version and a file', async () => {
    for (const id of [PLAN, FIRST, THIRD]) {
      const { body } = await draw(pathOf(id));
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

  test('20. a checkbox per season a resource may be tagged with, its own ticked, the one in draft marked', async () => {
    const { body } = await draw(pathOf(PLAN));
    const boxes = seasonBoxes(formFor(body, 'seasons'));
    expect([...boxes.keys()].sort()).toEqual(SEASONS.map((season) => season.id).sort());
    expect([...boxes].filter(([, box]) => box.checked).map(([id]) => id)).toEqual([OPEN]);
    for (const [id, box] of boxes) {
      const season = SEASONS.find((each) => each.id === id);
      const words = wordsOf(body, box);
      expect(words, id).toContain(season?.name.en);
      expect(/not shown until announced/i.test(words), words).toBe(season?.state === 'draft');
    }
  });

  test('20, 24. a PDF is offered from the private route with its size as the public page writes it', async () => {
    const { body } = await draw(pathOf(PLAN));
    const files = linksOf(body).filter((url) => url.pathname.startsWith(`${pathOf(PLAN)}/files/`));
    expect(files.map((url) => url.pathname)).toEqual([`${pathOf(PLAN)}/files/${PLAN_PDF}`]);
    expect(textOf(body).replace(/\s+/g, ' ')).toContain(
      sizeLabel(1_234_567, 'en').replace(/\s+/g, ' '),
    );
  });

  test('21. an id that names no resource, or is out of form, is 404 to a read and to a post; nothing is written', async () => {
    const before = snapshot();
    for (const id of [NOTHING, 'not-an-id', `${PLAN}0`, 'constructor']) {
      expect((await draw(pathOf(id))).status, `GET ${id}`).toBe(404);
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
    expectDone(drawn, pathOf(PLAN), 'save');
    expect(held(PLAN)).toMatchObject({
      kind: 'song',
      title: { en: GOOD['title.en'], ro: GOOD['title.ro'], es: GOOD['title.es'] },
      version: 7,
    });
    expect(writes).toEqual([{ name: 'updateResource', inTransaction: true, outside: false }]);
    expectContentManage();
  });

  test('21. seasons writes the ticked seasons, and none when none is ticked', async () => {
    const page = await draw(pathOf(PLAN));
    const name = seasonBoxes(formFor(page.body, 'seasons')).get(OPEN)?.name ?? '';
    expect(name).not.toBe('');
    const tagged = await submit(pathOf(PLAN), 'seasons', { [name]: [DRAFT, PAST] });
    expectDone(tagged, pathOf(PLAN), 'seasons');
    expect(held(PLAN).seasons.map((season) => season.id)).toEqual([DRAFT, PAST]);
    const none = await submit(pathOf(PLAN), 'seasons', { [name]: null });
    expectDone(none, pathOf(PLAN), 'seasons');
    expect(held(PLAN).seasons).toEqual([]);
    expect(writes.every((write) => write.inTransaction)).toBe(true);
  });

  test("21. link.set writes the address of its language and no other language's item", async () => {
    const drawn = await submit(
      pathOf(PLAN),
      'link.set',
      { url: 'https://example.org/plan-es' },
      { locale: 'es' },
    );
    expectDone(drawn, pathOf(PLAN), 'link.set');
    expect(held(PLAN).items.map((item) => [item.locale, item.url])).toEqual([
      ['en', null],
      ['ro', 'https://example.org/plan-ro'],
      ['es', 'https://example.org/plan-es'],
    ]);
  });

  test('21. publish and unpublish mark the resource', async () => {
    expectDone(await submit(pathOf(PLAN), 'publish'), pathOf(PLAN), 'publish');
    expect(held(PLAN).publishedAt).not.toBeNull();
    expectDone(await submit(pathOf(PLAN), 'unpublish'), pathOf(PLAN), 'unpublish');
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
      const line = said((await draw(`${pathOf(PLAN)}?done=${done}`)).body);
      expect(line, done).not.toBe('');
      lines.push(line);
    }
    expect(new Set(lines).size, lines.join(' | ')).toBeGreaterThan(1);
    expect(said((await draw(`${LIST}?done=move`)).body)).not.toBe('');
    expect(said((await draw(`${LIST}?done=delete`)).body)).not.toBe('');
    expect(said((await draw(`${pathOf(PLAN)}?done=nothing-of-the-kind`)).body)).toBe('');
    expect(said((await draw(`${LIST}?done=nothing-of-the-kind`)).body)).toBe('');
  });

  test('22. the page says why an upload was refused: type, stale, not_found, failed; any other value says nothing', async () => {
    const lines: string[] = [];
    for (const code of ['type', 'stale', 'not_found', 'failed']) {
      const line = said((await draw(`${pathOf(PLAN)}?error=upload.${code}`)).body);
      expect(line, code).not.toBe('');
      lines.push(line);
    }
    expect(new Set(lines).size, lines.join(' | ')).toBe(4);
    for (const error of ['upload.nothing', 'elsewhere.type', 'type']) {
      expect(said((await draw(`${pathOf(PLAN)}?error=${error}`)).body), error).toBe('');
    }
  });

  test('17. the language the page was opened in is kept by the redirect', async () => {
    const drawn = await submit(`${pathOf(PLAN)}?lang=es`, 'publish');
    expect(expectDone(drawn, pathOf(PLAN), 'publish').searchParams.get('lang')).toBe('es');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 20. What removes a file or a record for good asks first
// ---------------------------------------------------------------------------------------------------------

describe('20. item.remove of a PDF and delete ask first', () => {
  test.each<[string, Record<string, string>, string, () => boolean]>([
    ['item.remove', { locale: 'en' }, pathOf(PLAN), () => held(PLAN).items.length === 1],
    ['delete', {}, LIST, () => !rows.has(PLAN)],
  ])(
    '20. %s: the first post changes nothing and draws the question; confirm=yes acts',
    async (action, where, after, done) => {
      const before = snapshot();
      const page = await draw(pathOf(PLAN));
      const asking = formFor(page.body, action, where);
      expect(valueOf(asking, 'confirm'), 'the first form already confirms').toBeUndefined();

      const asked = await draw(targetOf(asking, pathOf(PLAN)), { body: bodyOf(asking) });
      expectRefused(asked, 200, before, 'the first post');
      expect(writes).toEqual([]);
      const confirming = formFor(asked.body, action, { ...where, confirm: 'yes' });
      expect(valueOf(confirming, 'expected')).toBe('6');

      const acted = await draw(targetOf(confirming, pathOf(PLAN)), { body: bodyOf(confirming) });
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
    expectDone(drawn, pathOf(PLAN), 'item.remove');
    expect(held(PLAN).items.map((item) => item.locale)).toEqual(['en']);
  });

  test('21. the first post of a page read before a change is 409, and no question is asked', async () => {
    for (const [action, where] of [
      ['item.remove', { locale: 'en' }],
      ['delete', {}],
    ] as const) {
      const form = formFor((await draw(pathOf(PLAN))).body, action, where);
      const newer = overtake(PLAN);
      const before = snapshot();
      const drawn = await draw(pathOf(PLAN), { body: bodyOf(form) });
      expectRefused(drawn, 409, before, action);
      expect(formsFor(drawn.body, action, { confirm: 'yes' }), action).toEqual([]);
      expect(valueOf(formFor(drawn.body, 'save'), 'expected')).toBe(String(newer.version));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. Each action's input
// ---------------------------------------------------------------------------------------------------------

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
  /** Posts `ids` as the ticked seasons of PLAN; gives the read before and the answer. */
  async function tick(
    ids: readonly string[],
  ): Promise<{ page: Drawn; drawn: Drawn; name: string }> {
    const page = await draw(pathOf(PLAN));
    const form = formFor(page.body, 'seasons');
    const name = seasonBoxes(form).get(OPEN)?.name ?? '';
    expect(name).not.toBe('');
    const drawn = await draw(pathOf(PLAN), { body: bodyOf(form, { [name]: ids }) });
    return { page, drawn, name };
  }

  const many = Array.from(
    { length: SEASONS_MAX + 1 },
    (_, index) => `5eed0097-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
  );

  test.each<[string, string[]]>([
    ['one season more than a resource takes', many],
    ['a season that does not exist', [PAST, NOTHING]],
    ['a text that is no id', [PAST, 'not-an-id']],
  ])(
    '28. %s is 422: the fault beside the seasons, the ticks kept, the tags as they were',
    async (_name, ids) => {
      const before = snapshot();
      const { page, drawn } = await tick(ids);
      expectRefused(drawn, 422, before);
      const boxBefore = seasonBoxes(formFor(page.body, 'seasons')).get(OPEN);
      const boxes = seasonBoxes(formFor(drawn.body, 'seasons'));
      const boxAfter = boxes.get(OPEN);
      if (boxBefore === undefined || boxAfter === undefined)
        throw new Error('No box of the season');
      expect(
        faultsBeside(
          { markup: page.body, control: boxBefore },
          { markup: drawn.body, control: boxAfter },
        ),
      ).not.toEqual([]);
      // The post ticked the past season in two of the cases and the open one in none.
      expect(boxAfter.checked, 'the box the post left unticked').toBe(false);
      expect(boxes.get(PAST)?.checked, 'the box the post ticked').toBe(ids.includes(PAST));
    },
  );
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
      const page = await draw(pathOf(PLAN));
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
      // Each language is a row of its own that opens (components/makers/Part.astro).
      const part = uploadForm(drawn.body, 'en').element.around.find(
        (each) => each.tag === 'details',
      );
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
      expectDone(drawn, pathOf(PLAN), 'link.set');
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
    ['seasons', PLAN, {}, {}],
    ['link.set', PLAN, { locale: 'es' }, { url: 'https://example.org/example-of-mine' }],
    ['item.remove', PLAN, { locale: 'ro' }, {}],
    ['item.remove', PLAN, { locale: 'en' }, { confirm: 'yes' }],
    ['publish', PLAN, {}, {}],
    ['unpublish', FIRST, {}, {}],
    ['delete', PLAN, {}, { confirm: 'yes' }],
  ])(
    '21. %s of %s read before a change: the newer title and version drawn, nothing of the post kept',
    async (action, id, where, changes) => {
      const form = formFor((await draw(pathOf(id))).body, action, where);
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
    expect(said((await draw(pathOf(id))).body), 'the page before the post').toBe('');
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
    const name =
      seasonBoxes(formFor((await draw(pathOf(FIRST))).body, 'seasons')).get(DRAFT)?.name ?? '';
    const before = snapshot();
    const drawn = await submit(pathOf(FIRST), 'seasons', { [name]: [DRAFT] });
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
    const form = formFor((await draw(pathOf(PLAN))).body, 'save');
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
    const form = textsForm((await draw(NEW)).body);
    expectRefused(await submit(pathOf(PLAN), 'save', GOOD), 403, before, 'save');
    expectRefused(await draw(NEW, { body: bodyOf(form, GOOD) }), 403, before, 'create');
    const moved = await move(LIST, SECOND, 'up');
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
    const form = textsForm((await draw(NEW)).body);
    const posts: [string, () => Promise<Drawn>][] = [
      ['save', () => submit(pathOf(PLAN), 'save', GOOD)],
      ['publish', () => submit(pathOf(PLAN), 'publish')],
      ['create', () => draw(NEW, { body: bodyOf(form, GOOD) })],
      ['move', () => move(LIST, SECOND, 'up')],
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
    expectDone(result, pathOf(FIRST), 'unpublish');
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
