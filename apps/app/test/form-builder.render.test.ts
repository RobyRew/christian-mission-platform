// docs/slices/P1-11.md, part 2: the builder of a season's questions (rulings 32 to 37), drawn with the
// container API: `/admin/seasons/[season]/questions`, `GET` and `POST`, a version read only and its preview.
// The store of packages/forms is stood in for by a list of rows in memory that refuses what the store refuses
// (`stale`, `not-a-draft`, `not-found`, `invalid`), and a transaction that throws puts the list back. Each
// action is read from the forms the page draws and posted as a browser posts it; what is read afterwards is
// the list. The fields are found by the names ruling 34 gives them, and the words of the page by their role
// (a status, an alert, the question a form with `confirm=yes` belongs to), since the messages are the
// builder's. The integration test (form-builder.integration.test.ts) runs the same pages over HTTP against
// the database. Every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import {
  actorOf,
  expectedAccess,
  PERSONAS,
  TARGET_A,
  TARGET_B,
} from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { builderActionSchema } from '@platform/forms/builder';
import {
  type Definition,
  definitionSchema,
  type Question,
  QUESTION_TYPES,
  type QuestionType,
  textIn,
} from '@platform/forms/definition';
import { FormError } from '@platform/forms/errors';
import { formatDate } from '@platform/forms/format';
import {
  HINT_MAX,
  LABEL_MAX,
  MAX_QUESTIONS,
  OPTION_LABEL_MAX,
  OPTIONS_MAX,
} from '@platform/forms/limits';
import { clientPayload } from '@platform/forms/messages';
import {
  currentPublished,
  discardDraft,
  getDefinition,
  listVersions,
  openDraft,
  publishDraft,
  saveDraft,
  type StoredDefinition,
} from '@platform/forms/store';
import { LOCALES, type MessageKey, translator } from '@platform/i18n';
import { getSeason, type Season } from '@platform/season/store';

import { tellResult } from '../src/components/form-builder/preview.ts';
import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { routeOf } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';

import { THIS_YEAR } from './support/shell-world.ts';

interface Statement {
  text: string;
  values: unknown[];
  inTransaction: boolean;
}

/** The stand-in of the connection: it keeps each statement sent, and answers every one with no row. */
const standIn = vi.hoisted(() => {
  const statements: { text: string; values: unknown[]; inTransaction: boolean }[] = [];
  const state = { inTransaction: false, failOn: undefined as RegExp | undefined };
  const query = (
    text: string | { text: string; values?: unknown[] },
    values: unknown[] = [],
  ): Promise<{ rows: never[]; rowCount: number }> => {
    const sql = typeof text === 'string' ? text : text.text;
    const bound = typeof text === 'string' ? values : (text.values ?? []);
    statements.push({ text: sql, values: bound, inTransaction: state.inTransaction });
    if (state.failOn?.test(sql) === true) return Promise.reject(new Error('refused by the test'));
    return Promise.resolve({ rows: [], rowCount: 0 });
  };
  const client = { query, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool, statements, state };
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

vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSeason: vi.fn() };
});

vi.mock('@platform/forms/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listVersions: vi.fn(),
    getDefinition: vi.fn(),
    currentPublished: vi.fn(),
    openDraft: vi.fn(),
    saveDraft: vi.fn(),
    discardDraft: vi.fn(),
    publishDraft: vi.fn(),
  };
});

// ---------------------------------------------------------------------------------------------------------
// The pages, found by the route each is the file of
// ---------------------------------------------------------------------------------------------------------

type Page = Parameters<AstroContainer['renderToResponse']>[0];

const EDITOR = '/admin/seasons/[season]/questions';
const VERSION = '/admin/seasons/[season]/questions/[version]';
const PREVIEW = '/admin/seasons/[season]/questions/[version]/preview';
type Route = typeof EDITOR | typeof VERSION | typeof PREVIEW;

/** The address the questions are read at since docs/slices/P1-23.md, section 4; their forms post to `EDITOR`. */
const SECTION = '/season/form';

/** Read when a test draws them, so that this file loads while a page is missing and each test says which. */
const PAGES = import.meta.glob<{ default: Page }>([
  '../src/pages/season/form.astro',
  '../src/pages/admin/seasons/*/questions.astro',
  '../src/pages/admin/seasons/*/questions/**/*.astro',
]);

async function pageOf(route: Route | typeof SECTION): Promise<Page> {
  const found = Object.entries(PAGES).find(
    ([path]) =>
      path
        .replace(/^\.\.\/src\/pages/, '')
        .replace(/\.astro$/, '')
        .replace(/\/index$/, '') === route,
  );
  if (found === undefined) throw new Error(`No page of apps/app is the route ${route}`);
  return (await found[1]()).default;
}

// ---------------------------------------------------------------------------------------------------------
// The season, the person and the questions
// ---------------------------------------------------------------------------------------------------------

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

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_coordinator',
  verifiedEmail: undefined,
};

/** The Coordinator of season A of the access harness: `seasons.manage` in that season alone. */
function coordinator(): Actor {
  const who = PERSONAS.find((persona) => persona.name === 'coordinator of season A');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no Coordinator of season A');
  return actor;
}

const ACTOR = coordinator();
const ACCESS: Access = {
  session: SESSION,
  person: ACTOR.person,
  actor: ACTOR,
  decision: undefined,
};

const SEASON = TARGET_A.season ?? '';
const TARGET_B_SEASON = TARGET_B.season ?? '';
/** A season of the right form that the stand-in does not have. */
const NO_SEASON = '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11';
const PATH = `/admin/seasons/${SEASON}/questions`;

/** The connection of the frame: the season of these tests is the one in hand, and nothing else is there. */
const FRAME_CLIENT = {
  query: (statement: string | { text: string }): Promise<{ rows: object[]; rowCount: number }> => {
    const text = typeof statement === 'string' ? statement : statement.text;
    const rows = /from season\s+order by featured/.test(text)
      ? [{ ...THIS_YEAR, id: SEASON }]
      : text.includes('from person where id')
        ? [{ given_name: 'Mircea', family_name: 'Exemplu' }]
        : [];
    return Promise.resolve({ rows, rowCount: rows.length });
  },
};

function season(state: Season['state'] = 'draft'): Season {
  return {
    id: SEASON,
    slug: 'example-season',
    name: { en: 'Example Season', ro: 'Sezonul Exemplu', es: 'Temporada Ejemplo' },
    place: null,
    kind: 'mission',
    timeZone: 'Europe/Madrid',
    featured: false,
    state,
    autoAdvance: true,
    version: 3,
    registrationOpensOn: null,
    registrationClosesOn: null,
    trainingDay: null,
    startsOn: null,
    endsOn: null,
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    startsAt: null,
    hero: null,
    createdAt: new Date('2026-11-01T09:00:00.000Z'),
    updatedAt: new Date('2026-11-01T09:00:00.000Z'),
  };
}

const SHORT = 'qshorttext1';
const LONG = 'qlongtextt1';
const SINGLE = 'qsinglecho1';
const MULTIPLE = 'qmultiplec1';
const NUMBER = 'qnumberqst1';
const DATE = 'qdatequest1';
const YES_NO = 'qyesnoques1';
const RATING = 'qratingqst1';
const FILE = 'qfilequest1';
const FIRST = 'ofirstopti1';
const SECOND = 'osecondopt1';
const THIRD = 'othirdopti1';

function three(text: string): { en: string; ro: string; es: string } {
  return { en: `${text} in English`, ro: `${text} în română`, es: `${text} en español` };
}

function options(name: string): { key: string; label: ReturnType<typeof three> }[] {
  return [
    { key: FIRST, label: three(`${name} alpha`) },
    { key: SECOND, label: three(`${name} beta`) },
    { key: THIRD, label: three(`${name} gamma`) },
  ];
}

/** One question of each type, with every setting its type can have, every text in the three languages. */
function everyType(): Question[] {
  const base = { required: false, class: 'C2' };
  return definitionSchema.parse({
    questions: [
      { ...base, key: SHORT, type: 'short_text', label: three('Short words'), maxLength: 100 },
      {
        ...base,
        key: LONG,
        type: 'long_text',
        label: three('Long words'),
        hint: { en: 'A first line.\nA second line.', ro: 'Un indiciu.', es: 'Una pista.' },
        required: true,
        class: 'C3',
        maxLength: 2000,
      },
      {
        ...base,
        key: SINGLE,
        type: 'single_choice',
        label: three('One choice'),
        options: options('One'),
      },
      {
        ...base,
        key: MULTIPLE,
        type: 'multiple_choice',
        label: three('Many choices'),
        options: options('Many'),
        minSelected: 1,
        maxSelected: 2,
      },
      {
        ...base,
        key: NUMBER,
        type: 'number',
        label: three('A number'),
        min: 1,
        max: 10,
        integer: true,
      },
      {
        ...base,
        key: DATE,
        type: 'date',
        label: three('A day'),
        min: '2027-07-01',
        max: '2027-08-31',
      },
      { ...base, key: YES_NO, type: 'yes_no', label: three('Yes or no') },
      { ...base, key: RATING, type: 'rating', label: three('A rating'), scale: 5 },
      {
        ...base,
        key: FILE,
        type: 'file',
        label: three('A document'),
        kinds: ['image', 'pdf'],
      },
    ],
  }).questions;
}

const PUBLISHED_ID = '5eed0111-0000-4000-8000-000000000001';
const DRAFT_ID = '5eed0111-0000-4000-8000-000000000002';

function version(overrides: Partial<StoredDefinition> = {}): StoredDefinition {
  return {
    id: PUBLISHED_ID,
    seasonId: SEASON,
    kind: 'application',
    version: 1,
    status: 'published',
    definition: { questions: everyType().slice(0, 1) },
    createdBy: ACTOR.person,
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    publishedAt: new Date('2026-12-01T10:00:00.000Z'),
    publishedBy: ACTOR.person,
    ...overrides,
  };
}

function draft(questions: Question[] = everyType()): StoredDefinition {
  return version({
    id: DRAFT_ID,
    version: 2,
    status: 'draft',
    definition: { questions },
    updatedAt: new Date('2026-12-02T09:30:15.123Z'),
    publishedAt: null,
    publishedBy: null,
  });
}

// ---------------------------------------------------------------------------------------------------------
// The store in memory
// ---------------------------------------------------------------------------------------------------------

let rows: StoredDefinition[] = [];
let contexts: unknown[] = [];

/** The row of a draft as the store locks it: the refusals of `saveDraft`, `discardDraft`, `publishDraft`. */
function locked(id: string, expected: Date | undefined): StoredDefinition {
  const row = rows.find((each) => each.id === id);
  if (row === undefined) throw new FormError('not-found');
  if (row.status !== 'draft') throw new FormError('not-a-draft');
  if (expected !== undefined && expected.getTime() !== row.updatedAt.getTime()) {
    throw new FormError('stale');
  }
  return row;
}

function replace(row: StoredDefinition): StoredDefinition {
  rows = rows.map((each) => (each.id === row.id ? row : each));
  return row;
}

/** What a store function gives: the answer of `work`, or a refused promise for what it throws. */
function settled<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}

beforeEach(() => {
  contexts = [];
  rows = [version(), draft()];
  standIn.statements.length = 0;
  standIn.state.inTransaction = false;
  standIn.state.failOn = undefined;
  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person, the seasons and what they have not read in their own context: the season in hand
    // here, and no transaction of the page's.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return await work(FRAME_CLIENT).catch(() => undefined);
    // The head of the settings counts who is coming, under the right that reads them (season-editor/office.ts).
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === 'applications.read')
      return await work(standIn.client);
    contexts.push(context);
    const before = rows;
    standIn.state.inTransaction = true;
    try {
      return await work(standIn.client);
    } catch (error) {
      rows = before;
      throw error;
    } finally {
      standIn.state.inTransaction = false;
    }
  }) as unknown as typeof withContext);
  seasonIs('draft');
  vi.mocked(listVersions).mockImplementation((_client, id, kind) =>
    settled(() =>
      rows
        .filter((row) => row.seasonId === id && row.kind === kind)
        .sort((a, b) => b.version - a.version)
        .map((row) => ({
          id: row.id,
          version: row.version,
          status: row.status,
          publishedAt: row.publishedAt,
        })),
    ),
  );
  vi.mocked(getDefinition).mockImplementation((_client, id) =>
    settled(() => rows.find((row) => row.id === id) ?? null),
  );
  vi.mocked(currentPublished).mockImplementation((_client, id, kind) =>
    settled(
      () =>
        rows
          .filter((row) => row.seasonId === id && row.kind === kind && row.status === 'published')
          .sort((a, b) => b.version - a.version)[0] ?? null,
    ),
  );
  vi.mocked(openDraft).mockImplementation((_client, input) =>
    settled(() => {
      const existing = rows.find((row) => row.status === 'draft');
      if (existing !== undefined) return existing;
      const [current] = rows;
      const opened: StoredDefinition = {
        ...draft(current?.definition.questions ?? []),
        version: rows.length + 1,
        seasonId: input.seasonId,
        kind: input.kind,
        createdBy: input.personId,
      };
      rows = [...rows, opened];
      return opened;
    }),
  );
  vi.mocked(saveDraft).mockImplementation((_client, input) =>
    settled(() => {
      const row = locked(input.id, input.expected);
      const parsed = definitionSchema.safeParse(input.definition);
      if (!parsed.success) {
        throw new FormError(
          'invalid',
          parsed.error.issues.map((issue) => issue.path.map(String).join('.')),
        );
      }
      return replace({
        ...row,
        definition: parsed.data,
        updatedAt: new Date(row.updatedAt.getTime() + 1000),
      });
    }),
  );
  vi.mocked(discardDraft).mockImplementation((_client, id, expected) =>
    settled(() => {
      locked(id, expected);
      rows = rows.filter((row) => row.id !== id);
    }),
  );
  vi.mocked(publishDraft).mockImplementation((_client, input) =>
    settled(() =>
      replace({
        ...locked(input.id, input.expected),
        status: 'published',
        publishedAt: new Date('2026-12-03T09:00:00.000Z'),
        publishedBy: input.personId,
      }),
    ),
  );
});

