// A person's own travel as it is drawn (src/pages/travel/index.astro): whoever fetches them stands under the way they
// come to the meeting point, by a name alone (docs/slices/P1-22.md, section 6, item 4), and nothing is said while
// nobody does. What the database gives them is tested in packages/db; here it is given. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { OwnTrip } from '@platform/apply/trip/travel';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';

import { applicantRequest } from '../src/applicant.ts';
import { loadTravelHome } from '../src/components/trip/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import TravelPage from '../src/pages/travel/index.astro';
import type { AppSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn() };
});
vi.mock('../src/components/trip/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTravelHome: vi.fn() };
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
        team: false,
        leads: [],
      }),
  };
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

const TRIP: OwnTrip = {
  application: '5ca1e000-0000-4000-8000-00000000000a',
  season: '5ca1e000-0000-4000-8000-00000000000b',
  seasonSlug: 'example-summer',
  seasonName: { en: 'Example Summer' },
  state: 'preparation',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  open: true,
  travel: {
    arrivalOn: '2027-07-30',
    arrivalTime: '16:40',
    arrivalPlace: 'Example Airport',
    departureOn: '2027-08-14',
    departureTime: null,
    departurePlace: null,
    transport: 'plane',
    meeting: 'pickup',
    details: 'EX 210',
    special: null,
    version: 1,
    updatedAt: new Date('2027-05-01T09:00:00Z'),
  },
  contribution: { state: 'pending', expected: null, note: null },
};

async function drawn(fetchers: ReadonlyMap<string, string | null>, locale: Locale = 'en') {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale,
    t: translator(locale),
  });
  vi.mocked(loadTravelHome).mockResolvedValue({ trips: [TRIP], fetchers, shirt: undefined });
  const container = await AstroContainer.create();
  return container.renderToString(TravelPage, {
    request: new Request('https://app.example.org/travel'),
    locals: {
      settings: {
        webOrigin: 'https://example.org',
        organisation: 'Example Mission',
      } as AppSettings,
      requestId: 'example-request-id',
      access: { session: SESSION, person: 'person-example', actor: undefined, decision: undefined },
      services: () => ({ pool: {} }) as unknown as AppServices,
    },
    partial: false,
  });
}

const travelOf = (html: string): string =>
  (
    /<ul class="pk-list" aria-labelledby="trip-example-summer-travel">[\s\S]*?<\/ul>/.exec(
      html,
    )?.[0] ?? ''
  )
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

beforeEach(() => {
  vi.mocked(loadTravelHome).mockReset();
});

describe('whoever fetches a person on their own page of travel', () => {
  test('stands under the way they come to the meeting point, by a name', async () => {
    const html = await drawn(new Map([[TRIP.application, 'Pavel Corn']]));
    expect(travelOf(html)).toContain('Pickup needed To the meeting point Pavel Corn Fetches you');
  });

  test('has no name while they are of a team and the teams are a secret', async () => {
    const html = await drawn(new Map([[TRIP.application, null]]));
    expect(travelOf(html)).toContain(
      'Somebody from the teams Fetches you. You will see who once the teams are open.',
    );
  });

  test('is not spoken of while nobody does, nor on the trip of another season', async () => {
    for (const fetchers of [new Map<string, string>(), new Map([['another', 'Pavel Corn']])]) {
      const text = travelOf(await drawn(fetchers));
      expect(text).toContain('Pickup needed');
      expect(text).not.toContain('Fetches you');
      expect(text).not.toContain('Pavel');
    }
  });
});
