// My trip as it is drawn (src/pages/trip; docs/slices/P1-22.md, 3.12 and 4): where /trip leads, the page of a season for
// somebody who goes, who waits and whose season is over, and the same 404 for a season that is not theirs and for none.
// The pages are drawn with the container API; the reads are stand-ins (test/portal-frame.integration.test.ts holds
// them to the database). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import { applicantRequest } from '../src/applicant.ts';
import { loadPastSeasons } from '../src/components/thanks/load.ts';
import {
  loadTripParts,
  loadTripSeasons,
  type TripParts,
  type TripSeason,
} from '../src/components/trip-steps/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import More from '../src/pages/more.astro';
import SeasonPage from '../src/pages/trip/[season].astro';
import Trip from '../src/pages/trip/index.astro';
import type { AppSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn() };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTripSeasons: vi.fn(), loadTripParts: vi.fn() };
});
vi.mock('../src/components/thanks/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadPastSeasons: vi.fn() };
});
const found = PERSONAS.find((each) => each.name === 'missionary of season A');
const MISSIONARY = found === undefined ? undefined : actorOf(found);
vi.mock('../src/portal/actor.ts', () => ({ portalActor: () => Promise.resolve(MISSIONARY) }));
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    portalPerson: () =>
      Promise.resolve({
        name: { given: 'Iris', family: 'Example' },
        roles: MISSIONARY,
        team: true,
        leads: [],
      }),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const t = translator('en');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const SEASON: TripSeason = {
  id: '5ca1e000-0000-4000-8000-00000000000a',
  slug: 'example-summer',
  name: { en: 'Example Summer' },
  state: 'preparing',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  application: { next: 'accepted', sentOn: '2026-11-05' },
  today: '2026-12-24',
  daysLeft: 220,
  team: { id: 'team-a', name: 'Example Village', place: 'Example Village', leads: false },
};
const PAST: TripSeason = {
  ...SEASON,
  id: '5ca1e000-0000-4000-8000-00000000000b',
  slug: 'example-past',
  name: { en: 'Example Past' },
  state: 'archived',
  daysLeft: null,
  application: null,
  team: null,
};

const PARTS: TripParts = {
  trip: {
    season: SEASON.id,
    travel: null,
    open: true,
    contribution: { expected: null, state: 'pending', note: null },
  } as unknown as TripParts['trip'],
  rules: undefined,
  checklist: { id: SEASON.id, items: 6, ticked: 2 } as unknown as TripParts['checklist'],
  surveys: [],
  events: [],
  writes: true,
};

async function open(
  page: AstroComponentFactory,
  path: string,
  season?: string,
): Promise<{ status: number; html: string; to: string | undefined }> {
  const locals: App.Locals = {
    settings: { webOrigin: 'https://example.org', organisation: 'Example Mission' } as AppSettings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: 'person-example', actor: undefined, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN)),
    params: season === undefined ? {} : { season },
    locals,
    partial: false,
  });
  return { status: answer.status, html: await answer.text(), to: locals.seeOther };
}

const seasonPage = (slug: string) => open(SeasonPage, `/trip/${slug}?lang=en`, slug);
/** The buttons that ask for something: the page's main action. */
const mainsOf = (html: string) => html.match(/rw-btn--primary/g) ?? [];

beforeEach(() => {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale: 'en',
    t,
  });
  vi.mocked(loadTripSeasons).mockResolvedValue([SEASON, PAST]);
  vi.mocked(loadTripParts).mockResolvedValue(PARTS);
  vi.mocked(loadPastSeasons).mockResolvedValue({
    seasons: [
      {
        id: PAST.id,
        name: PAST.name,
        thanks: { title: { en: 'Thank you all' }, body: { en: 'Two weeks and many songs.' } },
      },
    ],
  } as unknown as Awaited<ReturnType<typeof loadPastSeasons>>);
});

describe('/trip', () => {
  test('leads on to the season the person goes to, in the language of the address', async () => {
    expect((await open(Trip, '/trip?lang=ro')).to).toBe('/trip/example-summer?lang=ro');
  });

  test('without a season it says so, with the way to the seasons and to the pages of today', async () => {
    vi.mocked(loadTripSeasons).mockResolvedValue([]);
    const page = await open(Trip, '/trip');
    expect([page.status, page.to]).toEqual([200, undefined]);
    expect(page.html).toContain(t('applicationPage.own.empty'));
    expect(page.html).toContain('href="/calendar"');
  });

  test('a reading that failed is a 500 and names no season', async () => {
    vi.mocked(loadTripSeasons).mockRejectedValue(new Error('example'));
    const page = await open(Trip, '/trip');
    expect([page.status, page.to]).toEqual([500, undefined]);
    expect(page.html).toContain(t('error.server.text'));
  });
});

describe('/trip/[season]', () => {
  test('somebody who goes reads their steps, with the first thing missing as the one main action', async () => {
    const { status, html } = await seasonPage(SEASON.slug);
    expect(status).toBe(200);
    expect(html).toContain('Example Summer');
    expect(mainsOf(html)).toHaveLength(1);
    expect(html).toContain(t('portal.trip.addTravel'));
    expect(html).toContain('220 days left');
    expect(html).toContain('/portal/team?lang=en#team-team-a');
    // Every page of today that belongs to a season has its way from here.
    for (const path of ['/calendar', '/travel', '/checklists', '/surveys']) {
      expect(html).toContain(`href="${path}?lang=en"`);
    }
    expect(html).toMatch(/href="\/applications\?list=all&(?:amp;|#38;)?lang=en"/);
    expect(html).toContain(`href="/trip/${PAST.slug}?lang=en"`);
    // The seasons take a second line, or the one chosen would be out of sight in a row that scrolls sideways.
    expect(html).toContain('class="mp-chips"');
    expect(html).not.toContain('mp-chips--link');
  });

  test('somebody who waits reads where their application stands, and is asked for nothing', async () => {
    vi.mocked(loadTripSeasons).mockResolvedValue([
      { ...SEASON, team: null, application: { next: 'review', sentOn: '2026-11-14' } },
    ]);
    const { html } = await seasonPage(SEASON.slug);
    expect(html).toContain(t('portal.trip.read'));
    expect(html).toContain('14 November');
    expect(mainsOf(html)).toHaveLength(0);
    expect(html).not.toContain(t('portal.trip.ready'));
  });

  test('a season that is over begins with its thank-you', async () => {
    const { html } = await seasonPage(PAST.slug);
    expect(html.indexOf('Thank you all')).toBeGreaterThan(0);
    expect(html.indexOf('Thank you all')).toBeLessThan(html.indexOf(t('portal.trip.mission')));
    expect(html).not.toContain('days left');
    // The control: the season to come has none.
    expect((await seasonPage(SEASON.slug)).html).not.toContain('Thank you all');
  });

  test('a season that is not theirs, or none, is a 404 in the same words', async () => {
    const theirs = await seasonPage('another-season');
    const none = await seasonPage('no-such-season');
    expect([theirs.status, none.status]).toEqual([404, 404]);
    const wordsOf = (html: string) =>
      (/<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '').replaceAll(
        /another-season|no-such-season/g,
        '',
      );
    expect(wordsOf(theirs.html)).toBe(wordsOf(none.html));
    expect(theirs.html).toContain(t('portal.trip.missing'));
    expect(loadTripParts).not.toHaveBeenCalled();
  });
});

test('/more leads to the start of the app (P1-23, 2)', async () => {
  expect((await open(More, '/more?lang=ro')).to).toBe('/?lang=ro');
});
