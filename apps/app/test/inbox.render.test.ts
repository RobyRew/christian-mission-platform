// docs/slices/P1-09.md, part 2: acceptance test 25 and rulings 25 to 28, drawn with the container API:
// `/admin/inbox`, `/admin/inbox/[id]` and `/admin/inbox/routes`, with stand-ins of the functions of
// packages/contact (`listMessages`, `readMessage`, the four changes, `inboxPeople`, `assignablePeople`,
// `listRoutes`, `saveRoute`, `removeRoute`, `routeRoles`) and of the transaction under a context. What each
// page asks the store for, what it draws of the answer, and the status of each refusal are read here; the
// same pages over HTTP, with the database's row security, its records and the outbox, are read in
// inbox.integration.test.ts.
//
// The tests are written from the rulings, without the pages. A form is found by the `action` it posts and a
// field by the name the store gives it. What the rulings leave to the page is found by its part in it: the
// addressee by the select that offers a person's id, the forms that add and change a route by their key, a
// sentence by comparing two drawings that differ in one thing. Every name, address and text is invented.
//
// The tests of rulings 36, 38, 39 and 41 were added after the review of the pages: where a ruling asks for
// one sentence and no other, it is named by its message.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, expectedAccess, PERSONAS, PLACES } from '@platform/core/access/harness';
import { ORGANISATION } from '@platform/core/access/scopes';
import {
  assign,
  assignablePeople,
  InboxError,
  type InboxErrorReason,
  type InboxFilter,
  inboxPeople,
  type InboxRow,
  listMessages,
  markSpam,
  type MessageDetail,
  readMessage,
  type Reply,
  reply,
  REPLY_LONGEST,
  setStatus,
} from '@platform/contact/inbox';
import {
  listRoutes,
  removeRoute,
  type Route,
  RouteError,
  type RouteErrorReason,
  routeRoles,
  saveRoute,
} from '@platform/contact/routes';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import { type Access, guard, type Outcome, type Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import MessagePage from '../src/pages/admin/inbox/[id].astro';
import InboxPage from '../src/pages/admin/inbox/index.astro';
import RoutesPage from '../src/pages/admin/inbox/routes.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { routeOf } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';
import { ownScripts } from './support/scripts.ts';

/** A connection that answers every statement with no row, and the pool that hands it out. */
const standIn = vi.hoisted(() => {
  const empty = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  const client = { query: empty, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: empty,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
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

vi.mock('@platform/contact/inbox', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listMessages: vi.fn(),
    readMessage: vi.fn(),
    setStatus: vi.fn(),
    assign: vi.fn(),
    markSpam: vi.fn(),
    reply: vi.fn(),
    inboxPeople: vi.fn(),
    assignablePeople: vi.fn(),
  };
});

vi.mock('@platform/contact/routes', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listRoutes: vi.fn(),
    saveRoute: vi.fn(),
    removeRoute: vi.fn(),
    routeRoles: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const LIST = '/admin/inbox';
const ROUTES_PATH = '/admin/inbox/routes';
const REPLY_TO = 'replies@example.org';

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
  MAIL_REPLY_TO: REPLY_TO,
};

const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// Who asks
// ---------------------------------------------------------------------------------------------------------

/** The actor of a persona of the access harness, in a session with a second factor. */
function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

const DIRECTOR = persona('director');
const TREASURER = persona('treasurer of the organisation');
const SEASON_COORDINATOR = persona('coordinator of season A');
/** The season's role first: the first way to the permission reaches one season only. */
const BOTH: Actor = {
  ...TREASURER,
  assignments: [...SEASON_COORDINATOR.assignments, ...TREASURER.assignments],
};

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

// ---------------------------------------------------------------------------------------------------------
// What the stores hold
// ---------------------------------------------------------------------------------------------------------

const MARA = '5eed0109-0000-4000-8000-000000000401';
const DAN = '5eed0109-0000-4000-8000-000000000402';
const TESS = '5eed0109-0000-4000-8000-000000000403';
/** Two people `inboxPeople` does not name: they no longer hold the inbox. */
const GONE = '5eed0109-0000-4000-8000-0000000004f1';
const GONE_TOO = '5eed0109-0000-4000-8000-0000000004f2';

const PEOPLE = [
  { person: DAN, givenName: 'Dan', familyName: 'Example' },
  { person: MARA, givenName: 'Mara', familyName: 'Example' },
  { person: TESS, givenName: 'Tess', familyName: 'Example' },
];

const MESSAGE = '5eed010e-0000-4000-8000-000000000001';
const VERSION = 7;
const PATH = `${LIST}/${MESSAGE}`;
const SENDER = 'nora.example@example.org';
const BODY = 'Hello from an example. How do I begin?';
const WRITTEN = new Date('2026-11-20T09:12:00.000Z');

function row(overrides: Partial<InboxRow> = {}): InboxRow {
  return {
    id: MESSAGE,
    kind: 'message',
    status: 'new',
    name: 'Nora Sample',
    excerpt: BODY,
    addressedPerson: null,
    addressedRole: 'coordinator',
    assignee: null,
    spam: false,
    createdAt: WRITTEN,
    replies: 0,
    version: VERSION,
    ...overrides,
  };
}

function detail(overrides: Partial<MessageDetail> = {}): MessageDetail {
  return {
    id: MESSAGE,
    kind: 'message',
    status: 'new',
    name: 'Nora Sample',
    excerpt: BODY,
    addressedPerson: null,
    addressedRole: 'coordinator',
    assignee: null,
    spam: false,
    createdAt: WRITTEN,
    version: VERSION,
    route: 'general',
    locale: 'ro',
    email: SENDER,
    body: BODY,
    spamAt: null,
    spamBy: null,
    updatedAt: WRITTEN,
    proposal: null,
    replies: [],
    ...overrides,
  };
}

/** A message marked spam, which is closed with the mark (decision 16). */
function spam(): MessageDetail {
  return detail({
    status: 'closed',
    spam: true,
    spamAt: new Date('2026-11-21T10:00:00.000Z'),
    spamBy: MARA,
  });
}

function replyOf(overrides: Partial<Reply> = {}): Reply {
  return {
    id: '5eed0110-0000-4000-8000-000000000001',
    author: DAN,
    body: 'An example answer of the staff.',
    createdAt: new Date('2026-11-22T14:35:00.000Z'),
    ...overrides,
  };
}

/** The three routes: the two built in, and one that is not. */
function routes(): Route[] {
  return [
    {
      key: 'general',
      label: null,
      addressedPerson: null,
      addressedRole: 'coordinator',
      listed: true,
      position: 0,
      builtIn: true,
      version: 2,
    },
    {
      key: 'director',
      label: { en: 'Write to the director', ro: 'Scrie directorului', es: 'Escribir al director' },
      addressedPerson: DAN,
      addressedRole: null,
      listed: true,
      position: 1,
      builtIn: false,
      version: 4,
    },
    {
      key: 'location',
      label: null,
      addressedPerson: null,
      addressedRole: 'coordinator',
      listed: false,
      position: 9,
      builtIn: true,
      version: 3,
    },
  ];
}

const ROLES_OF_INBOX = [
  'coordinator',
  'director',
  'regional_coordinator',
  'system_admin',
  'treasurer',
];

interface Opened {
  actor?: {
    person: string;
    purpose: string;
    permissions: readonly string[];
    conditions?: readonly string[];
    seasons: readonly string[];
  };
}

/** Each context a transaction was opened with, in turn. */
let contexts: Opened[] = [];

beforeEach(() => {
  contexts = [];
  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here, and
    // no transaction of the page's.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    contexts.push(context as Opened);
    return work(standIn.client);
  }) as unknown as typeof withContext);
  vi.mocked(listMessages).mockResolvedValue({ rows: [row()], total: 1 });
  vi.mocked(readMessage).mockResolvedValue(detail());
  vi.mocked(inboxPeople).mockResolvedValue(PEOPLE);
  vi.mocked(assignablePeople).mockResolvedValue(PEOPLE.slice(0, 2));
  vi.mocked(setStatus).mockResolvedValue(detail({ version: VERSION + 1 }));
  vi.mocked(assign).mockResolvedValue(detail({ version: VERSION + 1 }));
  vi.mocked(markSpam).mockResolvedValue(detail({ version: VERSION + 1 }));
  vi.mocked(reply).mockResolvedValue(detail({ version: VERSION + 1 }));
  vi.mocked(listRoutes).mockResolvedValue(routes());
  vi.mocked(routeRoles).mockResolvedValue(ROLES_OF_INBOX);
  vi.mocked(saveRoute).mockImplementation((_client, input) => {
    const { expected = 0, ...route } = input;
    return Promise.resolve({ ...route, builtIn: false, version: expected + 1 });
  });
  vi.mocked(removeRoute).mockResolvedValue(undefined);
});

/** The calls of every function that changes a message. */
function changes(): unknown[][] {
  return [
    ...vi.mocked(setStatus).mock.calls,
    ...vi.mocked(assign).mock.calls,
    ...vi.mocked(markSpam).mock.calls,
    ...vi.mocked(reply).mock.calls,
  ];
}

// ---------------------------------------------------------------------------------------------------------
// Drawing a page
// ---------------------------------------------------------------------------------------------------------

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The markup of the main region: the frame's bar, its sign-out and its language links are not the page's. */
  main: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

interface Asked {
  actor?: Actor;
  body?: URLSearchParams;
  contentType?: string;
}

async function draw(page: typeof InboxPage, path: string, asked: Asked = {}): Promise<Drawn> {
  const actor = asked.actor ?? DIRECTOR;
  const url = new URL(path, APP_ORIGIN);
  const headers = new Headers();
  let init: RequestInit = { method: 'GET', headers };
  if (asked.body !== undefined) {
    const text = asked.body.toString();
    headers.set('content-type', asked.contentType ?? 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const access: Access = {
    session: SESSION,
    person: actor.person,
    actor,
    decision: undefined,
  };
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, init),
    params: page === MessagePage ? { id: url.pathname.slice(LIST.length + 1) } : {},
    locals,
    partial: false,
  });
  const body = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body,
    main: /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(body)?.[1] ?? '',
    seeOther: locals.seeOther,
  };
}

function drawList(query = '', asked: Asked = {}): Promise<Drawn> {
  return draw(InboxPage, `${LIST}${query}`, asked);
}

function drawMessage(asked: Asked = {}, path = PATH): Promise<Drawn> {
  return draw(MessagePage, path, asked);
}