function seasonIs(state: Season['state']): void {
  vi.mocked(getSeason).mockImplementation((_client, id) =>
    Promise.resolve(id === SEASON ? season(state) : null),
  );
}

/** The draft's questions as they are stored now. */
function stored(): Question[] {
  const row = rows.find((each) => each.status === 'draft');
  if (row === undefined) throw new Error('There is no draft');
  return row.definition.questions;
}

/** The question of `key` as `questions` hold it. */
function questionOf(questions: readonly Question[], key: string): Question {
  const question = questions.find((each) => each.key === key);
  if (question === undefined) throw new Error(`No question has the key ${key}`);
  return question;
}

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

interface Asked {
  route?: Route;
  season?: string;
  version?: string;
  /** The parameters of the address, with their `?`. */
  search?: string;
  body?: URLSearchParams;
}

async function draw(asked: Asked = {}): Promise<Drawn> {
  const asks = asked.route ?? EDITOR;
  // The questions of the season in hand are read in its settings; a post, and another season, are at their address.
  const read = asks === EDITOR && asked.body === undefined && (asked.season ?? SEASON) === SEASON;
  const route = read ? SECTION : asks;
  const params: Record<string, string> = read ? {} : { season: asked.season ?? SEASON };
  if (asks !== EDITOR) params['version'] = asked.version ?? '2';
  const address = route.replace(/\[(\w+)\]/g, (_, name: string) => params[name] ?? '');
  const url = new URL(`${address}${asked.search ?? ''}`, APP_ORIGIN);
  const headers = new Headers({ 'accept-language': 'en' });
  let init: RequestInit = { method: 'GET', headers };
  if (asked.body !== undefined) {
    const text = asked.body.toString();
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
  const response = await container.renderToResponse(await pageOf(route), {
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

interface Element {
  tag: string;
  attributes: Map<string, string>;
  /** The element whole, its own tags included. */
  markup: string;
}

const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);

/** Every element of `markup` that `where` picks by its tag and attributes, each closed at its own end. */
function elementsOf(
  markup: string,
  where: (tag: string, attributes: Map<string, string>) => boolean,
): Element[] {
  const found: Element[] = [];
  for (const match of markup.matchAll(new RegExp(`<([a-z][a-z0-9]*)\\b${ATTRIBUTES}>`, 'gi'))) {
    const tag = (match[1] ?? '').toLowerCase();
    const attributes = attributesOf(match[2] ?? '');
    if (!where(tag, attributes)) continue;
    let end = match.index + match[0].length;
    if (!VOID.has(tag)) {
      const same = new RegExp(`<(/?)${tag}\\b${ATTRIBUTES}>`, 'gi');
      same.lastIndex = end;
      for (let depth = 1; depth > 0;) {
        const next = same.exec(markup);
        if (next === null) break;
        depth += next[1] === '/' ? -1 : 1;
        end = same.lastIndex;
      }
    }
    found.push({ tag, attributes, markup: markup.slice(match.index, end) });
  }
  return found;
}

function elementOfId(markup: string, id: string): Element | undefined {
  return elementsOf(markup, (_, attributes) => attributes.get('id') === id)[0];
}

/** What the page itself draws, without the frame round it. */
function mainOf(markup: string): string {
  const [main] = elementsOf(markup, (tag) => tag === 'main');
  if (main === undefined) throw new Error('The page has no <main>');
  return main.markup;
}

/** The text of the elements of `role`; empty when there is none. */
function roleText(markup: string, role: string): string {
  return elementsOf(markup, (_, attributes) => attributes.get('role') === role)
    .map((element) => textOf(element.markup))
    .join(' ')
    .trim();
}

interface Control {
  tag: string;
  type: string;
  attributes: Map<string, string>;
  value: string;
  /** The values a select offers. */
  offered: string[];
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  return elementsOf(markup, (tag) => ['input', 'button', 'select', 'textarea'].includes(tag)).map(
    ({ tag, attributes, markup: whole }) => {
      const inner = whole.slice(whole.indexOf('>') + 1);
      const given = elementsOf(tag === 'select' ? inner : '', (name) => name === 'option').map(
        (option) => ({
          value: option.attributes.get('value') ?? textOf(option.markup),
          selected: option.attributes.has('selected'),
        }),
      );
      const value =
        tag === 'textarea'
          ? decoded(inner.replace(/<\/textarea>$/i, '').replace(/^\r?\n/, ''))
          : tag === 'select'
            ? ((given.find((option) => option.selected) ?? given[0])?.value ?? '')
            : (attributes.get('value') ?? '');
      const type = attributes.get('type') ?? (tag === 'button' ? 'submit' : 'text');
      return { tag, type, attributes, value, offered: given.map((option) => option.value) };
    },
  );
}

function formsOf(markup: string): Form[] {
  return elementsOf(markup, (tag) => tag === 'form').map((element) => ({
    attributes: element.attributes,
    markup: element.markup,
    controls: controlsOf(element.markup),
  }));
}

function nameOf(control: Control): string {
  return control.attributes.get('name') ?? '';
}

function controlOf(form: Form, name: string): Control {
  const control = form.controls.find((each) => nameOf(each) === name);
  if (control === undefined) {
    throw new Error(
      `The form has no control named ${name}; it has ${form.controls.map(nameOf).join(', ')}`,
    );
  }
  return control;
}

function valueOf(form: Form, name: string): string | undefined {
  return form.controls.find((control) => nameOf(control) === name)?.value;
}

type Where = (form: Form) => boolean;

/** Picks a form by the value one of its controls holds, such as the key of its question. */
function having(...values: string[]): Where {
  return (form) => values.every((value) => form.controls.some((each) => each.value === value));
}

function formsFor(markup: string, action: string, where?: Where): Form[] {
  return formsOf(markup).filter(
    (form) => valueOf(form, 'action') === action && (where?.(form) ?? true),
  );
}

/** The one form that posts `action` and that `where` picks; fails unless there is exactly one. */
function formFor(markup: string, action: string, where?: Where): Form {
  const found = formsFor(markup, action, where);
  const [form] = found;
  if (form === undefined || found.length > 1) {
    const all = formsOf(markup).map((each) => valueOf(each, 'action') ?? '(none)');
    throw new Error(
      `${String(found.length)} forms post ${action}, not one; the page's forms post ${all.join(', ')}`,
    );
  }
  return form;
}

type Changes = Record<string, string | string[] | null>;

/**
 * What a browser posts from `form`: its controls with their values, the button whose value is `press` (or the
 * form's first, named or not, which is the one Enter presses), then `changes` over them.
 */
function bodyOf(form: Form, changes: Changes = {}, press?: string): URLSearchParams {
  const body = new URLSearchParams();
  const buttons = form.controls.filter((each) => each.type === 'submit');
  const pressed = press === undefined ? buttons[0] : buttons.find((each) => each.value === press);
  if (press !== undefined && pressed === undefined) {
    throw new Error(`The form has no button that posts ${press}`);
  }
  for (const control of form.controls) {
    const name = nameOf(control);
    if (name === '' || control.attributes.has('disabled') || control.type === 'file') continue;
    if (control.tag === 'button' || control.type === 'submit') {
      if (control === pressed) body.append(name, control.value);
      continue;
    }
    if (['checkbox', 'radio'].includes(control.type) && !control.attributes.has('checked')) {
      continue;
    }
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    for (const each of value === null ? [] : [value].flat()) body.append(name, each);
  }
  return body;
}

/** The change that ticks or clears the box `name` of `form`. */
function tick(form: Form, name: string, on = true): Changes {
  const box = controlOf(form, name);
  expect(box.type, `${name} is a checkbox`).toBe('checkbox');
  return { [name]: on ? (box.attributes.get('value') ?? 'on') : null };
}

/** The rows of options a form draws, in their order: each row's controls by the end of their names. */
function optionRows(form: Form): Map<string, Control>[] {
  const found = new Map<number, Map<string, Control>>();
  for (const control of form.controls) {
    const match = /^options\.(\d+)\.(.+)$/.exec(nameOf(control));
    if (match === null) continue;
    const index = Number(match[1]);
    const row = found.get(index) ?? new Map<string, Control>();
    row.set(match[2] ?? '', control);
    found.set(index, row);
  }
  return [...found].sort(([a], [b]) => a - b).map(([, row]) => row);
}

/** What the buttons of a row of options post in `arrange` (ruling 34), in the order they are drawn. */
function arrangesOf(form: Form, row: number): string[] {
  return form.controls
    .filter((control) => control.type === 'submit' && nameOf(control) === 'arrange')
    .map((control) => control.value)
    .filter((value) => value.startsWith(`options.${String(row)}.`));
}

/** The path and the parameters of what the page left for the 303. */
function redirectOf(drawn: Drawn): URL {
  if (drawn.seeOther === undefined) {
    throw new Error(
      `No redirect was left (${String(drawn.status)}): ${roleText(drawn.body, 'alert')}`,
    );
  }
  return new URL(drawn.seeOther, APP_ORIGIN);
}

/** An action that was done: a redirect to the editor with `?done=<action>`; gives its fragment. */
function expectDone(drawn: Drawn, action: string): string {
  const url = redirectOf(drawn);
  expect(url.pathname).toBe(SECTION);
  expect(url.searchParams.get('done')).toBe(action);
  return decodeURIComponent(url.hash.slice(1));
}

/** Checks that the redirect's fragment names the part of the page that draws the question `key`. */
async function expectFragment(fragment: string, key: string): Promise<void> {
  const drawn = await draw();
  const element = fragment === '' ? undefined : elementOfId(drawn.body, fragment);
  expect(element, `the fragment "${fragment}" names an element of the editor`).toBeDefined();
  const part = element?.markup ?? '';
  expect(part, 'the element draws the question').toContain(
    questionOf(stored(), key).label.en.replace(/&/g, '&amp;'),
  );
  for (const other of stored().filter((each) => each.key !== key)) {
    expect(part, 'the element draws no other question').not.toContain(other.label.en);
  }
}

/** Reads the editor and posts the form of `action` (the one `where` picks) with `changes`. */
async function submit(
  action: string,
  changes: Changes | ((form: Form) => Changes) = {},
  where?: Where,
  press?: string,
): Promise<{ drawn: Drawn; form: Form; body: URLSearchParams }> {
  const page = await draw();
  expect(page.status, `the read before ${action}`).toBe(200);
  const form = formFor(page.body, action, where);
  const body = bodyOf(form, typeof changes === 'function' ? changes(form) : changes, press);
  return { drawn: await draw({ body }), form, body };
}

/** The form of the second step of `add` for a type, as `?add=<type>` draws it. */
async function addForm(type: QuestionType): Promise<Form> {
  const page = await draw({ search: `?add=${type}` });
  expect(page.status, `the form to add ${type}`).toBe(200);
  return formFor(page.body, 'add', having(type));
}

/** The question asked before `discard` or `publish`: the part of the page round its form `confirm=yes`. */
function questionAsked(markup: string, action: string): { text: string; form: Form } {
  const form = formsFor(markup, action).find((each) => valueOf(each, 'confirm') === 'yes');
  if (form === undefined) throw new Error(`No form posts ${action} with confirm=yes`);
  const round = elementsOf(
    mainOf(markup),
    (tag, attributes) =>
      ['section', 'dialog', 'aside', 'article', 'main'].includes(tag) ||
      ['alert', 'alertdialog', 'group', 'region'].includes(attributes.get('role') ?? ''),
  )
    .filter((element) => element.markup.includes(form.markup))
    .sort((a, b) => a.markup.length - b.markup.length);
  return { text: textOf(round[0]?.markup ?? ''), form };
}

/** The sentence of a fault, in English, by the end of its message's key. */
type FaultCode =
  Extract<MessageKey, `questions.fault.${string}`> extends `questions.fault.${infer Code}`
    ? Code
    : never;

function sentenceOf(code: FaultCode): string {
  return translator('en')(`questions.fault.${code}`);
}

/** The sentences that describe the element by its `aria-describedby`, one for each id it names. */
function descriptionsOf(markup: string, attributes: Map<string, string>): string[] {
  return (attributes.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOf(elementOfId(markup, id)?.markup ?? ''));
}

/** A link of the summary (the alert of the page): its words, and the element it leads to. */
function summaryOf(markup: string): { text: string; target: Element | undefined }[] {
  return elementsOf(markup, (_, attributes) => attributes.get('role') === 'alert')
    .flatMap((alert) => elementsOf(alert.markup, (tag) => tag === 'a'))
    .map((link) => {
      const href = link.attributes.get('href') ?? '';
      return {
        text: textOf(link.markup),
        target: href.includes('#')
          ? elementOfId(markup, decodeURIComponent(href.slice(href.indexOf('#') + 1)))
          : undefined,
      };
    });
}

/**
 * Checks a fault of a group: the summary says the sentence of `code` and leads to the control `name`, which
 * is marked and described by that sentence, as the group round it is (ruling 47).
 */
function expectGroupFault(markup: string, form: Form, name: string, code: FaultCode): void {
  const sentence = sentenceOf(code);
  const [link, ...others] = summaryOf(markup);
  expect(others, 'one fault is listed').toEqual([]);
  expect(link?.text, 'the summary says the fault').toContain(sentence);
  expect(link?.target?.attributes.get('name'), 'the control the summary leads to').toBe(name);
  const target = link?.target?.attributes ?? new Map<string, string>();
  expect(target.get('aria-invalid'), `${name} is marked invalid`).toBe('true');
  expect(descriptionsOf(markup, target), `${name} is described by the fault`).toContain(sentence);
  const groups = elementsOf(form.markup, (tag) => tag === 'fieldset').filter((group) =>
    descriptionsOf(markup, group.attributes).includes(sentence),
  );
  expect(groups, 'the group is described by the fault').toHaveLength(1);
  expect(controlsOf(groups[0]?.markup ?? '').map(nameOf)).toContain(name);
  expect(textOf(form.markup).split(sentence), 'the sentence is drawn once').toHaveLength(2);
  expect(
    form.controls.filter((each) => each.attributes.has('aria-invalid')).map(nameOf),
    'no other control is marked',
  ).toEqual([name]);
}

/**
 * Checks that `form`, drawn again after a refusal, says the fault beside the control `name`: marked invalid
 * and described by the sentence of `code`, which the form `before` the post did not have; and that the
 * summary says the same and leads there.
 */
function expectFault(
  markup: string,
  form: Form,
  name: string,
  before: Form,
  code: FaultCode,
): void {
  const control = controlOf(form, name);
  expect(control.attributes.get('aria-invalid'), `${name} is marked invalid`).toBe('true');
  const describedBy = (from: Form): string[] =>
    (valueOf(from, name) === undefined
      ? ''
      : (controlOf(from, name).attributes.get('aria-describedby') ?? '')
    )
      .split(/\s+/)
      .filter((id) => id !== '');
  const known = describedBy(before);
  const words = describedBy(form)
    .filter((id) => !known.includes(id))
    .map((id) => textOf(elementOfId(markup, id)?.markup ?? ''));
  expect(words, `${name} is described by its own fault`).toEqual([sentenceOf(code)]);
  const links = summaryOf(markup).filter((link) => link.target?.attributes.get('name') === name);
  expect(links, 'the summary links to the field at fault').toHaveLength(1);
  expect(links[0]?.text, 'the summary says the same fault').toContain(sentenceOf(code));
}

/**
 * Checks that what `body` posted is drawn in `form`: each text as posted, each box ticked as posted. A value
 * a select does not offer cannot be drawn in it, and is passed over.
 */
function expectKept(form: Form, body: URLSearchParams): void {
  for (const [name, value] of body) {
    if (['action', 'draft', 'expected', 'key', 'type'].includes(name)) continue;
    const same = form.controls.filter((control) => nameOf(control) === name);
    expect(same.length, `${name} is drawn again`).toBeGreaterThan(0);
    if (same[0]?.tag === 'select' && !same[0].offered.includes(value)) continue;
    const boxes = same.filter((control) => control.type === 'checkbox');
    if (boxes.length > 0) {
      expect(
        boxes.some(
          (box) => box.attributes.has('checked') && (box.attributes.get('value') ?? 'on') === value,
        ),
        `${name} is ticked again`,
      ).toBe(true);
    } else {
      expect(same[0]?.value, `${name} keeps what was posted`).toBe(value);
    }
  }
}

/** A page that refused a post: `status`, no redirect, an alert that says why, and nothing stored. */
function expectRefused(drawn: Drawn, status: number, before: StoredDefinition[]): void {
  expect(drawn.status, roleText(drawn.body, 'alert')).toBe(status);
  expect(drawn.seeOther).toBeUndefined();
  expect(roleText(drawn.body, 'alert'), 'an alert says why').not.toBe('');
  expect(rows).toEqual(before);
}

/** The fields by which a post names the draft it was drawn from. */
function naming(row: StoredDefinition): Record<string, string> {
  return { draft: row.id, expected: String(row.updatedAt.getTime()) };
}

const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// 43. The manifest's rows
// ---------------------------------------------------------------------------------------------------------

describe('43. the three rows of the builder in the manifest', () => {
  test('32. each row takes its methods only, each guarded by seasons.manage for the season of the address', () => {
    for (const [pattern, methods] of [
      [EDITOR, ['GET', 'POST']],
      [VERSION, ['GET']],
      [PREVIEW, ['GET']],
    ] as const) {
      const entry = routeOf(pattern);
      expect(Object.keys(entry?.methods ?? {}).sort(), pattern).toEqual([...methods]);
      expect(entry?.page, pattern).toBe(true);
      for (const method of methods) {
        const guard = (entry?.methods as Record<string, unknown>)[method] as {
          kind: string;
          permission?: string;
          target?: (params: object) => { season?: string };
          holds?: unknown[];
        };
        expect(guard.kind, `${method} ${pattern}`).toBe('permission');
        expect(guard.permission, `${method} ${pattern}`).toBe('seasons.manage');
        expect(guard.holds ?? [], `${method} ${pattern}`).toEqual([]);
        expect(guard.target?.({ season: SEASON, version: '1' }).season).toBe(SEASON);
      }
    }
  });

  test('43. the plan gives a season to the System Admin, the Director and a Coordinator of the organisation or of it, and to no one else', () => {
    const allowed = PERSONAS.filter(
      (who) => expectedAccess(who, 'seasons.manage', TARGET_A).allowed,
    ).map((who) => who.name);
    expect(allowed.sort()).toEqual(
      [
        'system admin',
        'director',
        'coordinator of the organisation',
        'coordinator of season A',
      ].sort(),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// 32. The pages, read
// ---------------------------------------------------------------------------------------------------------

describe('32. the editor, read', () => {
  // The first draw of the file loads every part of the page, which takes longer than a test has on a busy machine.
  test('31, 33. reads under seasons.manage, and every form of the draft carries its id and its instant', async () => {
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts as { actor?: { person: string; purpose: string } }[]) {
      expect(context.actor?.person).toBe(ACTOR.person);
      expect(context.actor?.purpose).toBe('seasons.manage');
    }
    for (const question of everyType()) {
      const form = formFor(drawn.body, 'update', having(question.key));
      expect(valueOf(form, 'key')).toBe(question.key);
      expect(formsFor(drawn.body, 'remove', having(question.key)), question.key).toHaveLength(1);
    }
    const posts = formsOf(mainOf(drawn.body)).filter(
      (form) => form.attributes.get('method')?.toLowerCase() === 'post',
    );
    expect(posts.length).toBeGreaterThan(everyType().length * 2);
    for (const form of posts) {
      const action = valueOf(form, 'action');
      expect(valueOf(form, 'draft'), action).toBe(DRAFT_ID);
      expect(valueOf(form, 'expected'), action).toBe(String(draft().updatedAt.getTime()));
    }
    expect(formsFor(drawn.body, 'open-draft')).toEqual([]);
    expect(formsFor(drawn.body, 'discard')).toHaveLength(1);
    expect(formsFor(drawn.body, 'publish')).toHaveLength(1);
  }, 30_000);

  test('32. without a draft: the versions with their pages, "Edit questions", and no other action', async () => {
    rows = [version(), version({ id: DRAFT_ID, version: 2 })];
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    const open = formFor(drawn.body, 'open-draft');
    expect(valueOf(open, 'draft')).toBeUndefined();
    for (const action of ['add', 'update', 'move', 'remove', 'discard', 'publish']) {
      expect(formsFor(drawn.body, action), action).toEqual([]);
    }
    const links = elementsOf(mainOf(drawn.body), (tag) => tag === 'a').map(
      (link) => new URL(link.attributes.get('href') ?? '', `${APP_ORIGIN}${PATH}`).pathname,
    );
    expect(links).toContain(`${PATH}/1`);
    expect(links).toContain(`${PATH}/2`);
  });

  test('32. a season with no version at all draws "Edit questions"', async () => {
    rows = [];
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    expect(formsFor(drawn.body, 'open-draft')).toHaveLength(1);
  });

  test('35. ?done=<action> is said in a status region for each action; an unknown one says nothing', async () => {
    const without = roleText((await draw()).body, 'status');
    for (const action of ['open-draft', 'add', 'update', 'move', 'remove', 'discard', 'publish']) {
      const said = roleText((await draw({ search: `?done=${action}` })).body, 'status');
      expect(said, action).not.toBe('');
      expect(said, action).not.toBe(without);
    }
    const unknown = await draw({ search: '?done=dropped-by-an-address' });
    expect(roleText(unknown.body, 'status')).toBe(without);
    expect(unknown.body).not.toContain('dropped-by-an-address');
  });

  test('40. a missing Romanian or Spanish text is marked in words, and a complete question is not', async () => {
    const [first, ...others] = everyType();
    if (first === undefined) throw new Error('no question');
    rows = [draft([{ ...first, label: { en: 'Untranslated words' } }, ...others])];
    const drawn = await draw();
    const marker = (locale: 'ro' | 'es'): string =>
      t('questions.marker.missing', { language: t(`questions.language.${locale}`) });
    const bare = textOf(formFor(drawn.body, 'update', having(SHORT)).markup);
    expect(bare).toContain(marker('ro'));
    expect(bare).toContain(marker('es'));
    const whole = textOf(formFor(drawn.body, 'update', having(LONG)).markup);
    expect(whole).not.toContain(marker('ro'));
    expect(whole).not.toContain(marker('es'));
  });

  test('31. a post, a version and a preview act under seasons.manage as the editor read does', async () => {
    const form = formFor((await draw()).body, 'update', having(SHORT));
    const asks = formFor((await draw()).body, 'publish');
    for (const asked of [
      { body: bodyOf(form) },
      { body: bodyOf(asks) },
      { route: VERSION },
      { route: PREVIEW },
    ] satisfies Asked[]) {
      contexts = [];
      await draw(asked);
      expect(contexts.length).toBeGreaterThan(0);
      for (const context of contexts as { actor?: { person: string; purpose: string } }[]) {
        expect(context.actor?.person).toBe(ACTOR.person);
        expect(context.actor?.purpose).toBe('seasons.manage');
      }
    }
  });

  test('31. opened in Romanian, its forms post there and an action done leads back there', async () => {
    const page = await draw({ search: '?lang=ro&done=move' });
    const posts = formsOf(mainOf(page.body)).filter(
      (form) => form.attributes.get('method')?.toLowerCase() === 'post',
    );
    expect(posts.length).toBeGreaterThan(everyType().length * 2);
    const targets = posts.map(
      (form) => new URL(form.attributes.get('action') ?? '', `${APP_ORIGIN}${PATH}`),
    );
    expect(new Set(targets.map((url) => `${url.pathname}${url.search}`))).toEqual(
      new Set([`${PATH}?lang=ro`]),
    );
    const search = targets[0]?.search ?? '';
    for (const [action, where] of [
      ['update', having(SHORT)],
      ['remove', having(SHORT)],
    ] as const) {
      const done = await draw({ search, body: bodyOf(formFor(page.body, action, where)) });
      expectDone(done, action);
      expect(redirectOf(done).searchParams.get('lang'), action).toBe('ro');
      rows = [version(), draft()];
    }
    // Without a language in the address none is added.
    const plain = await submit('update', {}, having(SHORT));
    expect(redirectOf(plain.drawn).searchParams.has('lang')).toBe(false);
  });

  test('31, 44. a season that is not there is 404 on every page, read or posted to, and nothing changes', async () => {
    const before = rows;
    for (const id of [NO_SEASON, 'not-a-season']) {
      for (const route of [EDITOR, VERSION, PREVIEW] as const) {
        const drawn = await draw({ route, season: id, version: '1' });
        expect(drawn.status, `${route} of ${id}`).toBe(404);
        expect(drawn.body).not.toContain(questionOf(everyType(), SHORT).label.en);
      }
      for (const body of [
        { action: 'open-draft' },
        { action: 'remove', key: SHORT, ...naming(draft()) },
        { action: 'discard', confirm: 'yes', ...naming(draft()) },
      ]) {
        const posted = await draw({ season: id, body: new URLSearchParams(body) });
        expect(posted.status, `${body.action} on ${id}`).toBe(404);
        expect(posted.seeOther).toBeUndefined();
      }
    }
    expect(rows).toEqual(before);
    expect(openDraft).not.toHaveBeenCalled();
  });
});

describe('32. a version, read only', () => {
  test('32. the published one and the draft, each by its number: its questions, no form and no script', async () => {
    for (const number of ['1', '2']) {
      const drawn = await draw({ route: VERSION, version: number });
      expect(drawn.status, number).toBe(200);
      const main = mainOf(drawn.body);
      const questions = number === '1' ? version().definition.questions : everyType();
      for (const question of everyType()) {
        const shown = textOf(main).includes(question.label.en);
        expect(shown, `${question.key} on version ${number}`).toBe(
          questions.some((each) => each.key === question.key),
        );
      }
      expect(formsOf(main), `version ${number} draws no form`).toEqual([]);
      expect(elementsOf(main, (tag) => tag === 'script')).toEqual([]);
    }
    const text = textOf(mainOf((await draw({ route: VERSION, version: '2' })).body));
    for (const option of options('Many')) expect(text).toContain(option.label.en);
  });

  test('32, 40. it marks each missing translation, and says which answers are sensitive and what each question is set to', async () => {
    const [short, ...others] = everyType();
    if (short === undefined) throw new Error('no question');
    const bare = others.map((question) =>
      question.type === 'single_choice'
        ? {
            ...question,
            options: question.options.map((option) =>
              option.key === SECOND ? { ...option, label: { en: 'Bare', ro: 'Simplu' } } : option,
            ),
          }
        : question,
    );
    rows = [draft([{ ...short, label: { en: 'Bare words' } }, ...bare])];
    const { body } = await draw({ route: VERSION, version: '2' });
    const card = (key: string): string => textOf(elementOfId(body, key)?.markup ?? '');
    const marker = (locale: 'ro' | 'es'): string =>
      t('questions.marker.missing', { language: t(`questions.language.${locale}`) });
    const marked: Record<string, ('ro' | 'es')[]> = { [SHORT]: ['ro', 'es'], [SINGLE]: ['es'] };
    const sensitive = t('questions.field.class');
    const settings: Record<string, string[]> = {
      [SHORT]: [t('questions.setting.maxLength', { max: '100' })],
      [LONG]: [t('questions.setting.maxLength', { max: '2,000' })],
      [MULTIPLE]: [
        t('questions.setting.minSelected', { min: '1' }),
        t('questions.setting.maxSelected', { max: '2' }),
      ],
      [NUMBER]: [
        t('questions.setting.integer'),
        t('questions.setting.min', { min: '1' }),
        t('questions.setting.max', { max: '10' }),
      ],
      [DATE]: [
        t('questions.setting.min.date', { min: formatDate('2027-07-01', 'en') }),
        t('questions.setting.max.date', { max: formatDate('2027-08-31', 'en') }),
      ],
      [RATING]: [t('questions.setting.scale', { scale: '5' })],
      [FILE]: [t('questions.field.kinds.image'), t('questions.field.kinds.pdf')],
    };
    for (const { key, type, required } of everyType()) {
      const text = card(key);
      expect(text, key).toContain(t(`questions.type.${type}`));
      for (const locale of ['ro', 'es'] as const) {
        expect(text.split(marker(locale)).length - 1, `${key} without its ${locale}`).toBe(
          marked[key]?.includes(locale) === true ? 1 : 0,
        );
      }
      expect(text.includes(sensitive), `${key} is sensitive`).toBe(key === LONG);
      expect(text, key).toContain(
        t(required ? 'questions.fact.required' : 'questions.fact.optional'),
      );
      for (const line of settings[key] ?? []) expect(text, key).toContain(line);
    }
  });

  test('32. a number with no version and an address out of form are 404 on the version and its preview', async () => {
    for (const route of [VERSION, PREVIEW] as const) {
      for (const number of ['0', '3', 'one', '1.5', '-1', '1e0', '12345678901', ' 1', '0x1']) {
        const drawn = await draw({ route, version: number });
        expect(drawn.status, `${route} of "${number}"`).toBe(404);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 37. The preview
// ---------------------------------------------------------------------------------------------------------

describe('37. the preview', () => {
  test.each(LOCALES)(
    '37. in %s: the questions through FormFields with their payload, the band, and links to the two others',
    async (locale) => {
      const drawn = await draw({ route: PREVIEW, version: '2', search: `?lang=${locale}` });
      expect(drawn.status).toBe(200);
      const [html] = elementsOf(drawn.body, (tag) => tag === 'html');
      expect(html?.attributes.get('lang')).toBe(locale);
      const wrappers = elementsOf(drawn.body, (_, attributes) =>
        attributes.has('data-form-payload'),
      );
      expect(wrappers).toHaveLength(1);
      const [wrapper] = wrappers;
      // As the browser's script reads it: the definition, the mode of a sending, the words of the language.
      const definition: Definition = { questions: everyType() };
      expect(JSON.parse(wrapper?.attributes.get('data-form-payload') ?? '')).toEqual(
        JSON.parse(JSON.stringify(clientPayload(definition, locale, 'submit'))),
      );
      const fields = textOf(wrapper?.markup ?? '');
      for (const question of everyType()) {
        expect(fields, question.key).toContain(textIn(question.label, locale));
      }
      // The version is said outside the questions, in the band.
      expect(textOf(mainOf(drawn.body).replace(wrapper?.markup ?? '', ' '))).toMatch(/\b2\b/);
      const links = elementsOf(mainOf(drawn.body), (tag) => tag === 'a')
        .map((link) => new URL(link.attributes.get('href') ?? '', `${APP_ORIGIN}${PATH}/2/preview`))
        .filter((url) => url.pathname === `${PATH}/2/preview`)
        .map((url) => url.searchParams.get('lang'));
      for (const other of LOCALES.filter((each) => each !== locale)) {
        expect(links, `a link to ${other}`).toContain(other);
      }
    },
  );

  /** The links of a page by their path and the parameters `lang` and `editor`, the frame left out. */
  /**
   * The page's own links: those of the panel's frame above it (the trail, the link back on a phone) keep
   * the page's `?lang=`, as every link of the panel does (docs/panel.md), and are not the page's.
   */
  async function linksOf(
    asked: Asked,
  ): Promise<{ path: string; lang: string | null; editor: string | null }[]> {
    const main = mainOf((await draw(asked)).body);
    const [page] = elementsOf(
      main,
      (tag, attributes) => tag === 'div' && attributes.get('class') === 'pn-page',
    );
    // The page's own actions stand at its title, in the layout's head.
    const actions = elementsOf(
      main,
      (tag, attributes) => tag === 'div' && attributes.get('class') === 'pn-actions',
    );
    const own = `${actions.map((each) => each.markup).join('')}${page?.markup ?? main}`;
    return elementsOf(own, (tag) => tag === 'a')
      .map((link) => link.attributes.get('href') ?? '')
      .filter((href) => !href.startsWith('#'))
      .map((href) => new URL(href, APP_ORIGIN))
      .map((url) => ({
        path: url.pathname,
        lang: url.searchParams.get('lang'),
        editor: url.searchParams.get('editor'),
      }));
  }

  test('46. from a page in Romanian, each preview and those it leads to come back to Romanian', async () => {
    const preview = `${PATH}/2/preview`;
    for (const route of [EDITOR, VERSION] as const) {
      const opened = (await linksOf({ route, search: '?lang=ro' })).filter(
        (link) => link.path === preview,
      );
      // One preview, in the page's language: the other two are a tap away inside it (the links below).
      expect(new Set(opened.map((link) => link.lang)), route).toEqual(new Set(['ro']));
      expect(new Set(opened.map((link) => link.editor)), route).toEqual(new Set(['ro']));
    }
    for (const locale of LOCALES) {
      const links = await linksOf({ route: PREVIEW, search: `?lang=${locale}&editor=ro` });
      for (const path of [PATH, `${PATH}/2`]) {
        expect(
          links.filter((link) => link.path === path),
          `${path} from ${locale}`,
        ).toEqual([{ path, lang: 'ro', editor: null }]);
      }
      const others = links.filter((link) => link.path === preview);
      expect(others.map((link) => [link.lang, link.editor])).toEqual(
        LOCALES.map((each) => [each, 'ro']),
      );
    }
  });

  test('46. a preview opened without the language to come back to has none in its links back', async () => {
    const links = await linksOf({ route: PREVIEW, search: '?lang=es' });
    for (const path of [PATH, `${PATH}/2`]) {
      expect(links.filter((link) => link.path === path)).toEqual([
        { path, lang: null, editor: null },
      ]);
    }
  });

  test('44, 48. its line says that the answers fit after a check that passed, until an answer changes', () => {
    const form = new EventTarget();
    let faulty = false;
    // As the script of packages/forms does, whose listener is the first of the form.
    form.addEventListener('submit', (event) => {
      if (faulty) event.preventDefault();
    });
    const line = { textContent: '', dataset: { words: 'These example answers fit.' } };
    tellResult(form, line);
    const check = (): boolean =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(check(), 'the form is not sent').toBe(false);
    expect(line.textContent).toBe('These example answers fit.');
    form.dispatchEvent(new Event('input', { bubbles: true }));
    expect(line.textContent, 'after an answer changed').toBe('');
    check();
    faulty = true;
    expect(check()).toBe(false);
    expect(line.textContent, 'after a check that found a fault').toBe('');
  });

  test('37. the band says "Preview", the version and the language', async () => {
    const drawn = await draw({ route: PREVIEW, version: '1', search: '?lang=en' });
    const [wrapper] = elementsOf(drawn.body, (_, attributes) =>
      attributes.has('data-form-payload'),
    );
    const round = textOf(mainOf(drawn.body).replace(wrapper?.markup ?? '', ' '));
    expect(round).toMatch(/preview/i);
    expect(round).toContain(t('questions.language.en'));
    expect(round).toMatch(/\b1\b/);
  });

  test('37. it has no send: no form posts, no control submits one, and a button checks the answers', async () => {
    const drawn = await draw({ route: PREVIEW, version: '2' });
    const main = mainOf(drawn.body);
    for (const form of formsOf(main)) {
      expect(form.attributes.get('method')?.toLowerCase() ?? 'get').not.toBe('post');
      expect(valueOf(form, 'action')).toBeUndefined();
      // A form of the method `dialog` outside a dialog sends nothing; any other would send the answers.
      if (form.attributes.get('method')?.toLowerCase() !== 'dialog') {
        expect(
          form.controls.filter((each) => ['submit', 'image'].includes(each.type)).map(nameOf),
          'a control sends the form',
        ).toEqual([]);
      }
    }
    expect(controlsOf(main).filter((each) => each.tag === 'button')).not.toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 34. The actions
// ---------------------------------------------------------------------------------------------------------

describe('34. open-draft', () => {
  test("34. makes the draft of the season's application form for the person, and leads back to the editor", async () => {
    rows = [version()];
    const { drawn } = await submit('open-draft');
    expectDone(drawn, 'open-draft');
    expect(openDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openDraft).mock.calls[0]?.[1]).toEqual({
      seasonId: SEASON,
      kind: 'application',
      personId: ACTOR.person,
    });
    expect(stored()).toEqual(version().definition.questions);
  });
});

describe('34. add, in two steps', () => {
  test('34. the first step is a GET form that offers the nine types as ?add=', async () => {
    const drawn = await draw();
    const form = formsOf(drawn.body).find((each) =>
      each.controls.some((control) => nameOf(control) === 'add'),
    );
    if (form === undefined) throw new Error('No form asks for the type of a new question');
    expect(form.attributes.get('method')?.toLowerCase() ?? 'get').toBe('get');
    const offered = form.controls
      .filter((control) => nameOf(control) === 'add')
      .flatMap((control) => (control.tag === 'select' ? control.offered : [control.value]))
      .filter((value) => value !== '');
    expect(offered.sort()).toEqual([...QUESTION_TYPES].sort());
  });

  test('34. a type that is none draws no form to add, and is not written back', async () => {
    const drawn = await draw({ search: '?add=no_such_type' });
    expect(drawn.status).toBeLessThan(500);
    expect(formsFor(drawn.body, 'add')).toEqual([]);
    // The bar's language control keeps the address's parameters (docs/slices/P1-12.md, ruling 60); what must
    // not hold the value is the page itself.
    const main = /<main\b[\s\S]*<\/main>/.exec(drawn.body)?.[0] ?? '';
    expect(main).not.toBe('');
    expect(main).not.toContain('no_such_type');
  });

  test.each(QUESTION_TYPES)(
    '34. %s: appended with keys the server makes and the settings a new question starts with',
    async (type) => {
      const before = stored();
      const form = await addForm(type);
      const choice = type === 'single_choice' || type === 'multiple_choice';
      const drawnRows = optionRows(form);
      expect(drawnRows, 'the rows of options at the start').toHaveLength(choice ? 4 : 0);
      for (const row of drawnRows) expect(row.has('key'), 'a posted key').toBe(false);
      const label = three('An added question');
      const changes: Changes = {
        'label.en': label.en,
        'label.ro': label.ro,
        'label.es': label.es,
      };
      if (choice) {
        // The second row stays blank: a row whose three texts are blank is no option.
        changes['options.0.label.en'] = 'The first choice';
        changes['options.0.label.ro'] = 'Prima alegere';
        changes['options.2.label.en'] = 'The other choice';
      }
      const fragment = expectDone(await draw({ body: bodyOf(form, changes) }), 'add');
      const after = stored();
      expect(after.slice(0, -1)).toEqual(before);
      const added = after.at(-1);
      expect(added?.key).toMatch(/^q[a-z0-9]{10}$/);
      expect(before.map((each) => each.key)).not.toContain(added?.key);
      const settings: Record<QuestionType, object> = {
        short_text: { maxLength: 100 },
        long_text: { maxLength: 2000 },
        single_choice: {},
        multiple_choice: {},
        number: { integer: true },
        date: {},
        yes_no: {},
        rating: { scale: 5 },
        file: { kinds: ['image', 'pdf'] },
      };
      const chosen = {
        options: [
          {
            key: expect.stringMatching(/^o[a-z0-9]{10}$/) as unknown,
            label: { en: 'The first choice', ro: 'Prima alegere' },
          },
          {
            key: expect.stringMatching(/^o[a-z0-9]{10}$/) as unknown,
            label: { en: 'The other choice' },
          },
        ],
      };
      expect(added).toEqual({
        key: added?.key,
        type,
        label,
        required: false,
        class: 'C2',
        ...settings[type],
        ...(choice ? chosen : {}),
      });
      await expectFragment(fragment, added?.key ?? '');
    },
  );

  test('34. a choice type can be added with as many rows as a post names', async () => {
    const form = await addForm('single_choice');
    const changes: Changes = { 'label.en': 'A longer choice' };
    for (let index = 0; index < 6; index += 1) {
      changes[`options.${String(index)}.label.en`] = `Choice ${String(index)}`;
    }
    expectDone(await draw({ body: bodyOf(form, changes) }), 'add');
    const added = stored().at(-1);
    expect(
      added?.type === 'single_choice' ? added.options.map((each) => each.label.en) : [],
    ).toEqual(['Choice 0', 'Choice 1', 'Choice 2', 'Choice 3', 'Choice 4', 'Choice 5']);
  });
});

describe('34. update', () => {
  test.each(everyType().map((question) => [question.type, question.key] as const))(
    '34. %s: its form posted as it was drawn changes nothing of any question',
    async (_type, key) => {
      const before = stored();
      const { drawn } = await submit('update', {}, having(key));
      await expectFragment(expectDone(drawn, 'update'), key);
      expect(saveDraft).toHaveBeenCalledTimes(1);
      expect(stored()).toEqual(before);
    },
  );

  const CASES: readonly [string, string, (form: Form) => Changes, (from: Question) => object][] = [
    [
      'the label and the hint in three languages, required, sensitive, the length',
      SHORT,
      (form) => ({
        'label.en': 'Other words',
        'label.ro': 'Alte cuvinte',
        'label.es': 'Otras palabras',
        'hint.en': 'A new hint.',
        'hint.ro': 'Un indiciu nou.',
        'hint.es': 'Una pista nueva.',
        ...tick(form, 'required'),
        ...tick(form, 'class'),
        maxLength: '80',
      }),
      (from) => ({
        ...from,
        label: { en: 'Other words', ro: 'Alte cuvinte', es: 'Otras palabras' },
        hint: { en: 'A new hint.', ro: 'Un indiciu nou.', es: 'Una pista nueva.' },
        required: true,
        class: 'C3',
        maxLength: 80,
      }),
    ],
    [
      'a translation taken away, the hint taken away, no longer required or sensitive',
      LONG,
      (form) => ({
        'label.ro': '',
        'hint.en': '',
        'hint.ro': '',
        'hint.es': '',
        ...tick(form, 'required', false),
        ...tick(form, 'class', false),
        maxLength: '3000',
      }),
      (from) => ({
        key: from.key,
        type: 'long_text',
        label: { en: from.label.en, es: from.label.es },
        required: false,
        class: 'C2',
        maxLength: 3000,
      }),
    ],
    [
      'both bounds of a number taken away',
      NUMBER,
      () => ({ min: '', max: '' }),
      (from) => ({
        key: from.key,
        type: 'number',
        label: from.label,
        required: false,
        class: 'C2',
        integer: true,
      }),
    ],
    [
      'bounds that are no whole numbers, on a number that may be one',
      NUMBER,
      (form) => ({ ...tick(form, 'integer', false), min: '-2.5', max: '7.25' }),
      (from) => ({ ...from, integer: false, min: -2.5, max: 7.25 }),
    ],
    [
      'the first day moved and the last taken away',
      DATE,
      () => ({ min: '2027-06-15', max: '' }),
      (from) => ({
        key: from.key,
        type: 'date',
        label: from.label,
        required: false,
        class: 'C2',
        min: '2027-06-15',
      }),
    ],
    [
      'a yes or no made required',
      YES_NO,
      (form) => tick(form, 'required'),
      (from) => ({ ...from, required: true }),
    ],
    ['the scale of a rating', RATING, () => ({ scale: '7' }), (from) => ({ ...from, scale: 7 })],
    [
      'the kinds of a file',
      FILE,
      (form) => {
        const boxes = form.controls.filter(
          (each) => each.type === 'checkbox' && nameOf(each).startsWith('kinds'),
        );
        const pdf = boxes.find((each) => each.value === 'pdf' || nameOf(each).endsWith('.pdf'));
        if (boxes.length !== 2 || pdf === undefined) throw new Error('No box for each kind');
        const cleared = Object.fromEntries(boxes.map((each) => [nameOf(each), null]));
        return { ...cleared, [nameOf(pdf)]: pdf.attributes.get('value') ?? 'on' };
      },
      (from) => ({ ...from, kinds: ['pdf'] }),
    ],
    [
      'the most of a multiple choice changed and the fewest taken away',
      MULTIPLE,
      () => ({ minSelected: '', maxSelected: '3' }),
      (from) => ({
        key: from.key,
        type: 'multiple_choice',
        label: from.label,
        required: false,
        class: 'C2',
        options: options('Many'),
        maxSelected: 3,
      }),
    ],
  ];

  test.each(CASES)('34. %s', async (_what, key, changes, expected) => {
    const before = stored();
    const { drawn } = await submit('update', changes, having(key));
    expectDone(drawn, 'update');
    expect(stored()).toEqual(
      before.map((question) => (question.key === key ? expected(question) : question)),
    );
  });

  test('33. the store is given the draft, the instant the form was drawn from and the whole list, in a transaction', async () => {
    vi.mocked(saveDraft).mockImplementationOnce((client, input) => {
      expect(client).toBe(standIn.client);
      expect(standIn.state.inTransaction).toBe(true);
      expect(input.id).toBe(DRAFT_ID);
      expect(input.expected?.getTime()).toBe(draft().updatedAt.getTime());
      return Promise.resolve(draft());
    });
    const { drawn } = await submit('update', {}, having(SHORT));
    expectDone(drawn, 'update');
    expect(saveDraft).toHaveBeenCalledTimes(1);
  });

  test('34. bounds with decimals, drawn in Romanian with a comma, are saved as they were', async () => {
    const decimals = everyType().map((question) =>
      question.type === 'number' ? { ...question, integer: false, min: 2.5, max: 7.25 } : question,
    );
    rows = [version(), draft(decimals)];
    const search = '?lang=ro';
    const form = formFor((await draw({ search })).body, 'update', having(NUMBER));
    expect([valueOf(form, 'min'), valueOf(form, 'max')]).toEqual(['2,5', '7,25']);
    expectDone(await draw({ search, body: bodyOf(form) }), 'update');
    expect(stored()).toEqual(decimals);
  });
});

describe('34. the options of a choice', () => {
  test('34. a row for each with its key and the buttons that move and remove it, and two blank rows after them', async () => {
    const form = formFor((await draw()).body, 'update', having(SINGLE));
    const drawnRows = optionRows(form);
    expect(drawnRows).toHaveLength(5);
    expect(drawnRows.slice(0, 3).map((row) => row.get('key')?.value)).toEqual([
      FIRST,
      SECOND,
      THIRD,
    ]);
    for (const row of drawnRows.slice(0, 3)) {
      expect(row.get('key')?.type).toBe('hidden');
    }
    // The first has nothing above it, the last nothing under it; a blank row has no button.
    expect([0, 1, 2, 3, 4].map((row) => arrangesOf(form, row))).toEqual([
      ['options.0.down', 'options.0.remove'],
      ['options.1.up', 'options.1.down', 'options.1.remove'],
      ['options.2.up', 'options.2.remove'],
      [],
      [],
    ]);
    for (const row of drawnRows.slice(3)) {
      expect(row.get('key')?.value ?? '').toBe('');
      for (const language of ['en', 'ro', 'es']) {
        expect(row.get(`label.${language}`)?.value, language).toBe('');
      }
    }
  });

  test('34. changed, added in a blank row and removed at once: the others keep their keys, the new one gets one', async () => {
    const { drawn } = await submit(
      'update',
      {
        'options.0.label.en': 'One alpha, changed',
        'options.3.label.en': 'One delta',
        'options.3.label.ro': 'Unu delta',
      },
      having(SINGLE),
      'options.1.remove',
    );
    expectDone(drawn, 'update');
    const question = questionOf(stored(), SINGLE);
    const [alpha, , gamma] = options('One');
    expect(question).toEqual({
      ...questionOf(everyType(), SINGLE),
      options: [
        { key: FIRST, label: { ...alpha?.label, en: 'One alpha, changed' } },
        gamma,
        {
          key: expect.stringMatching(/^o[a-z0-9]{10}$/) as unknown,
          label: { en: 'One delta', ro: 'Unu delta' },
        },
      ],
    });
    const keys = question.type === 'single_choice' ? question.options.map((each) => each.key) : [];
    expect(new Set([...keys, SECOND]).size, 'the new key is of no other option').toBe(4);
  });

  test('34. moved twice, each with its own key and texts', async () => {
    const first = await submit('update', {}, having(MULTIPLE), 'options.2.up');
    expectDone(first.drawn, 'update');
    const second = await submit('update', {}, having(MULTIPLE), 'options.1.up');
    expectDone(second.drawn, 'update');
    const [alpha, beta, gamma] = options('Many');
    expect(questionOf(stored(), MULTIPLE)).toEqual({
      ...questionOf(everyType(), MULTIPLE),
      options: [gamma, alpha, beta],
    });
  });

  test('34. saved without a button of a row, as Enter saves it, they keep their order', async () => {
    const { drawn, body } = await submit('update', {}, having(SINGLE));
    expect(body.has('arrange')).toBe(false);
    expectDone(drawn, 'update');
    expect(stored()).toEqual(everyType());
  });
});

describe('34. one option moved by its own buttons alone', () => {
  test.each([
    ['the last, up, comes between', 'options.2.up', [FIRST, THIRD, SECOND]],
    ['the first, down, comes between', 'options.0.down', [SECOND, FIRST, THIRD]],
    ['the second, up, comes first', 'options.1.up', [SECOND, FIRST, THIRD]],
    ['the second, down, comes last', 'options.1.down', [FIRST, THIRD, SECOND]],
  ] as const)('34. %s', async (_what, press, keys) => {
    const { drawn } = await submit('update', {}, having(SINGLE), press);
    expectDone(drawn, 'update');
    const question = questionOf(stored(), SINGLE);
    expect(
      question.type === 'single_choice' ? question.options.map((each) => each.key) : [],
    ).toEqual(keys);
  });
});

describe('34. move and remove, which do not ask first', () => {
  test('34. a question one place up, and one place down', async () => {
    const keys = everyType().map((each) => each.key);
    const up = await submit('move', {}, having(LONG, 'up'));
    await expectFragment(expectDone(up.drawn, 'move'), LONG);
    expect(stored().map((each) => each.key)).toEqual([LONG, SHORT, ...keys.slice(2)]);
    const down = await submit('move', {}, having(LONG, 'down'));
    expectDone(down.drawn, 'move');
    expect(stored()).toEqual(everyType());
  });

  test('34. remove takes that question alone at its first post', async () => {
    const { drawn } = await submit('remove', {}, having(NUMBER));
    expectDone(drawn, 'remove');
    expect(stored()).toEqual(everyType().filter((each) => each.key !== NUMBER));
  });
});

describe('34. discard and publish ask first', () => {
  test.each(['discard', 'publish'])(
    '34. the first post of %s changes nothing and draws the question, whose form has confirm=yes',
    async (action) => {
      const before = rows;
      const { drawn } = await submit(action);
      expect(drawn.status, roleText(drawn.body, 'alert')).toBe(200);
      expect(drawn.seeOther).toBeUndefined();
      expect(rows).toEqual(before);
      expect(discardDraft).not.toHaveBeenCalled();
      expect(publishDraft).not.toHaveBeenCalled();
      const { text, form } = questionAsked(drawn.body, action);
      expect(text).not.toBe('');
      expect(valueOf(form, 'draft')).toBe(DRAFT_ID);
      expect(valueOf(form, 'expected')).toBe(String(draft().updatedAt.getTime()));
      // An answer that is not "yes" is no answer.
      const other = await draw({ body: bodyOf(form, { confirm: 'no' }) });
      expect(other.seeOther).toBeUndefined();
      expect(rows).toEqual(before);
    },
  );

  test('34. discard, confirmed, takes the draft away and leaves the published version', async () => {
    const { drawn } = await submit('discard');
    const { form } = questionAsked(drawn.body, 'discard');
    expectDone(await draw({ body: bodyOf(form) }), 'discard');
    expect(rows).toEqual([version()]);
    // The store compares the instant again under the row's lock, so it is given the one the form was drawn
    // from (ruling 33).
    expect(discardDraft).toHaveBeenCalledTimes(1);
    const [client, id, expected] = vi.mocked(discardDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(id).toBe(DRAFT_ID);
    expect(expected?.getTime()).toBe(draft().updatedAt.getTime());
  });

  /** The words of the primary buttons of a page. */
  const primary = (markup: string): string[] =>
    elementsOf(
      mainOf(markup),
      (tag, attributes) =>
        ['a', 'button', 'input'].includes(tag) &&
        (attributes.get('class') ?? '').split(/\s+/).includes('rw-btn--primary'),
    ).map((element) => textOf(element.markup));

  /** A draft whose questions are those of the published version. */
  const unchanged = (): StoredDefinition[] => [version(), draft(version().definition.questions)];

  /** The words of the primary buttons in sight while every question is closed: each holds its own save. */
  const primaryInSight = (markup: string): string[] =>
    primary(
      elementsOf(
        mainOf(markup),
        (tag, attributes) =>
          tag === 'section' && (attributes.get('class') ?? '').includes('mk-part--saves'),
      ).reduce((rest, row) => rest.replace(row.markup, ''), markup),
    );

  test('40, 43. the editor has one primary button in sight: to publish while the questions differ, to open a draft without one', async () => {
    expect(primaryInSight((await draw()).body)).toEqual([t('questions.button.publish')]);
    // An open question has its own save as the primary one, and the page's bar leaves (makers.css).
    const forms = formsFor((await draw()).body, 'update');
    for (const form of forms) {
      expect(primary(`<main>${form.markup}</main>`)).toEqual([t('questions.button.save')]);
    }
    rows = unchanged();
    const same = await draw();
    expect(primaryInSight(same.body)).toEqual([]);
    expect(formsFor(same.body, 'publish'), 'the button is drawn all the same').toHaveLength(1);
    rows = [version()];
    expect(primary((await draw()).body)).toEqual([t('questions.button.open-draft')]);
    rows = [draft([])];
    expect(primary((await draw()).body), 'a first draft with no question').toEqual([]);
  });

  test('49. the question before a publication has its own button as the primary one, whether or not the draft differs', async () => {
    for (const state of [rows, unchanged()]) {
      rows = state;
      const { drawn } = await submit('publish');
      const { form } = questionAsked(drawn.body, 'publish');
      expect(primary(`<main>${form.markup}</main>`)).toEqual([t('questions.button.publish')]);
      expect(primaryInSight(drawn.body), 'and no other').toHaveLength(1);
    }
    expect(primaryInSight((await submit('discard')).drawn.body), 'a discard has none').toEqual([]);
  });

  test.each(['discard', 'publish'])(
    '43. while %s is asked about, the buttons that ask are left out',
    async (action) => {
      const { drawn } = await submit(action);
      const asking = ['discard', 'publish'].flatMap((each) => formsFor(drawn.body, each));
      expect(asking.map((form) => [valueOf(form, 'action'), valueOf(form, 'confirm')])).toEqual([
        [action, 'yes'],
      ]);
    },
  );

  test('39, 45. publish, confirmed, publishes as the person and writes one audit entry in the same transaction, with no text', async () => {
    const { drawn } = await submit('publish');
    const { form } = questionAsked(drawn.body, 'publish');
    standIn.statements.length = 0;
    const transactions = contexts.length;
    expectDone(await draw({ body: bodyOf(form) }), 'publish');
    expect(contexts.length, 'one transaction publishes').toBeGreaterThan(transactions);
    expect(publishDraft).toHaveBeenCalledTimes(1);
    const [client, input] = vi.mocked(publishDraft).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input?.id).toBe(DRAFT_ID);
    expect(input?.personId).toBe(ACTOR.person);
    expect(input?.expected?.getTime()).toBe(draft().updatedAt.getTime());
    expect(rows.map((row) => row.status)).toEqual(['published', 'published']);
    const entries = audited();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.inTransaction).toBe(true);
    expect(entries[0]?.values.slice(0, 3)).toEqual([
      'form_definition.publish',
      'form_definition',
      DRAFT_ID,
    ]);
    const written = JSON.stringify(entries);
    for (const question of everyType()) {
      for (const text of Object.values(question.label)) expect(written).not.toContain(text);
    }
    for (const option of options('One')) expect(written).not.toContain(option.label.en);
  });

  test('39. an audit entry that is refused publishes nothing', async () => {
    const { drawn } = await submit('publish');
    const { form } = questionAsked(drawn.body, 'publish');
    const before = rows;
    standIn.state.failOn = /insert\s+into\s+audit_event/i;
    const { result } = await logged(() => draw({ body: bodyOf(form) }));
    expect(result.status).toBe(500);
    expect(result.seeOther).toBeUndefined();
    expect(rows).toEqual(before);
  });

  test('35. a draft the engine refuses at its publication is 422 with the fields at fault, and is not published', async () => {
    const before = rows;
    const { drawn: asked } = await submit('publish');
    const { form } = questionAsked(asked.body, 'publish');
    // As the store names the places of a draft that was saved under another limit.
    const at = everyType().findIndex((question) => question.key === NUMBER);
    const paths = ['questions.0.label.en', `questions.${String(at)}.min`];
    vi.mocked(publishDraft).mockImplementationOnce(() =>
      Promise.reject(new FormError('invalid', paths)),
    );
    const drawn = await draw({ body: bodyOf(form) });
    expectRefused(drawn, 422, before);
    expect(audited()).toEqual([]);
    const summary = summaryOf(drawn.body);
    expect(summary.map((link) => link.target?.attributes.get('name'))).toEqual(['label.en', 'min']);
    expect(summary[0]?.text).toContain(sentenceOf('invalid'));
    expect(summary[1]?.text).toContain(sentenceOf('out_of_range'));
    for (const [key, name] of [
      [SHORT, 'label.en'],
      [NUMBER, 'min'],
    ] as const) {
      const card = formFor(drawn.body, 'update', having(key));
      expect(
        card.controls.filter((each) => each.attributes.has('aria-invalid')).map(nameOf),
        key,
      ).toEqual([name]);
    }
  });

  test('39. open-draft, add, update, move, remove and discard write no audit entry', async () => {
    rows = [version()];
    expectDone((await submit('open-draft')).drawn, 'open-draft');
    const form = await addForm('yes_no');
    expectDone(await draw({ body: bodyOf(form, { 'label.en': 'An added one' }) }), 'add');
    const added = stored().at(-1)?.key ?? '';
    expectDone((await submit('update', {}, having(SHORT))).drawn, 'update');
    expectDone((await submit('move', {}, having(added, 'up'))).drawn, 'move');
    expectDone((await submit('remove', {}, having(added))).drawn, 'remove');
    const { drawn } = await submit('discard');
    const asked = questionAsked(drawn.body, 'discard');
    expectDone(await draw({ body: bodyOf(asked.form) }), 'discard');
    expect(audited()).toEqual([]);
  });

  test('34. the question of publish says what publishing is, and names each missing translation', async () => {
    const romanian = t('questions.language.ro');
    const spanish = t('questions.language.es');
    const asked = async (questions: Question[]): Promise<string> => {
      rows = [version(), draft(questions)];
      return questionAsked((await submit('publish')).drawn.body, 'publish').text;
    };
    const complete = await asked(everyType());
    expect(complete).toMatch(/cannot|can no longer|can't|never/i);
    expect(complete).toMatch(/new version/i);
    expect(complete).not.toContain(romanian);
    expect(complete).not.toContain(spanish);

    const [short, long, single] = everyType();
    if (short === undefined || long === undefined || single?.type !== 'single_choice') {
      throw new Error('The questions are not those of this file');
    }
    // A question is named by its place, as its card's heading names it (ruling 40), or by its words.
    const named = (text: string, place: number, words: string): boolean =>
      text.includes(words) || new RegExp(`question ${String(place)}\\b`, 'i').test(text);

    const label = await asked([{ ...short, label: { en: 'Bare words', es: 'Palabras' } }, long]);
    expect(named(label, 1, 'Bare words')).toBe(true);
    expect(label).toContain(romanian);
    expect(label).not.toContain(spanish);
    expect(named(label, 2, long.label.en), 'a complete question is named').toBe(false);

    const hint = await asked([short, { ...long, hint: { en: 'Bare hint', ro: 'Indiciu' } }]);
    expect(named(hint, 1, short.label.en), 'a complete question is named').toBe(false);
    expect(named(hint, 2, long.label.en)).toBe(true);
    expect(hint).toContain(spanish);
    expect(hint).not.toContain(romanian);

    const [alpha, ...others] = single.options;
    if (alpha === undefined) throw new Error('The question has no option');
    const option = await asked([
      short,
      { ...single, options: [{ key: alpha.key, label: { en: 'Bare option' } }, ...others] },
    ]);
    expect(named(option, 2, single.label.en)).toBe(true);
    expect(option).toContain(romanian);
    expect(option).toContain(spanish);
  });
});

/** The audit entries the page sent. */
function audited(): Statement[] {
  return standIn.statements.filter((each) => /insert\s+into\s+audit_event/i.test(each.text));
}

// ---------------------------------------------------------------------------------------------------------
// 35, 44. The refusals
// ---------------------------------------------------------------------------------------------------------

describe('35, 44. what is refused as invalid: 422, the fault beside its field, the values kept', () => {
  const FAULTS: readonly [string, string, string, FaultCode, (form: Form) => Changes][] = [
    ['a label blank in English', SHORT, 'label.en', 'blank', () => ({ 'label.en': '   ' })],
    [
      'a label over 200 characters',
      SHORT,
      'label.en',
      'too_long',
      () => ({ 'label.en': long(LABEL_MAX) }),
    ],
    [
      'a Romanian label over 200',
      LONG,
      'label.ro',
      'too_long',
      () => ({ 'label.ro': long(LABEL_MAX, 'ă') }),
    ],
    [
      'a label with markup',
      YES_NO,
      'label.en',
      'markup',
      () => ({ 'label.en': 'An <b>example</b>' }),
    ],
    [
      'a Spanish label with markup',
      YES_NO,
      'label.es',
      'markup',
      () => ({ 'label.es': 'x <!-- y' }),
    ],
    [
      'a hint over 500 characters',
      RATING,
      'hint.en',
      'too_long',
      () => ({ 'hint.en': long(HINT_MAX) }),
    ],
    [
      'a hint with no English text',
      RATING,
      'hint.en',
      'blank',
      () => ({ 'hint.ro': 'Un indiciu.' }),
    ],
    [
      'a short text over its longest',
      SHORT,
      'maxLength',
      'out_of_range',
      () => ({ maxLength: '201' }),
    ],
    ['a length that is no number', LONG, 'maxLength', 'whole', () => ({ maxLength: 'many' })],
    [
      'a fewest over the most of a number',
      NUMBER,
      'min',
      'above_max',
      () => ({ min: '11', max: '10' }),
    ],
    ['a bound that is no number', NUMBER, 'max', 'number', () => ({ max: 'ten' })],
    ['a bound that is no whole number', NUMBER, 'min', 'not_integer', () => ({ min: '1.5' })],
    [
      'a first day after the last',
      DATE,
      'min',
      'above_max',
      () => ({ min: '2027-09-01', max: '2027-08-31' }),
    ],
    ['a day that is none', DATE, 'max', 'date', () => ({ max: '2027-02-30' })],
    ['a scale over ten', RATING, 'scale', 'out_of_range', () => ({ scale: '11' })],
    [
      'a fewest over the most of a choice',
      MULTIPLE,
      'minSelected',
      'above_max',
      () => ({ minSelected: '3', maxSelected: '2' }),
    ],
    [
      'a most over the options there are',
      MULTIPLE,
      'maxSelected',
      'above_option_count',
      () => ({ maxSelected: '4' }),
    ],
    [
      'an option over 100 characters',
      SINGLE,
      'options.1.label.en',
      'too_long',
      () => ({ 'options.1.label.en': long(OPTION_LABEL_MAX) }),
    ],
    [
      'an option with markup',
      MULTIPLE,
      'options.2.label.ro',
      'markup',
      () => ({ 'options.2.label.ro': '<script>alert(1)</script>' }),
    ],
    [
      'a new option with no English text',
      SINGLE,
      'options.3.label.en',
      'blank',
      () => ({ 'options.3.label.ro': 'Doar în română' }),
    ],
    [
      'an invisible character in a label',
      SHORT,
      'label.en',
      'control_character',
      () => ({ 'label.en': 'An\u0007 example' }),
    ],
    // Ruling 50: a count of options starts at 1, and its sentence says so.
    ['a fewest of 0 options', MULTIPLE, 'minSelected', 'selected', () => ({ minSelected: '0' })],
    [
      'a most of 0 options',
      MULTIPLE,
      'maxSelected',
      'selected',
      () => ({ minSelected: '', maxSelected: '0' }),
    ],
    [
      'a fewest that is no number',
      MULTIPLE,
      'minSelected',
      'selected',
      () => ({ minSelected: 'two' }),
    ],
  ];

  function long(max: number, character = 'x'): string {
    return character.repeat(max + 1);
  }

  test.each(FAULTS)('44. update: %s', async (_what, key, name, code, changes) => {
    const before = rows;
    const { drawn, form, body } = await submit('update', changes, having(key));
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'update', having(key));
    expectFault(drawn.body, again, name, form, code);
    expectKept(again, body);
    expect(valueOf(again, 'expected')).toBe(String(draft().updatedAt.getTime()));
    // The other questions are drawn as they are stored, with no fault.
    for (const other of formsFor(drawn.body, 'update').filter((each) => !having(key)(each))) {
      expect(
        other.controls.filter((each) => each.attributes.get('aria-invalid') === 'true'),
      ).toEqual([]);
    }
  });

  /** The draft with the first two options of the single choice alone. */
  function twoOptions(): StoredDefinition[] {
    return [
      version(),
      draft(
        everyType().map((question) =>
          question.key === SINGLE && question.type === 'single_choice'
            ? { ...question, options: question.options.slice(0, 2) }
            : question,
        ),
      ),
    ];
  }

  test('44. update: fewer than two options is said at the options, and the one taken out is still there', async () => {
    rows = twoOptions();
    const before = rows;
    const { drawn, body } = await submit('update', {}, having(SINGLE), 'options.0.remove');
    body.delete('arrange');
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'update', having(SINGLE));
    expectKept(again, body);
    expectGroupFault(drawn.body, again, 'options.0.label.en', 'option_count');
  });

  test('47. update: a file with no kind is said at its kinds, on the box the summary leads to', async () => {
    const before = rows;
    const { drawn } = await submit(
      'update',
      (form) => ({ ...tick(form, 'kinds.image', false), ...tick(form, 'kinds.pdf', false) }),
      having(FILE),
    );
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'update', having(FILE));
    expect(controlOf(again, 'kinds.image').attributes.has('checked')).toBe(false);
    expect(controlOf(again, 'kinds.pdf').attributes.has('checked')).toBe(false);
    expectGroupFault(drawn.body, again, 'kinds.image', 'kinds');
  });

  test('47. a first option at fault beside too few options keeps its own sentence, and the group says the other', async () => {
    rows = twoOptions();
    const before = rows;
    const { drawn } = await submit(
      'update',
      { 'options.0.label.en': long(OPTION_LABEL_MAX) },
      having(SINGLE),
      'options.1.remove',
    );
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'update', having(SINGLE));
    const first = controlOf(again, 'options.0.label.en').attributes;
    expect(first.get('aria-invalid')).toBe('true');
    expect(descriptionsOf(drawn.body, first)).toEqual([sentenceOf('too_long')]);
    const groups = elementsOf(again.markup, (tag) => tag === 'fieldset').flatMap((group) =>
      descriptionsOf(drawn.body, group.attributes),
    );
    expect(groups).toEqual([sentenceOf('option_count')]);
  });

  test('50. the sentence of a count of options names what it takes, in each language', () => {
    for (const locale of LOCALES) {
      const said = translator(locale);
      const sentence = said('questions.fault.selected');
      expect(sentence, locale).toMatch(/\b1\b/);
      expect(sentence).not.toBe(said('questions.fault.whole'));
      expect(sentence).not.toBe(said('questions.fault.out_of_range'));
      expect(said('questions.fault.selected'), locale).toContain(String(OPTIONS_MAX));
    }
  });

  test('34, 44. a stored option whose texts are emptied is 422 at its English text, and is not removed', async () => {
    const before = rows;
    const { drawn, form } = await submit(
      'update',
      { 'options.0.label.en': '', 'options.0.label.ro': '', 'options.0.label.es': ' ' },
      having(SINGLE),
    );
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'update', having(SINGLE));
    expectFault(drawn.body, again, 'options.0.label.en', form, 'blank');
    expect(valueOf(again, 'options.0.key')).toBe(FIRST);
  });

  test('35. after an option removed or moved, a fault is at the row of its option as it was posted', async () => {
    const before = rows;
    const removed = await submit(
      'update',
      { 'options.1.label.en': long(OPTION_LABEL_MAX) },
      having(SINGLE),
      'options.0.remove',
    );
    expectRefused(removed.drawn, 422, before);
    const left = formFor(removed.drawn.body, 'update', having(SINGLE));
    expectFault(removed.drawn.body, left, 'options.1.label.en', removed.form, 'too_long');
    removed.body.delete('arrange');
    expectKept(left, removed.body);

    const moved = await submit(
      'update',
      { 'options.2.label.es': 'An <b>example</b>' },
      having(SINGLE),
      'options.2.up',
    );
    expectRefused(moved.drawn, 422, before);
    const again = formFor(moved.drawn.body, 'update', having(SINGLE));
    expectFault(moved.drawn.body, again, 'options.2.label.es', moved.form, 'markup');
  });

  test.each([
    ['a label blank in English', 'blank', { 'label.en': '', 'label.ro': 'Doar în română' }],
    ['a label over 200 characters', 'too_long', { 'label.en': long(LABEL_MAX) }],
    ['a label with markup', 'markup', { 'label.en': 'Words </p>' }],
  ] as const)('44. add: %s', async (_what, code, changes) => {
    const before = rows;
    const form = await addForm('short_text');
    const body = bodyOf(form, changes);
    const drawn = await draw({ body });
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'add', having('short_text'));
    expectFault(drawn.body, again, 'label.en', form, code);
    expectKept(again, body);
  });

  test.each([
    ['one option', { 'options.1.label.en': 'The only choice' }],
    ['no option', {}],
  ])('44. add: a choice with %s is refused at its options', async (_what, changes) => {
    const before = rows;
    const form = await addForm('multiple_choice');
    const body = bodyOf(form, { 'label.en': 'A choice of too few', ...changes });
    const drawn = await draw({ body });
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'add', having('multiple_choice'));
    expectKept(again, body);
    expectGroupFault(drawn.body, again, 'options.0.label.en', 'option_count');
  });

  test('35. add: a choice of six rows that is refused is drawn again with the six', async () => {
    const before = rows;
    const form = await addForm('single_choice');
    const texts = Object.fromEntries(
      Array.from({ length: 6 }, (_, index) => [
        `options.${String(index)}.label.en`,
        `Choice ${String(index)}`,
      ]),
    );
    const body = bodyOf(form, texts);
    const drawn = await draw({ body });
    expectRefused(drawn, 422, before);
    const again = formFor(drawn.body, 'add', having('single_choice'));
    expect(optionRows(again)).toHaveLength(6);
    expectKept(again, body);
    expectFault(drawn.body, again, 'label.en', form, 'blank');
  });

  /** `count` questions of yes or no, each with a key of its own. */
  function many(count: number): Question[] {
    return Array.from({ length: count }, (_, index) => ({
      key: `qmany${String(index).padStart(6, '0')}`,
      type: 'yes_no' as const,
      label: three(`Question ${String(index)}`),
      required: false,
      class: 'C2' as const,
    }));
  }

  /** A post that adds a question to the full draft `row`, with the words `label`. */
  function oneMore(row: StoredDefinition, label: string): Promise<Drawn> {
    const fields = { action: 'add', type: 'yes_no', 'label.en': label, ...naming(row) };
    return draw({ body: new URLSearchParams(fields) });
  }

  test('44. add: the fortieth question is taken, and the one after it refused with the reason', async () => {
    rows = [draft(many(MAX_QUESTIONS - 1))];
    const form = await addForm('yes_no');
    expectDone(await draw({ body: bodyOf(form, { 'label.en': 'The fortieth' }) }), 'add');
    expect(stored()).toHaveLength(MAX_QUESTIONS);
    const full = rows;
    const [row] = full;
    if (row === undefined) throw new Error('There is no draft');
    const refused = await oneMore(row, 'One question too many');
    expectRefused(refused, 422, full);
    expect(roleText(refused.body, 'alert')).toContain(sentenceOf('question_count'));
  });

  test('43. a full form says so and offers no other question, with a type in the address or without', async () => {
    const full = t('questions.add.full', { max: String(MAX_QUESTIONS) });
    const choosing = (markup: string): Form[] =>
      formsOf(markup).filter((form) => form.controls.some((each) => nameOf(each) === 'add'));
    rows = [draft(many(MAX_QUESTIONS))];
    for (const search of ['', '?add=yes_no']) {
      const drawn = await draw({ search });
      expect(textOf(mainOf(drawn.body)), search).toContain(full);
      expect(choosing(drawn.body), search).toEqual([]);
      expect(formsFor(drawn.body, 'add'), search).toEqual([]);
    }
    rows = [draft(many(MAX_QUESTIONS - 1))];
    const room = await draw();
    expect(textOf(mainOf(room.body))).not.toContain(full);
    expect(choosing(room.body)).toHaveLength(1);
  });

  test('35. add: the words of a question after the fortieth are drawn again with its refusal', async () => {
    const row = draft(many(MAX_QUESTIONS));
    rows = [row];
    const drawn = await oneMore(row, 'One question too many');
    expectRefused(drawn, 422, [row]);
    expect(
      controlsOf(drawn.body).map((each) => each.value),
      'the label posted is kept',
    ).toContain('One question too many');
  });

  test('34, 44. a field the action does not take, and an action that is none, are refused', async () => {
    const before = rows;
    const add = bodyOf(await addForm('short_text'), { 'label.en': 'An example' });
    const update = bodyOf(formFor((await draw()).body, 'update', having(SHORT)));
    const choice = bodyOf(await addForm('single_choice'), {
      'label.en': 'An example',
      'options.0.label.en': 'One choice',
      'options.1.label.en': 'Another choice',
    });
    const options = bodyOf(formFor((await draw()).body, 'update', having(SINGLE)), {
      'options.3.label.en': 'A new choice',
    });
    const remove = { action: 'remove', key: SHORT, ...naming(draft()) };
    const wrong: [string, URLSearchParams][] = [
      ['a key for an option on add', withField(choice, 'options.0.key', 'ochosenkey1')],
      ['a key for a new option on update', withField(options, 'options.3.key', 'ochosenkey1')],
      [
        "another key on an option of the question's",
        withField(options, 'options.0.key', 'ochosenkey1'),
      ],
      ['a move of an option that is not there', withField(options, 'arrange', 'options.7.up')],
      ['an arrange that is none', withField(options, 'arrange', 'options.0.sideways')],
      ['a key on add', withField(add, 'key', 'qchosenkey1')],
      ['a type that is none', withField(add, 'type', 'essay')],
      ['a type on update', withField(update, 'type', 'long_text')],
      ['a setting of another type on update', withField(update, 'scale', '5')],
      ['an unknown field on update', withField(update, 'colour', 'red')],
      ['a label on remove', new URLSearchParams({ ...remove, 'label.en': 'An example' })],
      [
        'a direction that is none',
        new URLSearchParams({ ...remove, action: 'move', direction: 'left' }),
      ],
      ['a key out of form', new URLSearchParams({ ...remove, key: 'q1' })],
      ['a draft out of form', new URLSearchParams({ ...remove, draft: 'the-draft' })],
      ['an unknown action', new URLSearchParams({ ...remove, action: 'empty' })],
      ['no action', new URLSearchParams({ key: SHORT, ...naming(draft()) })],
    ];
    for (const [what, body] of wrong) {
      const drawn = await draw({ body });
      expect([400, 422], `${what}: ${String(drawn.status)}`).toContain(drawn.status);
      expect(drawn.seeOther, what).toBeUndefined();
      expect(rows, what).toEqual(before);
    }
    // The same fields without the extra ones are taken, so that it is the extra ones that are refused.
    expectDone(await draw({ body: update }), 'update');
    rows = before;
    expectDone(await draw({ body: options }), 'update');
    rows = before;
    expectDone(await draw({ body: choice }), 'add');
  });

  function withField(body: URLSearchParams, name: string, value: string): URLSearchParams {
    const changed = new URLSearchParams(body);
    changed.set(name, value);
    return changed;
  }

  test('35. a body above any question is 413', async () => {
    const before = rows;
    const large = new URLSearchParams({
      action: 'update',
      key: SHORT,
      ...naming(draft()),
      'label.en': 'x'.repeat(4_000_000),
    });
    const drawn = await draw({ body: large });
    expect(drawn.status).toBe(413);
    expect(rows).toEqual(before);
  });
});

describe('33, 35. a post drawn from a draft that is no longer so', () => {
  /** Saves the draft as another window would: other words, a later instant. */
  function savedElsewhere(): StoredDefinition {
    const row = rows.find((each) => each.status === 'draft');
    if (row === undefined) throw new Error('There is no draft');
    const [first, ...others] = row.definition.questions;
    if (first === undefined) throw new Error('The draft has no question');
    return replace({
      ...row,
      definition: { questions: [{ ...first, label: three('Words of a later save') }, ...others] },
      updatedAt: new Date(row.updatedAt.getTime() + 1),
    });
  }

  test.each([
    ['update', { 'label.en': 'Words of the older window' }],
    ['move', { direction: 'down' }],
    ['remove', {}],
    ['discard', { confirm: 'yes' }],
    ['publish', { confirm: 'yes' }],
    ['discard', {}],
    ['publish', {}],
  ])(
    '33. %s with %j on an older save is 409: the newer draft is drawn and nothing is written',
    async (action, changes) => {
      const page = await draw();
      const where = ['discard', 'publish'].includes(action) ? undefined : having(SHORT);
      const [form] = formsFor(page.body, action, where);
      if (form === undefined) throw new Error(`No form posts ${action}`);
      const later = savedElsewhere();
      const before = rows;
      const drawn = await draw({ body: bodyOf(form, changes) });
      expectRefused(drawn, 409, before);
      expect(drawn.body).not.toContain('Words of the older window');
      const again = formFor(drawn.body, 'update', having(SHORT));
      expect(valueOf(again, 'label.en')).toBe(three('Words of a later save').en);
      expect(valueOf(again, 'expected')).toBe(String(later.updatedAt.getTime()));
      expect(
        formsFor(drawn.body, action).filter((each) => valueOf(each, 'confirm') === 'yes'),
      ).toEqual([]);
    },
  );

  test('33. add on an older save is 409, and adds nothing', async () => {
    const form = await addForm('yes_no');
    savedElsewhere();
    const before = rows;
    const drawn = await draw({ body: bodyOf(form, { 'label.en': 'Words of the older window' }) });
    expectRefused(drawn, 409, before);
    expect(drawn.body).not.toContain('Words of the older window');
  });

  test('33. a post without expected, or with one out of form, writes nothing', async () => {
    const before = rows;
    const form = formFor((await draw()).body, 'update', having(SHORT));
    for (const expected of [null, '', 'now', '-1', '1.5', '2026-12-02']) {
      const drawn = await draw({ body: bodyOf(form, { expected, 'label.en': 'Other words' }) });
      expect([400, 409, 422], String(expected)).toContain(drawn.status);
      expect(drawn.seeOther, String(expected)).toBeUndefined();
      expect(rows, String(expected)).toEqual(before);
    }
  });

  test('35. a post on a version published meanwhile is 409, with the page as it is now', async () => {
    const page = await draw();
    const forms = [
      formFor(page.body, 'update', having(SHORT)),
      formFor(page.body, 'remove', having(SHORT)),
      formFor(page.body, 'discard'),
      formFor(page.body, 'publish'),
    ];
    const row = draft();
    rows = [version(), { ...row, status: 'published', publishedAt: new Date() }];
    const before = rows;
    for (const form of forms) {
      const asks = ['discard', 'publish'].includes(valueOf(form, 'action') ?? '');
      // A discard and a publication are refused at their first post too, before anything is asked.
      for (const changes of asks ? [{}, { confirm: 'yes' }] : [{}]) {
        const drawn = await draw({ body: bodyOf(form, changes) });
        expectRefused(drawn, 409, before);
        expect(formsFor(drawn.body, 'open-draft')).toHaveLength(1);
        for (const action of ['update', 'discard', 'publish']) {
          expect(formsFor(drawn.body, action), action).toEqual([]);
        }
      }
    }
  });

  test.each(['update', 'add'] as const)(
    '35. %s refused as invalid, its draft saved by another before it is read again, is 409 and keeps nothing of the post',
    async (action) => {
      const form =
        action === 'add'
          ? await addForm('yes_no')
          : formFor((await draw()).body, 'update', having(SHORT));
      const read = vi.mocked(listVersions).getMockImplementation();
      if (read === undefined) throw new Error('The store has no stand-in');
      let before: StoredDefinition[] = [];
      vi.mocked(listVersions).mockImplementationOnce((...given) => {
        savedElsewhere();
        before = rows;
        return read(...given);
      });
      const drawn = await draw({ body: bodyOf(form, { 'label.en': 'Older <b>words</b>' }) });
      expectRefused(drawn, 409, before);
      expect(saveDraft).not.toHaveBeenCalled();
      expect(decoded(drawn.body)).not.toContain('Older <b>words</b>');
      const again = formFor(drawn.body, 'update', having(SHORT));
      expect(valueOf(again, 'label.en')).toBe(three('Words of a later save').en);
      expect(controlsOf(drawn.body).some((each) => each.attributes.has('aria-invalid'))).toBe(
        false,
      );
    },
  );

  test('35. a question that is not in the draft, and a draft that is gone, are 404', async () => {
    const before = rows;
    const key = 'qnotthere01';
    const missing = await draw({
      body: new URLSearchParams({ action: 'remove', key, ...naming(draft()) }),
    });
    expect(missing.status).toBe(404);
    expect(rows).toEqual(before);
    const form = formFor((await draw()).body, 'remove', having(SHORT));
    rows = [version()];
    const gone = await draw({ body: bodyOf(form) });
    expect(gone.status).toBe(404);
    expect(gone.seeOther).toBeUndefined();
    expect(rows).toEqual([version()]);
  });

  test.each([
    ['another season', { seasonId: TARGET_B_SEASON }],
    ['another kind of form', { kind: 'survey' as const }],
  ])('32. a draft of %s is not changed through this page', async (_what, other) => {
    const foreign = { ...draft(), ...other };
    rows = [version(), foreign];
    for (const body of [
      { action: 'remove', key: SHORT },
      { action: 'discard', confirm: 'yes' },
      { action: 'publish', confirm: 'yes' },
    ]) {
      const drawn = await draw({ body: new URLSearchParams({ ...body, ...naming(foreign) }) });
      expect([404, 409], `${body.action}: ${String(drawn.status)}`).toContain(drawn.status);
      expect(drawn.seeOther, body.action).toBeUndefined();
      expect(rows, body.action).toEqual([version(), foreign]);
    }
  });
});

describe('35. what is no refusal of the store', () => {
  test('35. a context that may not act is 403', async () => {
    const form = formFor((await draw()).body, 'update', having(SHORT));
    vi.mocked(saveDraft).mockRejectedValueOnce(
      Object.assign(new Error('permission denied for table form_definition'), { code: '42501' }),
    );
    const { result } = await logged(() => draw({ body: bodyOf(form) }));
    expect(result.status).toBe(403);
    expect(result.seeOther).toBeUndefined();
  });

  test('35. any other failure is 500, logged by its name and code and never its message', async () => {
    const form = formFor((await draw()).body, 'update', having(SHORT));
    vi.mocked(saveDraft).mockRejectedValueOnce(
      Object.assign(new RangeError('words of a question nobody may log'), { code: '57014' }),
    );
    const { result, lines } = await logged(() => draw({ body: bodyOf(form) }));
    expect(result.status).toBe(500);
    expect(result.seeOther).toBeUndefined();
    expect(lines).toContain('RangeError');
    expect(lines).toContain('57014');
    expect(lines).not.toContain('nobody may log');
    expect(result.body).not.toContain('nobody may log');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. An archived season
// ---------------------------------------------------------------------------------------------------------

describe('36. an archived season is read only', () => {
  beforeEach(() => {
    seasonIs('archived');
  });

  test('36. the versions and their pages are drawn, and no form', async () => {
    for (const search of ['', '?add=short_text']) {
      const drawn = await draw({ search });
      expect(drawn.status).toBe(200);
      expect(formsOf(mainOf(drawn.body)), search).toEqual([]);
    }
    const links = elementsOf(mainOf((await draw()).body), (tag) => tag === 'a').map(
      (link) => new URL(link.attributes.get('href') ?? '', `${APP_ORIGIN}${PATH}`).pathname,
    );
    expect(links).toContain(`${PATH}/1`);
    expect((await draw({ route: VERSION, version: '1' })).status).toBe(200);
    expect((await draw({ route: PREVIEW, version: '1' })).status).toBe(200);
  });

  test('36. every post is 409 with a sentence, and nothing changes', async () => {
    const named = naming(draft());
    for (const body of [
      { action: 'open-draft' },
      { action: 'add', type: 'yes_no', 'label.en': 'An example', ...named },
      { action: 'remove', key: SHORT, ...named },
      { action: 'move', key: SHORT, direction: 'down', ...named },
      { action: 'discard', confirm: 'yes', ...named },
      { action: 'publish', ...named },
      { action: 'publish', confirm: 'yes', ...named },
    ]) {
      const before = rows;
      const drawn = await draw({ body: new URLSearchParams(body) });
      expectRefused(drawn, 409, before);
      expect(formsOf(mainOf(drawn.body)), body.action).toEqual([]);
    }
    expect(openDraft).not.toHaveBeenCalled();
    expect(audited()).toEqual([]);
  });

  test('36. in every other state the questions may change', async () => {
    for (const state of ['registration_open', 'in_mission', 'thanks'] as const) {
      seasonIs(state);
      rows = [version(), draft()];
      expectDone((await submit('remove', {}, having(SHORT))).drawn, 'remove');
    }
  });
});

// The positive control of the posts this file writes by hand: the builder's schema takes their fields.
test('34. the posts written by hand name fields the schema of the actions takes', () => {
  const { draft: id } = naming(draft());
  for (const action of [
    { action: 'open-draft' },
    { action: 'remove', draft: id, key: SHORT },
    { action: 'move', draft: id, key: SHORT, direction: 'down' },
    { action: 'add', draft: id, type: 'yes_no', label: { en: 'An example' } },
    { action: 'discard', draft: id },
    { action: 'publish', draft: id },
  ]) {
    expect(builderActionSchema.safeParse(action).success, action.action).toBe(true);
  }
});
