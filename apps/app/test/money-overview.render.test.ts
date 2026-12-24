// The money overview (docs/slices/P3-01.md) and who may set a budget: the budget's page is behind
// `budgets.set`, the overview behind `money.view`. A treasurer holds the second alone; the two figures of the
// budget linked them to a page that refuses them. What is read is given by the test; the page is drawn with
// the container API. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';

import type * as Load from '../src/components/finance/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import MoneyPage from '../src/pages/admin/money/index.astro';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const SEASON = {
  id: '5eed0002-0000-4000-8000-000000000001',
  slug: 'example-season',
  name: { en: 'Example Season' },
  state: 'registration_open' as const,
  featured: true,
};
const NOTHING = { advances: [], unconfirmed: 0, spending: [], flagged: 0 };

const read: Load.OverviewPage = {
  seasons: [SEASON],
  season: SEASON,
  teams: [],
  budget: {
    budget: {
      season: SEASON.id,
      currency: 'USD',
      totalMinor: 1_200_000,
      note: null,
      reason: null,
      setBy: '5eed0001-0000-4000-8000-000000000001',
      setAt: new Date('2027-01-10T10:00:00Z'),
      version: 1,
    },
    lines: [],
    allocations: [],
    allocatedMinor: 1_100_000,
    linedMinor: 0,
  },
  figures: { teams: [], pot: { team: null, allocationMinor: 100_000, ...NOTHING } },
};

vi.mock('../src/components/finance/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Load>()),
  loadOverviewPage: () => Promise.resolve(read),
}));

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
  handle: 'example_reader',
  verifiedEmail: undefined,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

/** The page's own part, without the frame, as `actor` gets it. */
async function drawnFor(actor: Actor): Promise<string> {
  const container = await AstroContainer.create();
  const body = await container.renderToString(MoneyPage, {
    request: new Request(new URL('/admin/money', APP_ORIGIN), {
      headers: { 'accept-language': 'en' },
    }),
    locals: {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: SESSION, person: actor.person, actor, decision: undefined },
      services: () => ({ pool: undefined }) as unknown as AppServices,
    },
  });
  return /<div class="pn-page">[\s\S]*<\/main>/.exec(body)?.[0] ?? '';
}

const budgetLinks = (markup: string): string[] =>
  [...markup.matchAll(/href="(\/admin\/money\/budget[^"]*)"/g)].map((found) => found[1] ?? '');

test('a treasurer reads what the budget is and gets no link to the page that sets it', async () => {
  const page = await drawnFor(persona('treasurer of season A'));
  expect(page).toContain('$12,000.00');
  expect(page).toContain('$11,000.00');
  expect(budgetLinks(page)).toEqual([]);
  // The links to what a treasurer may open stay.
  expect(page).toMatch(/href="\/admin\/money\/advances[^"]*"/);
});

test('whoever sets the budget reaches its page from both figures, for the season shown', async () => {
  const links = budgetLinks(await drawnFor(persona('director')));
  expect(links).toEqual([
    `/admin/money/budget?season=${SEASON.id}`,
    `/admin/money/budget?season=${SEASON.id}`,
  ]);
});