function drawRoutes(asked: Asked = {}, query = ''): Promise<Drawn> {
  return draw(RoutesPage, `${ROUTES_PATH}${query}`, asked);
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

/** The words a person reads in the markup, with its white space as one space. */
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
  name: string | undefined;
  type: string;
  attributes: Map<string, string>;
  /** What the browser sends: a text area's content, a select's chosen option. */
  value: string;
  /** The values a select offers; the value itself for any other control. */
  options: string[];
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  const controls: Control[] = [];
  const pattern = new RegExp(
    `<(input|button)\\b${ATTRIBUTES}>|<(select)\\b${ATTRIBUTES}>([\\s\\S]*?)</select>|<(textarea)\\b${ATTRIBUTES}>([\\s\\S]*?)</textarea>`,
    'gi',
  );
  for (const match of markup.matchAll(pattern)) {
    const tag = (match[1] ?? match[3] ?? match[6] ?? '').toLowerCase();
    const attributes = attributesOf(match[2] ?? match[4] ?? match[7] ?? '');
    let value = attributes.get('value') ?? '';
    let options = [value];
    if (tag === 'select') {
      const offered = [
        ...(match[5] ?? '').matchAll(
          new RegExp(`<option\\b${ATTRIBUTES}>([\\s\\S]*?)</option>`, 'gi'),
        ),
      ].map((option) => {
        const given = attributesOf(option[1] ?? '');
        return {
          value: given.get('value') ?? textOf(option[2] ?? ''),
          selected: given.has('selected'),
        };
      });
      value = (offered.find((option) => option.selected) ?? offered[0])?.value ?? '';
      options = offered.map((option) => option.value);
    } else if (tag === 'textarea') {
      // A text area drops the one line break that follows its opening tag.
      value = decoded((match[8] ?? '').replace(/^\r?\n/, ''));
      options = [value];
    }
    controls.push({
      tag,
      name: attributes.get('name'),
      type: attributes.get('type') ?? (tag === 'button' ? 'submit' : 'text'),
      attributes,
      value,
      options,
    });
  }
  return controls;
}

function formsOf(markup: string): Form[] {
  return [...markup.matchAll(new RegExp(`<form\\b${ATTRIBUTES}>([\\s\\S]*?)</form>`, 'gi'))].map(
    (match) => ({
      attributes: attributesOf(match[1] ?? ''),
      markup: match[2] ?? '',
      controls: controlsOf(match[2] ?? ''),
    }),
  );
}

function isPost(form: Form): boolean {
  return form.attributes.get('method')?.toLowerCase() === 'post';
}

function controlsNamed(form: Form, name: string): Control[] {
  return form.controls.filter((control) => control.name === name);
}

/** The value of the control `name` of a form; `undefined` when it has none. */
function valueOf(form: Form, name: string): string | undefined {
  return controlsNamed(form, name)[0]?.value;
}

/** Every value the forms let a person send as `name`: a select's options, a choice's or a button's value. */
function offered(forms: readonly Form[], name: string): string[] {
  const values = forms.flatMap((form) =>
    controlsNamed(form, name).flatMap((control) => control.options),
  );
  return [...new Set(values)];
}

/** The forms of the page that post `action`. */
function formsFor(drawn: Drawn, action: string): Form[] {
  return formsOf(drawn.main).filter((form) => isPost(form) && valueOf(form, 'action') === action);
}

function only<T>(found: readonly T[], what: string): T {
  const [one, ...others] = found;
  if (one === undefined || others.length > 0) {
    throw new Error(`${String(found.length)} of ${what}, not one`);
  }
  return one;
}

/** What a browser posts from `form`: its controls with their values, then `changed` over them. */
function bodyOf(form: Form, changed: Record<string, string | null> = {}): URLSearchParams {
  const body = new URLSearchParams();
  for (const control of form.controls) {
    const { name, type, attributes } = control;
    if (name === undefined || attributes.has('disabled')) continue;
    if (type === 'submit') continue;
    if ((type === 'checkbox' || type === 'radio') && !attributes.has('checked')) continue;
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changed)) {
    body.delete(name);
    if (value !== null) body.append(name, value);
  }
  return body;
}

interface Link {
  url: URL;
  text: string;
}

function linksOf(markup: string): Link[] {
  return [...markup.matchAll(new RegExp(`<a\\b${ATTRIBUTES}>([\\s\\S]*?)</a>`, 'gi'))].flatMap(
    (match) => {
      const href = attributesOf(match[1] ?? '').get('href');
      return href === undefined
        ? []
        : [{ url: new URL(href, `${APP_ORIGIN}${LIST}`), text: textOf(match[2] ?? '') }];
    },
  );
}

/** The names of the elements of the markup, a `<` inside a quoted attribute being none. */
function elementsOf(markup: string): Set<string> {
  return new Set(
    [...markup.matchAll(new RegExp(`<([a-z][a-z0-9]*)\\b${ATTRIBUTES}>`, 'gi'))].map((match) =>
      (match[1] ?? '').toLowerCase(),
    ),
  );
}

/** Checks that nothing a visitor or a person typed became an element of the page. */
function expectNoTypedElement(markup: string): void {
  const elements = elementsOf(markup);
  for (const name of ['b', 'i', 'em', 'img']) expect(elements, name).not.toContain(name);
}

