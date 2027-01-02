// The page editor in the place Website (docs/slices/P1-04.md, part 2; docs/slices/P1-22.md, 3.8; docs/slices/P1-23.md,
// section 4), drawn with the container API: `/website/[key]` is read, and its forms post to `/admin/pages/[key]`, with
// stand-ins of the store of packages/content (`getDraft`, `currentRevision`, `openDraft`, `saveDraft`, `discardDraft`,
// `restoreRevision`, `history`), of `publishPage` and of the transaction under a context. Each action is read from the
// forms the editor draws and posted as a browser posts it. A change is made by `saveDraft` with the whole list of
// blocks, built from the draft as read and the one change; the page leaves `?done=<action>` and the place it was in for
// the middleware's 303; a refusal draws the editor again with its status. Publishing runs on a connection outside a
// transaction, and its `record` writes one audit entry `page.publish` that names the revision by its id and holds no
// text of the page (acceptance test 36). The save of what is typed (`/admin/pages/[key]/save`) answers in JSON. The rows
// of the manifest are read against what ruling 30 gives each persona (acceptance test 32; the route matrix test runs
// every entry). The integration test (page-editor.integration.test.ts) runs the same editor over HTTP against the
// database. The last groups hold the lead's rulings after the review of part 2: the cap of a post (45), a field posted
// twice (47), a fault on the control the summary leads to and the list's refusals (49) and the one-line sentences (50).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, expectedAccess, PERSONAS, TARGET_A } from '@platform/core/access/harness';
import { ORGANISATION } from '@platform/core/access/scopes';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { parseBlocks, textsOf, type Block, type PageKey } from '@platform/content/blocks';
import { BLOCKS_MAX_BYTES, RICH_TEXT_MAX } from '@platform/content/limits';
import { ContentError, NotWithdrawnError } from '@platform/content/errors';
import { publishPage } from '@platform/content/publish';
import { cancelSchedule, type PageSchedule, readSchedule } from '@platform/content/schedule';
import {
  currentRevision,
  discardDraft,
  getDraft,
  getRevision,
  openDraft,
  type OpenedDraft,
  restoreRevision,
  type Revision,
  saveDraft,
} from '@platform/content/store';
import { readPageVisits } from '@platform/db/reports/statistics';
import { findSecrets } from '@platform/season/teams/secret';

import { PAGE_FORM_MAX_BYTES } from '../src/components/page-editor/actions.ts';
import { baseOf } from '../src/components/page-editor/base.ts';
import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { routeOf } from '../src/routes.ts';
import HistoryPage from '../src/pages/admin/pages/[key]/history.astro';
import PostPage from '../src/pages/admin/pages/[key]/index.astro';
import PreviewPage from '../src/pages/admin/pages/[key]/preview.astro';
import { POST as SAVE } from '../src/pages/admin/pages/[key]/save.ts';
import OldListPage from '../src/pages/admin/pages/index.astro';
import EditorPage from '../src/pages/website/[key]/index.astro';
import ListPage from '../src/pages/website/index.astro';
import { loadSettings } from '../src/settings.ts';
import { FORM_MAX_BYTES } from '../src/staff.ts';

/**
 * The stand-ins: a connection that answers every statement with no row, a second one that the pool hands
 * out outside a transaction, and whether a transaction under a context is running.
 */
const standIn = vi.hoisted(() => {
  const empty = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  /** What the versions of the page are read as: no other statement is answered with a row. */
  const versions: { rows: unknown[] } = { rows: [] };
  const query = (text: unknown): Promise<{ rows: unknown[]; rowCount: number }> =>
    Promise.resolve({
      rows: String(text).includes('published_by') ? versions.rows : [],
      rowCount: 0,
    });
  const client = { query, release: (): void => undefined };
  const connected = { query: empty, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof connected> => Promise.resolve(connected),
    query: empty,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, connected, pool, versions, inTransaction: false };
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

vi.mock('@platform/content/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    getDraft: vi.fn(),
    getRevision: vi.fn(),
    currentRevision: vi.fn(),
    openDraft: vi.fn(),
    saveDraft: vi.fn(),
    discardDraft: vi.fn(),
    restoreRevision: vi.fn(),
  };
});

vi.mock('@platform/content/publish', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, publishPage: vi.fn() };
});

vi.mock('@platform/content/schedule', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readSchedule: vi.fn(), cancelSchedule: vi.fn() };
});

vi.mock('@platform/db/reports/statistics', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readPageVisits: vi.fn() };
});

