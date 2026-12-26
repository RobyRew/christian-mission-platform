// The address travel had before My trip was one page (src/pages/travel/index.astro; docs/slices/P1-23.md, section 4):
// whoever goes is led to the travel of the season they go to next, with the line of what was just done; whoever goes with
// none reads that there is nothing to prepare. What is said of the travel, and of who fetches them, is drawn in My trip
// and tested there (trip-page.render.test.ts). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { type Locale, translator } from '@platform/i18n';

import { applicantRequest } from '../src/applicant.ts';
import { loadTripSeasons, type TripSeason } from '../src/components/trip-steps/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import TravelPage from '../src/pages/travel/index.astro';
import type { AppSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn() };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTripSeasons: vi.fn() };
});
vi.mock('../src/portal/actor.ts', () => ({ portalActor: () => Promise.resolve(undefined) }));
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(undefined) };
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
const t = translator('en');

const season = (slug: string, startsOn: string, more: Partial<TripSeason> = {}): TripSeason => ({
  id: `id-${slug}`,
  slug,
  name: { en: slug },
  timeZone: 'Europe/Chisinau',
  state: 'preparation',
  trainingDay: null,
  startsOn,
  endsOn: startsOn,
  evaluationDay: null,
  travelDueOn: null,
  contributionDueOn: null,
  application: { next: 'accepted', sentOn: null },
  today: '2027-06-17',
  daysLeft: 46,
  team: null,
  ...more,
});

async function open(path: string, locale: Locale = 'en') {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale,
    t: translator(locale),
  });
  const locals = {
    settings: { webOrigin: 'https://example.org', organisation: 'Example Mission' } as AppSettings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: 'person-example', actor: undefined, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  } as App.Locals;
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(TravelPage, {
    request: new Request(new URL(path, 'https://app.example.org')),
    locals,
    partial: false,
  });
  return { status: response.status, html: await response.text(), to: locals.seeOther };
}

beforeEach(() => {
  vi.mocked(loadTripSeasons).mockReset();
});

describe('/travel', () => {
  test('leads to the travel of the season they go to next, in the language of the address', async () => {
    const later = season('winter-2027', '2027-12-27');
    vi.mocked(loadTripSeasons).mockResolvedValue([later, season('summer-2027', '2027-08-02')]);
    expect((await open('/travel?lang=ro')).to).toBe('/trip/summer-2027?lang=ro#travel');
    // The line that says what was done goes with it.
    expect((await open('/travel?done=travel.saved&lang=ro')).to).toBe(
      '/trip/summer-2027?done=travel.saved&lang=ro#travel',
    );
  });

  test('says that there is nothing to prepare to somebody who waits, with the way to what they wrote', async () => {
    const waits = season('summer-2027', '2027-08-02', {
      application: { next: 'sent', sentOn: null },
    });
    vi.mocked(loadTripSeasons).mockResolvedValue([waits]);
    const page = await open('/travel?lang=en');
    expect([page.status, page.to]).toEqual([200, undefined]);
    expect(page.html).toContain(t('trip.own.empty'));
    expect(page.html).toContain('href="/applications?list=all&amp;lang=en"');
  });

  test('a reading that failed is a 500 and leads nowhere', async () => {
    vi.mocked(loadTripSeasons).mockRejectedValue(new Error('example'));
    const page = await open('/travel');
    expect([page.status, page.to]).toEqual([500, undefined]);
    expect(page.html).toContain(t('error.server.text'));
  });
});
