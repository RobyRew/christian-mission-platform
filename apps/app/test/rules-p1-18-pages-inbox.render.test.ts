// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): whatever the inbox shows, one press leads back
// to every message. Its toolbar had a link for it while a filter was on; the chips of docs/slices/P1-23.md, section 10,
// begin with it, and an empty page beyond the last has the way to the first. The page is drawn with the container API and a stand-in of the list of messages; every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { countMessages, inboxPeople, type InboxRow, listMessages } from '@platform/contact/inbox';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import InboxPage from '../src/pages/messages/index.astro';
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
  return { ...actual, listMessages: vi.fn(), countMessages: vi.fn(), inboxPeople: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const LIST = '/messages';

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
    toAnswer: true,
    answeredBy: null,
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
  vi.mocked(countMessages).mockResolvedValue({ toAnswer: 1, mine: 0, lastReply: null });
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

describe('the way back to every message', () => {
  const all = t('inbox.chip.all');

  test('is the chip Everything, which leads to the list without what is chosen, whatever is', async () => {
    for (const query of ['', '?status=closed', '?assignee=me', '?spam=yes', '?spam=yes&page=2']) {
      expect(await linksTo(query, all), query).toEqual([LIST]);
    }
  });

  test('is on an empty page beyond the last the first page too, and is not offered by one that holds messages', async () => {
    const first = t('inbox.empty.first');
    expect(await linksTo('?page=2', first), 'a second page with rows').toEqual([]);
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 1 });
    expect(await linksTo('?page=3', first)).toEqual([LIST]);
    vi.mocked(listMessages).mockResolvedValue({ rows: [], total: 0 });
    expect(await linksTo('', first), 'an inbox with nothing yet').toEqual([]);
  });
});