vi.mock('@platform/season/teams/secret', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, findSecrets: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const KEY: PageKey = 'about';
/** Where the editor of the page is read, and where its forms post. */
const PATH = `/website/${KEY}`;
const POSTS = `/admin/pages/${KEY}`;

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

const HERO = 'bexamplehr1';
const TEXT = 'bexampletx1';
const QUESTIONS = 'bexampleqs1';

/** The draft's blocks as the store gives them: every text in the three languages. */
function blocks(): Block[] {
  return [
    {
      key: HERO,
      type: 'hero',
      headline: { en: 'Example headline', ro: 'Titlu exemplu', es: 'Titular ejemplo' },
      sentence: {
        en: 'An example sentence.',
        ro: 'O propoziție exemplu.',
        es: 'Una frase de ejemplo.',
      },
    },
    {
      key: TEXT,
      type: 'rich_text',
      body: {
        en: 'Example words of the page.',
        ro: 'Cuvinte exemplu ale paginii.',
        es: 'Palabras de ejemplo de la página.',
      },
    },
    {
      key: QUESTIONS,
      type: 'questions',
      heading: { en: 'Example questions', ro: 'Întrebări exemplu', es: 'Preguntas de ejemplo' },
      items: [
        {
          question: { en: 'Example question?', ro: 'Întrebare exemplu?', es: '¿Pregunta ejemplo?' },
          answer: { en: 'Example answer.', ro: 'Răspuns exemplu.', es: 'Respuesta de ejemplo.' },
        },
      ],
    },
  ];
}

const DRAFT_ID = '5eed0098-0000-4000-8000-000000000001';
const VERSION = 7;

function draft(overrides: Partial<Revision> = {}): Revision {
  return {
    id: DRAFT_ID,
    pageKey: KEY,
    number: 2,
    status: 'draft',
    version: VERSION,
    blocks: blocks(),
    leftOut: [],
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
    updatedAt: new Date('2026-12-02T09:00:00.000Z'),
    publishedAt: null,
    ...overrides,
  };
}

function published(): Revision {
  return draft({
    id: '5eed0098-0000-4000-8000-000000000002',
    number: 1,
    status: 'published',
    version: 1,
    publishedAt: new Date('2026-11-01T09:00:00.000Z'),
  });
}

/** The blocks as the store writes them: a text without words is none. */
function stored(blocks: unknown): Block[] {
  const parsed = parseBlocks(blocks, 'draft');
  if ('errors' in parsed) throw new ContentError('invalid', parsed.errors);
  return parsed.blocks;
}

/** A version as the sheet of the versions reads it. */
function versionRow(revision: Revision, by?: string): Record<string, unknown> {
  return {
    number: revision.number,
    status: revision.status,
    blocks: revision.blocks,
    updated_at: revision.updatedAt,
    published_at: revision.publishedAt,
    published_by: by ?? null,
  };
}

function opened(notCarried: OpenedDraft['notCarried'] = []): OpenedDraft {
  return { ...draft(), notCarried };
}

/** Each context a transaction was opened with, in turn. */
let contexts: unknown[] = [];

beforeEach(() => {
  contexts = [];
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
  vi.mocked(getDraft).mockResolvedValue(draft());
  vi.mocked(currentRevision).mockResolvedValue(published());
  vi.mocked(getRevision).mockImplementation((_client, _key, number) =>
    Promise.resolve(number === 1 ? published() : number === 2 ? draft() : null),
  );
  standIn.versions.rows = [versionRow(draft()), versionRow(published())];
  vi.mocked(openDraft).mockResolvedValue(opened());
  vi.mocked(saveDraft).mockImplementation((_client, input) =>
    Promise.resolve(draft({ blocks: stored(input.blocks), version: VERSION + 1 })),
  );
  vi.mocked(discardDraft).mockResolvedValue(undefined);
  vi.mocked(restoreRevision).mockResolvedValue(opened());
  vi.mocked(publishPage).mockResolvedValue({
    revision: { ...draft(), status: 'published', publishedAt: new Date() },
    published: [],
    withdrawn: [],
    notWithdrawn: [],
  });
  vi.mocked(readSchedule).mockResolvedValue(null);
  vi.mocked(cancelSchedule).mockResolvedValue(false);
  vi.mocked(findSecrets).mockResolvedValue([]);
  vi.mocked(readPageVisits).mockResolvedValue(new Map());
});

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/** The request of a read of `path`, or of a post of `body` there as a browser sends a form. */
function requestOf(path: string, body: URLSearchParams | undefined): Request {
  const url = new URL(path, APP_ORIGIN);
  if (body === undefined) return new Request(url);
  const text = body.toString();
  const headers = new Headers({
    'content-type': 'application/x-www-form-urlencoded',
    'content-length': String(Buffer.byteLength(text, 'utf8')),
    origin: APP_ORIGIN,
  });
  return new Request(url, { method: 'POST', headers, body: text });
}

function localsNow(): App.Locals {
  return {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
}

/** The answer of the editor to a read of `path`, or of the address its forms post to, to a post of `body`. */
async function draw(
  options: {
    page?: typeof EditorPage;
    path?: string;
    key?: string;
    body?: URLSearchParams;
  } = {},
): Promise<Drawn> {
  const { key = KEY, body } = options;
  const posts = body !== undefined;
  const path = options.path ?? (posts ? `/admin/pages/${key}` : `/website/${key}`);
  const locals = localsNow();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    options.page ?? (posts ? PostPage : EditorPage),
    { request: requestOf(path, body), params: { key }, locals, partial: false },
  );
  return {
    status: response.status,
    headers: response.headers,
    body: await response.text(),
    seeOther: locals.seeOther,
  };
}

/** What the save of a part while somebody types answers to `body`. */
async function typed(body: URLSearchParams, key: string = KEY): Promise<[number, unknown]> {
  const path = `/admin/pages/${key}/save`;
  const context = {
    request: requestOf(path, body),
    url: new URL(path, APP_ORIGIN),
    params: { key },
    cookies: { get: () => undefined },
    locals: localsNow(),
  };
  const response = await SAVE(context as unknown as Parameters<typeof SAVE>[0]);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return [response.status, await response.json()];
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

interface Control {
  tag: string;
  attributes: Map<string, string>;
  value: string;
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  const controls: Control[] = [];
  const pattern = new RegExp(
    `<(input|button)\\b${ATTRIBUTES}>|<(select)\\b([^>]*)>([\\s\\S]*?)</select>|<(textarea)\\b([^>]*)>([\\s\\S]*?)</textarea>`,
    'gi',
  );
  for (const match of markup.matchAll(pattern)) {
    if (match[1] !== undefined) {
      const attributes = attributesOf(match[2] ?? '');
      controls.push({
        tag: match[1].toLowerCase(),
        attributes,
        value: attributes.get('value') ?? '',
      });
    } else if (match[3] !== undefined) {
      const options = [...(match[5] ?? '').matchAll(/<option\b([^>]*)>/gi)].map((option) =>
        attributesOf(option[1] ?? ''),
      );
      const chosen = options.find((option) => option.has('selected')) ?? options[0];
      controls.push({
        tag: 'select',
        attributes: attributesOf(match[4] ?? ''),
        value: chosen?.get('value') ?? '',
      });
    } else if (match[6] !== undefined) {
      controls.push({
        tag: 'textarea',
        attributes: attributesOf(match[7] ?? ''),
        value: decoded((match[8] ?? '').replace(/^\r?\n/, '')),
      });
    }
  }
  return controls;
}

function formsOf(markup: string): Form[] {
  return [...markup.matchAll(new RegExp(`<form\\b${ATTRIBUTES}>([\\s\\S]*?)</form>`, 'gi'))].map(
    (match) => {
      const inner = match[2] ?? '';
      return {
        attributes: attributesOf(match[1] ?? ''),
        markup: inner,
        controls: controlsOf(inner),
      };
    },
  );
}

/** The value of the control `name` of a form; `undefined` when it has none. */
function valueOf(form: Form, name: string): string | undefined {
  return form.controls.find((control) => control.attributes.get('name') === name)?.value;
}

/** The forms that post `action`, the ones `where` picks; fails unless there is exactly one. */
function formFor(markup: string, action: string, where?: (form: Form) => boolean): Form {
  const found = formsOf(markup).filter(
    (form) => valueOf(form, 'action') === action && (where?.(form) ?? true),
  );
  const [form, ...others] = found;
  if (form === undefined || others.length > 0) {
    throw new Error(`${String(found.length)} forms post ${action}, not one`);
  }
  return form;
}

/** What a browser posts from `form`: its controls with their values, then `changes` over them. */
function bodyOf(form: Form, changes: Record<string, string | null> = {}): URLSearchParams {
  const body = new URLSearchParams();
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (name === undefined || control.attributes.has('form')) continue;
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    if (type === 'submit' || type === 'file') continue;
    if ((type === 'checkbox' || type === 'radio') && !control.attributes.has('checked')) continue;
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    if (value !== null) body.append(name, value);
  }
  return body;
}

/** The editor with the part `part` open, in the language `text` when it is not English. */
function partPath(part: string, text?: 'ro' | 'es'): string {
  return `${PATH}?part=${part}${text === undefined ? '' : `&text=${text}`}`;
}

/** Reads the editor with the part `part` open, or the list of the parts, and posts the form of `action`. */
async function submit(
  action: string,
  changes: Record<string, string | null> = {},
  part?: string,
): Promise<{ drawn: Drawn; form: Form }> {
  const page = await draw({ path: part === undefined ? PATH : partPath(part) });
  expect(page.status, `the read before ${action}`).toBe(200);
  const form = formFor(page.body, action);
  return { drawn: await draw({ body: bodyOf(form, changes) }), form };
}

/** The form that asks for a publication, and its post with the answer `yes`. */
async function publish(changes: Record<string, string | null> = {}): Promise<Drawn> {
  const page = await draw({ path: `${PATH}?show=publish` });
  return draw({ body: bodyOf(formFor(page.body, 'publish'), { confirm: 'yes', ...changes }) });
}

/** The text of the elements of `role`; empty when there is none. */
function roleText(markup: string, role: string): string {
  return [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The text of the element whose id is `id`. */
function textOfId(markup: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<(\\w+)\\b[^>]*\\bid="${escaped}"[^>]*>([\\s\\S]*?)</\\1>`).exec(
    markup,
  );
  return textOf(match?.[2] ?? '');
}

/** The path and the parameters of what the page left for the 303. */
function redirectOf(drawn: Drawn): URL {
  if (drawn.seeOther === undefined) throw new Error(`No redirect was left (${drawn.status})`);
  return new URL(drawn.seeOther, APP_ORIGIN);
}

/** The blocks `saveDraft` was given at its only call. */
function savedBlocks(): Block[] {
  expect(saveDraft).toHaveBeenCalledTimes(1);
  const [, input] = vi.mocked(saveDraft).mock.calls[0] ?? [];
  return (input?.blocks ?? []) as Block[];
}

const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// 32. The rows of the manifest (ruling 30; docs/slices/P1-23.md, section 4)
// ---------------------------------------------------------------------------------------------------------

describe('32. the rows of the editor in the manifest', () => {
  const ROWS: readonly [string, readonly string[]][] = [
    ['/website', ['GET']],
    ['/website/[key]', ['GET']],
    ['/admin/pages', ['GET']],
    ['/admin/pages/[key]', ['GET', 'POST']],
    ['/admin/pages/[key]/canvas', ['GET']],
    ['/admin/pages/[key]/save', ['POST']],
    ['/admin/pages/[key]/opening', ['GET', 'POST']],
    ['/admin/pages/[key]/upload', ['POST']],
    ['/admin/pages/[key]/preview', ['GET']],
    ['/admin/pages/[key]/history', ['GET']],
    ['/admin/pages/files/[asset]/[width].[format]', ['GET']],
  ];

  test('30. each row takes its methods only, each guarded by content.manage for the organisation', () => {
    for (const [pattern, methods] of ROWS) {
      const entry = routeOf(pattern);
      expect(entry, pattern).toBeDefined();
      expect(Object.keys(entry?.methods ?? {}).sort(), pattern).toEqual([...methods].sort());
      for (const method of methods) {
        const guard = (entry?.methods as Record<string, unknown>)[method] as
          | {
              kind: string;
              permission?: string;
              target?: (params: object) => unknown;
              holds?: unknown[];
            }
          | undefined;
        expect(guard?.kind, `${method} ${pattern}`).toBe('permission');
        expect(guard?.permission, `${method} ${pattern}`).toBe('content.manage');
        expect(guard?.holds ?? [], `${method} ${pattern}`).toEqual([]);
        // The organisation, whatever the address names.
        expect(guard?.target?.({ key: KEY, season: TARGET_A.season }), pattern).toEqual(
          ORGANISATION,
        );
      }
    }
  });

  test('32. the plan gives content.manage for the organisation to the four roles of decision 22, and to no one else', () => {
    const allowed = PERSONAS.filter(
      (who) => expectedAccess(who, 'content.manage', ORGANISATION).allowed,
    ).map((who) => who.name);
    expect(allowed.sort()).toEqual(
      ['coordinator of the organisation', 'director', 'editor', 'system admin'].sort(),
    );
    // A Coordinator of one season edits no page, in its own season or any other.
    for (const name of ['coordinator of season A', 'coordinator of season B']) {
      const who = PERSONAS.find((persona) => persona.name === name);
      expect(who, name).toBeDefined();
      if (who !== undefined) {
        expect(expectedAccess(who, 'content.manage', ORGANISATION).allowed, name).toBe(false);
      }
    }
  });

  test('P1-23. the old addresses lead on to Website in one step, with the part, the version and the language they named', async () => {
    const leads: readonly [typeof EditorPage, string, string][] = [
      [OldListPage, '/admin/pages?lang=ro', '/website?lang=ro'],
      [PostPage, `${POSTS}?part=${TEXT}&text=ro`, `${PATH}?part=${TEXT}&text=ro`],
      [HistoryPage, `${POSTS}/history?lang=es`, `${PATH}?show=versions&lang=es`],
      [PreviewPage, `${POSTS}/preview?revision=1&lang=ro&editor=es`, ''],
    ];
    for (const [page, path, to] of leads) {
      const drawn = await draw({ page, path });
      expect(drawn.seeOther, path).toBeDefined();
      if (to !== '') expect(drawn.seeOther, path).toBe(to);
    }
    const preview = redirectOf(
      await draw({
        page: PreviewPage,
        path: `${POSTS}/preview?revision=1&lang=ro&editor=es`,
      }),
    );
    expect(preview.pathname).toBe(PATH);
    expect(Object.fromEntries(preview.searchParams)).toEqual({
      show: 'versions',
      version: '1',
      text: 'ro',
      lang: 'es',
    });
    expect(getDraft).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// The editor, read
// ---------------------------------------------------------------------------------------------------------

/** The parts of the list, each by the address it opens. */
function partsOf(markup: string): string[] {
  const list = /<ul\b[^>]*class="wb-parts"[^>]*>([\s\S]*?)<\/ul>/.exec(markup)?.[1] ?? '';
  return [...list.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map(
    (match) => new URL(decoded(match[1] ?? ''), APP_ORIGIN).searchParams.get('part') ?? '',
  );
}

/** The names of the controls of a form a person sees, in the order of the page. */
function drawnNames(form: Form): string[] {
  return form.controls
    .filter((control) => control.tag !== 'button' && control.attributes.get('type') !== 'hidden')
    .flatMap((control) => control.attributes.get('name') ?? []);
}

describe('31. the editor, read', () => {
  test('31. reads under content.manage, lists the parts, and draws the fields of the part that is open', async () => {
    const list = await draw();
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toContain('no-store');
    expect(list.headers.get('x-robots-tag')).toContain('noindex');
    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts as {
      actor?: { person: string; purpose: string; permissions: string[] };
    }[]) {
      expect(context.actor?.person).toBe(ACTOR.person);
      // The visits are read under their own permission, in a transaction of their own.
      expect(['content.manage', 'statistics.visits']).toContain(context.actor?.purpose);
    }
    expect(partsOf(list.body)).toEqual([HERO, TEXT, QUESTIONS]);
    // No part is open, so there is nothing to save.
    expect(formsOf(list.body).filter((form) => valueOf(form, 'action') === 'save')).toEqual([]);
    for (const key of [HERO, TEXT, QUESTIONS]) {
      const drawn = await draw({ path: partPath(key) });
      const save = formFor(drawn.body, 'save');
      expect(valueOf(save, 'block'), key).toBe(key);
      expect(valueOf(save, 'expected'), key).toBe(String(VERSION));
      expect(save.attributes.get('action'), key).toMatch(new RegExp(`^${POSTS}\\?`));
    }
    expect(formsOf(list.body).some((form) => valueOf(form, 'action') === 'open')).toBe(false);
  });

  test('P1-22, 3.8. one language is written at a time, and the others are sent along as they are stored', async () => {
    const english = formFor((await draw({ path: partPath(QUESTIONS) })).body, 'save');
    expect(drawnNames(english)).toEqual(
      expect.arrayContaining(['heading.en', 'items.0.question.en', 'items.0.answer.en']),
    );
    expect(drawnNames(english).filter((name) => !name.endsWith('.en'))).toEqual([]);
    const romanian = formFor((await draw({ path: partPath(QUESTIONS, 'ro') })).body, 'save');
    expect(drawnNames(romanian)).toEqual([
      'heading.ro',
      'items.0.question.ro',
      'items.0.answer.ro',
    ]);
    for (const form of [english, romanian]) {
      expect(valueOf(form, 'items.0.question.ro')).toBe('Întrebare exemplu?');
      expect(valueOf(form, 'heading.es')).toBe('Preguntas de ejemplo');
      expect(valueOf(form, 'heading.en')).toBe('Example questions');
    }
  });

  test('P1-22, 3.8. without a draft the page that is on the site is written in, with no version, and nothing waits to be published', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const drawn = await draw({ path: partPath(TEXT) });
    expect(drawn.status).toBe(200);
    expect(valueOf(formFor(drawn.body, 'save'), 'expected')).toBe('');
    // The way to publish is there for the script to show after the first save, and no question is drawn.
    expect(drawn.body).toMatch(/<span\b[^>]*class="wb-publish"[^>]*\bhidden/);
    const asked = await draw({ path: `${PATH}?show=publish` });
    expect(formsOf(asked.body).filter((form) => valueOf(form, 'action') === 'publish')).toEqual([]);
  });

  test('a page without a part is drawn with the way to add one, and its question before it is published', async () => {
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [] }));
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    expect(formsOf(drawn.body).map((form) => valueOf(form, 'action'))).toContain('add');
    expect((await draw({ path: `${PATH}?show=publish` })).status).toBe(200);
  });

  test('30. a key that is no page key is 404, and nothing is read', async () => {
    for (const key of ['nothing', 'apply', 'HOME']) {
      const drawn = await draw({ key });
      expect(drawn.status, key).toBe(404);
      expect(textOf(drawn.body), key).toContain(t('content.refused.not_found'));
      const posted = await draw({ key, body: new URLSearchParams({ action: 'open' }) });
      expect(posted.status, key).toBe(404);
      expect(posted.seeOther, key).toBeUndefined();
    }
    expect(getDraft).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
  });

  test('32. ?done=<action> is said in a status region in the words of content.done; an unknown done says nothing', async () => {
    for (const action of ['add', 'move', 'remove', 'discard', 'restore', 'publish', 'schedule']) {
      const drawn = await draw({ path: `${PATH}?done=${action}` });
      expect(roleText(drawn.body, 'status'), action).toContain(
        t(`content.done.${action}` as Parameters<typeof t>[0]),
      );
    }
    // What was saved a moment ago is said by its hour, in the line of the title.
    const saved = await draw({ path: `${PATH}?done=save` });
    expect(roleText(saved.body, 'status')).not.toContain(t('content.done.save'));
    expect(textOf(saved.body)).toContain(`${t('website.saved')} 2 Dec`);
    const unknown = await draw({ path: `${PATH}?done=drop` });
    expect(roleText(unknown.body, 'status')).toBe('');
    expect(textOf(unknown.body)).not.toContain('drop');
  });

  test('P1-23. the page in the middle is the frame of the canvas, with the part, the language and no script of its own', async () => {
    const drawn = await draw({ path: partPath(TEXT, 'ro') });
    const frame = attributesOf(/<iframe\b([^>]*)>/.exec(drawn.body)?.[1] ?? '');
    const source = new URL(frame.get('src') ?? '', APP_ORIGIN);
    expect(source.pathname).toBe(`${POSTS}/canvas`);
    expect(Object.fromEntries(source.searchParams)).toEqual({ part: TEXT, text: 'ro' });
    expect((frame.get('sandbox') ?? '').split(' ').sort()).toEqual([
      'allow-same-origin',
      'allow-top-navigation-by-user-activation',
    ]);
    expect(frame.get('title')).toBe(t('content.page.about'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// 31. The actions
// ---------------------------------------------------------------------------------------------------------

/** A post of `fields` with the version of the draft, as a page drawn before would send it. */
const posting = (fields: Record<string, string>): URLSearchParams =>
  new URLSearchParams({ expected: String(VERSION), ...fields });

describe('31. each action changes the draft through the store, and leaves ?done for the 303', () => {
  test('31. open: openDraft with the key and the person; ?done=open', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const drawn = await draw({ body: new URLSearchParams({ action: 'open' }) });
    expect(openDraft).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(openDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({ key: KEY, personId: ACTOR.person });
    const location = redirectOf(drawn);
    expect(location.pathname).toBe(PATH);
    expect(location.searchParams.get('done')).toBe('open');
    expect(location.searchParams.get('left') ?? '').toBe('');
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('31. open carries notCarried as ?left, the pairs in form only, at most 30', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const many = Array.from({ length: 35 }, (_, index) => ({
      key: `bmany${String(index).padStart(6, '0')}`,
      type: 'rich_text',
    }));
    vi.mocked(openDraft).mockResolvedValue(
      opened([
        { key: 'bleftout001', type: 'people' },
        { key: '', type: '' },
        { key: 'bleftout002', type: '' },
        ...many,
      ]),
    );
    const drawn = await draw({ body: new URLSearchParams({ action: 'open' }) });
    const left = (redirectOf(drawn).searchParams.get('left') ?? '').split(',');
    expect(left[0]).toBe('bleftout001:people');
    expect(left).not.toContain(':');
    expect(left.some((pair) => pair.startsWith('bleftout002'))).toBe(false);
    expect(left.length).toBeLessThanOrEqual(30);
    for (const pair of left) expect(pair).toMatch(/^b[a-z0-9]{10}:[a-z_]+$/);
  });

  test('a part of the draft the library no longer takes is named, since a save leaves it out; each is named once', async () => {
    vi.mocked(getDraft).mockResolvedValue(
      draft({ leftOut: [{ key: 'bleftout001', type: 'example_part' }] }),
    );
    for (const path of [PATH, `${PATH}?left=bleftout001:example_part`]) {
      const words = textOf((await draw({ path })).body);
      expect(words, path).toContain(t('content.left.notCarried'));
      expect(words.split('bleftout001'), path).toHaveLength(2);
    }
    vi.mocked(getDraft).mockResolvedValue(draft());
    expect(textOf((await draw()).body)).not.toContain(t('content.left.notCarried'));
  });

  test('31. save: saveDraft with the whole list, the one block changed by its fields, against the draft as read', async () => {
    const { drawn } = await submit(
      'save',
      { 'body.en': 'Example words, changed.', 'body.es': 'Palabras, cambiadas.' },
      TEXT,
    );
    const [client, input] = vi.mocked(saveDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input?.key).toBe(KEY);
    expect(input?.expected).toBe(VERSION);
    expect(input?.personId).toBe(ACTOR.person);
    const [hero, text, questions] = blocks();
    expect(savedBlocks()).toEqual([
      hero,
      {
        ...text,
        body: {
          en: 'Example words, changed.',
          ro: 'Cuvinte exemplu ale paginii.',
          es: 'Palabras, cambiadas.',
        },
      },
      questions,
    ]);
    const location = redirectOf(drawn);
    expect(location.pathname).toBe(PATH);
    // The browser comes back to the part it was written in.
    expect(Object.fromEntries(location.searchParams)).toEqual({ part: TEXT, done: 'save' });
  });

  test('31. save: an item field named by its dotted path changes that item only', async () => {
    await submit('save', { 'items.0.answer.ro': 'Un alt răspuns.' }, QUESTIONS);
    const saved = savedBlocks();
    const [hero, text, questions] = blocks();
    expect(saved.slice(0, 2)).toEqual([hero, text]);
    expect(saved[2]).toEqual({
      ...questions,
      items: [
        {
          question: { en: 'Example question?', ro: 'Întrebare exemplu?', es: '¿Pregunta ejemplo?' },
          answer: { en: 'Example answer.', ro: 'Un alt răspuns.', es: 'Respuesta de ejemplo.' },
        },
      ],
    });
  });

  test('P1-22, 3.8. the first save of a page without a draft opens one, and what it could not carry is named', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    vi.mocked(openDraft).mockResolvedValue(opened([{ key: 'bleftout001', type: 'people' }]));
    const { drawn } = await submit('save', { 'body.en': 'Example first words.' }, TEXT);
    expect(vi.mocked(openDraft).mock.calls.map(([, input]) => input)).toEqual([
      { key: KEY, personId: ACTOR.person },
    ]);
    expect(savedBlocks()[1]).toMatchObject({ key: TEXT, body: { en: 'Example first words.' } });
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION);
    expect(redirectOf(drawn).searchParams.get('left')).toBe('bleftout001:people');
  });

  test('P2-10. a change of the draft takes its hour away', async () => {
    const changes: readonly [string, Record<string, string>][] = [
      ['save', { block: TEXT, 'body.en': 'Example words.' }],
      ['add', { type: 'rich_text', after: TEXT }],
      ['place', { block: TEXT, beside: QUESTIONS }],
      ['remove', { block: TEXT, confirm: 'yes' }],
      ['restore', { number: '1', confirm: 'yes' }],
    ];
    for (const [action, fields] of changes) {
      vi.mocked(cancelSchedule).mockClear();
      const drawn = await draw({ body: posting({ action, ...fields }) });
      expect(drawn.seeOther, action).toBeDefined();
      expect(vi.mocked(cancelSchedule).mock.calls, action).toEqual([[standIn.client, KEY]]);
    }
  });

  test('31. add: a block of the type after the last one, under a new key of prefix b, its fields empty, and it is opened', async () => {
    const { drawn, form } = await submit('add', { type: 'steps' });
    expect(valueOf(form, 'after')).toBe(QUESTIONS);
    const saved = savedBlocks();
    expect(saved).toHaveLength(4);
    expect(saved.slice(0, 3)).toEqual(blocks());
    const added = saved[3];
    expect(added?.type).toBe('steps');
    expect(added?.key).toMatch(/^b[a-z0-9]{10}$/);
    expect([HERO, TEXT, QUESTIONS]).not.toContain(added?.key);
    if (added !== undefined) {
      for (const [path, value] of textsOf(added)) {
        expect(value, path).toEqual({ en: '' });
      }
    }
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION);
    expect(Object.fromEntries(redirectOf(drawn).searchParams)).toEqual({
      part: added?.key,
      done: 'add',
    });
  });

  test('31. add: after a named block, and first when none is named', async () => {
    await draw({ body: posting({ action: 'add', type: 'steps', after: TEXT }) });
    expect(savedBlocks().map(({ type }) => type)).toEqual([
      'hero',
      'rich_text',
      'steps',
      'questions',
    ]);
    vi.mocked(saveDraft).mockClear();
    await draw({ body: posting({ action: 'add', type: 'rich_text', after: '' }) });
    expect(savedBlocks()[0]?.type).toBe('rich_text');
    expect(savedBlocks().slice(1)).toEqual(blocks());
  });

  /** Three parts that move: the hero stays first (decision 6), so there is none here. */
  function movable(): [Block, Block, Block] {
    const [, text, questions] = blocks();
    const other: Block = {
      key: 'bexampletx2',
      type: 'rich_text',
      body: { en: 'Example more words.' },
    };
    if (text === undefined || questions === undefined) throw new Error('The fixture lacks a block');
    return [text, questions, other];
  }

  test('P1-22, 3.8. a part is moved up and down by the buttons at the foot of its fields', async () => {
    const [text, questions, other] = movable();
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [text, questions, other] }));
    const page = await draw({ path: partPath(QUESTIONS) });
    const moves = formsFor(page.body, 'place', moving);
    expect(moves.map((form) => textOf(form.markup))).toEqual([
      t('content.button.up'),
      t('content.button.down'),
    ]);
    const [up, down] = moves;
    if (up === undefined || down === undefined) throw new Error('A move is not drawn');
    const moved = await draw({ body: bodyOf(up) });
    expect(savedBlocks()).toEqual([questions, text, other]);
    // Whoever puts the parts in order stays with their list.
    expect(Object.fromEntries(redirectOf(moved).searchParams)).toEqual({ done: 'move' });
    vi.mocked(saveDraft).mockClear();
    await draw({ body: bodyOf(down) });
    expect(savedBlocks()).toEqual([text, other, questions]);
  });

  test('P1-22, 3.8. a part let go on another takes its place, from above and from below', async () => {
    const [text, questions, other] = movable();
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [text, questions, other] }));
    const page = await draw();
    const place = formFor(page.body, 'place');
    expect(place.attributes.get('id')).toBe('place');
    // The script gives the part in hand; the button of the part it is let go on gives the other.
    for (const [block, beside, order] of [
      [text.key, other.key, [questions, other, text]],
      [other.key, text.key, [other, text, questions]],
    ] as const) {
      vi.mocked(saveDraft).mockClear();
      await draw({ body: bodyOf(place, { block, beside }) });
      expect(savedBlocks()).toEqual(order);
    }
    vi.mocked(saveDraft).mockClear();
    const itself = await draw({ body: bodyOf(place, { block: text.key, beside: text.key }) });
    expect(itself.seeOther).toBeDefined();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('31. move: a block one place up, and one place down', async () => {
    const [text, questions, other] = movable();
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [text, questions, other] }));
    const up = await draw({
      body: posting({ action: 'move', block: QUESTIONS, direction: 'up' }),
    });
    expect(savedBlocks()).toEqual([questions, text, other]);
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION);
    expect(redirectOf(up).searchParams.get('done')).toBe('move');
    vi.mocked(saveDraft).mockClear();
    await draw({ body: posting({ action: 'move', block: QUESTIONS, direction: 'down' }) });
    expect(savedBlocks()).toEqual([text, other, questions]);
  });

  test('P1-22, 3.8. remove: the first post asks by the name of the part; with confirm=yes the block is gone, the others in their order', async () => {
    const asked = await submit('remove', {}, TEXT);
    expect(saveDraft).not.toHaveBeenCalled();
    expect(asked.drawn.seeOther).toBeUndefined();
    expect(asked.drawn.status).toBe(200);
    expect(textOf(asked.drawn.body)).toContain(
      t('website.remove.title', { part: t('content.type.rich_text') }),
    );
    const question = formsOf(asked.drawn.body).filter(
      (form) =>
        valueOf(form, 'action') === 'remove' &&
        form.controls.some((control) => control.attributes.get('name') === 'confirm'),
    );
    expect(question).toHaveLength(1);
    const [form] = question;
    if (form === undefined) throw new Error('No question is drawn');
    const drawn = await draw({ body: bodyOf(form, { confirm: 'yes' }) });
    const [hero, , questions] = blocks();
    expect(savedBlocks()).toEqual([hero, questions]);
    expect(Object.fromEntries(redirectOf(drawn).searchParams)).toEqual({ done: 'remove' });
  });

  test('31. discard: it asks and changes nothing; with confirm=yes, discardDraft against expected', async () => {
    for (const asked of [
      await draw({ path: `${PATH}?show=discard` }),
      await draw({ body: posting({ action: 'discard' }) }),
    ]) {
      expect(asked.seeOther).toBeUndefined();
      expect(asked.status).toBe(200);
      expect(textOf(asked.body)).toContain(t('website.discard.title'));
    }
    expect(discardDraft).not.toHaveBeenCalled();
    const page = await draw({ path: `${PATH}?show=discard` });
    const confirmed = await draw({
      body: bodyOf(formFor(page.body, 'discard'), { confirm: 'yes' }),
    });
    expect(discardDraft).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(discardDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({ key: KEY, expected: VERSION });
    expect(redirectOf(confirmed).searchParams.get('done')).toBe('discard');
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('31. restore over a draft: the first post asks and changes nothing; with confirm=yes, restoreRevision of the number', async () => {
    const asked = await draw({
      path: `${POSTS}?show=versions&version=1`,
      body: bodyOf(await restoreForm()),
    });
    expect(restoreRevision).not.toHaveBeenCalled();
    expect(asked.seeOther).toBeUndefined();
    expect(asked.status).toBe(200);
    const [before = ''] = t('website.restore.title', { date: '\u0001' }).split('\u0001');
    expect(textOf(asked.body)).toContain(before);
    const confirm = formFor(asked.body, 'restore', confirming);
    vi.mocked(restoreRevision).mockResolvedValue(
      opened([{ key: 'bleftout001', type: 'rich_text' }]),
    );
    const confirmed = await draw({ body: bodyOf(confirm, { confirm: 'yes' }) });
    expect(restoreRevision).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(restoreRevision).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({ key: KEY, number: 1, expected: VERSION, personId: ACTOR.person });
    const location = redirectOf(confirmed);
    expect(location.searchParams.get('done')).toBe('restore');
    expect(location.searchParams.get('left')).toBe('bleftout001:rich_text');
  });

  test('31. restore without a draft asks nothing', async () => {
    withoutDraft();
    const drawn = await draw({ body: bodyOf(await restoreForm()) });
    expect(restoreRevision).toHaveBeenCalledTimes(1);
    expect(vi.mocked(restoreRevision).mock.calls[0]?.[1].number).toBe(1);
    expect(redirectOf(drawn).searchParams.get('done')).toBe('restore');
  });
});

// ---------------------------------------------------------------------------------------------------------
// P1-22, repair 31: two people in one page
// ---------------------------------------------------------------------------------------------------------

describe('P1-22, repair 31. a part is saved by its own mark', () => {
  const theirs = (body: string): Revision =>
    draft({
      version: VERSION + 3,
      blocks: blocks().map((block) =>
        block.key === TEXT ? { ...block, body: { en: body } } : block,
      ),
    });

  test('what somebody else wrote in another part is taken in, and the save is against their version', async () => {
    const form = formFor((await draw({ path: partPath(QUESTIONS) })).body, 'save');
    vi.mocked(getDraft).mockResolvedValue(theirs('Example words of someone else.'));
    const drawn = await draw({ body: bodyOf(form, { 'heading.en': 'Example, mine' }) });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION + 3);
    expect(savedBlocks()[1]).toMatchObject({ body: { en: 'Example words of someone else.' } });
    expect(savedBlocks()[2]).toMatchObject({ heading: { en: 'Example, mine' } });
  });

  test('the same part changed by two: 409, nothing is written, both are shown and one is chosen', async () => {
    const form = formFor((await draw({ path: partPath(TEXT) })).body, 'save');
    vi.mocked(getDraft).mockResolvedValue(theirs('Example words of someone else.'));
    const drawn = await draw({
      path: `${POSTS}?part=${TEXT}`,
      body: bodyOf(form, { 'body.en': 'Example words of mine.' }),
    });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
    const alert = roleText(drawn.body, 'alert');
    expect(alert).toContain(t('website.clash.title'));
    expect(alert).toContain('Example words of mine.');
    expect(alert).toContain('Example words of someone else.');
    // The fields are not drawn beside the choice: nothing else can be written first.
    expect(drawn.body).not.toContain('data-typing');
    const theirsHref = /<a\b[^>]*href="([^"]*)"[^>]*>\s*(?:<[^>]*>)*\s*Keep the other/.exec(
      drawn.body,
    );
    expect(new URL(decoded(theirsHref?.[1] ?? ''), APP_ORIGIN).pathname).toBe(PATH);

    const keeps = formFor(drawn.body, 'save');
    expect(valueOf(keeps, 'keep')).toBe('yours');
    const kept = await draw({ body: bodyOf(keeps) });
    expect(redirectOf(kept).searchParams.get('done')).toBe('save');
    expect(savedBlocks()[1]).toMatchObject({ body: { en: 'Example words of mine.' } });
  });

  test('a form without the mark of its part is saved over the version it was drawn with alone', async () => {
    const form = formFor((await draw({ path: partPath(QUESTIONS) })).body, 'save');
    vi.mocked(getDraft).mockResolvedValue(theirs('Example words of someone else.'));
    const drawn = await draw({ body: bodyOf(form, { base: null }) });
    expect(drawn.status).toBe(409);
    expect(textOf(drawn.body)).toContain(t('content.refused.stale'));
    expect(saveDraft).not.toHaveBeenCalled();
  });
});

describe('P1-22, 3.8. what is typed is saved as it is typed', () => {
  const save = async (part: string, changes: Record<string, string>): Promise<[number, unknown]> =>
    typed(bodyOf(formFor((await draw({ path: partPath(part) })).body, 'save'), changes));

  test('the answer names the next version, the next mark, the hour and what is missing', async () => {
    const [status, body] = await save(TEXT, { 'body.en': 'Example words, typed.', 'body.ro': '' });
    expect(status).toBe(200);
    const [block] = stored(savedBlocks()).filter((each) => each.key === TEXT);
    if (block === undefined) throw new Error('The part was not saved');
    expect(body).toEqual({
      saved: {
        expected: VERSION + 1,
        base: baseOf(block),
        at: '2026-12-02T09:00:00.000Z',
        time: '2 Dec 2026, 11:00',
        missing: { ro: 1, es: 0 },
        page: { ro: 1, es: 0 },
        items: 0,
      },
    });
  });

  test('a clash writes nothing and is told as one', async () => {
    const form = formFor((await draw({ path: partPath(TEXT) })).body, 'save');
    vi.mocked(getDraft).mockResolvedValue(
      draft({
        blocks: blocks().map((block) =>
          block.key === TEXT ? { ...block, body: { en: 'Example words of someone else.' } } : block,
        ),
      }),
    );
    expect(await typed(bodyOf(form, { 'body.en': 'Mine.' }))).toEqual([409, { clash: true }]);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('a page that waits for its hour is not saved by a pause in typing', async () => {
    vi.mocked(readSchedule).mockResolvedValue(waiting());
    expect(await save(TEXT, { 'body.en': 'Example words, typed.' })).toEqual([
      409,
      { waits: true },
    ]);
    expect(saveDraft).not.toHaveBeenCalled();
    expect(cancelSchedule).not.toHaveBeenCalled();
  });

  test('a page whose hour has gone waits for nothing, and is saved by a pause in typing', async () => {
    vi.mocked(readSchedule).mockResolvedValue({ ...waiting(), holds: false });
    expect((await save(TEXT, { 'body.en': 'Example words, typed.' }))[0]).toBe(200);
    expect(saveDraft).toHaveBeenCalledOnce();
  });

  test('a field at fault is named by the id of its control, its words and a sentence', async () => {
    const form = formFor((await draw({ path: partPath(TEXT) })).body, 'save');
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [{ block: TEXT, field: 'body.en', code: 'too_long' }]),
    );
    expect(await typed(bodyOf(form))).toEqual([
      422,
      {
        invalid: [
          {
            id: `${TEXT}-body-en`,
            field: t('content.field.body') + ' (' + t('content.language.en') + ')',
            text: t('content.fault.too_long'),
          },
        ],
      },
    ]);
  });

  test('no other act passes this address, and no other page', async () => {
    for (const fields of [
      { action: 'discard', confirm: 'yes' },
      { action: 'publish', confirm: 'yes' },
      { action: 'remove', block: TEXT, confirm: 'yes' },
    ]) {
      const [status] = await typed(posting(fields));
      expect(status, fields.action).toBe(400);
    }
    expect(discardDraft).not.toHaveBeenCalled();
    expect(publishPage).not.toHaveBeenCalled();
    expect(saveDraft).not.toHaveBeenCalled();
    expect((await typed(posting({ action: 'save', block: TEXT }), 'nothing'))[0]).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. Publishing
// ---------------------------------------------------------------------------------------------------------

describe('36. publish: publishPage outside a transaction, and its record writes page.publish', () => {
  test('P1-22, 3.8. it asks first, once, in words that say what is missing; nothing is published before', async () => {
    vi.mocked(getDraft).mockResolvedValue(
      draft({
        blocks: blocks().map((block) =>
          block.key === TEXT ? { ...block, body: { en: 'Example words.' } } : block,
        ),
      }),
    );
    for (const asked of [
      await draw({ path: `${PATH}?show=publish` }),
      await draw({ body: posting({ action: 'publish' }) }),
    ]) {
      expect(asked.status).toBe(200);
      expect(asked.seeOther).toBeUndefined();
      const words = textOf(asked.body);
      expect(words).toContain(t('website.publish.title', { page: t('content.page.about') }));
      expect(words).toContain(
        'Missing: 1 text in Romanian and 1 text in Spanish. Visitors read English there.',
      );
    }
    expect(publishPage).not.toHaveBeenCalled();
  });

  test('P1-24, section 3. the question names a village or a team the texts hold while it is a secret', async () => {
    vi.mocked(findSecrets).mockResolvedValue([
      { kind: 'place', name: 'Example Valley', written: ['Example Valley'] },
    ]);
    const asked = await draw({ path: `${PATH}?show=publish` });
    expect(textOf(asked.body)).toContain('Example Valley');
    expect(textOf(asked.body)).toContain(t('secretWords.change'));
    // The texts are read in every language, and for no other view of the page.
    const [[, season, texts] = []] = vi.mocked(findSecrets).mock.calls;
    expect(season).toBeNull();
    expect(texts).toEqual(expect.arrayContaining(['Cuvinte exemplu ale paginii.']));
    vi.mocked(findSecrets).mockClear();
    await draw();
    expect(findSecrets).not.toHaveBeenCalled();
  });

  test('H7. the names of people are read with the texts, for the same question', async () => {
    const team = { key: 'bexampleppl', type: 'people' } as const;
    vi.mocked(getDraft).mockResolvedValue(
      draft({
        blocks: [
          ...blocks(),
          { ...team, people: [{ name: 'Ana, Example Valley', role: { en: 'Leads the kitchen' } }] },
        ],
      }),
    );
    await draw({ path: `${PATH}?show=publish` });
    const [[, , texts] = []] = vi.mocked(findSecrets).mock.calls;
    expect(texts).toEqual(expect.arrayContaining(['Ana, Example Valley', 'Leads the kitchen']));
  });

  test('36. publishPage runs on a connection of the pool outside a transaction, with the person, the stores and expected', async () => {
    let during: boolean | undefined;
    vi.mocked(publishPage).mockImplementation(() => {
      during = standIn.inTransaction;
      return Promise.resolve({
        revision: { ...draft(), status: 'published', publishedAt: new Date() },
        published: [],
        withdrawn: [],
        notWithdrawn: [],
      });
    });
    const drawn = await publish();
    expect(publishPage).toHaveBeenCalledTimes(1);
    const [options] = vi.mocked(publishPage).mock.calls[0] ?? [];
    expect(during).toBe(false);
    expect(options?.client).toBe(standIn.connected);
    expect(options?.key).toBe(KEY);
    expect(options?.expected).toBe(VERSION);
    expect(options?.personId).toBe(ACTOR.person);
    expect(options?.stores).toBeDefined();
    expect(typeof options?.record).toBe('function');
    expect(Object.fromEntries(redirectOf(drawn).searchParams)).toEqual({ done: 'publish' });
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('36. its record writes one audit entry: page.publish, page_revision, the revision id, status and published_at, no text', async () => {
    await publish();
    const [options] = vi.mocked(publishPage).mock.calls[0] ?? [];
    const record = options?.record;
    if (record === undefined) throw new Error('publishPage was given no record');
    const statements: { text: string; values: unknown[] }[] = [];
    const client = {
      query: (text: string, values: unknown[] = []) => {
        statements.push({ text, values });
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
    };
    const revision: Revision = { ...draft(), status: 'published', publishedAt: new Date() };
    await record(client, revision);
    const inserts = statements.filter((each) => /insert\s+into\s+audit_event/i.test(each.text));
    expect(inserts).toHaveLength(1);
    const values = inserts[0]?.values ?? [];
    expect(values[0]).toBe('page.publish');
    expect(values[1]).toBe('page_revision');
    expect(values[2]).toBe(DRAFT_ID);
    expect([...((values[3] as string[] | undefined) ?? [])].sort()).toEqual([
      'published_at',
      'status',
    ]);
    const written = JSON.stringify(statements);
    for (const block of blocks()) {
      for (const [, text] of textsOf(block)) {
        for (const value of Object.values(text)) {
          if (value !== '') expect(written).not.toContain(value);
        }
      }
    }
    expect(written).not.toContain(`"${KEY}"`);
  });

  test('36. a result with notWithdrawn is logged with those ids, and the done line says the page is published', async () => {
    const left = '5eed0098-0000-4000-8000-0000000000d1';
    vi.mocked(publishPage).mockResolvedValue({
      revision: { ...draft(), status: 'published', publishedAt: new Date() },
      published: [],
      withdrawn: [],
      notWithdrawn: [left],
    });
    const { result, lines } = await logged(() => publish());
    expect(lines).toContain(left);
    expect(redirectOf(result).searchParams.get('done')).toBe('publish');
  });

  test('36. a NotWithdrawnError is logged with the ids it left public and answered as its cause', async () => {
    const left = '5eed0098-0000-4000-8000-0000000000d2';
    vi.mocked(publishPage).mockRejectedValue(
      new NotWithdrawnError(new ContentError('stale'), [left]),
    );
    const { result, lines } = await logged(() => publish());
    expect(lines).toContain(left);
    expect(result.status).toBe(409);
    expect(result.seeOther).toBeUndefined();
    expect(textOf(result.body)).toContain(t('content.refused.stale'));
  });
});

/** The page waits for an hour that still holds. */
function waiting(): PageSchedule {
  return {
    revisionId: DRAFT_ID,
    version: VERSION,
    publishAt: new Date('2027-03-01T07:00:00.000Z'),
    createdAt: new Date('2026-12-02T09:00:00.000Z'),
    holds: true,
  };
}

describe('P2-10. a page that waits for its hour', () => {
  test('says so before the first word, and has its Save back', async () => {
    const without = formFor((await draw({ path: partPath(TEXT) })).body, 'save');
    expect(without.attributes.has('data-waits')).toBe(false);
    vi.mocked(readSchedule).mockResolvedValue(waiting());
    const page = await draw({ path: partPath(TEXT) });
    expect(textOf(page.body)).toContain(t('website.waits'));
    expect(textOf(page.body)).toContain(`${t('website.goesOut')} 1 Mar`);
    const form = formFor(page.body, 'save');
    // The script saves no form that carries this mark (src/components/page-editor/typing.ts).
    expect(form.attributes.has('data-waits')).toBe(true);
    expect(formsOf(page.body).some((each) => valueOf(each, 'action') === 'unschedule')).toBe(true);
  });

  test('says that the hour has gone, and is saved as it is typed again', async () => {
    vi.mocked(readSchedule).mockResolvedValue({ ...waiting(), holds: false });
    const page = await draw({ path: partPath(TEXT) });
    expect(textOf(page.body)).toContain(t('website.gone'));
    expect(textOf(page.body)).not.toContain(t('website.waits'));
    expect(formFor(page.body, 'save').attributes.has('data-waits')).toBe(false);
  });

  test('a day that is past, or none, is refused beside it in the same question', async () => {
    for (const [at, code] of [
      ['2026-01-01T10:00', 'past'],
      ['', 'format'],
    ] as const) {
      const drawn = await draw({
        body: posting({
          action: 'publish',
          confirm: 'yes',
          when: 'day',
          at,
          zone: 'Europe/Bucharest',
        }),
      });
      expect(drawn.status, at).toBe(422);
      expect(textOfId(drawn.body, 'schedule-fault'), at).toBe(t(`content.fault.${code}`));
      const input = controlsOf(drawn.body).find(
        (control) => control.attributes.get('id') === 'schedule-at',
      );
      expect(input?.value, at).toBe(at);
      expect(input?.attributes.get('aria-invalid'), at).toBe('true');
    }
    expect(publishPage).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// 32. The statuses of a refused action
// ---------------------------------------------------------------------------------------------------------

/** The control `name` of the form that saves the open part. */
function controlOf(markup: string, name: string): Control | undefined {
  return formFor(markup, 'save').controls.find(
    (control) => control.attributes.get('name') === name,
  );
}

/** The ids the `aria-describedby` of a control names, each as the text of its element. */
function describedBy(markup: string, control: Control | undefined): string[] {
  return (control?.attributes.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
}

/** The `href` of each link of the alert line. */
function alertLinks(markup: string): string[] {
  const alert =
    new RegExp(`<div\\b[^>]*role="alert"[^>]*>([\\s\\S]*?)</div>`, 'i').exec(markup)?.[1] ?? '';
  return [...alert.matchAll(/<a\b[^>]*href="([^"]*)"/gi)].map((match) => decoded(match[1] ?? ''));
}

/** Posts the form that saves `part` from the address the editor gives it, which names the part. */
async function saveOf(part: string, changes: Record<string, string | null> = {}): Promise<Drawn> {
  const form = formFor((await draw({ path: partPath(part) })).body, 'save');
  return draw({ path: form.attributes.get('action') ?? '', body: bodyOf(form, changes) });
}

describe('32. a refused action draws the editor again with its status', () => {
  test('32. invalid is 422: each BlockError beside its field, a fault of the page above the blocks, the values posted kept', async () => {
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [
        { block: TEXT, field: 'body.en', code: 'too_long' },
        { block: '', field: '', code: 'too_large' },
      ]),
    );
    const drawn = await saveOf(TEXT, { 'body.en': 'Example words kept by a refusal.' });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    const alert = roleText(drawn.body, 'alert');
    expect(alert).toContain(t('content.refused.invalid'));
    expect(alert).toContain(t('content.fault.too_large'));
    // The fault of the page as a whole is drawn before the fields.
    expect(drawn.body.indexOf(t('content.fault.too_large'))).toBeLessThan(
      drawn.body.indexOf('id="fields"'),
    );
    const form = formFor(drawn.body, 'save');
    const control = controlOf(drawn.body, 'body.en');
    expect(control?.value).toBe('Example words kept by a refusal.');
    expect(control?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, control).join(' | ')).toContain(t('content.fault.too_long'));
    // What was posted is stored nowhere, so its form is marked as not saved (docs/slices/P1-22.md, repair 8).
    expect(form.attributes.has('data-unsaved')).toBe(true);
  });

  test('32. a fault of an item field in another language opens that language, with the fault beside the field', async () => {
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [
        { block: QUESTIONS, field: 'items.0.question.ro', code: 'markup' },
      ]),
    );
    const drawn = await saveOf(QUESTIONS, { 'items.0.question.ro': 'Exemplu <b>' });
    expect(drawn.status).toBe(422);
    const control = controlOf(drawn.body, 'items.0.question.ro');
    expect(control?.attributes.get('type')).not.toBe('hidden');
    expect(control?.attributes.get('aria-invalid')).toBe('true');
    expect(control?.value).toBe('Exemplu <b>');
    expect(describedBy(drawn.body, control).join(' | ')).toContain(t('content.fault.markup'));
  });

  test('32. no_draft and not_a_draft are 409, the line saying which, and what was typed is kept', async () => {
    for (const code of ['no_draft', 'not_a_draft'] as const) {
      vi.mocked(saveDraft).mockRejectedValueOnce(new ContentError(code));
      const drawn = await saveOf(TEXT, { 'body.en': 'Example words typed.' });
      expect(drawn.status, code).toBe(409);
      expect(drawn.seeOther, code).toBeUndefined();
      expect(textOf(drawn.body), code).toContain(t(`content.refused.${code}`));
      expect(controlOf(drawn.body, 'body.en')?.value, code).toBe('Example words typed.');
    }
  });

  test('32. not_ready is 409 and leads to the block whose picture is not ready', async () => {
    vi.mocked(publishPage).mockRejectedValue(
      new ContentError('not_ready', [{ block: HERO, field: 'picture', code: 'not_ready' }]),
    );
    const drawn = await publish();
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    const alert = roleText(drawn.body, 'alert');
    expect(alert).toContain(t('content.refused.not_ready'));
    expect(alert).toContain(t('content.type.hero'));
    expect(alertLinks(drawn.body)).toEqual([expect.stringMatching(`^${PATH}\\?part=${HERO}#`)]);
  });

  test('32. not_found is 404', async () => {
    vi.mocked(saveDraft).mockRejectedValue(new ContentError('not_found'));
    const drawn = await saveOf(TEXT);
    expect(drawn.status).toBe(404);
    expect(drawn.seeOther).toBeUndefined();
  });

  test("32. any other failure is logged by its name and code and answered 500 with the frame's sentence", async () => {
    vi.mocked(saveDraft).mockRejectedValue(new Error('example failure at db.example.org'));
    const { result, lines } = await logged(() => saveOf(TEXT));
    expect(lines).toContain('"error":"Error"');
    expect(lines).not.toContain('example failure');
    expect(result.status).toBe(500);
    expect(result.seeOther).toBeUndefined();
    const words = textOf(result.body);
    expect(words).toContain(t('error.server.text'));
    expect(words).not.toContain('example failure');
    expect(result.body).not.toContain('db.example.org');
  });

  test('32. a value out of its form is 422, and the store is not asked to save', async () => {
    const cases: readonly Record<string, string>[] = [
      { action: 'move', block: QUESTIONS, direction: 'sideways' },
      { action: 'place', block: QUESTIONS, beside: TEXT, side: 'under' },
      { action: 'place', block: QUESTIONS, beside: 'nothing' },
      { action: 'remove', block: TEXT, confirm: 'maybe' },
      { action: 'publish', when: 'soon' },
    ];
    for (const fields of cases) {
      const refused = await draw({ body: posting(fields) });
      expect(refused.status, JSON.stringify(fields)).toBe(422);
      expect(refused.seeOther, JSON.stringify(fields)).toBeUndefined();
    }
    expect(saveDraft).not.toHaveBeenCalled();
    expect(publishPage).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// The lead's rulings after the review of part 2 (45 to 50)
// ---------------------------------------------------------------------------------------------------------

describe('45. the editor reads a post within the block library, not within 64 KiB', () => {
  test('45. a rich text at its limit in the three languages, a post above 64 KiB, reaches the store', async () => {
    // Ended by a letter: the library trims a text (`normaliseText`), so one ending in a space is stored shorter.
    const atLimit = (words: string): string =>
      `${words.repeat(RICH_TEXT_MAX).slice(0, RICH_TEXT_MAX - 1)}z`;
    const body = {
      'body.en': atLimit('Example words of the page. '),
      'body.ro': atLimit('Cuvinte în română, scrise și păstrate. '),
      'body.es': atLimit('Palabras en español, también guardadas. '),
    };
    const page = await draw({ path: partPath(TEXT) });
    const sent = bodyOf(formFor(page.body, 'save'), body);
    expect(Buffer.byteLength(sent.toString(), 'utf8')).toBeGreaterThan(FORM_MAX_BYTES);
    const drawn = await draw({ body: sent });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    const text = savedBlocks().find((block) => block.key === TEXT);
    expect(text).toEqual({
      key: TEXT,
      type: 'rich_text',
      body: { en: body['body.en'], ro: body['body.ro'], es: body['body.es'] },
    });
  });

  test('45. a post above PAGE_FORM_MAX_BYTES is refused with 413, and the store is not asked', async () => {
    expect(PAGE_FORM_MAX_BYTES).toBe(3 * BLOCKS_MAX_BYTES + FORM_MAX_BYTES);
    const drawn = await saveOf(TEXT, { 'body.en': 'a'.repeat(PAGE_FORM_MAX_BYTES) });
    expect(drawn.status).toBe(413);
    expect(drawn.seeOther).toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
  });
});

describe('47. a field posted twice is read by its first value everywhere', () => {
  test('47. the store is given the first value, and the refused form is drawn again with it', async () => {
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [{ block: TEXT, field: 'body.en', code: 'markup' }]),
    );
    const page = await draw({ path: partPath(TEXT) });
    const sent = bodyOf(formFor(page.body, 'save'), { 'body.en': 'Example <b>first</b>' });
    sent.append('body.en', 'Example words posted second.');
    const drawn = await draw({ path: `${POSTS}?part=${TEXT}`, body: sent });
    expect(drawn.status).toBe(422);
    const text = savedBlocks().find((block) => block.key === TEXT) as
      { body?: { en?: string } } | undefined;
    expect(text?.body?.en).toBe('Example <b>first</b>');
    expect(controlOf(drawn.body, 'body.en')?.value).toBe('Example <b>first</b>');
  });
});

describe('49. a fault is marked on the control the summary leads to', () => {
  test("49. a picture's fault leads to its file input, in the part that holds it", async () => {
    vi.mocked(publishPage).mockRejectedValue(
      new ContentError('not_ready', [{ block: HERO, field: 'picture.asset', code: 'not_ready' }]),
    );
    const drawn = await publish();
    expect(drawn.status).toBe(409);
    expect(alertLinks(drawn.body)).toEqual([`${PATH}?part=${HERO}#${HERO}-picture-file`]);
    const open = await draw({ path: partPath(HERO) });
    const file = controlsOf(open.body).find(
      (control) => control.attributes.get('id') === `${HERO}-picture-file`,
    );
    expect(file?.attributes.get('type')).toBe('file');
  });

  test('49. a kind of part that is none is said in the list it is chosen from, which the summary leads to', async () => {
    const drawn = await draw({ body: posting({ action: 'add', type: 'countdown', after: '' }) });
    expect(drawn.status).toBe(422);
    expect(alertLinks(drawn.body)).toEqual(['#add-fault']);
    expect(textOfId(drawn.body, 'add-fault')).toBe(t('content.fault.format'));
    expect(drawn.body).toMatch(/<details\b[^>]*id="add"[^>]*\bopen/);
  });

  test('49. the list and the editor answer a context that may not act with 403 and its own sentence', async () => {
    vi.mocked(withContext).mockRejectedValue(
      Object.assign(new Error('permission denied for table page'), { code: '42501' }),
    );
    for (const page of [ListPage, EditorPage]) {
      const drawn = await draw({ page });
      expect(drawn.status).toBe(403);
      const words = textOf(drawn.body);
      expect(words).toContain(t('content.refused.not_allowed'));
      expect(words).not.toContain(t('content.refused.not_found'));
      expect(words).not.toContain(t('error.server.text'));
    }
  });

  test("49. the list answers a failure with 500 and the frame's sentence", async () => {
    vi.mocked(withContext).mockRejectedValue(new Error('example failure at db.example.org'));
    const { result } = await logged(() => draw({ page: ListPage, path: '/website' }));
    expect(result.status).toBe(500);
    expect(textOf(result.body)).toContain(t('error.server.text'));
    expect(result.body).not.toContain('db.example.org');
  });
});

describe("50. the hero's and the donate block's sentences are text areas, one line in the store", () => {
  test('50. the sentence is drawn in a text area, and a line break posted becomes a space', async () => {
    for (const language of ['en', 'ro', 'es'] as const) {
      const path = partPath(HERO, language === 'en' ? undefined : language);
      const control = controlOf((await draw({ path })).body, `sentence.${language}`);
      expect(control?.tag, language).toBe('textarea');
    }
    const drawn = await saveOf(HERO, {
      'sentence.en': 'An example sentence,\r\nbroken\nin\rthree.',
    });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    const saved = savedBlocks().find((block) => block.key === HERO) as
      { sentence?: { en?: string } } | undefined;
    expect(saved?.sentence?.en).toBe('An example sentence, broken in three.');
  });

  test("50. the donate block's sentence is drawn in a text area", async () => {
    const donate: Block = {
      key: 'bexampledn1',
      type: 'donate',
      sentence: { en: 'Example sentence.', ro: 'Propoziție exemplu.', es: 'Frase de ejemplo.' },
    };
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [...blocks(), donate] }));
    const page = await draw({ path: partPath(donate.key) });
    expect(controlOf(page.body, 'sentence.en')?.tag).toBe('textarea');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Rules the mutation check of part 2 found no test to hold
// ---------------------------------------------------------------------------------------------------------

/** Every form of `markup` that posts `action`, the ones `where` picks; none is an empty list. */
function formsFor(markup: string, action: string, where?: (form: Form) => boolean): Form[] {
  return formsOf(markup).filter(
    (form) => valueOf(form, 'action') === action && (where?.(form) ?? true),
  );
}

/** The forms of "Move up" and "Move down", and not the one a part that is let go on another is posted by. */
const moving = (form: Form): boolean => form.attributes.get('id') !== 'place';

/** The form of a question: the one whose button says yes. */
const confirming = (form: Form): boolean =>
  form.controls.some((control) => control.attributes.get('name') === 'confirm');

/** The form that puts version 1 back, from the sheet of the versions with that version open. */
async function restoreForm(): Promise<Form> {
  const page = await draw({ path: `${PATH}?show=versions&version=1` });
  expect(page.status, 'the read of the versions').toBe(200);
  return formFor(page.body, 'restore');
}

/** Two published versions and no draft, so that the one of before can be put back. */
function withoutDraft(): void {
  vi.mocked(getDraft).mockResolvedValue(null);
  standIn.versions.rows = [
    versionRow({ ...published(), number: 2, publishedAt: new Date('2026-11-02T09:00:00.000Z') }),
    versionRow(published()),
  ];
}

/** The hero of the fixture with a stored picture, and the asset it names. */
const PICTURE_ASSET = '5eed0099-0000-4000-8000-0000000000a1';

function heroWithPicture(): Block {
  return {
    key: HERO,
    type: 'hero',
    headline: { en: 'Example headline', ro: 'Titlu exemplu', es: 'Titular ejemplo' },
    picture: { asset: PICTURE_ASSET, alt: { en: 'Example picture of the camp' } },
  };
}

describe('32. a field of another form and a restore number out of form are refused before the store', () => {
  test('32. a field of another form posted to an action other than save is 422, and the store is not asked', async () => {
    const cases: readonly Record<string, string>[] = [
      { action: 'add', type: 'steps', after: TEXT, 'body.en': 'Example stray words.' },
      { action: 'move', block: QUESTIONS, direction: 'up', type: 'steps' },
      { action: 'place', block: QUESTIONS, beside: TEXT, type: 'steps' },
      { action: 'remove', block: TEXT, confirm: 'yes', direction: 'up' },
      { action: 'discard', confirm: 'yes', block: TEXT },
      { action: 'publish', confirm: 'yes', block: TEXT },
      { action: 'restore', number: '1', confirm: 'yes', block: TEXT },
    ];
    for (const fields of cases) {
      const drawn = await draw({ body: posting(fields) });
      expect(drawn.status, fields['action']).toBe(422);
      expect(drawn.seeOther, fields['action']).toBeUndefined();
      expect(roleText(drawn.body, 'alert'), fields['action']).toContain(t('content.fault.format'));
    }
    expect(saveDraft).not.toHaveBeenCalled();
    expect(discardDraft).not.toHaveBeenCalled();
    expect(restoreRevision).not.toHaveBeenCalled();
    expect(publishPage).not.toHaveBeenCalled();
  });

  test('31. restore without a draft asks nothing of a number out of its form: 422 format, and no revision is read', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    for (const number of ['one', '0', '-1', '1.5', '']) {
      const drawn = await draw({
        body: new URLSearchParams({ action: 'restore', expected: '', number }),
      });
      expect(drawn.status, `number=${number}`).toBe(422);
      expect(drawn.seeOther, `number=${number}`).toBeUndefined();
      expect(roleText(drawn.body, 'alert'), `number=${number}`).toContain(
        t('content.fault.format'),
      );
    }
    expect(getRevision).not.toHaveBeenCalled();
    expect(restoreRevision).not.toHaveBeenCalled();
  });
});

describe('31. discard and restore over a draft compare the version before they ask', () => {
  test('31. a version other than the draft one is 409 stale, and no question is asked', async () => {
    const before = String(VERSION - 1);
    for (const fields of [
      { action: 'discard', expected: before },
      { action: 'restore', number: '1', expected: before },
    ]) {
      const drawn = await draw({ body: posting(fields) });
      expect(drawn.status, fields.action).toBe(409);
      expect(drawn.seeOther, fields.action).toBeUndefined();
      expect(textOf(drawn.body), fields.action).toContain(t('content.refused.stale'));
      expect(formsFor(drawn.body, fields.action, confirming), fields.action).toEqual([]);
    }
    expect(discardDraft).not.toHaveBeenCalled();
    expect(restoreRevision).not.toHaveBeenCalled();
  });
});

describe("32. a page's picture marked decorative with an alternative text is the fault both", () => {
  test('32. a picture both decorative and described is 422 both on its box, the store not asked; with the text cleared it is saved decorative', async () => {
    const [, text, questions] = blocks();
    if (text === undefined || questions === undefined) throw new Error('The fixture lacks a block');
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [heroWithPicture(), text, questions] }));
    const drawn = await saveOf(HERO, { 'picture.decorative': 'yes' });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
    const box = controlOf(drawn.body, 'picture.decorative');
    expect(box?.attributes.get('type')).toBe('checkbox');
    expect(box?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, box).join(' | ')).toContain(t('content.fault.both'));

    // Positive control: the box ticked with the text cleared is a decorative picture.
    const cleared = await saveOf(HERO, { 'picture.decorative': 'yes', 'picture.alt.en': '' });
    expect(redirectOf(cleared).searchParams.get('done')).toBe('save');
    const saved = savedBlocks().find((block) => block.key === HERO) as
      { picture?: unknown } | undefined;
    expect(saved?.picture).toMatchObject({ asset: PICTURE_ASSET, decorative: true });
  });
});

