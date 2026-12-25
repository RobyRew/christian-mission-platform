// docs/slices/P1-04.md, part 2: the actions of the page editor (ruling 31) and the statuses of a refused one
// (ruling 32), drawn with the container API: `/admin/pages/[key]`, `GET` and `POST`, with stand-ins of the
// store of packages/content (`getDraft`, `currentRevision`, `openDraft`, `saveDraft`, `discardDraft`,
// `restoreRevision`, `history`), of `publishPage` and of the transaction under a context. Each action is
// read from the forms the editor draws and posted as a browser posts it. A change is made by `saveDraft`
// with the whole list of blocks, built from the draft as read and the one change; the page leaves
// `?done=<action>` for the middleware's 303; a refusal draws the page again with its status. Publishing
// runs on a connection outside a transaction, and its `record` writes one audit entry `page.publish` that
// names the revision by its id and holds no text of the page (acceptance test 36). The manifest's six rows
// are read against what ruling 30 gives each persona (acceptance test 32; the route matrix test runs every
// entry). The integration test (page-editor.integration.test.ts) runs the same editor over HTTP against the
// database. The last groups hold the lead's rulings after the review of part 2: the cap of a post (45), a
// field posted twice (47), a fault on the control the summary leads to and the list's refusals (49), the
// one-line sentences drawn in text areas (50) and the word for a picture not ready yet (51).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, expectedAccess, PERSONAS, TARGET_A } from '@platform/core/access/harness';
import { ORGANISATION } from '@platform/core/access/scopes';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { PAGE_KEYS, textsOf, type Block } from '@platform/content/blocks';
import { BLOCKS_MAX_BYTES, RICH_TEXT_MAX } from '@platform/content/limits';
import { ContentError, NotWithdrawnError } from '@platform/content/errors';
import { publishPage } from '@platform/content/publish';
import {
  currentRevision,
  discardDraft,
  getDraft,
  getRevision,
  history,
  openDraft,
  type OpenedDraft,
  restoreRevision,
  type Revision,
  saveDraft,
} from '@platform/content/store';

import { PAGE_FORM_MAX_BYTES } from '../src/components/page-editor/actions.ts';
import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { routeOf } from '../src/routes.ts';
import EditorPage from '../src/pages/admin/pages/[key]/index.astro';
import HistoryPage from '../src/pages/admin/pages/[key]/history.astro';
import PreviewPage from '../src/pages/admin/pages/[key]/preview.astro';
import ListPage from '../src/pages/admin/pages/index.astro';
import { loadSettings } from '../src/settings.ts';
import { FORM_MAX_BYTES } from '../src/staff.ts';

