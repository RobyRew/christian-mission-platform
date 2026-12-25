// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): the inbox toolbar offers the link to
// every message while a filter is on, or on an empty page beyond the last, and not otherwise. The page is
// drawn with the container API and a stand-in of the list of messages; every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { inboxPeople, type InboxRow, listMessages } from '@platform/contact/inbox';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import InboxPage from '../src/pages/admin/inbox/index.astro';
import { loadSettings } from '../src/settings.ts';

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

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/contact/inbox', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listMessages: vi.fn(), inboxPeople: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const LIST = '/admin/inbox';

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

const t = translator('en');

function director(): Actor {
  const who = PERSONAS.find((each) => each.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no Director');
  return { ...actor, secondFactor: true };
}

const ACTOR = director();
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};
const ACCESS: Access = {
  session: SESSION,
  person: ACTOR.person,
  actor: ACTOR,
  decision: undefined,
};

function row(): InboxRow {
  return {
    id: '5eed0109-0000-4000-8000-000000000a01',
    kind: 'message',
    status: 'new',
    name: 'Nora Sample',
    excerpt: 'Hello from an example.',
    addressedPerson: null,
    addressedRole: 'coordinator',
    assignee: null,
    spam: false,
    createdAt: new Date('2026-11-20T09:12:00.000Z'),
    replies: 0,
    version: 1,
  };
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    return work(standIn.client);
  }) as unknown as typeof withContext);
  vi.mocked(inboxPeople).mockResolvedValue([]);
  vi.mocked(listMessages).mockResolvedValue({ rows: [row()], total: 1 });
});

/** The hrefs of the links in the page whose words are `words`. */
async function linksTo(query: string, words: string): Promise<string[]> {
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(InboxPage, {
    request: new Request(new URL(`${LIST}${query}`, APP_ORIGIN)),
    params: {},
    locals,
    partial: false,
  });
  expect(response.status).toBe(200);
  const body = await response.text();
  const hrefs: string[] = [];
  for (const match of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const text = (match[2] ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const href = /href="([^"]*)"/.exec(match[1] ?? '')?.[1];
    if (text === words && href !== undefined) hrefs.push(href.replace(/&amp;/g, '&'));
  }
  return hrefs;
}

describe('the inbox toolbar and the link to every message', () => {
  const all = t('inbox.filter.clear');

  test('is offered while a filter is on, and leads to the list without it', async () => {
    for (const query of ['?status=new', '?kind=location', '?assignee=me', '?spam=yes']) {
      expect(await linksTo(query, all), query).toEqual([LIST]);
    }
  });

  test('is offered on an empty page beyond the last, with no filter on', async () => {
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 1 });
    expect(await linksTo('?page=3', all)).toEqual([LIST]);
  });

  test('is not offered by an unfiltered list, a page beyond the first that holds messages, or an inbox with nothing yet', async () => {
    expect(await linksTo('', all)).toEqual([]);
    expect(await linksTo('?page=2', all), 'a second page with rows').toEqual([]);
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 0 });
    expect(await linksTo('', all), 'an inbox with nothing yet').toEqual([]);
  });
});