describe('31. an item of a list is moved and removed by its buttons', () => {
  test('31. save: each stored item has its buttons; the item whose button removes it is taken out, the others kept', async () => {
    const [hero, text] = blocks();
    if (hero === undefined || text === undefined) throw new Error('The fixture lacks a block');
    const first = {
      question: { en: 'Example question?', ro: 'Întrebare exemplu?', es: '¿Pregunta ejemplo?' },
      answer: { en: 'Example answer.', ro: 'Răspuns exemplu.', es: 'Respuesta de ejemplo.' },
    };
    const second = {
      question: {
        en: 'Another example question?',
        ro: 'O altă întrebare exemplu?',
        es: '¿Otra pregunta de ejemplo?',
      },
      answer: { en: 'Another answer.', ro: 'Alt răspuns.', es: 'Otra respuesta.' },
    };
    const questions: Block = {
      key: QUESTIONS,
      type: 'questions',
      heading: { en: 'Example questions', ro: 'Întrebări exemplu', es: 'Preguntas de ejemplo' },
      items: [first, second],
    };
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [hero, text, questions] }));
    const page = await draw({ path: partPath(QUESTIONS) });
    const form = formFor(page.body, 'save');
    const buttons = form.controls
      .filter((control) => control.attributes.get('name') === 'arrange')
      .map((control) => control.attributes.get('value'));
    // The empty item drawn after the stored ones has none; the first cannot go up, the last cannot go down.
    expect(buttons).toEqual(['items.0.down', 'items.0.remove', 'items.1.up', 'items.1.remove']);
    const drawn = await draw({ body: bodyOf(form, { arrange: 'items.0.remove' }) });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    const saved = savedBlocks();
    expect(saved.slice(0, 2)).toEqual([hero, text]);
    expect(saved[2]).toEqual({ ...questions, items: [second] });
    vi.mocked(saveDraft).mockClear();
    await draw({ body: bodyOf(form, { arrange: 'items.0.down' }) });
    expect(savedBlocks()[2]).toEqual({ ...questions, items: [second, first] });
    // The order and the number of the items are the same in every language, so they are changed in English alone.
    const romanian = formFor((await draw({ path: partPath(QUESTIONS, 'ro') })).body, 'save');
    expect(
      romanian.controls.filter((control) => control.attributes.get('name') === 'arrange'),
    ).toEqual([]);
  });
});