/** The paragraphs and headings of the markup, each as its words. */
function sentencesOf(markup: string): string[] {
  return [...markup.matchAll(/<(p|h1|h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => textOf(match[2] ?? ''))
    .filter((sentence) => sentence !== '');
}

/** The sentences of `one` that `other` does not say. */
function without(one: string, other: string): string[] {
  const said = new Set(sentencesOf(other));
  return sentencesOf(one).filter((sentence) => !said.has(sentence));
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

/**
 * What is said beside the controls of `form` whose name `matches`: the texts their `aria-describedby`
 * names, and those of a group of fields that holds one of them (a text in three languages).
 */
function saidBeside(markup: string, form: Form, matches: (name: string) => boolean): string[] {
  const ids: string[] = [];
  const add = (attributes: Map<string, string>): void => {
    ids.push(...(attributes.get('aria-describedby') ?? '').split(/\s+/));
  };
  for (const control of form.controls) {
    if (control.name !== undefined && matches(control.name)) add(control.attributes);
  }
  for (const group of form.markup.matchAll(
    new RegExp(`<fieldset\\b${ATTRIBUTES}>([\\s\\S]*?)</fieldset>`, 'gi'),
  )) {
    const inside = controlsOf(group[2] ?? '');
    if (inside.some((control) => control.name !== undefined && matches(control.name))) {
      add(attributesOf(group[1] ?? ''));
    }
  }
  return ids
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id))
    .filter((words) => words !== '');
}

/** What the page left for the 303. */
function redirectOf(drawn: Drawn): URL {
  if (drawn.seeOther === undefined) {
    throw new Error(`No redirect was left (${String(drawn.status)}): ${textOf(drawn.main)}`);
  }
  return new URL(drawn.seeOther, APP_ORIGIN);
}

/** What a person reads on a page they were refused on, and not on the page before: the refusal's words. */
function expectRefused(drawn: Drawn, status: number, before: Drawn, what: string): void {
  expect(drawn.status, what).toBe(status);
  expect(drawn.seeOther, what).toBeUndefined();
  expect(without(drawn.main, before.main).length, `${what}: a sentence says why`).toBeGreaterThan(
    0,
  );
}

/** Checks that every transaction of a drawing acted for `actor` under `conditions`, for the organisation. */
function expectActed(actor: Actor, conditions: readonly string[]): void {
  expect(contexts.length).toBeGreaterThan(0);
  for (const context of contexts) {
    expect(context.actor?.person).toBe(actor.person);
    expect(context.actor?.purpose).toBe('inbox.manage');
    expect(context.actor?.permissions).toEqual(['inbox.manage']);
    expect(context.actor?.conditions ?? []).toEqual(conditions);
    expect(context.actor?.seasons).toEqual([]);
  }
}

// ---------------------------------------------------------------------------------------------------------
// 25. The three routes of the manifest
// ---------------------------------------------------------------------------------------------------------

describe('25. the three routes and their guards', () => {
  const ROWS: readonly [string, readonly string[], readonly string[]][] = [
    [LIST, ['GET'], ['addressed_to_actor']],
    [`${LIST}/[id]`, ['GET', 'POST'], ['addressed_to_actor']],
    [ROUTES_PATH, ['GET', 'POST'], []],
  ];

  async function outcomeOf(pattern: string, method: string, actor: Actor): Promise<Outcome> {
    return guard({
      entry: routeOf(pattern),
      method,
      params: { id: MESSAGE },
      url: new URL(pattern.replace('[id]', MESSAGE), APP_ORIGIN),
      origin: 'pass',
      loaders: {
        session: () => Promise.resolve(SESSION),
        person: () => Promise.resolve(actor.person),
        pass: () => Promise.resolve(undefined),
        actor: () => Promise.resolve(actor),
        secondFactor: () => Promise.resolve(actor.secondFactor),
      },
    });
  }

  test('25. each takes its methods, guarded by inbox.manage for the organisation, the routes plainly', () => {
    for (const [pattern, methods, holds] of ROWS) {
      const entry = routeOf(pattern);
      expect(entry?.page, pattern).toBe(true);
      expect(Object.keys(entry?.methods ?? {}).sort(), pattern).toEqual([...methods].sort());
      for (const guarded of Object.values(entry?.methods ?? {})) {
        expect(guarded, pattern).toMatchObject({
          kind: 'permission',
          permission: 'inbox.manage',
        });
        if (guarded.kind !== 'permission') continue;
        expect(guarded.holds ?? [], pattern).toEqual(holds);
        expect(guarded.target({ id: MESSAGE, season: PLACES.seasonA }), pattern).toEqual(
          ORGANISATION,
        );
      }
    }
  });

  test('25. each persona passes where the plan opens the inbox to it, and nowhere else', async () => {
    const limited: string[] = [];
    for (const who of PERSONAS) {
      const actor = actorOf(who);
      if (actor === undefined) continue;
      const access = expectedAccess(who, 'inbox.manage', ORGANISATION);
      if (access.allowed && access.conditions.length > 0) limited.push(who.name);
      for (const [pattern, methods, holds] of ROWS) {
        const opens =
          access.allowed && access.conditions.every((condition) => holds.includes(condition));
        for (const method of methods) {
          const outcome = await outcomeOf(pattern, method, actor);
          expect(outcome.pass, `${method} ${pattern} as ${who.name}`).toBe(opens);
          if (!outcome.pass) expect(outcome, who.name).toHaveProperty('status', 403);
        }
      }
    }
    // Those the list is open to and the routes are not.
    expect(limited.sort()).toEqual([
      'regional coordinator of region A',
      'treasurer of season A',
      'treasurer of the organisation',
    ]);
  });

  test('25. a Treasurer who also coordinates one season passes as the Treasurer does', async () => {
    for (const [pattern, methods] of ROWS) {
      for (const method of methods) {
        const both = await outcomeOf(pattern, method, BOTH);
        expect(both.pass, `${method} ${pattern}`).toBe(pattern !== ROUTES_PATH);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 25. The list
// ---------------------------------------------------------------------------------------------------------

/** The chips of the state over the list, each with where it leads and whether it is the state shown. */
function chipsOf(drawn: Drawn): (Link & { current: boolean })[] {
  const nav = /<div class="in-chips"[^>]*>([\s\S]*?)<\/nav>/i.exec(drawn.main)?.[1] ?? '';
  return [...nav.matchAll(new RegExp(`<a\\b${ATTRIBUTES}>`, 'gi'))].map((match, index) => {
    const link = linksOf(nav)[index];
    if (link === undefined) throw new Error('A chip leads nowhere');
    return { ...link, current: attributesOf(match[1] ?? '').has('aria-current') };
  });
}

/**
 * The filters in the panel's toolbar (docs/panel.md): their form, and whether the toolbar draws its link to
 * every message beside them, which says on a phone, without opening the sheet, that a filter is on.
 */
function filtersOf(drawn: Drawn): { open: boolean; form: Form } {
  const found = formsOf(drawn.main).filter((form) => controlsNamed(form, 'kind').length > 0);
  const actions = /<div class="pk-toolbar-actions">([\s\S]*?)<\/div>/i.exec(drawn.main)?.[1] ?? '';
  const open = linksOf(actions).some(
    ({ url }) =>
      url.pathname === LIST &&
      ['status', 'kind', 'assignee', 'spam', 'page'].every((name) => !url.searchParams.has(name)),
  );
  return { open, form: only(found, 'filter forms') };
}

/** The list without its filters and chips, whose words and links would repeat those of every row. */
function listOf(drawn: Drawn): string {
  return drawn.main
    .replace(/^[\s\S]*?<div class="pn-page">/, '')
    .replace(/<div class="pk-filters"[\s\S]*?<\/form>/gi, ' ')
    .replace(/<div class="in-chips"[\s\S]*?<\/nav>/gi, ' ');
}

/** The messages a list links to, in their order, each once. */
function messagesOf(markup: string): string[] {
  const ids = linksOf(markup).flatMap(({ url }) => {
    const id = /^\/admin\/inbox\/([0-9a-f]{8}-[0-9a-f-]{27})$/.exec(url.pathname)?.[1];
    return id === undefined ? [] : [id];
  });
  return [...new Set(ids)];
}

/** The filter the page asked the store with, without what says nothing: no spam, the first page. */
function filterAsked(): InboxFilter {
  expect(listMessages).toHaveBeenCalledTimes(1);
  const [, filter] = vi.mocked(listMessages).mock.calls[0] ?? [];
  const asked: InboxFilter = {};
  if (filter?.status !== undefined) asked.status = filter.status;
  if (filter?.kind !== undefined) asked.kind = filter.kind;
  if (filter?.assignee !== undefined) asked.assignee = filter.assignee;
  if (filter?.spam === true) asked.spam = true;
  if (filter?.page !== undefined && filter.page !== 1) asked.page = filter.page;
  return asked;
}

describe('25. the list, as the store gives it', () => {
  test('25. reads the list once, under inbox.manage held plainly, and draws no script', async () => {
    const drawn = await drawList();
    expect(drawn.status).toBe(200);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    expect(filterAsked()).toEqual({});
    expectActed(DIRECTOR, []);
    expect(changes()).toEqual([]);
    expect(ownScripts(drawn.body)).toEqual([]);
  });

  test('25. a row says who wrote, what, to whom, its assignee, its replies and its time in the organisation’s zone', async () => {
    vi.mocked(listMessages).mockResolvedValue({
      rows: [row({ assignee: MARA, replies: 37 })],
      total: 1,
    });
    const drawn = await drawList();
    expect(messagesOf(drawn.main)).toEqual([MESSAGE]);
    const text = textOf(listOf(drawn));
    expect(text).toContain('Nora Sample');
    expect(text).toContain(BODY);
    expect(text).toContain(t('roles.role.coordinator'));
    expect(text).toContain('Mara Example');
    expect(text).toMatch(/\b37\b/);
    // 09:12 in UTC is 11:12 in Bucharest, the zone of the organisation; the year is written in another one.
    expect(text).toMatch(/20 Nov(?: 2026)?, 11:12/);
    expect(text).not.toContain('UTC');
  });

  test('25. a row addressed to a person names them, and says whatever else differs', async () => {
    const textWith = async (overrides: Partial<InboxRow>): Promise<string> => {
      vi.mocked(listMessages).mockResolvedValue({ rows: [row(overrides)], total: 1 });
      return textOf(listOf(await drawList()));
    };
    expect(await textWith({ addressedRole: null, addressedPerson: TESS })).toContain(
      'Tess Example',
    );
    // Two rows alike but for one thing are drawn in other words.
    const kinds = [await textWith({ kind: 'message' }), await textWith({ kind: 'location' })];
    expect(new Set(kinds).size, 'the kind').toBe(2);
    const statuses: string[] = [];
    for (const status of ['new', 'open', 'closed'] as const) {
      statuses.push(await textWith({ status }));
    }
    expect(new Set(statuses).size, 'the status').toBe(3);
  });

  test('25. a person who no longer holds the inbox is named in words, never by an id', async () => {
    const texts: string[] = [];
    for (const person of [GONE, GONE_TOO]) {
      vi.mocked(listMessages).mockResolvedValue({
        rows: [row({ addressedRole: null, addressedPerson: person, assignee: person })],
        total: 1,
      });
      const drawn = await drawList();
      expect(drawn.status).toBe(200);
      const text = textOf(listOf(drawn));
      expect(text).not.toContain(person);
      expect(text).not.toMatch(/\b(undefined|null)\b/);
      texts.push(text);
    }
    expect(texts[0]).toBe(texts[1]);
  });

  test('25. what a visitor wrote is drawn as text', async () => {
    const name = 'Nora <b>Sample</b>';
    const excerpt = '<img src=x onerror=alert(1)> & an example';
    vi.mocked(listMessages).mockResolvedValue({ rows: [row({ name, excerpt })], total: 1 });
    const drawn = await drawList();
    expect(textOf(listOf(drawn))).toContain(name);
    expect(textOf(listOf(drawn))).toContain(excerpt);
    expectNoTypedElement(drawn.main);
  });

  test('25. keeps the order the store gives, each row leading to its message', async () => {
    const ids = [3, 1, 2].map((n) => `5eed010e-0000-4000-8000-00000000000${String(n)}`);
    vi.mocked(listMessages).mockResolvedValue({ rows: ids.map((id) => row({ id })), total: 3 });
    expect(messagesOf((await drawList()).main)).toEqual(ids);
  });

  test('25. the link to the routes is drawn for those who hold the permission plainly only', async () => {
    const leads = async (actor: Actor): Promise<boolean> =>
      linksOf((await drawList('', { actor })).main).some(({ url }) => url.pathname === ROUTES_PATH);
    expect(await leads(DIRECTOR)).toBe(true);
    expect(await leads(TREASURER)).toBe(false);
    expect(await leads(BOTH)).toBe(false);
  });

  test('25. a Treasurer reads under addressed_to_actor, and so does one who coordinates a season too', async () => {
    for (const actor of [TREASURER, BOTH]) {
      contexts = [];
      const drawn = await drawList('', { actor });
      expect(drawn.status).toBe(200);
      expectActed(actor, ['addressed_to_actor']);
    }
  });
});

describe('25. the filters are in the address', () => {
  test('25. chips lead to each status and to spam, and a GET form offers the kinds, me, nobody and the people', async () => {
    const drawn = await drawList();
    const chips = chipsOf(drawn);
    expect(chips.map(({ url }) => [url.pathname, url.search])).toEqual([
      [LIST, ''],
      [LIST, '?status=new'],
      [LIST, '?status=open'],
      [LIST, '?status=closed'],
      [LIST, '?spam=yes'],
    ]);
    expect(chips.map((chip) => chip.current)).toEqual([true, false, false, false, false]);
    const { open, form } = filtersOf(drawn);
    expect(open, 'no link to every message while no filter is on').toBe(false);
    expect((form.attributes.get('method') ?? 'get').toLowerCase()).toBe('get');
    expect(new URL(form.attributes.get('action') ?? '', `${APP_ORIGIN}${LIST}`).pathname).toBe(
      LIST,
    );
    expect(offered([form], 'kind')).toEqual(expect.arrayContaining(['message', 'location']));
    expect(offered([form], 'assignee')).toEqual(
      expect.arrayContaining(['me', 'none', DAN, MARA, TESS]),
    );
    // Nothing is chosen: what the form sends as it is drawn filters by nothing.
    const sent = bodyOf(form);
    for (const name of ['status', 'kind', 'assignee', 'spam']) {
      expect(sent.get(name) ?? '', name).toBe('');
    }
  });

  test('25. each filter of the address is asked of the store, the form draws it chosen, and the toolbar links to every message', async () => {
    const cases: [Record<string, string>, InboxFilter][] = [
      [{ status: 'new' }, { status: 'new' }],
      [{ status: 'open' }, { status: 'open' }],
      [{ status: 'closed' }, { status: 'closed' }],
      [{ kind: 'message' }, { kind: 'message' }],
      [{ kind: 'location' }, { kind: 'location' }],
      [{ assignee: 'me' }, { assignee: 'me' }],
      [{ assignee: 'none' }, { assignee: 'none' }],
      [{ assignee: MARA }, { assignee: MARA }],
      [{ spam: 'yes' }, { spam: true }],
      [
        { status: 'open', kind: 'location', assignee: DAN },
        { status: 'open', kind: 'location', assignee: DAN },
      ],
    ];
    for (const [given, asked] of cases) {
      vi.mocked(listMessages).mockClear();
      const query = new URLSearchParams(given).toString();
      const drawn = await drawList(`?${query}`);
      expect(filterAsked(), query).toEqual(asked);
      const { open, form } = filtersOf(drawn);
      expect(open, query).toBe(true);
      // The form sends the state the chips chose with what it asks itself.
      const sent = bodyOf(form);
      for (const [name, value] of Object.entries(given)) {
        expect(sent.get(name), `${query}: ${name}`).toBe(value);
      }
      const chips = chipsOf(drawn);
      const current = only(
        chips.filter((chip) => chip.current),
        'chips of the state shown',
      );
      expect(current.url.searchParams.get('status') ?? undefined, query).toBe(given['status']);
      expect(current.url.searchParams.get('spam') ?? undefined, query).toBe(given['spam']);
      // Every chip keeps the kind and the assignee, and starts at the first page.
      for (const { url } of chips) {
        expect(url.searchParams.get('kind') ?? undefined, url.search).toBe(given['kind']);
        expect(url.searchParams.get('assignee') ?? undefined, url.search).toBe(given['assignee']);
        expect(url.searchParams.has('page'), url.search).toBe(false);
      }
    }
  });

  test('25. a value that names nothing is read as absent', async () => {
    const cases = [
      'status=NEW',
      'status=spam',
      'kind=proposal',
      'assignee=nobody',
      'assignee=1%27%20or%20true',
      `assignee=${GONE}`,
      'spam=no',
      'spam=true',
      'page=0',
      'page=-1',
      'page=2.5',
      'page=two',
      'page=',
      'status=&kind=&assignee=&spam=',
      'name=Nora',
    ];
    for (const query of cases) {
      vi.mocked(listMessages).mockClear();
      const drawn = await drawList(`?${query}`);
      expect(drawn.status, query).toBe(200);
      expect(filterAsked(), query).toEqual({});
      expect(filtersOf(drawn).open, query).toBe(false);
      expect(messagesOf(drawn.main), query).toEqual([MESSAGE]);
    }
    // One good value beside one that names nothing is kept.
    vi.mocked(listMessages).mockClear();
    await drawList('?status=later&kind=location');
    expect(filterAsked()).toEqual({ kind: 'location' });
  });

  /** The pages of the list a drawing links to with the filter `status=open` kept. */
  function pagesOf(drawn: Drawn): number[] {
    const pages = linksOf(listOf(drawn))
      .filter(({ url }) => url.pathname === LIST && url.searchParams.get('status') === 'open')
      .map(({ url }) => Number(url.searchParams.get('page') ?? '1'));
    return [...new Set(pages)].sort((a, b) => a - b);
  }

  test('25. fifty messages a page: the next and the previous one keep the filters', async () => {
    const fifty = Array.from({ length: 50 }, (_, index) =>
      row({ id: `5eed010e-0000-4000-8000-${String(index).padStart(12, '0')}` }),
    );
    const at = async (query: string, total: number): Promise<number[]> => {
      vi.mocked(listMessages).mockClear().mockResolvedValue({ rows: fifty, total });
      return pagesOf(await drawList(`?status=open${query}`));
    };
    expect(await at('', 50), 'one full page').toEqual([]);
    expect(await at('', 51), 'the first of two').toEqual([2]);
    expect(await at('&page=2', 101), 'the second of three').toEqual([1, 3]);
    expect(filterAsked()).toEqual({ status: 'open', page: 2 });
    expect(await at('&page=2', 100), 'the last of two').toEqual([1]);
  });

  test('25. a page opened in a language keeps it in the form and the links it draws', async () => {
    vi.mocked(listMessages).mockResolvedValue({ rows: [row()], total: 120 });
    const drawn = await drawList('?lang=ro&status=open');
    expect(bodyOf(filtersOf(drawn).form).get('lang')).toBe('ro');
    const inside = linksOf(drawn.main).filter(({ url }) => url.pathname.startsWith(LIST));
    expect(inside.length).toBeGreaterThan(1);
    for (const { url } of inside) expect(url.searchParams.get('lang'), url.href).toBe('ro');
  });

  test("25. the caption writes its numbers as the page's language does", async () => {
    vi.mocked(listMessages).mockResolvedValue({ rows: [row()], total: 1234 });
    const english = await drawList('?page=21');
    expect(textOf(english.main)).toContain('Messages 1,001 to 1,001 of 1,234');
    const romanian = await drawList('?page=21&lang=ro');
    expect(textOf(romanian.main)).toContain('Mesajele de la 1.001 la 1.001 din 1.234');
  });

  test('25. two empty states: nothing yet, and nothing that matches with a link that drops the filters', async () => {
    const drops = (drawn: Drawn): Link[] =>
      linksOf(listOf(drawn)).filter(
        ({ url }) =>
          url.pathname === LIST &&
          ['status', 'kind', 'assignee', 'spam', 'page'].every(
            (name) => !url.searchParams.has(name),
          ),
      );
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 0 });
    const nothing = await drawList();
    const unmatched = await drawList('?status=closed');
    expect([nothing.status, unmatched.status]).toEqual([200, 200]);
    const yet = without(listOf(nothing), listOf(unmatched));
    const matches = without(listOf(unmatched), listOf(nothing));
    expect(yet.length, 'what only the empty inbox says').toBeGreaterThan(0);
    expect(matches.length, 'what only the empty filter says').toBeGreaterThan(0);
    expect(drops(nothing)).toEqual([]);
    expect(drops(unmatched).length).toBeGreaterThan(0);

    // A page beyond the last is the second state, with or without a filter on.
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 3 });
    for (const query of ['?page=9', '?status=new&page=9']) {
      const beyond = await drawList(query);
      expect(beyond.status, query).toBe(200);
      expect(sentencesOf(listOf(beyond)), query).toEqual(expect.arrayContaining(matches));
      for (const sentence of yet)
        expect(sentencesOf(listOf(beyond)), query).not.toContain(sentence);
      expect(drops(beyond).length, query).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 26. A message
// ---------------------------------------------------------------------------------------------------------

describe('26. a message', () => {
  test('26. opening one reads it once and changes nothing', async () => {
    const drawn = await drawMessage();
    expect(drawn.status).toBe(200);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(vi.mocked(readMessage).mock.calls.map(([, id]) => id)).toEqual([MESSAGE]);
    expect(changes()).toEqual([]);
    expectActed(DIRECTOR, []);
    expect(drawn.seeOther).toBeUndefined();
    expect(ownScripts(drawn.body)).toEqual([]);
  });

  test('26. a Treasurer reads it under addressed_to_actor, coordinating a season or not', async () => {
    for (const actor of [TREASURER, BOTH]) {
      contexts = [];
      expect((await drawMessage({ actor })).status).toBe(200);
      expectActed(actor, ['addressed_to_actor']);
    }
  });

  test('26. what the visitor wrote is text: no markup of theirs, no link from an address', async () => {
    const body =
      'Hello <img src=x onerror=alert(1)> & <a href="https://elsewhere.example.org/">here</a>, or https://elsewhere.example.org/page';
    const name = 'Nora <b>Sample</b>';
    vi.mocked(readMessage).mockResolvedValue(detail({ name, body }));
    const drawn = await drawMessage();
    const text = textOf(drawn.main);
    expect(text).toContain(body);
    expect(text).toContain(name);
    expect(text).toContain(SENDER);
    expectNoTypedElement(drawn.main);
    for (const { url, text: words } of linksOf(drawn.main)) {
      expect(['mailto:', 'tel:'], url.href).not.toContain(url.protocol);
      expect(url.hostname, url.href).not.toBe('elsewhere.example.org');
      expect(words).not.toContain(SENDER);
    }
  });

  test('26. a proposal of one text shows it once, under the words of the public form (0080)', async () => {
    const proposal = {
      phone: null,
      country: 'ES',
      region: null,
      place: 'Example Village',
      site: 'school' as const,
      siteDetail: null,
      aim: 'Forty children and an empty yard, for example.',
      reason: null,
    };
    vi.mocked(readMessage).mockResolvedValue(
      detail({ kind: 'location', route: 'location', body: null, excerpt: 'Example', proposal }),
    );
    const text = textOf((await drawMessage()).main);
    expect(text.indexOf(proposal.aim)).toBeGreaterThan(text.indexOf(t('proposal.label.about')));
    expect(text).toContain(t('proposal.label.about'));
    expect(text).not.toContain(t('proposal.label.aim'));
    expect(text).not.toContain(t('proposal.label.reason'));
  });

  test('26. a proposal shows each of its fields, its place, site, aim and reason under the labels of the public form', async () => {
    const proposal = {
      phone: '+34 600 000 000',
      country: 'ES',
      region: 'Example Region',
      place: 'Example Village',
      site: 'yard' as const,
      siteDetail: 'A covered yard <i>and</i> two rooms',
      aim: 'A week of games and songs for an example village.',
      reason: 'Nothing happens there in the summer, for example.',
    };
    vi.mocked(readMessage).mockResolvedValue(
      detail({ kind: 'location', route: 'location', body: null, excerpt: 'Example', proposal }),
    );
    const drawn = await drawMessage();
    const text = textOf(drawn.main);
    expect(text).toContain(proposal.phone);
    // The ruling names the labels of the place, the site, the aim and the reason.
    for (const [value, label] of [
      ['Spain', t('proposal.label.country')],
      [proposal.region, t('proposal.label.region')],
      [proposal.place, t('proposal.label.place')],
      [t('proposal.site.yard'), t('proposal.label.site')],
      [proposal.siteDetail, t('proposal.label.siteDetail')],
      [proposal.aim, t('proposal.label.aim')],
      [proposal.reason, t('proposal.label.reason')],
    ] as const) {
      const at = text.indexOf(label);
      expect(at, label).toBeGreaterThanOrEqual(0);
      expect(text.indexOf(value, at), `${value} after ${label}`).toBeGreaterThan(at);
    }
    expectNoTypedElement(drawn.main);
    for (const { url } of linksOf(drawn.main)) expect(url.protocol).not.toBe('tel:');
  });

  test('36. the route the visitor chose is named beside the addressee', async () => {
    const routeLabel = t('inbox.message.route');
    const addressed = `${t('inbox.list.addressed')} Dan Example`;
    for (const [route, name] of [
      ['director', 'Write to the director'],
      // A built-in route without a label has the words of the contact form.
      ['general', t('contact.route.general')],
    ] as const) {
      vi.mocked(readMessage).mockResolvedValue(
        detail({ route, addressedPerson: DAN, addressedRole: null }),
      );
      const text = textOf((await drawMessage()).main);
      expect(text, route).toContain(`${routeLabel} ${name}`);
      expect(text, route).toContain(addressed);
    }
  });

  test("39. the title of the document and the panel's heading name the kind of the message and not its sender, whom the line under it names", async () => {
    const proposal = {
      phone: null,
      country: 'ES',
      region: null,
      place: 'Example Village',
      site: 'yard' as const,
      siteDetail: null,
      aim: 'A week of games and songs for an example village.',
      reason: 'Nothing happens there in the summer, for example.',
    };
    for (const message of [
      detail(),
      detail({ kind: 'location', route: 'location', body: null, proposal }),
    ]) {
      vi.mocked(readMessage).mockResolvedValue(message);
      const drawn = await drawMessage();
      const head = decoded(/<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(drawn.body)?.[1] ?? '');
      const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '';
      expect(title).toContain(t(`inbox.kind.${message.kind}`));
      for (const word of [...message.name.split(' '), message.email]) {
        expect(head, `${word} in the head of a ${message.kind}`).not.toContain(word);
      }
      // The panel writes its one title as the document's title and the page's `h1` (docs/panel.md).
      const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(drawn.main)?.[1] ?? '';
      expect(textOf(heading)).toBe(t(`inbox.kind.${message.kind}`));
      const line = /<p class="in-title"[^>]*>([\s\S]*?)<\/p>/i.exec(drawn.main)?.[1] ?? '';
      expect(textOf(line)).toContain(message.name);
    }
  });

  test('26. the thread shows each reply with its author and its time, the oldest first', async () => {
    const later = replyOf({
      id: '5eed0110-0000-4000-8000-000000000002',
      author: MARA,
      body: 'A second <em>example</em> answer.',
      createdAt: new Date('2026-11-23T07:05:00.000Z'),
    });
    vi.mocked(readMessage).mockResolvedValue(
      detail({ status: 'open', replies: [replyOf(), later] }),
    );
    const drawn = await drawMessage();
    const text = textOf(drawn.main);
    const first = text.indexOf('An example answer of the staff.');
    const second = text.indexOf(later.body);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    expectNoTypedElement(drawn.main);
    expect(text).toContain('Dan Example');
    expect(text).toContain('Mara Example');
    expect(text).toMatch(/22 Nov(?: 2026)?, 16:35/);
    expect(text).toMatch(/23 Nov(?: 2026)?, 09:05/);
  });

  test('26. an author who no longer holds the inbox is drawn as a former member of staff, not by an id', async () => {
    vi.mocked(assignablePeople).mockResolvedValue(
      PEOPLE.filter((someone) => someone.person === MARA),
    );
    const textBy = async (author: string): Promise<string> => {
      vi.mocked(readMessage).mockResolvedValue(
        detail({ status: 'open', replies: [replyOf({ author })] }),
      );
      return textOf((await drawMessage()).main);
    };
    const known = await textBy(DAN);
    const former = await textBy(GONE);
    expect(await textBy(GONE_TOO)).toBe(former);
    expect(former).not.toContain(GONE);
    // The two drawings differ where the name stood, and words stand there.
    const at = known.indexOf('Dan Example');
    expect(at).toBeGreaterThanOrEqual(0);
    const after = known.slice(at + 'Dan Example'.length);
    expect(former.startsWith(known.slice(0, at))).toBe(true);
    expect(former.endsWith(after)).toBe(true);
    expect(former.slice(at, former.length - after.length)).toMatch(/\p{L}{3}/u);
  });

  test('26. a message assigned to a former member of staff says so in a sentence of its own', async () => {
    for (const [assignee, words] of [
      [GONE, t('inbox.message.assignedFormer')],
      [MARA, 'Assigned to Mara Example.'],
      [null, t('inbox.message.unassigned')],
    ] as const) {
      vi.mocked(readMessage).mockResolvedValue(detail({ status: 'open', assignee }));
      const text = textOf((await drawMessage()).main);
      expect(text, words).toContain(words);
      expect(text, words).not.toContain(t('inbox.person.former'));
    }
  });

  test('26. the status form offers the moves of decision 16 and no other', async () => {
    const moves: [MessageDetail, string[]][] = [
      [detail({ status: 'new' }), ['closed', 'open']],
      [detail({ status: 'open' }), ['closed']],
      [detail({ status: 'closed' }), ['open']],
      // Marked spam it is closed, and the mark is lifted before it is reopened.
      [spam(), []],
    ];
    for (const [message, expected] of moves) {
      vi.mocked(readMessage).mockResolvedValue(message);
      const forms = formsFor(await drawMessage(), 'status');
      const what = `${message.status}${message.spam ? ' and spam' : ''}`;
      expect(offered(forms, 'status').sort(), what).toEqual(expected);
      for (const form of forms) expect(valueOf(form, 'expected'), what).toBe(String(VERSION));
    }
  });

  test('26. the assign form offers those the message is open to, and nobody', async () => {
    vi.mocked(readMessage).mockResolvedValue(detail({ assignee: MARA }));
    const form = only(formsFor(await drawMessage(), 'assign'), 'forms that assign');
    expect(vi.mocked(assignablePeople).mock.calls.map(([, id]) => id)).toEqual([MESSAGE]);
    expect(valueOf(form, 'expected')).toBe(String(VERSION));
    expect(valueOf(form, 'assignee'), 'the present assignee is chosen').toBe(MARA);
    const values = offered([form], 'assignee');
    expect(values).toEqual(expect.arrayContaining([DAN, MARA]));
    expect(values, 'a person of the inbox who cannot read this message').not.toContain(TESS);
    expect(values, 'one more value, for nobody').toHaveLength(3);
    expect(form.markup).toContain('Dan Example');
  });

  test('26. the spam form sets the mark, or lifts it', async () => {
    const unmarked = only(formsFor(await drawMessage(), 'spam'), 'forms of the spam mark');
    expect(offered([unmarked], 'spam')).toContain('yes');
    expect(valueOf(unmarked, 'expected')).toBe(String(VERSION));
    vi.mocked(readMessage).mockResolvedValue(spam());
    // The mark is lifted in the card, and on a phone in the bar over the tabs.
    const marked = formsFor(await drawMessage(), 'spam');
    expect(marked).toHaveLength(2);
    for (const form of marked) {
      expect(offered([form], 'spam')).toEqual(['no']);
      expect(valueOf(form, 'expected')).toBe(String(VERSION));
    }
  });

  test('26. the reply form names the address and the language; closed or spam, a sentence stands in its place', async () => {
    const texts: Record<string, string> = {};
    for (const status of ['new', 'open'] as const) {
      vi.mocked(readMessage).mockResolvedValue(detail({ status }));
      const drawn = await drawMessage();
      const form = only(formsFor(drawn, 'reply'), `reply forms of a message that is ${status}`);
      expect(valueOf(form, 'expected')).toBe(String(VERSION));
      expect(only(controlsNamed(form, 'body'), 'fields for the text').tag).toBe('textarea');
      // Read in the form alone: the facts of the message name the address and the language as well.
      expect(textOf(form.markup)).toContain(SENDER);
      expect(textOf(form.markup)).toContain('Romanian');
      texts[status] = drawn.main;
    }
    const answered = texts['open'] ?? '';
    const said: string[][] = [];
    for (const message of [detail({ status: 'closed' }), spam()]) {
      vi.mocked(readMessage).mockResolvedValue(message);
      const drawn = await drawMessage();
      expect(formsFor(drawn, 'reply')).toEqual([]);
      const sentences = without(drawn.main, answered);
      expect(sentences.length, 'a sentence says what to do first').toBeGreaterThan(0);
      said.push(sentences);
    }
    expect(said[0], 'reopen it, or lift the mark').not.toEqual(said[1]);
  });

  test('27. an id out of form and a message out of reach are the same 404, with nothing to post', async () => {
    const wrong = await drawMessage({}, `${LIST}/not-an-id`);
    vi.mocked(readMessage).mockResolvedValue(null);
    const hidden = await drawMessage({ actor: TREASURER });
    expect([wrong.status, hidden.status]).toEqual([404, 404]);
    // The page under the title: on a phone the search stands beside a treasurer's title, who has no Menu.
    const pageOf = ({ main }: Drawn) => textOf(main.slice(main.indexOf('class="pn-page"')));
    expect(pageOf(hidden)).toBe(pageOf(wrong));
    expect(pageOf(hidden)).not.toBe('');
    expect(formsOf(hidden.main).filter(isPost)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 27. The actions on a message
// ---------------------------------------------------------------------------------------------------------

/** Reads the message, then posts the form of `action` as a browser would, with `changed` over its fields. */
async function act(
  action: string,
  changed: Record<string, string | null>,
  options: { actor?: Actor; before?: MessageDetail; query?: string } = {},
): Promise<{ before: Drawn; drawn: Drawn; form: Form }> {
  const asked: Asked = options.actor === undefined ? {} : { actor: options.actor };
  const path = `${PATH}${options.query ?? ''}`;
  if (options.before !== undefined) vi.mocked(readMessage).mockResolvedValueOnce(options.before);
  const before = await drawMessage(asked, path);
  const [form] = formsFor(before, action);
  if (form === undefined) throw new Error(`No form of the message posts ${action}`);
  contexts = [];
  const target = new URL(form.attributes.get('action') ?? '', `${APP_ORIGIN}${path}`);
  expect(target.pathname).toBe(PATH);
  const drawn = await drawMessage(
    { ...asked, body: bodyOf(form, changed) },
    `${target.pathname}${target.search}`,
  );
  return { before, drawn, form };
}

describe('27. an action done', () => {
  const DONE: readonly {
    action: string;
    changed: Record<string, string>;
    before?: MessageDetail;
    change: unknown;
    input: object;
  }[] = [
    {
      action: 'status',
      changed: { status: 'closed' },
      change: setStatus,
      input: { id: MESSAGE, status: 'closed', expected: VERSION },
    },
    {
      action: 'assign',
      changed: { assignee: DAN },
      change: assign,
      input: { id: MESSAGE, assignee: DAN, expected: VERSION },
    },
    {
      action: 'spam',
      changed: { spam: 'yes' },
      change: markSpam,
      input: { id: MESSAGE, spam: true, expected: VERSION },
    },
    {
      action: 'spam',
      changed: { spam: 'no' },
      before: spam(),
      change: markSpam,
      input: { id: MESSAGE, spam: false, expected: VERSION },
    },
    {
      action: 'reply',
      changed: { body: 'An example answer.' },
      change: reply,
      input: { id: MESSAGE, body: 'An example answer.', expected: VERSION },
    },
  ];

  test.each(DONE)(
    '27. $action ($changed) calls its one function and leaves ?done=$action for the 303',
    async ({ action, changed, before, change, input }) => {
      const { drawn } = await act(action, changed, before === undefined ? {} : { before });
      const to = redirectOf(drawn);
      expect(to.pathname).toBe(PATH);
      expect([...to.searchParams]).toEqual([['done', action]]);
      expect(change).toHaveBeenCalledTimes(1);
      expect(changes()).toHaveLength(1);
      expect(changes()[0]?.[1]).toEqual(input);
      expectActed(DIRECTOR, []);
    },
  );

  test('27. nobody is given as no assignee', async () => {
    const before = detail({ assignee: MARA });
    vi.mocked(readMessage).mockResolvedValueOnce(before);
    const form = only(formsFor(await drawMessage(), 'assign'), 'forms that assign');
    const nobody = only(
      offered([form], 'assignee').filter((value) => value !== DAN && value !== MARA),
      'values for nobody',
    );
    const { drawn } = await act('assign', { assignee: nobody }, { before });
    expect(redirectOf(drawn).searchParams.get('done')).toBe('assign');
    expect(vi.mocked(assign).mock.calls[0]?.[1]).toEqual({
      id: MESSAGE,
      assignee: null,
      expected: VERSION,
    });
  });

  test('36. a reply at its limit is read in any script, past the size of the other staff forms', async () => {
    // A letter of the Gothic script is four bytes, and twelve characters of a form's body.
    const longest = '\u{10330}'.repeat(REPLY_LONGEST);
    expect(new URLSearchParams({ body: longest }).toString().length).toBeGreaterThan(65_536);
    const { drawn } = await act('reply', { body: longest });
    expect(drawn.status).toBe(200);
    expect(redirectOf(drawn).searchParams.get('done')).toBe('reply');
    expect(vi.mocked(reply).mock.calls.map(([, input]) => input.body === longest)).toEqual([true]);
  });

  test('32. a reply goes out with the settings of app: the organisation and MAIL_REPLY_TO', async () => {
    await act('reply', { body: 'An example answer.' });
    expect(vi.mocked(reply).mock.calls[0]?.[2]).toMatchObject({
      orgName: 'Example Mission',
      appOrigin: APP_ORIGIN,
      allowedOrigins: [APP_ORIGIN, 'https://example.org'],
      replyTo: REPLY_TO,
    });
  });

  test('27. a Treasurer acts under addressed_to_actor, and the redirect keeps the language', async () => {
    const { drawn } = await act(
      'status',
      { status: 'open' },
      { actor: TREASURER, query: '?lang=es' },
    );
    expectActed(TREASURER, ['addressed_to_actor']);
    const to = redirectOf(drawn);
    expect(to.searchParams.get('lang')).toBe('es');
    expect(to.searchParams.get('done')).toBe('status');
  });

  test('27. the message says each action done in its status region; an unknown one says nothing', async () => {
    const said = new Set<string>();
    for (const action of ['status', 'assign', 'spam', 'reply']) {
      const words = roleText((await drawMessage({}, `${PATH}?done=${action}`)).main, 'status');
      expect(words, action).not.toBe('');
      said.add(words);
    }
    expect(said.size).toBe(4);
    for (const done of ['nothing', '%3Cb%3E']) {
      expect(roleText((await drawMessage({}, `${PATH}?done=${done}`)).main, 'status')).toBe('');
    }
  });
});

describe('27. an action refused', () => {
  /** What a person types, with what would close the text area and open a tag. */
  const TYPED = 'An example answer.\n\nWith a second part </textarea><b>bold</b> & more.';

  /** The change each action makes, refused for `reason`. */
  function refuse(action: string, reason: InboxErrorReason): void {
    const change = { status: setStatus, assign, spam: markSpam, reply }[action];
    if (change === undefined) throw new Error(`No change is made by ${action}`);
    vi.mocked(change).mockRejectedValue(new InboxError(reason));
  }

  const REFUSED: readonly [string, Record<string, string>, InboxErrorReason, number][] = [
    ['status', { status: 'open' }, 'transition', 409],
    ['status', { status: 'open' }, 'spam', 409],
    ['status', { status: 'open' }, 'stale', 409],
    ['status', { status: 'open' }, 'not_found', 404],
    ['assign', { assignee: DAN }, 'stale', 409],
    ['assign', { assignee: DAN }, 'assignee', 422],
    ['spam', { spam: 'yes' }, 'stale', 409],
    ['reply', { body: TYPED }, 'spam', 409],
    ['reply', { body: TYPED }, 'closed', 409],
    ['reply', { body: TYPED }, 'stale', 409],
    ['reply', { body: TYPED }, 'body', 422],
  ];

  test.each(REFUSED)('27. %s (%o) refused as %s is %i, with a sentence', async (...refusal) => {
    const [action, changed, reason, status] = refusal;
    refuse(action, reason);
    const { before, drawn } = await act(action, changed);
    expectRefused(drawn, status, before, `${action} ${reason}`);
    expect(changes(), 'nothing is tried twice').toHaveLength(1);
  });

  test('27. a message gone by the time of the post is the 404 of any other', async () => {
    const wrong = await drawMessage({}, `${LIST}/not-an-id`);
    refuse('status', 'not_found');
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(null);
    const { drawn } = await act('status', { status: 'open' });
    expect(drawn.status).toBe(404);
    expect(textOf(drawn.main)).toBe(textOf(wrong.main));
  });

  test('40. a reply to a message gone meanwhile is the same 404, without the text typed', async () => {
    const wrong = await drawMessage({}, `${LIST}/not-an-id`);
    refuse('reply', 'not_found');
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(null);
    const { drawn } = await act('reply', { body: TYPED });
    expect(drawn.status).toBe(404);
    expect(textOf(drawn.main)).toBe(textOf(wrong.main));
    expect(drawn.body).not.toContain('An example answer');
  });

  test('27. a post to an id out of form is 404 and changes nothing', async () => {
    const drawn = await drawMessage(
      { body: new URLSearchParams({ action: 'status', status: 'open', expected: '7' }) },
      `${LIST}/not-an-id`,
    );
    expect(drawn.status).toBe(404);
    expect(drawn.seeOther).toBeUndefined();
    expect(changes()).toEqual([]);
  });

  test('27. stale: the message is drawn as it is now, and its forms carry the new version', async () => {
    refuse('status', 'stale');
    const now = detail({ status: 'open', version: VERSION + 1, assignee: MARA });
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(now);
    const { drawn } = await act('status', { status: 'open' });
    expect(drawn.status).toBe(409);
    expect(roleText(drawn.main, 'alert')).toBe(t('inbox.refused.stale'));
    const forms = formsFor(drawn, 'status');
    expect(offered(forms, 'status')).toEqual(['closed']);
    for (const form of formsOf(drawn.main).filter(isPost)) {
      expect(valueOf(form, 'expected')).toBe(String(VERSION + 1));
    }
  });

  test('P-246: a stale assignment shows the assignee of now, not the one posted', async () => {
    refuse('assign', 'stale');
    const now = detail({ status: 'open', version: VERSION + 1, assignee: MARA });
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(now);
    const { drawn } = await act('assign', { assignee: DAN });
    expect(drawn.status).toBe(409);
    const again = only(formsFor(drawn, 'assign'), 'forms that assign');
    expect(valueOf(again, 'assignee')).toBe(MARA);
    expect(valueOf(again, 'expected')).toBe(String(VERSION + 1));
  });

  test('27. a stale reply keeps the text typed under the newer reply, and says the thread has changed', async () => {
    refuse('reply', 'stale');
    const newer = replyOf({ author: MARA, body: 'The newer example answer.' });
    const now = detail({ status: 'open', version: VERSION + 1, replies: [newer] });
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(now);
    const { before, drawn } = await act('reply', { body: TYPED });
    expectRefused(drawn, 409, before, 'a stale reply');
    // The sentence of a reply, not the one of any other stale action, nor the newer reply of the thread.
    expect(roleText(drawn.main, 'alert')).toBe(t('inbox.refused.replyStale'));
    const form = only(formsFor(drawn, 'reply'), 'reply forms');
    expect(valueOf(form, 'body')).toBe(TYPED);
    // Ruling 38 keeps the version posted for a failure alone.
    expect(valueOf(form, 'expected'), 'sent again it answers the newer thread').toBe(
      String(VERSION + 1),
    );
    expectNoTypedElement(drawn.main);
    expect(textOf(drawn.main)).toContain(newer.body);
    expect(reply).toHaveBeenCalledTimes(1);
  });

  test('27. body: the fault is beside the field, which keeps the text typed', async () => {
    refuse('reply', 'body');
    const { before, drawn, form } = await act('reply', { body: TYPED });
    expect(drawn.status).toBe(422);
    const again = only(formsFor(drawn, 'reply'), 'reply forms');
    const field = only(controlsNamed(again, 'body'), 'fields for the text');
    expect(field.value).toBe(TYPED);
    expect(field.attributes.get('aria-invalid')).toBe('true');
    const hints = saidBeside(before.main, form, (name) => name === 'body');
    const said = saidBeside(drawn.main, again, (name) => name === 'body');
    expect(said.filter((words) => !hints.includes(words))).not.toEqual([]);
  });

  test('27. assignee: the fault is beside the select', async () => {
    refuse('assign', 'assignee');
    const { before, drawn, form } = await act('assign', { assignee: TESS });
    expect(drawn.status).toBe(422);
    const again = only(formsFor(drawn, 'assign'), 'forms that assign');
    const field = only(controlsNamed(again, 'assignee'), 'fields for the assignee');
    expect(field.attributes.get('aria-invalid')).toBe('true');
    const hints = saidBeside(before.main, form, (name) => name === 'assignee');
    const said = saidBeside(drawn.main, again, (name) => name === 'assignee');
    expect(said.filter((words) => !hints.includes(words))).not.toEqual([]);
  });

  test('27. a reply to a message closed or marked spam meanwhile still shows the text typed', async () => {
    for (const [reason, now] of [
      ['closed', detail({ status: 'closed', version: VERSION + 1 })],
      ['spam', { ...spam(), version: VERSION + 1 }],
      ['stale', detail({ status: 'closed', version: VERSION + 1 })],
    ] as const) {
      refuse('reply', reason);
      vi.mocked(readMessage).mockReset().mockResolvedValueOnce(detail()).mockResolvedValue(now);
      const { drawn } = await act('reply', { body: TYPED });
      expect(drawn.status, reason).toBe(409);
      expect(textOf(drawn.main), reason).toContain(TYPED.replace(/\s+/g, ' '));
      expectNoTypedElement(drawn.main);
      // The text can be read and copied; it belongs to no form and cannot be typed in.
      const field = only(
        controlsOf(drawn.main).filter((control) => control.name === 'unsent'),
        'fields that keep the text',
      );
      expect(field.attributes.has('readonly'), reason).toBe(true);
    }
  });

  test('27. a failure that is no refusal is 500 with the text kept, logged by name and code alone', async () => {
    const failure = Object.assign(new Error(`connection lost for ${SENDER}`), { code: '08006' });
    vi.mocked(reply).mockRejectedValue(failure);
    const { result, lines } = await logged(() => act('reply', { body: TYPED }));
    expect(result.drawn.status).toBe(500);
    expect(result.drawn.seeOther).toBeUndefined();
    // The message is the one the reply answered, so the reply was not stored.
    expect(roleText(result.drawn.main, 'alert')).toBe(t('inbox.refused.unsent'));
    expect(textOf(result.drawn.main)).toContain(TYPED.replace(/\s+/g, ' '));
    expect(result.drawn.body).not.toContain('connection lost');
    expect(lines).toContain('08006');
    expect(lines).not.toContain('connection lost');
    expect(lines).not.toContain(SENDER);
    expect(lines).not.toContain('An example answer');
  });

  test('38. a reply that failed is drawn with the version it was posted with, whatever version is read after', async () => {
    // The database stored the reply and its answer was lost: the message read after it is newer.
    const lost = Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
    vi.mocked(reply).mockRejectedValue(lost);
    const stored = replyOf({ body: 'The example answer that was stored.' });
    const now = detail({ status: 'open', version: VERSION + 1, replies: [stored] });
    vi.mocked(readMessage).mockResolvedValueOnce(detail()).mockResolvedValue(now);
    const { result } = await logged(() => act('reply', { body: TYPED }));
    expect(result.drawn.status).toBe(500);
    // The reply may be the one stored, so the line sends to the thread and says nothing of sending again.
    expect(roleText(result.drawn.main, 'alert')).toBe(t('inbox.refused.unsure'));
    expect(textOf(result.drawn.main), 'the thread as it is now').toContain(stored.body);
    const again = only(formsFor(result.drawn, 'reply'), 'reply forms');
    expect(valueOf(again, 'body')).toBe(TYPED);
    expect(valueOf(again, 'expected')).toBe(String(VERSION));

    // A second press gives the store the version of the first, which it refuses as stale.
    vi.mocked(reply).mockRejectedValue(new InboxError('stale'));
    const pressed = await drawMessage({ body: bodyOf(again) });
    expect(vi.mocked(reply).mock.calls.map(([, input]) => input.expected)).toEqual([
      VERSION,
      VERSION,
    ]);
    expect(pressed.status).toBe(409);
    expect(roleText(pressed.main, 'alert')).toBe(t('inbox.refused.replyStale'));
    const last = only(formsFor(pressed, 'reply'), 'reply forms');
    expect(valueOf(last, 'expected')).toBe(String(VERSION + 1));
  });

  test('27. a post that names no action is 400, one of another type 415, and neither changes anything', async () => {
    for (const body of ['', 'action=remove&expected=7', 'action=constructor&expected=7']) {
      const drawn = await drawMessage({ body: new URLSearchParams(body) });
      expect(drawn.status, body).toBe(400);
      expect(drawn.seeOther, body).toBeUndefined();
    }
    const typed = await drawMessage({
      body: new URLSearchParams({ action: 'status', status: 'open', expected: '7' }),
      contentType: 'text/plain',
    });
    expect(typed.status).toBe(415);
    expect(changes()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. The routes
// ---------------------------------------------------------------------------------------------------------

/** Whether a form asks for the question's answer or posts a removal. */
function removes(form: Form): boolean {
  return valueOf(form, 'action') === 'remove';
}

/** The form that changes the route `key`. */
function changeForm(drawn: Drawn, key: string): Form {
  return only(
    formsOf(drawn.main).filter(
      (form) =>
        isPost(form) &&
        !removes(form) &&
        valueOf(form, 'key') === key &&
        valueOf(form, 'expected') !== undefined,
    ),
    `forms that change the route ${key}`,
  );
}

/** The form that adds a route: the one that posts a key and no version. */
function addForm(drawn: Drawn): Form {
  return only(
    formsOf(drawn.main).filter(
      (form) =>
        isPost(form) &&
        !removes(form) &&
        valueOf(form, 'key') !== undefined &&
        valueOf(form, 'expected') === undefined,
    ),
    'forms that add a route',
  );
}

function removeForms(drawn: Drawn, key: string): Form[] {
  return formsOf(drawn.main).filter(
    (form) => isPost(form) && removes(form) && valueOf(form, 'key') === key,
  );
}

/** The select of the addressee: the one that offers a person of the inbox. */
function addresseeOf(form: Form): Control & { name: string } {
  const select = only(
    form.controls.filter(
      (control) =>
        control.tag === 'select' && control.options.some((option) => option.includes(DAN)),
    ),
    'selects of the addressee',
  );
  const { name } = select;
  if (name === undefined) throw new Error('The select of the addressee has no name');
  return { ...select, name };
}

/** The one option of the addressee that names `who`: a person's id or a role's key. */
function optionFor(form: Form, who: string): string {
  return only(
    addresseeOf(form).options.filter((option) => new RegExp(`(^|[^a-z_])${who}$`).test(option)),
    `options for ${who}`,
  );
}

/** Whether a form lets a person choose whether the route is listed. */
function choosesListed(form: Form): boolean {
  return form.controls.some(
    (control) =>
      control.name === 'listed' &&
      control.type !== 'hidden' &&
      !control.attributes.has('disabled') &&
      (control.tag !== 'select' || control.options.length > 1),
  );
}

/** Posts `form` of the routes with `changed` over its fields. */
async function postRoute(
  form: Form,
  changed: Record<string, string | null> = {},
  query = '',
): Promise<Drawn> {
  contexts = [];
  return drawRoutes({ body: bodyOf(form, changed) }, query);
}

/** The fields a new route is added with, over the add form as it is drawn. */
function newRoute(form: Form): Record<string, string> {
  return {
    key: 'projects',
    'label.en': 'Write about a project',
    'label.ro': 'Scrie despre un proiect',
    'label.es': '',
    [addresseeOf(form).name]: optionFor(form, TESS),
    position: '5',
  };
}

describe('28. the routes, read', () => {
  test('28. a card for each in the order of the form, its key read only, its label, addressee and place', async () => {
    const drawn = await drawRoutes();
    expect(drawn.status).toBe(200);
    expectActed(DIRECTOR, []);
    expect(saveRoute).not.toHaveBeenCalled();
    expect(ownScripts(drawn.body)).toEqual([]);
    const keys = formsOf(drawn.main)
      .filter((form) => !removes(form) && valueOf(form, 'expected') !== undefined)
      .map((form) => valueOf(form, 'key'));
    expect(keys).toEqual(['general', 'director', 'location']);
    for (const route of routes()) {
      const form = changeForm(drawn, route.key);
      const key = only(controlsNamed(form, 'key'), 'keys');
      expect(
        key.type === 'hidden' || key.attributes.has('readonly'),
        `the key of ${route.key} is not typed`,
      ).toBe(true);
      expect(valueOf(form, 'expected'), route.key).toBe(String(route.version));
      expect(valueOf(form, 'position'), route.key).toBe(String(route.position));
      for (const language of ['en', 'ro', 'es'] as const) {
        expect(valueOf(form, `label.${language}`), route.key).toBe(route.label?.[language] ?? '');
      }
      const addressee = route.addressedPerson ?? route.addressedRole ?? '';
      expect(addresseeOf(form).value, route.key).toBe(optionFor(form, addressee));
    }
  });

  test('28. the addressee is one of the people and the roles of the inbox, each in words', async () => {
    const form = changeForm(await drawRoutes(), 'director');
    const { options } = addresseeOf(form);
    const allowed = [...PEOPLE.map(({ person }) => person), ...ROLES_OF_INBOX];
    for (const who of allowed) optionFor(form, who);
    expect(options.filter((option) => option !== '')).toHaveLength(allowed.length);
    const text = textOf(form.markup);
    expect(text).toContain('Tess Example');
    expect(text).toContain(t('roles.role.regional_coordinator'));
  });

  test('28. a built-in route has no remove; general is always listed and location never', async () => {
    const drawn = await drawRoutes();
    expect(removeForms(drawn, 'general')).toEqual([]);
    expect(removeForms(drawn, 'location')).toEqual([]);
    const remove = only(removeForms(drawn, 'director'), 'forms that remove the route director');
    expect(valueOf(remove, 'expected')).toBe('4');
    expect(valueOf(remove, 'confirm'), 'the question comes first').toBeUndefined();
    expect(choosesListed(changeForm(drawn, 'director'))).toBe(true);
    expect(choosesListed(changeForm(drawn, 'general'))).toBe(false);
    expect(choosesListed(changeForm(drawn, 'location'))).toBe(false);
  });
});

/** The section of the page that holds the form of the route `key`. */
function cardOf(drawn: Drawn, key: string): string {
  const cards = [...drawn.main.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/gi)]
    .map((match) => match[1] ?? '')
    .filter((card) => formsOf(card).some((form) => valueOf(form, 'key') === key));
  return only(cards, `cards of the route ${key}`);
}

describe('28. what the screen of the routes says', () => {
  test('28. a built-in route says so, and another does not', async () => {
    const drawn = await drawRoutes();
    const builtIn = t('inbox.routes.builtIn');
    for (const route of routes()) {
      expect(textOf(cardOf(drawn, route.key)).includes(builtIn), route.key).toBe(route.builtIn);
    }
  });

  test('28. a sentence says that a change moves no message already sent', async () => {
    expect(sentencesOf((await drawRoutes()).main)).toContain(t('inbox.routes.later'));
  });
});

describe('28. the routes, changed', () => {
  test('28. a route is added with no version, to a person', async () => {
    const form = addForm(await drawRoutes());
    const drawn = await postRoute(form, newRoute(form));
    const to = redirectOf(drawn);
    expect(to.pathname).toBe(ROUTES_PATH);
    const done = to.searchParams.get('done') ?? '';
    expect(done).not.toBe('');
    expect(saveRoute).toHaveBeenCalledTimes(1);
    const input = vi.mocked(saveRoute).mock.calls[0]?.[1];
    expect(input).toMatchObject({
      key: 'projects',
      addressedPerson: TESS,
      addressedRole: null,
      position: 5,
    });
    expect(input?.label?.en).toBe('Write about a project');
    expect(input?.label?.ro).toBe('Scrie despre un proiect');
    expect(input?.label?.es ?? '', 'a text left empty is absent').toBe('');
    expect(input?.expected).toBeUndefined();
    expectActed(DIRECTOR, []);
    expect(roleText((await drawRoutes({}, `?done=${done}`)).main, 'status')).not.toBe('');
  });

  test('28. a route is changed against the version read, to a role', async () => {
    const form = changeForm(await drawRoutes(), 'director');
    const drawn = await postRoute(form, {
      'label.en': 'Write to the treasury',
      [addresseeOf(form).name]: optionFor(form, 'treasurer'),
      position: '3',
    });
    expect(redirectOf(drawn).pathname).toBe(ROUTES_PATH);
    expect(vi.mocked(saveRoute).mock.calls.map(([, input]) => input)).toEqual([
      {
        key: 'director',
        label: {
          en: 'Write to the treasury',
          ro: 'Scrie directorului',
          es: 'Escribir al director',
        },
        addressedPerson: null,
        addressedRole: 'treasurer',
        listed: true,
        position: 3,
        expected: 4,
      },
    ]);
  });

  test('28. a built-in route is saved with its label left empty and its place in the form kept', async () => {
    for (const [key, listed] of [
      ['general', true],
      ['location', false],
    ] as const) {
      vi.mocked(saveRoute).mockClear();
      const drawn = await postRoute(changeForm(await drawRoutes(), key), { position: '8' });
      expect(redirectOf(drawn).pathname, key).toBe(ROUTES_PATH);
      const input = vi.mocked(saveRoute).mock.calls[0]?.[1];
      expect(input, key).toMatchObject({ key, label: null, listed, position: 8 });
    }
  });

  test('28. remove asks first, and removes after confirm=yes alone', async () => {
    const before = await drawRoutes();
    const form = only(removeForms(before, 'director'), 'forms that remove the route director');
    const asked = await postRoute(form);
    expect(asked.status).toBe(200);
    expect(asked.seeOther).toBeUndefined();
    expect(removeRoute).not.toHaveBeenCalled();
    expect(without(asked.main, before.main).length, 'the question').toBeGreaterThan(0);
    const confirm = only(
      removeForms(asked, 'director').filter((each) => valueOf(each, 'confirm') === 'yes'),
      'forms that confirm the removal',
    );
    expect(valueOf(confirm, 'expected')).toBe('4');
    const other = await postRoute(confirm, { confirm: 'maybe' });
    expect(other.seeOther).toBeUndefined();
    expect(removeRoute).not.toHaveBeenCalled();
    const removed = await postRoute(confirm);
    expect(redirectOf(removed).pathname).toBe(ROUTES_PATH);
    expect(vi.mocked(removeRoute).mock.calls.map(([, input]) => input)).toEqual([
      { key: 'director', expected: 4 },
    ]);
  });
});

describe('28. the routes, refused', () => {
  /** Each refusal of a save beside its field: the reason, the part out of form, and the fields' names. */
  const BESIDE: readonly [
    RouteErrorReason,
    string | undefined,
    string,
    (name: string, addressee: string) => boolean,
  ][] = [
    ['invalid', 'key', 'the key', (name) => name === 'key'],
    ['invalid', 'position', 'the position', (name) => name === 'position'],
    ['label', undefined, 'the label', (name) => name.startsWith('label')],
    ['addressee', undefined, 'the addressee', (name, addressee) => name === addressee],
    ['exists', undefined, 'the key', (name) => name === 'key'],
    ['listed', undefined, 'the box', (name) => name === 'listed'],
    ['unlisted', undefined, 'the box', (name) => name === 'listed'],
  ];

  test.each(BESIDE)('28. %s %s is 422 beside %s, the values kept', async (...refusal) => {
    const [reason, field, , matches] = refusal;
    const before = await drawRoutes();
    const form = addForm(before);
    const { name: addressee } = addresseeOf(form);
    const typed = newRoute(form);
    vi.mocked(saveRoute).mockRejectedValue(new RouteError(reason, field));
    const drawn = await postRoute(form, typed);
    expectRefused(drawn, 422, before, reason);
    const again = addForm(drawn);
    for (const [name, value] of Object.entries(typed)) {
      expect(valueOf(again, name), `${name} is kept`).toBe(value);
    }
    const here = (name: string): boolean => matches(name, addressee);
    const hints = saidBeside(before.main, form, here);
    expect(
      saidBeside(drawn.main, again, here).filter((words) => !hints.includes(words)),
      'what is said beside the field',
    ).not.toEqual([]);
    // The other routes' forms are drawn as they are stored.
    expect(valueOf(changeForm(drawn, 'director'), 'label.en')).toBe('Write to the director');
  });

  test('28. the refusal of one route is drawn in its own form', async () => {
    vi.mocked(saveRoute).mockRejectedValue(new RouteError('addressee'));
    const drawn = await postRoute(changeForm(await drawRoutes(), 'director'), {
      'label.en': 'Other example words',
    });
    expect(drawn.status).toBe(422);
    const form = changeForm(drawn, 'director');
    expect(valueOf(form, 'label.en')).toBe('Other example words');
    expect(addresseeOf(form).attributes.get('aria-invalid')).toBe('true');
    expect(addresseeOf(addForm(drawn)).attributes.get('aria-invalid')).not.toBe('true');
  });

  test('28. a route whose addressee is a former member of staff says so in a sentence of its own', async () => {
    vi.mocked(listRoutes).mockResolvedValue(
      routes().map((route) =>
        route.key === 'director' ? { ...route, addressedPerson: GONE } : route,
      ),
    );
    const text = textOf((await drawRoutes()).main);
    expect(text).toContain(t('inbox.routes.lapsedFormer'));
    expect(text).not.toContain(t('inbox.person.former'));
  });

  test('41. a refused route is drawn with the version it was posted with, whatever version is read after', async () => {
    const form = changeForm(await drawRoutes(), 'director');
    // Someone else saves the route between the reading and the post.
    vi.mocked(listRoutes).mockResolvedValue(
      routes().map((route) => (route.key === 'director' ? { ...route, version: 5 } : route)),
    );
    vi.mocked(saveRoute).mockRejectedValue(new RouteError('addressee'));
    const drawn = await postRoute(form, { 'label.en': 'Other example words' });
    expect(drawn.status).toBe(422);
    const again = changeForm(drawn, 'director');
    expect(valueOf(again, 'label.en')).toBe('Other example words');
    expect(valueOf(again, 'expected'), 'sent again it is refused as stale').toBe('4');
    // A fault found before the store is asked is drawn the same way.
    const early = await postRoute(form, { position: 'two' });
    expect(early.status).toBe(422);
    expect(valueOf(changeForm(early, 'director'), 'expected')).toBe('4');
    // What was not posted is drawn as it is now.
    const remove = only(removeForms(drawn, 'director'), 'forms that remove the route director');
    expect(valueOf(remove, 'expected')).toBe('5');
  });

  test('36. every fault of a route is shown at once, each beside its field', async () => {
    const before = await drawRoutes();
    const forms: [Form, Record<string, string>][] = [
      [addForm(before), { ...newRoute(addForm(before)), key: 'Not a key', position: '100' }],
      [changeForm(before, 'director'), { 'label.en': '', position: '100' }],
    ];
    for (const [form, typed] of forms) {
      const drawn = await postRoute(form, typed);
      expect(drawn.status).toBe(422);
      const adds = valueOf(form, 'expected') === undefined;
      const again = adds ? addForm(drawn) : changeForm(drawn, 'director');
      for (const name of adds ? ['key', 'position'] : ['label.en', 'position']) {
        const field = only(controlsNamed(again, name), `fields named ${name}`);
        expect(field.attributes.get('aria-invalid'), name).toBe('true');
        const here = (each: string): boolean => each === name;
        const hints = saidBeside(before.main, form, here);
        expect(
          saidBeside(drawn.main, again, here).filter((words) => !hints.includes(words)),
          `what is said beside ${name}`,
        ).not.toEqual([]);
      }
    }
    expect(saveRoute).not.toHaveBeenCalled();
  });

  test.each([
    ['stale', 409],
    ['built_in', 409],
    ['not_found', 404],
    ['not_allowed', 403],
  ] as const)('28. a save refused as %s is %i, with a sentence', async (reason, status) => {
    const before = await drawRoutes();
    vi.mocked(saveRoute).mockRejectedValue(new RouteError(reason));
    const drawn = await postRoute(changeForm(before, 'director'));
    expectRefused(drawn, status, before, reason);
  });

  test.each([
    ['in_use', 409],
    ['built_in', 409],
    ['stale', 409],
    ['not_found', 404],
    ['not_allowed', 403],
  ] as const)('28. a removal refused as %s is %i, with a sentence', async (reason, status) => {
    const before = await drawRoutes();
    vi.mocked(removeRoute).mockRejectedValue(new RouteError(reason));
    const form = only(removeForms(before, 'director'), 'forms that remove the route director');
    const drawn = await postRoute(form, { confirm: 'yes' });
    expectRefused(drawn, status, before, reason);
    expect(removeRoute).toHaveBeenCalledTimes(1);
  });

  test('36. a removal that could not follow is refused before its question', async () => {
    const before = await drawRoutes();
    const form = only(removeForms(before, 'director'), 'forms that remove the route director');
    /** Posts the first step of a removal, and reads that it was refused and nothing was asked. */
    const expectNotAsked = async (
      changed: Record<string, string>,
      sentence: string,
    ): Promise<void> => {
      const drawn = await postRoute(form, changed);
      expect(valueOf(form, 'confirm')).toBeUndefined();
      expect(drawn.status, sentence).toBe(409);
      expect(roleText(drawn.main, 'alert')).toBe(sentence);
      const questions = formsOf(drawn.main).filter((each) => valueOf(each, 'confirm') === 'yes');
      expect(questions, sentence).toEqual([]);
    };
    // A built-in route, at the version it has.
    for (const { key, version } of routes().filter((route) => route.builtIn)) {
      await expectNotAsked({ key, expected: String(version) }, t('inbox.refused.routeBuiltIn'));
    }
    // A route changed since the page was read.
    await expectNotAsked({ expected: '3' }, t('inbox.refused.routeStale'));
    expect(removeRoute).not.toHaveBeenCalled();
  });

  test('28. a position that is no whole number never reaches the list of routes', async () => {
    for (const position of ['', 'two', '1.5', '-1', '100', '1e1']) {
      vi.mocked(saveRoute).mockReset();
      // As the store does with a value out of its limits.
      vi.mocked(saveRoute).mockRejectedValue(new RouteError('invalid', 'position'));
      const form = changeForm(await drawRoutes(), 'director');
      const drawn = await postRoute(form, { position });
      expect(drawn.status, position).toBe(422);
      const again = changeForm(drawn, 'director');
      expect(valueOf(again, 'position'), 'the value typed is kept').toBe(position);
      const given = vi.mocked(saveRoute).mock.calls.map(([, input]) => input.position);
      // `1e1` and the empty text are no number the form asks for: read as 10 or 0 they would be saved.
      for (const value of given) {
        expect(
          Number.isInteger(value) && value >= 0 && value <= 99,
          `${position} was read as ${String(value)}`,
        ).toBe(false);
      }
    }
  });

  test('28. a post that names no action is 400, and nothing is written', async () => {
    for (const body of ['', 'action=constructor&key=director&expected=4']) {
      const drawn = await drawRoutes({ body: new URLSearchParams(body) });
      expect(drawn.status, body).toBe(400);
    }
    expect(saveRoute).not.toHaveBeenCalled();
    expect(removeRoute).not.toHaveBeenCalled();
  });

  test('28. any other failure is 500, logged by its name and code and never its message', async () => {
    const failure = Object.assign(new Error('relation of an example is gone'), { code: '42P01' });
    vi.mocked(saveRoute).mockRejectedValue(failure);
    const form = changeForm(await drawRoutes(), 'director');
    const { result, lines } = await logged(() => postRoute(form));
    expect(result.status).toBe(500);
    expect(result.body).not.toContain('relation of an example');
    expect(lines).toContain('42P01');
    expect(lines).not.toContain('relation of an example');
  });
});
