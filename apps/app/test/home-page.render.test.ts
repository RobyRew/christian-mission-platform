// What the home page of the portal says on the way to an acceptance (apps/app/src/pages/home.astro;
// docs/slices/P2-02.md, choice 11; docs/slices/P2-15.md): the rows of "Waiting for you" follow the person's own
// applications, which the page hands over with what waits. The page is drawn with the container API; the reads of the
// person, of the seasons and of what waits are stand-ins. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import { translator } from '@platform/i18n';

import { applicantRequest, asOwn } from '../src/applicant.ts';
import { type HomePage } from '../src/components/portal/load.ts';
import { loadWaiting, type Waiting } from '../src/components/portal/waiting.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import HomePageFile from '../src/pages/home.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn(), asOwn: vi.fn() };
});
vi.mock('../src/components/portal/waiting.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadWaiting: vi.fn() };
});
vi.mock('../src/portal/actor.ts', () => ({ portalActor: () => Promise.resolve(undefined) }));

const APP_ORIGIN = 'https://app.example.org';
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

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const SEASON: DashboardSeason = {
  application: 'application-a',
  season: 'season-a',
  seasonSlug: 'example-season',
  seasonName: { en: 'Example Season' },
  status: 'submitted',
  next: 'sent',
  inMission: false,
  daysLeft: 100,
  startsAt: '2027-08-02T06:00:00.000Z',
  timeZone: 'Europe/Bucharest',
  dates: [{ date: 'trainingDay', day: '2027-07-10' }],
  guardian: null,
};

/** What waits for everybody here: the rules not read, and a packing list of six things. */
const WAITING: Waiting = {
  roles: [],
  travel: [],
  rules: 'unread',
  checklists: [
    {
      id: 'season-a',
      slug: 'example-season',
      name: { en: 'Example Season' },
      state: 'preparation',
      startsOn: '2027-08-02',
      items: 6,
      ticked: 0,
    },
  ],
  events: [],
  surveys: [],
  tasks: [],
  moreTasks: false,
  tasksInAll: 0,
  money: [],
  refused: [],
};

/** Home as a person of an application at `season` opens it. */
async function open(season: DashboardSeason): Promise<{ status: number; html: string }> {
  const home: HomePage = {
    dashboard: { seasons: [season], earlier: 0, announcements: [] },
    past: [],
    actor: undefined,
    panel: false,
  };
  vi.mocked(asOwn).mockResolvedValue(home);
  const locals: App.Locals = {
    settings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: 'person-example', actor: undefined, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(HomePageFile, {
    request: new Request(new URL('/home?lang=en', APP_ORIGIN)),
    locals,
    partial: false,
  });
  return { status: response.status, html: await response.text() };
}

beforeEach(() => {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale: 'en',
    t,
  });
  vi.mocked(loadWaiting).mockResolvedValue(WAITING);
});

describe('the home page before and after the acceptance', () => {
  test('before it: where the application stands, the rules to read, and no packing list', async () => {
    const page = await open(SEASON);
    expect(page.status).toBe(200);
    expect(page.html).toContain(t('checklists.rules.open'));
    expect(page.html).not.toContain('/checklists?season=season-a');
    expect(page.html).toContain('Example Season');
    // The card comes after what waits.
    expect(page.html.indexOf('pe-season-link')).toBeGreaterThan(
      page.html.indexOf(t('checklists.rules.open')),
    );
  });

  test('from the acceptance on: the packing list, on its one page with its season chosen', async () => {
    const page = await open({ ...SEASON, status: 'accepted', next: 'accepted' });
    expect(page.html).toContain('/checklists?season=season-a');
    expect(page.html).toContain(t('checklists.rules.open'));
  });
});