describe('37. a rich-text field names its syntax under it', () => {
  test('37. the rich text names the syntax of decision 7; a text that is no rich text does not', async () => {
    const hint = t('content.hint.richText');
    const formOfPart = async (part: string): Promise<string> =>
      textOf(formFor((await draw({ path: partPath(part) })).body, 'save').markup);
    expect(await formOfPart(TEXT)).toContain(hint);
    expect(await formOfPart(HERO)).not.toContain(hint);
    expect(await formOfPart(QUESTIONS)).not.toContain(hint);
  });
});

/** Runs `work` with the server in a zone far from Bucharest's, so that a time written in its own differs. */
async function farAway<T>(work: () => Promise<T>): Promise<T> {
  const zone = process.env['TZ'];
  process.env['TZ'] = 'Pacific/Auckland';
  try {
    return await work();
  } finally {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  }
}

describe('30. a time is written in the organisation’s zone, and the browser writes it in the reader’s', () => {
  test('30. the hour of the draft and of each version, whatever the zone of the server', async () => {
    const at = new Date('2026-11-01T21:05:00.000Z');
    vi.mocked(getDraft).mockResolvedValue(draft({ updatedAt: at }));
    standIn.versions.rows = [
      versionRow(draft({ updatedAt: at })),
      versionRow({ ...published(), publishedAt: at }),
    ];
    const drawn = await farAway(() => draw({ path: `${PATH}?show=versions` }));
    expect(drawn.status).toBe(200);
    // 21:05 in UTC on 1 November is 23:05 in Bucharest; the zone is not written on every line.
    const hours = [...drawn.body.matchAll(/<time\b([^>]*)>([\s\S]*?)<\/time>/g)].map((match) => ({
      at: attributesOf(match[1] ?? '').get('datetime'),
      text: textOf(match[2] ?? ''),
    }));
    expect(hours).toHaveLength(3);
    for (const hour of hours) {
      // The instant itself, from which the script writes the hour of whoever reads (src/components/page-editor/hours.ts).
      expect(hour.at).toBe(at.toISOString());
      expect(hour.text).toMatch(/^1 Nov(?: 2026)?, 23:05$/);
    }
  });
});