/**
 * The stand-ins: a connection that answers every statement with no row, a second one that the pool hands
 * out outside a transaction, and whether a transaction under a context is running.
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
    history: vi.fn(),
  };
});

vi.mock('@platform/content/publish', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, publishPage: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const KEY = 'home';
const PATH = `/admin/pages/${KEY}`;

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
  vi.mocked(history).mockResolvedValue([
    { number: 1, publishedAt: new Date('2026-11-01T09:00:00.000Z') },
  ]);
  vi.mocked(openDraft).mockResolvedValue(opened());
  vi.mocked(saveDraft).mockImplementation((_client, input) =>
    Promise.resolve(draft({ blocks: input.blocks as Block[], version: VERSION + 1 })),
  );
  vi.mocked(discardDraft).mockResolvedValue(undefined);
  vi.mocked(restoreRevision).mockResolvedValue(opened());
  vi.mocked(publishPage).mockResolvedValue({
    revision: { ...draft(), status: 'published', publishedAt: new Date() },
    published: [],
    withdrawn: [],
    notWithdrawn: [],
  });
});

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/** The answer of `page` to a read of `path`, or to a post of `body` there. */
async function draw(
  options: {
    page?: typeof EditorPage;
    path?: string;
    key?: string;
    body?: URLSearchParams;
  } = {},
): Promise<Drawn> {
  const key = options.key ?? KEY;
  const url = new URL(options.path ?? `/admin/pages/${key}`, APP_ORIGIN);
  const headers = new Headers();
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const text = options.body.toString();
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(options.page ?? EditorPage, {
    request: new Request(url, init),
    params: { key },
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

/** Picks a form by the value one of its controls holds, such as the block it is for. */
function having(value: string): (form: Form) => boolean {
  return (form) =>
    form.controls.some((control) => control.tag !== 'button' && control.value === value);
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

/** Reads the editor and posts the form of `action` (the one `where` picks) with `changes`. */
async function submit(
  action: string,
  changes: Record<string, string | null> = {},
  where?: (form: Form) => boolean,
): Promise<{ drawn: Drawn; form: Form }> {
  const page = await draw();
  expect(page.status, `the read before ${action}`).toBe(200);
  const form = formFor(page.body, action, where);
  return { drawn: await draw({ body: bodyOf(form, changes) }), form };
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
// 32. The manifest's six rows (ruling 30)
// ---------------------------------------------------------------------------------------------------------

describe('32. the six rows of the editor in the manifest', () => {
  const ROWS: readonly [string, readonly string[]][] = [
    ['/admin/pages', ['GET']],
    ['/admin/pages/[key]', ['GET', 'POST']],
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
});

// ---------------------------------------------------------------------------------------------------------
// The editor, read
// ---------------------------------------------------------------------------------------------------------

describe('31. the editor, read', () => {
  test('31. reads the draft in one transaction under content.manage, and draws a card per block with its forms', async () => {
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts as {
      actor?: { person: string; purpose: string; permissions: string[] };
    }[]) {
      expect(context.actor?.person).toBe(ACTOR.person);
      expect(context.actor?.purpose).toBe('content.manage');
    }
    for (const key of [HERO, TEXT, QUESTIONS]) {
      const save = formFor(drawn.body, 'save', having(key));
      expect(valueOf(save, 'expected'), key).toBe(String(VERSION));
    }
    // A field is named by its dotted path in the block.
    const questions = formFor(drawn.body, 'save', having(QUESTIONS));
    expect(valueOf(questions, 'items.0.question.ro')).toBe('Întrebare exemplu?');
    expect(valueOf(questions, 'heading.es')).toBe('Preguntas de ejemplo');
    expect(formsOf(drawn.body).some((form) => valueOf(form, 'action') === 'open')).toBe(false);
  });

  test('31. without a draft, the editor offers open, without expected, and no other action', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    const open = formFor(drawn.body, 'open');
    expect(valueOf(open, 'expected')).toBeUndefined();
    for (const action of ['save', 'add', 'move', 'remove', 'discard', 'publish']) {
      expect(
        formsOf(drawn.body).filter((form) => valueOf(form, 'action') === action),
        action,
      ).toEqual([]);
    }
  });

  test('30. a key that is no page key is 404, and nothing is read', async () => {
    for (const key of ['nothing', 'apply', 'HOME']) {
      const drawn = await draw({ key });
      expect(drawn.status, key).toBe(404);
      const posted = await draw({ key, body: new URLSearchParams({ action: 'open' }) });
      expect(posted.status, key).toBe(404);
      expect(posted.seeOther, key).toBeUndefined();
    }
    expect(getDraft).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
  });

  test('32. ?done=<action> is said in a status region in the words of content.done; an unknown done says nothing', async () => {
    for (const action of [
      'open',
      'save',
      'add',
      'move',
      'remove',
      'discard',
      'restore',
      'publish',
    ]) {
      const drawn = await draw({ path: `${PATH}?done=${action}` });
      expect(roleText(drawn.body, 'status'), action).toContain(
        t(`content.done.${action}` as Parameters<typeof t>[0]),
      );
    }
    const unknown = await draw({ path: `${PATH}?done=drop` });
    expect(roleText(unknown.body, 'status')).toBe('');
    expect(textOf(unknown.body)).not.toContain('drop');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 31. The actions
// ---------------------------------------------------------------------------------------------------------

describe('31. each action changes the draft through the store, and leaves ?done for the 303', () => {
  test('31. open: openDraft with the key and the person; ?done=open', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const { drawn } = await submit('open');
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
    const { drawn } = await submit('open');
    const left = (redirectOf(drawn).searchParams.get('left') ?? '').split(',');
    expect(left[0]).toBe('bleftout001:people');
    expect(left).not.toContain(':');
    expect(left.some((pair) => pair.startsWith('bleftout002'))).toBe(false);
    expect(left.length).toBeLessThanOrEqual(30);
    for (const pair of left) expect(pair).toMatch(/^b[a-z0-9]{10}:[a-z_]+$/);
  });

  test('31. save: saveDraft with the whole list, the one block changed by its fields, against expected', async () => {
    const { drawn } = await submit(
      'save',
      { 'body.en': 'Example words, changed.', 'body.es': 'Palabras, cambiadas.' },
      having(TEXT),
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
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    expect(redirectOf(drawn).pathname).toBe(PATH);
  });

  test('31. save: an item field named by its dotted path changes that item only', async () => {
    await submit('save', { 'items.0.answer.ro': 'Un alt răspuns.' }, having(QUESTIONS));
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

  test('31. add: a block of the type after the named block, under a new key of prefix b, its fields empty', async () => {
    const { drawn } = await submit('add', { type: 'steps' }, having(TEXT));
    const saved = savedBlocks();
    const [hero, text, questions] = blocks();
    expect(saved).toHaveLength(4);
    expect([saved[0], saved[1], saved[3]]).toEqual([hero, text, questions]);
    const added = saved[2];
    expect(added?.type).toBe('steps');
    expect(added?.key).toMatch(/^b[a-z0-9]{10}$/);
    expect([HERO, TEXT, QUESTIONS]).not.toContain(added?.key);
    if (added !== undefined) {
      for (const [path, value] of textsOf(added)) {
        expect(value, path).toEqual({ en: '' });
      }
    }
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION);
    expect(redirectOf(drawn).searchParams.get('done')).toBe('add');
  });

  test('31. add: the form that adds first puts the block before every other', async () => {
    // A hero is only ever the first block (decision 6): a draft without one offers a block first.
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: blocks().slice(1) }));
    const page = await draw();
    const first = formsOf(page.body).find(
      (form) =>
        valueOf(form, 'action') === 'add' &&
        ![HERO, TEXT, QUESTIONS].some((key) => having(key)(form)),
    );
    if (first === undefined) throw new Error('No form adds a block first');
    await draw({ body: bodyOf(first, { type: 'rich_text' }) });
    const saved = savedBlocks();
    expect(saved).toHaveLength(3);
    expect(saved[0]?.type).toBe('rich_text');
    expect(saved.slice(1)).toEqual(blocks().slice(1));
  });

  test('31. move: a block one place up, and one place down', async () => {
    // Without a hero, which stays first (decision 6), so that the middle block moves both ways.
    const [, text, questions] = blocks();
    const other: Block = {
      key: 'bexampletx2',
      type: 'rich_text',
      body: { en: 'Example more words.' },
    };
    if (text === undefined || questions === undefined) throw new Error('The fixture lacks a block');
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [text, questions, other] }));
    const up = await submit('move', {}, (form) => having(QUESTIONS)(form) && having('up')(form));
    expect(savedBlocks()).toEqual([questions, text, other]);
    expect(vi.mocked(saveDraft).mock.calls[0]?.[1].expected).toBe(VERSION);
    expect(redirectOf(up.drawn).searchParams.get('done')).toBe('move');
    vi.mocked(saveDraft).mockClear();
    await submit('move', {}, (form) => having(QUESTIONS)(form) && having('down')(form));
    expect(savedBlocks()).toEqual([text, other, questions]);
  });

  test('31. remove: the block is gone, the others in their order', async () => {
    const { drawn } = await submit('remove', {}, having(TEXT));
    const [hero, , questions] = blocks();
    expect(savedBlocks()).toEqual([hero, questions]);
    expect(redirectOf(drawn).searchParams.get('done')).toBe('remove');
  });

  test('31. discard: the first post asks and changes nothing; with confirm=yes, discardDraft against expected', async () => {
    const asked = await submit('discard', { confirm: null });
    expect(discardDraft).not.toHaveBeenCalled();
    expect(asked.drawn.seeOther).toBeUndefined();
    expect(asked.drawn.status).toBeLessThan(400);
    expect(textOf(asked.drawn.body)).toContain(t('content.confirm.discard'));
    const confirm = formFor(asked.drawn.body, 'discard', having('yes'));
    expect(valueOf(confirm, 'confirm')).toBe('yes');
    const confirmed = await draw({ body: bodyOf(confirm) });
    expect(discardDraft).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(discardDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({ key: KEY, expected: VERSION });
    expect(redirectOf(confirmed).searchParams.get('done')).toBe('discard');
    expect(saveDraft).not.toHaveBeenCalled();
  });

  /** The body of the history's form that restores revision 1. */
  async function restoreBody(
    changes: Record<string, string | null> = {},
  ): Promise<URLSearchParams> {
    const page = await draw({ page: HistoryPage, path: `${PATH}/history` });
    expect(page.status).toBe(200);
    const [form, ...others] = formsOf(page.body).filter(
      (each) => valueOf(each, 'action') === 'restore',
    );
    if (form === undefined || others.length > 0) throw new Error('Not one form restores');
    return bodyOf(form, changes);
  }

  test('31. restore over a draft: the first post asks and changes nothing; with confirm=yes, restoreRevision of the number', async () => {
    const asked = await draw({ body: await restoreBody({ confirm: null }) });
    expect(restoreRevision).not.toHaveBeenCalled();
    expect(asked.seeOther).toBeUndefined();
    expect(asked.status).toBeLessThan(400);
    expect(textOf(asked.body)).toContain(t('content.confirm.restore', { number: '1' }));
    const confirm = formFor(asked.body, 'restore', having('yes'));
    vi.mocked(restoreRevision).mockResolvedValue(
      opened([{ key: 'bleftout001', type: 'rich_text' }]),
    );
    const confirmed = await draw({ body: bodyOf(confirm) });
    expect(restoreRevision).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(restoreRevision).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({ key: KEY, number: 1, expected: VERSION, personId: ACTOR.person });
    const location = redirectOf(confirmed);
    expect(location.searchParams.get('done')).toBe('restore');
    expect(location.searchParams.get('left')).toBe('bleftout001:rich_text');
  });

  test('31. restore without a draft asks nothing', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const drawn = await draw({ body: await restoreBody({ confirm: null }) });
    expect(restoreRevision).toHaveBeenCalledTimes(1);
    expect(vi.mocked(restoreRevision).mock.calls[0]?.[1].number).toBe(1);
    expect(redirectOf(drawn).searchParams.get('done')).toBe('restore');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. Publishing
// ---------------------------------------------------------------------------------------------------------

describe('36. publish: publishPage outside a transaction, and its record writes page.publish', () => {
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
    const { drawn } = await submit('publish');
    expect(publishPage).toHaveBeenCalledTimes(1);
    const [options] = vi.mocked(publishPage).mock.calls[0] ?? [];
    expect(during).toBe(false);
    expect(options?.client).toBe(standIn.connected);
    expect(options?.key).toBe(KEY);
    expect(options?.expected).toBe(VERSION);
    expect(options?.personId).toBe(ACTOR.person);
    expect(options?.stores).toBeDefined();
    expect(typeof options?.record).toBe('function');
    expect(redirectOf(drawn).searchParams.get('done')).toBe('publish');
    expect(saveDraft).not.toHaveBeenCalled();
  });

  test('36. its record writes one audit entry: page.publish, page_revision, the revision id, status and published_at, no text', async () => {
    await submit('publish');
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
    const { result, lines } = await logged(() => submit('publish'));
    expect(lines).toContain(left);
    expect(redirectOf(result.drawn).searchParams.get('done')).toBe('publish');
  });

  test('36. a NotWithdrawnError is logged with the ids it left public and answered as its cause', async () => {
    const left = '5eed0098-0000-4000-8000-0000000000d2';
    vi.mocked(publishPage).mockRejectedValue(
      new NotWithdrawnError(new ContentError('stale'), [left]),
    );
    const { result, lines } = await logged(() => submit('publish'));
    expect(lines).toContain(left);
    expect(result.drawn.status).toBe(409);
    expect(result.drawn.seeOther).toBeUndefined();
    expect(textOf(result.drawn.body)).toContain(t('content.refused.stale'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// 32. The statuses of a refused action
// ---------------------------------------------------------------------------------------------------------

describe('32. a refused action draws the editor again with its status', () => {
  test('32. invalid is 422: each BlockError beside its field, a fault of the page above the blocks, the values posted kept', async () => {
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [
        { block: TEXT, field: 'body.en', code: 'too_long' },
        { block: '', field: '', code: 'too_large' },
      ]),
    );
    const { drawn } = await submit(
      'save',
      { 'body.en': 'Example words kept by a refusal.' },
      having(TEXT),
    );
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    const words = textOf(drawn.body);
    expect(words).toContain(t('content.refused.invalid'));
    expect(words).toContain(t('content.fault.too_large'));
    // The fault of the page as a whole is drawn before the first block.
    expect(drawn.body.indexOf(t('content.fault.too_large'))).toBeLessThan(
      drawn.body.indexOf(`value="${HERO}"`),
    );
    const form = formFor(drawn.body, 'save', having(TEXT));
    const control = form.controls.find((each) => each.attributes.get('name') === 'body.en');
    expect(control?.value).toBe('Example words kept by a refusal.');
    expect(control?.attributes.get('aria-invalid')).toBe('true');
    const described = (control?.attributes.get('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id !== '')
      .map((id) => textOfId(drawn.body, id));
    expect(described.join(' | ')).toContain(t('content.fault.too_long'));
    // What was posted is stored nowhere, so its form alone is marked as not saved (docs/slices/P1-22.md, repair 8).
    expect(form.attributes.has('data-unsaved')).toBe(true);
    const others = formsOf(drawn.body).filter((each) => each.attributes.has('data-unsaved'));
    expect(others).toHaveLength(1);
  });

  test('32. a fault of an item field is drawn beside that field', async () => {
    vi.mocked(saveDraft).mockRejectedValue(
      new ContentError('invalid', [
        { block: QUESTIONS, field: 'items.0.question.ro', code: 'markup' },
      ]),
    );
    const { drawn } = await submit(
      'save',
      { 'items.0.question.ro': 'Exemplu <b>' },
      having(QUESTIONS),
    );
    expect(drawn.status).toBe(422);
    const form = formFor(drawn.body, 'save', having(QUESTIONS));
    const control = form.controls.find(
      (each) => each.attributes.get('name') === 'items.0.question.ro',
    );
    expect(control?.attributes.get('aria-invalid')).toBe('true');
    expect(control?.value).toBe('Exemplu <b>');
    const described = (control?.attributes.get('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id !== '')
      .map((id) => textOfId(drawn.body, id));
    expect(described.join(' | ')).toContain(t('content.fault.markup'));
  });

  test('32. stale is 409: the newer draft drawn, a line that someone else changed it, nothing of the post kept', async () => {
    const newer = draft({
      version: VERSION + 3,
      blocks: blocks().map((block) =>
        block.key === TEXT ? { ...block, body: { en: 'Example words of someone else.' } } : block,
      ),
    });
    const page = await draw();
    const form = formFor(page.body, 'save', having(TEXT));
    vi.mocked(getDraft).mockResolvedValue(newer);
    vi.mocked(saveDraft).mockRejectedValue(new ContentError('stale'));
    const drawn = await draw({ body: bodyOf(form, { 'body.en': 'Example words of mine.' }) });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(textOf(drawn.body)).toContain(t('content.refused.stale'));
    expect(drawn.body).not.toContain('Example words of mine.');
    expect(textOf(drawn.body)).toContain('Example words of someone else.');
    const redrawn = formFor(drawn.body, 'save', having(TEXT));
    expect(valueOf(redrawn, 'expected')).toBe(String(VERSION + 3));
  });

  test('32. no_draft and not_a_draft are 409, the line saying which', async () => {
    for (const code of ['no_draft', 'not_a_draft'] as const) {
      vi.mocked(saveDraft).mockRejectedValueOnce(new ContentError(code));
      const { drawn } = await submit('save', {}, having(TEXT));
      expect(drawn.status, code).toBe(409);
      expect(drawn.seeOther, code).toBeUndefined();
      expect(textOf(drawn.body), code).toContain(t(`content.refused.${code}`));
    }
  });

  test('32. not_ready is 409 and names the block whose picture is not ready', async () => {
    vi.mocked(publishPage).mockRejectedValue(
      new ContentError('not_ready', [{ block: HERO, field: 'picture', code: 'not_ready' }]),
    );
    const { drawn } = await submit('publish');
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    const words = textOf(drawn.body);
    expect(words).toContain(t('content.refused.not_ready'));
    const alert = roleText(drawn.body, 'alert');
    const named =
      alert.includes(HERO) ||
      alert.includes(t('content.block.heading', { type: t('content.type.hero'), place: '1' }));
    expect(named, `the hero is named: ${alert}`).toBe(true);
  });

  test('32. not_found is 404', async () => {
    vi.mocked(saveDraft).mockRejectedValue(new ContentError('not_found'));
    const { drawn } = await submit('save', {}, having(TEXT));
    expect(drawn.status).toBe(404);
    expect(drawn.seeOther).toBeUndefined();
  });

  test("32. any other failure is logged by its name and code and answered 500 with the frame's sentence", async () => {
    vi.mocked(saveDraft).mockRejectedValue(new Error('example failure at db.example.org'));
    const { result, lines } = await logged(() => submit('save', {}, having(TEXT)));
    expect(lines).toContain('"error":"Error"');
    expect(lines).not.toContain('example failure');
    expect(result.drawn.status).toBe(500);
    expect(result.drawn.seeOther).toBeUndefined();
    const words = textOf(result.drawn.body);
    expect(words).toContain(t('error.server.text'));
    expect(words).not.toContain('example failure');
    expect(result.drawn.body).not.toContain('db.example.org');
  });

  test('32. a value out of its form is 422, and the store is not asked to save', async () => {
    const refused = await submit('move', { direction: 'sideways' }, (form) =>
      having(QUESTIONS)(form),
    );
    expect(refused.drawn.status).toBe(422);
    expect(refused.drawn.seeOther).toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// The lead's rulings after the review of part 2 (45 to 51)
// ---------------------------------------------------------------------------------------------------------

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
  return [...alert.matchAll(/<a\b[^>]*href="([^"]*)"/gi)].map((match) => match[1] ?? '');
}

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
    const page = await draw();
    const sent = bodyOf(formFor(page.body, 'save', having(TEXT)), body);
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
    const page = await draw();
    const sent = bodyOf(formFor(page.body, 'save', having(TEXT)), {
      'body.en': 'a'.repeat(PAGE_FORM_MAX_BYTES),
    });
    const drawn = await draw({ body: sent });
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
    const page = await draw();
    const sent = bodyOf(formFor(page.body, 'save', having(TEXT)), {
      'body.en': 'Example <b>first</b>',
    });
    sent.append('body.en', 'Example words posted second.');
    const drawn = await draw({ body: sent });
    expect(drawn.status).toBe(422);
    const text = savedBlocks().find((block) => block.key === TEXT) as
      { body?: { en?: string } } | undefined;
    expect(text?.body?.en).toBe('Example <b>first</b>');
    const redrawn = formFor(drawn.body, 'save', having(TEXT));
    expect(valueOf(redrawn, 'body.en')).toBe('Example <b>first</b>');
  });
});

describe('49. a fault is marked on the control the summary leads to', () => {
  test("49. a picture's fault is on its file input, which the summary links to", async () => {
    vi.mocked(publishPage).mockRejectedValue(
      new ContentError('not_ready', [{ block: HERO, field: 'picture.asset', code: 'not_ready' }]),
    );
    const { drawn } = await submit('publish');
    expect(drawn.status).toBe(409);
    const file = controlsOf(drawn.body).find(
      (control) => control.attributes.get('id') === `${HERO}-picture-file`,
    );
    expect(file?.attributes.get('type')).toBe('file');
    expect(file?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, file).join(' | ')).toContain(t('content.fault.not_ready'));
    expect(alertLinks(drawn.body)).toContain(`#${HERO}-picture-file`);
  });

  test("49. the summary links a refused add's type fault to the select it is drawn beside", async () => {
    const { drawn } = await submit('add', { type: 'countdown' }, having(TEXT));
    expect(drawn.status).toBe(422);
    const select = formFor(drawn.body, 'add', having(TEXT)).controls.find(
      (control) => control.tag === 'select',
    );
    const id = select?.attributes.get('id') ?? '';
    expect(id).not.toBe('');
    expect(select?.attributes.get('aria-invalid')).toBe('true');
    expect(alertLinks(drawn.body)).toEqual([`#${id}`]);
  });

  test('49. the list answers a context that may not act with 403 and its own sentence', async () => {
    vi.mocked(withContext).mockRejectedValue(
      Object.assign(new Error('permission denied for table page'), { code: '42501' }),
    );
    const drawn = await draw({ page: ListPage, path: '/admin/pages' });
    expect(drawn.status).toBe(403);
    const words = textOf(drawn.body);
    expect(words).toContain(t('content.refused.not_allowed'));
    expect(words).not.toContain(t('error.server.text'));
  });

  test("49. the list answers a failure with 500 and the frame's sentence", async () => {
    vi.mocked(withContext).mockRejectedValue(new Error('example failure at db.example.org'));
    const { result } = await logged(() => draw({ page: ListPage, path: '/admin/pages' }));
    expect(result.status).toBe(500);
    expect(textOf(result.body)).toContain(t('error.server.text'));
    expect(result.body).not.toContain('db.example.org');
  });
});

describe("50. the hero's and the donate block's sentences are text areas, one line in the store", () => {
  test('50. the sentence is drawn in text areas, and a line break posted becomes a space', async () => {
    const page = await draw();
    const hero = formFor(page.body, 'save', having(HERO));
    for (const language of ['en', 'ro', 'es']) {
      const control = hero.controls.find(
        (each) => each.attributes.get('name') === `sentence.${language}`,
      );
      expect(control?.tag, language).toBe('textarea');
    }
    const drawn = await draw({
      body: bodyOf(hero, { 'sentence.en': 'An example sentence,\r\nbroken\nin\rthree.' }),
    });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('save');
    const saved = savedBlocks().find((block) => block.key === HERO) as
      { sentence?: { en?: string } } | undefined;
    expect(saved?.sentence?.en).toBe('An example sentence, broken in three.');
  });

  test("50. the donate block's sentence is drawn in text areas", async () => {
    const donate: Block = {
      key: 'bexampledn1',
      type: 'donate',
      sentence: { en: 'Example sentence.', ro: 'Propoziție exemplu.', es: 'Frase de ejemplo.' },
    };
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [...blocks(), donate] }));
    const page = await draw();
    const form = formFor(page.body, 'save', having('bexampledn1'));
    const control = form.controls.find((each) => each.attributes.get('name') === 'sentence.en');
    expect(control?.tag).toBe('textarea');
  });
});

describe("51. one word for a picture not ready yet, the season editor's", () => {
  test('51. the picture state, the done line of an upload and the preview note say it in each language', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const say = translator(locale);
      const word = say('season.hero.asset.pending');
      expect(say('content.picture.processing'), locale).toBe(word);
      expect(say('content.done.upload'), locale).toContain(
        locale === 'en' ? 'being prepared' : word,
      );
      expect(say('content.preview.draftNote').toLowerCase(), locale).toContain(
        locale === 'en' ? 'being prepared' : word.toLowerCase(),
      );
    }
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

/** The one restore form of the history of the page. */
async function historyRestoreForm(): Promise<Form> {
  const page = await draw({ page: HistoryPage, path: `${PATH}/history` });
  expect(page.status, 'the read of the history').toBe(200);
  const [form, ...others] = formsFor(page.body, 'restore');
  if (form === undefined || others.length > 0) throw new Error('Not one form restores');
  return form;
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
  test('32. a value out of its form is 422, and the store is not asked: a field of another form posted to an action other than save', async () => {
    const cases: [string, Record<string, string | null>, ((form: Form) => boolean) | undefined][] =
      [
        ['add', { type: 'steps', 'body.en': 'Example stray words.' }, having(TEXT)],
        ['move', { type: 'steps' }, (form) => having(QUESTIONS)(form) && having('up')(form)],
        ['remove', { direction: 'up' }, having(TEXT)],
        ['discard', { block: TEXT }, undefined],
        ['publish', { confirm: 'yes' }, undefined],
      ];
    for (const [action, changes, where] of cases) {
      const { drawn } = await submit(action, changes, where);
      expect(drawn.status, action).toBe(422);
      expect(drawn.seeOther, action).toBeUndefined();
      expect(roleText(drawn.body, 'alert'), action).toContain(t('content.fault.format'));
    }
    const restore = await draw({ body: bodyOf(await historyRestoreForm(), { block: TEXT }) });
    expect(restore.status, 'restore').toBe(422);
    expect(restore.seeOther, 'restore').toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
    expect(discardDraft).not.toHaveBeenCalled();
    expect(restoreRevision).not.toHaveBeenCalled();
    expect(publishPage).not.toHaveBeenCalled();
  });

  test('31. restore without a draft asks nothing of a number out of its form: 422 format, and no revision is read', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    const form = await historyRestoreForm();
    vi.mocked(getRevision).mockClear();
    for (const number of ['one', '0', '-1', '1.5', '']) {
      const drawn = await draw({ body: bodyOf(form, { number }) });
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
  test('31. discard: a version other than the draft one is 409 stale, and no question is asked', async () => {
    const { drawn } = await submit('discard', { confirm: null, expected: String(VERSION - 1) });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(textOf(drawn.body)).toContain(t('content.refused.stale'));
    expect(formsFor(drawn.body, 'discard', having('yes'))).toEqual([]);
    expect(discardDraft).not.toHaveBeenCalled();
  });

  test('31. restore over a draft: a version other than the draft one is 409 stale, and no question is asked', async () => {
    const form = await historyRestoreForm();
    const drawn = await draw({
      body: bodyOf(form, { confirm: null, expected: String(VERSION - 1) }),
    });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(textOf(drawn.body)).toContain(t('content.refused.stale'));
    expect(formsFor(drawn.body, 'restore', having('yes'))).toEqual([]);
    expect(restoreRevision).not.toHaveBeenCalled();
  });
});

describe("32. a page's picture marked decorative with an alternative text is the fault both", () => {
  test('32. a picture both decorative and described is 422 both on its box, the store not asked; with the text cleared it is saved decorative', async () => {
    const [, text, questions] = blocks();
    if (text === undefined || questions === undefined) throw new Error('The fixture lacks a block');
    vi.mocked(getDraft).mockResolvedValue(draft({ blocks: [heroWithPicture(), text, questions] }));
    const { drawn } = await submit('save', { 'picture.decorative': 'yes' }, having(HERO));
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(saveDraft).not.toHaveBeenCalled();
    const box = formFor(drawn.body, 'save', having(HERO)).controls.find(
      (control) => control.attributes.get('name') === 'picture.decorative',
    );
    expect(box?.attributes.get('type')).toBe('checkbox');
    expect(box?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, box).join(' | ')).toContain(t('content.fault.both'));

    // Positive control: the box ticked with the text cleared is a decorative picture.
    const cleared = await submit(
      'save',
      { 'picture.decorative': 'yes', 'picture.alt.en': '' },
      having(HERO),
    );
    expect(redirectOf(cleared.drawn).searchParams.get('done')).toBe('save');
    const saved = savedBlocks().find((block) => block.key === HERO) as
      { picture?: unknown } | undefined;
    expect(saved?.picture).toEqual({
      asset: PICTURE_ASSET,
      alt: { en: '', ro: '', es: '' },
      decorative: true,
    });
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
    const page = await draw();
    const form = formFor(page.body, 'save', having(QUESTIONS));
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
  });
});

describe('37. a rich-text field names its syntax under it', () => {
  test('37. the rich text names the syntax of decision 7; a text that is no rich text does not', async () => {
    const page = await draw();
    const hint = t('content.hint.richText');
    expect(textOf(formFor(page.body, 'save', having(TEXT)).markup)).toContain(hint);
    expect(textOf(formFor(page.body, 'save', having(HERO)).markup)).not.toContain(hint);
    expect(textOf(formFor(page.body, 'save', having(QUESTIONS)).markup)).not.toContain(hint);
  });
});

describe('30. the current revision by its number, and a time in the organisation’s zone', () => {
  test('30. the editor names the current revision by its number, and its time in the organisation’s zone, whatever the zone of the server', async () => {
    vi.mocked(currentRevision).mockResolvedValue({
      ...published(),
      number: 41,
      publishedAt: new Date('2026-11-01T21:05:00.000Z'),
    });
    // The server's own zone is set far from Bucharest's, so that a time written in it differs.
    const zone = process.env['TZ'];
    process.env['TZ'] = 'Pacific/Auckland';
    let drawn: Drawn;
    try {
      drawn = await draw();
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
    expect(drawn.status).toBe(200);
    const [before = '', after = ''] = t('content.editor.current', {
      number: '41',
      time: '\u0001',
    }).split('\u0001');
    const words = textOf(drawn.body);
    const start = words.indexOf(before);
    expect(start, words).toBeGreaterThanOrEqual(0);
    const end = words.indexOf(after, start + before.length);
    const time = words.slice(start + before.length, end);
    // 21:05 in UTC on 1 November is 23:05 in Bucharest; the zone is not written on every line.
    expect(time).toMatch(/^1 Nov(?: 2026)?, 23:05$/);
  });
});

describe('30. the list keeps the language of its address in its links', () => {
  test("30. list: the link to each page's editor carries the lang the list was opened with", async () => {
    const drawn = await draw({ page: ListPage, path: '/admin/pages?lang=ro' });
    expect(drawn.status).toBe(200);
    const editors = PAGE_KEYS.map((key) => `/admin/pages/${key}`);
    const links = [...drawn.body.matchAll(new RegExp(`<a\\b${ATTRIBUTES}>`, 'gi'))]
      .map((match) => attributesOf(match[1] ?? '').get('href') ?? '')
      .map((href) => new URL(href, APP_ORIGIN))
      .filter((url) => editors.includes(url.pathname));
    expect(links.map((url) => url.pathname)).toEqual(editors);
    for (const url of links) expect(url.searchParams.get('lang'), url.pathname).toBe('ro');
  });
});

describe('37. a hero stays first', () => {
  test('37. hero first: no move of the hero, no move up past it, no add before it, and no add offers a hero', async () => {
    const page = await draw();
    expect(formsFor(page.body, 'move', having(HERO))).toEqual([]);
    expect(formsFor(page.body, 'move', (form) => having(TEXT)(form) && having('up')(form))).toEqual(
      [],
    );
    // Positive control: the block after the hero moves down, and the next one up.
    expect(
      formsFor(page.body, 'move', (form) => having(TEXT)(form) && having('down')(form)),
    ).toHaveLength(1);
    expect(
      formsFor(page.body, 'move', (form) => having(QUESTIONS)(form) && having('up')(form)),
    ).toHaveLength(1);
    expect(formsFor(page.body, 'add', (form) => valueOf(form, 'after') === '')).toEqual([]);
    const adds = formsFor(page.body, 'add');
    expect(adds.map((form) => valueOf(form, 'after'))).toEqual([HERO, TEXT, QUESTIONS]);
    for (const form of adds) {
      expect(form.markup, valueOf(form, 'after')).toMatch(/<option\b[^>]*value="rich_text"/);
      expect(form.markup, valueOf(form, 'after')).not.toMatch(/<option\b[^>]*value="hero"/);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// The history and the preview: rules the mutation check of the page files found no test to hold
// (private/work/mut/page-files-mutations.py)
// ---------------------------------------------------------------------------------------------------------

/** The error of a statement the database refused for want of a privilege. */
function insufficientPrivilege(): Error {
  return Object.assign(new Error('permission denied for table page_revision'), { code: '42501' });
}

describe('the history and the preview: the rules the mutation check found no test to hold', () => {
  test('30. the history of a key that is no page key is 404, and nothing is read', async () => {
    for (const key of ['nothing', 'files', 'HOME']) {
      const drawn = await draw({ page: HistoryPage, key, path: `/admin/pages/${key}/history` });
      expect(drawn.status, key).toBe(404);
      expect(textOf(drawn.body), key).toContain(t('content.refused.not_found'));
    }
    expect(history).not.toHaveBeenCalled();
    expect(getDraft).not.toHaveBeenCalled();
  });

  test('31. the history without a draft: each restore form carries an empty expected', async () => {
    vi.mocked(history).mockResolvedValue([
      { number: 2, publishedAt: new Date('2026-11-02T09:00:00.000Z') },
      { number: 1, publishedAt: new Date('2026-11-01T09:00:00.000Z') },
    ]);
    // The control: with a draft, each carries the draft's version.
    const withDraft = await draw({ page: HistoryPage, path: `${PATH}/history` });
    expect(withDraft.status).toBe(200);
    const drafted = formsFor(withDraft.body, 'restore');
    expect(drafted).toHaveLength(2);
    for (const form of drafted) expect(valueOf(form, 'expected')).toBe(String(VERSION));

    vi.mocked(getDraft).mockResolvedValue(null);
    const without = await draw({ page: HistoryPage, path: `${PATH}/history` });
    expect(without.status).toBe(200);
    const forms = formsFor(without.body, 'restore');
    expect(forms.map((form) => valueOf(form, 'number'))).toEqual(['2', '1']);
    for (const form of forms) expect(valueOf(form, 'expected')).toBe('');
  });

  test('30. the history writes each time in the organisation’s zone, whatever the zone of the server', async () => {
    vi.mocked(history).mockResolvedValue([
      { number: 3, publishedAt: new Date('2026-11-01T21:05:00.000Z') },
    ]);
    // The server's own zone is set far from Bucharest's, so that a time written in it differs.
    const zone = process.env['TZ'];
    process.env['TZ'] = 'Pacific/Auckland';
    let drawn: Drawn;
    try {
      drawn = await draw({ page: HistoryPage, path: `${PATH}/history` });
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
    expect(drawn.status).toBe(200);
    const cells = [
      ...drawn.body.matchAll(new RegExp(`<td\\b${ATTRIBUTES}>([\\s\\S]*?)</td>`, 'gi')),
    ]
      .filter(
        (match) =>
          attributesOf(match[1] ?? '').get('data-label') === t('content.history.published'),
      )
      .map((match) => textOf(match[2] ?? ''));
    expect(cells).toHaveLength(1);
    const [time = ''] = cells;
    // 21:05 in UTC on 1 November is 23:05 in Bucharest; the zone is not written on every line.
    expect(time).toMatch(/^1 Nov(?: 2026)?, 23:05$/);
  });

  test('49. the history answers a context that may not act with 403 and its own sentence', async () => {
    vi.mocked(withContext).mockRejectedValue(insufficientPrivilege());
    const drawn = await draw({ page: HistoryPage, path: `${PATH}/history` });
    expect(drawn.status).toBe(403);
    const words = textOf(drawn.body);
    expect(words).toContain(t('content.refused.not_allowed'));
    expect(words).not.toContain(t('content.refused.not_found'));
    expect(words).not.toContain(t('error.server.text'));
  });

  test('49. the preview answers a context that may not act with 403 and its own sentence', async () => {
    vi.mocked(withContext).mockRejectedValue(insufficientPrivilege());
    const drawn = await draw({
      page: PreviewPage,
      path: `${PATH}/preview?revision=draft&lang=en`,
    });
    expect(drawn.status).toBe(403);
    const words = textOf(drawn.body);
    expect(words).toContain(t('content.refused.not_allowed'));
    expect(words).not.toContain(t('content.refused.not_found'));
    expect(words).not.toContain(t('error.server.text'));
  });
});
