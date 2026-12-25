// One address for a person's checklists (docs/slices/P2-06.md): /checklists. The address of one season drew the same
// list under another title, and the way back of the one led to the other. Opened by a person it leads to
// /checklists; the list is drawn there for a refused post and for the copy a device keeps
// (docs/slices/P3-06.md), which the service worker stores only when it is answered 200. The page is drawn with the
// container API; what it reads and writes are stand-ins. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { ChecklistError } from '@platform/season/checklists/errors';
import type { OwnChecklist } from '@platform/season/checklists/own';

import { tick } from '../src/components/checklists/actions.ts';
import { loadSeasonChecklist } from '../src/components/checklists/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import SeasonPage from '../src/pages/checklists/[season].astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/checklists/actions.ts', () => ({ tick: vi.fn() }));
vi.mock('../src/components/checklists/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadSeasonChecklist: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const ITEM = 'iexamplebr1';
const t = translator('en');

const settings = loadSettings({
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
});

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ACTOR = persona('missionary of season A');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const PAGE: OwnChecklist = {
  season: { id: SEASON, name: { en: 'Example Season' }, state: 'in_mission' },
  own: { rules: null, acknowledgedAt: null, earlierAt: null },
  cards: [
    {
      id: 'bexample002-1',
      tone: 'bring',
      title: 'Pack',
      titleLang: undefined,
      items: [{ key: ITEM, text: 'A water bottle', lang: undefined }],
    },
  ],
  ticked: [],
} as unknown as OwnChecklist;

async function open(
  address: string,
  init: RequestInit = {},
): Promise<{ status: number; html: string; seeOther: string | undefined }> {
  const locals: App.Locals = {
    settings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: ACTOR.person, actor: ACTOR, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(SeasonPage, {
    request: new Request(new URL(address, APP_ORIGIN), init),
    params: { season: SEASON },
    locals,
    partial: false,
  });
  return { status: response.status, html: await response.text(), seeOther: locals.seeOther };
}

const ADDRESS = `/checklists/${SEASON}`;

function post(body: Record<string, string>, address = `${ADDRESS}?lang=en`) {
  const text = new URLSearchParams(body).toString();
  return open(address, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(text.length),
      'sec-fetch-mode': 'navigate',
    },
    body: text,
  });
}

beforeEach(() => {
  vi.mocked(tick).mockReset();
  vi.mocked(loadSeasonChecklist).mockReset();
  vi.mocked(loadSeasonChecklist).mockResolvedValue(PAGE);
});

describe('/checklists/[season]', () => {
  test('opened by a person, leads to the one page of the lists with the season chosen', async () => {
    const opened = await open(`${ADDRESS}?lang=ro`, { headers: { 'sec-fetch-mode': 'navigate' } });
    expect(opened.seeOther).toBe(`/checklists?season=${SEASON}&lang=ro`);
    expect(loadSeasonChecklist).not.toHaveBeenCalled();
  });

  test('read by the service worker, is the list itself, under the title of that page', async () => {
    const kept = await open(`${ADDRESS}?lang=en`, { headers: { 'sec-fetch-mode': 'cors' } });
    expect(kept.seeOther).toBeUndefined();
    expect(kept.status).toBe(200);
    expect(kept.html).toContain('A water bottle');
    expect(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(kept.html)?.[1]?.trim()).toContain(
      t('checklists.title'),
    );
    // Its way back is the start of the app, and not a page of the same list.
    expect(/<a[^>]*class="[^"]*pn-back[^"]*"[^>]*>/.exec(kept.html)?.[0]).toContain(
      'href="/?lang=en"',
    );
  });

  test('a tick comes back to its item on that page, from whichever page it was sent', async () => {
    vi.mocked(tick).mockResolvedValue({ state: 'done', value: { item: ITEM, done: true } });
    const done = await post({ action: 'item', item: ITEM, done: '1' });
    expect(done.seeOther).toBe(`/checklists?season=${SEASON}&lang=en#item-${ITEM}`);
  });

  test('a refused tick is answered with its status and sentence, over the list', async () => {
    vi.mocked(tick).mockRejectedValue(new ChecklistError('not_on_list'));
    const refused = await post({ action: 'item', item: 'gone', done: '1' });
    expect(refused.seeOther).toBeUndefined();
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.html).toContain('role="alert"');
    expect(refused.html).toContain('A water bottle');
  });
});