describe('30. the list keeps the language of its address in its links', () => {
  test("30. list: the link to each page's editor carries the lang the list was opened with, in the order of the site", async () => {
    const drawn = await draw({ page: ListPage, path: '/website?lang=ro' });
    expect(drawn.status).toBe(200);
    const list = /<nav\b[^>]*class="wb-pages"[^>]*>([\s\S]*?)<\/nav>/.exec(drawn.body)?.[1] ?? '';
    const links = [
      ...list
        .matchAll(new RegExp(`<a\\b${ATTRIBUTES}>`, 'gi'))
        .map((match) => new URL(attributesOf(match[1] ?? '').get('href') ?? '', APP_ORIGIN)),
    ];
    expect(links.map((url) => url.pathname)).toEqual(
      ['home', 'rules', 'about', 'get-involved', 'privacy', 'terms'].map(
        (key) => `/website/${key}`,
      ),
    );
    for (const url of links) expect(url.searchParams.get('lang'), url.pathname).toBe('ro');
  });

  test('P1-23. the visits of the week lead to their page, and each page says its own', async () => {
    vi.mocked(readPageVisits).mockResolvedValue(
      new Map([
        ['home', 1200],
        ['about', 1],
      ]),
    );
    const drawn = await draw({ page: ListPage, path: '/website' });
    const week = /<a\b([^>]*class="wb-week"[^>]*)>([\s\S]*?)<\/a>/.exec(drawn.body);
    expect(attributesOf(week?.[1] ?? '').get('href')).toBe('/website/visits');
    expect(textOf(week?.[2] ?? '')).toBe('1,201 visits this week');
    const list = textOf(
      /<nav\b[^>]*class="wb-pages"[^>]*>([\s\S]*?)<\/nav>/.exec(drawn.body)?.[1] ?? '',
    );
    expect(list).toContain('Home 1,200 visits');
    expect(list).toContain('About us 1 visit');
    // A page nobody opened this week says nothing of it.
    expect(list.match(/visit/g)).toHaveLength(2);
  });
});

