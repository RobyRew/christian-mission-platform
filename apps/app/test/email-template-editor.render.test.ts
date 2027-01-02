// Hardening review H6 (docs/hardening.md), P1-14.1 and P1-14.2, on the editor of one email template at the
// organisation's level, whose posts are at `/admin/email-templates/[key]`, drawn with the container API. The connection is a
// stand-in that holds at most one row of `email_template` for the key and answers the store's statements
// from it: a read gives the row, a delete removes it only at the version it names, an insert writes it.
//
// P1-14.1: a reset compares the version the editor read with the stored one before it asks; a stale one is
// 409 with no question, and the question carries the version that was posted. P1-14.2: a save whose words
// hold an address off the allowed origins (APP_ORIGIN and WEB_ORIGIN) is refused beside the field, and an
// address on them is saved. Every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import EditorPage from '../src/pages/admin/email-templates/[key].astro';
import { loadSettings } from '../src/settings.ts';

interface Row {
  key: string;
  season_id: string | null;
  subject: unknown;
  preheader: unknown;
  heading: unknown;
  paragraphs: unknown;
  action: unknown;
  updated_at: Date;
}

/** The stand-in: one row of `email_template` at most, and what happens to it after each read, if anything. */
const standIn = vi.hoisted(() => {
  const state = {
    row: undefined as Row | undefined,
    /** Run after a read of the table: someone else's save between two statements of the page. */
    afterRead: undefined as (() => void) | undefined,
  };
  const query = (
    text: string | { text: string; values?: unknown[] },
    given: unknown[] = [],
  ): Promise<{ rows: unknown[]; rowCount: number }> => {
    const sql = typeof text === 'string' ? text : text.text;
    const values = typeof text === 'string' ? given : (text.values ?? []);
    if (/^\s*select\b[\s\S]*\bfrom email_template\b/i.test(sql)) {
      const rows = state.row === undefined ? [] : [{ ...state.row }];
      const after = state.afterRead;
      state.afterRead = undefined;
      after?.();
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (/^\s*delete from email_template\b/i.test(sql)) {
      const at = values[2];
      if (state.row !== undefined && state.row.updated_at.toISOString() === at) {
        state.row = undefined;
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
    if (/^\s*insert into email_template\b/i.test(sql)) {
      if (state.row !== undefined) return Promise.resolve({ rows: [], rowCount: 0 });
      const parse = (value: unknown): unknown =>
        typeof value === 'string' ? (JSON.parse(value) as unknown) : null;
      const row: Row = {
        key: String(values[6]),
        season_id: null,
        subject: parse(values[0]),
        preheader: parse(values[1]),
        heading: parse(values[2]),
        paragraphs: parse(values[3]),
        action: parse(values[4]),
        updated_at: new Date('2026-12-19T10:00:00.000Z'),
      };
      state.row = row;
      return Promise.resolve({ rows: [{ ...row }], rowCount: 1 });
    }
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
  return { client, pool, state };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const KEY = 'application.accepted';
const PATH = `/admin/email-templates/${KEY}`;
/** Where its page is read (docs/slices/P1-23.md, section 4), to which a post leads. */
const HOME = `/settings/emails/${KEY}`;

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
  handle: 'example_director',
  verifiedEmail: undefined,
};

/** The Director of the access harness, with a second factor: `seasons.manage` for the organisation. */
function director(): Actor {
  const who = PERSONAS.find((persona) => persona.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no Director');
  return { ...actor, secondFactor: true };
}

const ACTOR = director();
const ACCESS: Access = {
  session: SESSION,
  person: ACTOR.person,
  actor: ACTOR,
  decision: undefined,
};

/** The version the editor read, and a later one saved by someone else meanwhile. */
const READ = new Date('2026-12-18T09:00:00.000Z');
const LATER = new Date('2026-12-18T09:30:00.000Z');
const LATEST = new Date('2026-12-18T09:45:00.000Z');

function storedAt(at: Date): Row {
  return {
    key: KEY,
    season_id: null,
    subject: null,
    preheader: null,
    heading: { en: 'Hello {givenName}' },
    paragraphs: [{ en: 'A place for {season}.' }],
    action: { en: 'Open' },
    updated_at: at,
  };
}

beforeEach(() => {
  standIn.state.row = undefined;
  standIn.state.afterRead = undefined;
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    return work(standIn.client);
  }) as unknown as typeof withContext);
});

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

async function draw(body?: URLSearchParams): Promise<Drawn> {
  const url = new URL(PATH, APP_ORIGIN);
  const headers = new Headers({ 'accept-language': 'en' });
  let init: RequestInit = { method: 'GET', headers };
  if (body !== undefined) {
    const text = body.toString();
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
  const response = await container.renderToResponse(EditorPage, {
    request: new Request(url, init),
    params: { key: KEY },
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

/**
 * The hidden values of each question that stands open and posts `confirm=yes`: the one before a reset. The one folded
 * under "Back to standard" is of the words the page shows, and is asked when somebody opens it.
 */
function questions(markup: string): Map<string, string>[] {
  return [...markup.matchAll(/<dialog\b[^>]*\bopen\b[^>]*>([\s\S]*?)<\/dialog>/gi)]
    .map((match) => {
      const values = new Map<string, string>();
      for (const input of (match[1] ?? '').matchAll(/<(?:input|button)\b([^>]*)>/gi)) {
        const name = /\bname="([^"]*)"/.exec(input[1] ?? '')?.[1];
        const value = /\bvalue="([^"]*)"/.exec(input[1] ?? '')?.[1];
        if (name !== undefined) values.set(name, value ?? '');
      }
      return values;
    })
    .filter((values) => values.get('confirm') === 'yes');
}

function reset(expected: Date, confirm?: 'yes'): URLSearchParams {
  return new URLSearchParams({
    action: 'reset',
    expected: expected.toISOString(),
    ...(confirm === undefined ? {} : { confirm }),
  });
}

/** The stored row as it is now: the code under test replaces or removes it, which an assignment's narrowing does not know. */
const storedRow = (): typeof standIn.state.row => standIn.state.row;

describe('hardening H6, P1-14.1: a reset compares the version before it asks', () => {
  test('a reset posted with a version older than the stored one is 409, asks nothing and keeps the words', async () => {
    standIn.state.row = storedAt(LATER);
    const drawn = await draw(reset(READ));
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(questions(drawn.body)).toEqual([]);
    expect(drawn.body).toContain(translator('en')('templates.editor.refused.stale'));
    expect(storedRow()?.updated_at).toEqual(LATER);
  });

  test('a reset posted with the stored version asks, and the question carries the version posted', async () => {
    standIn.state.row = storedAt(LATER);
    const drawn = await draw(reset(LATER));
    expect(drawn.status).toBe(200);
    const asked = questions(drawn.body);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.get('action')).toBe('reset');
    expect(asked[0]?.get('expected')).toBe(LATER.toISOString());
    expect(storedRow()?.updated_at).toEqual(LATER);
  });

  test('words saved between the comparison and the reading of the page: 409, and no question carries the newer version', async () => {
    standIn.state.row = storedAt(LATER);
    // The first read is the reset's comparison; someone saves right after it.
    standIn.state.afterRead = (): void => {
      standIn.state.row = storedAt(LATEST);
    };
    const drawn = await draw(reset(LATER));
    expect(drawn.status).toBe(409);
    expect(questions(drawn.body)).toEqual([]);
    expect(storedRow()?.updated_at).toEqual(LATEST);
  });

  test('a confirmed reset with the stored version removes the words; with an older one it is 409', async () => {
    standIn.state.row = storedAt(LATER);
    const stale = await draw(reset(READ, 'yes'));
    expect(stale.status).toBe(409);
    expect(storedRow()?.updated_at).toEqual(LATER);
    const done = await draw(reset(LATER, 'yes'));
    expect(done.seeOther).toBe(`${HOME}?done=reset`);
    expect(standIn.state.row).toBeUndefined();
  });
});

describe('hardening H6, P1-14.2: an address in the words is on an allowed origin', () => {
  function save(paragraph: string): URLSearchParams {
    return new URLSearchParams({
      action: 'save',
      expected: '',
      'heading.en': 'Hello {givenName}',
      'paragraphs.0.en': paragraph,
      'action.en': 'Open',
    });
  }

  test('a paragraph holding an address on another host is 422 beside its field, and nothing is saved', async () => {
    const drawn = await draw(save('Pay your fee at https://pay.elsewhere.example/login'));
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(drawn.body).toContain(translator('en')('templates.editor.fault.address'));
    expect(drawn.body).toContain('href="#tpl-paragraphs-0-en"');
    expect(standIn.state.row).toBeUndefined();
  });

  test('a paragraph holding an address on the app or the site is saved', async () => {
    const drawn = await draw(
      save('Read more at https://example.org and at https://app.example.org/.'),
    );
    expect(drawn.seeOther).toBe(`${HOME}?done=save`);
    expect(standIn.state.row?.paragraphs).toEqual([
      { en: 'Read more at https://example.org and at https://app.example.org/.' },
    ]);
  });
});