describe('37. a hero stays first', () => {
  test('37. hero first: no move of the hero, no move up past it, and no add offers a second', async () => {
    const at = async (part: string): Promise<[string | undefined, string][]> =>
      formsFor((await draw({ path: partPath(part) })).body, 'place', moving).map((form) => [
        valueOf(form, 'beside'),
        textOf(form.markup),
      ]);
    expect(await at(HERO)).toEqual([]);
    // Positive control: the block after the hero moves down, and the next one up.
    expect(await at(TEXT)).toEqual([[QUESTIONS, t('content.button.down')]]);
    expect(await at(QUESTIONS)).toEqual([[TEXT, t('content.button.up')]]);
    const page = await draw();
    expect(page.body).not.toMatch(new RegExp(`<li\\b[^>]*data-drag="${HERO}"`));
    expect(page.body).toMatch(new RegExp(`<li\\b[^>]*data-drag="${TEXT}"`));
    const kinds = formFor(page.body, 'add').controls.flatMap((control) =>
      control.attributes.get('name') === 'type' ? control.value : [],
    );
    expect(kinds).toContain('rich_text');
    expect(kinds).not.toContain('hero');
  });
});

describe('the versions: the rules the mutation check found no test to hold', () => {
  test('31. without a draft the form that puts a version back carries an empty expected, and with one its version', async () => {
    expect(valueOf(await restoreForm(), 'expected')).toBe(String(VERSION));
    withoutDraft();
    expect(valueOf(await restoreForm(), 'expected')).toBe('');
    // What visitors read now is put back over nothing.
    const now = await draw({ path: `${PATH}?show=versions&version=2` });
    expect(formsFor(now.body, 'restore')).toEqual([]);
  });

  test('P1-22, repair 9. an Editor reads You or A colleague, and no name is asked for', async () => {
    const before = { ...published(), blocks: blocks().slice(0, 2) };
    const now = { ...published(), number: 2 };
    vi.mocked(getDraft).mockResolvedValue(null);
    for (const [person, said] of [
      [ACTOR.person, 'website.version.you'],
      ['5eed0098-0000-4000-8000-0000000000f1', 'website.version.colleague'],
    ] as const) {
      standIn.versions.rows = [versionRow(now, person), versionRow(before, person)];
      const drawn = await draw({ path: `${PATH}?show=versions` });
      expect(textOf(drawn.body), said).toContain(t(said, { what: 'Example questions' }));
    }
    const asked = contexts.map((context) => (context as { actor?: { purpose: string } }).actor);
    expect(asked.map((actor) => actor?.purpose)).not.toContain('roles.assign');
  });
});
