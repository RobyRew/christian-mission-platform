// My trip as it is drawn (src/pages/trip; docs/slices/P1-22.md, 3.12 and 4; docs/slices/P1-23.md, sections 4 and 7):
// where /trip leads, the one page of a season for somebody who goes, who waits and whose season is over, the same 404 for
// a season that is not theirs and for none, and whose calendar stands on a page of its own.
// The pages are drawn with the container API; the reads are stand-ins (test/portal-frame.integration.test.ts holds
// them to the database). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { OwnView } from '@platform/apply/application';
import type { OwnTrip } from '@platform/apply/trip/travel';
import { translator } from '@platform/i18n';
import type { OwnChecklist } from '@platform/season/checklists/own';
import type { Card } from '@platform/season/checklists/rules';
import type { OwnEvent } from '@platform/season/events/portal';
import type { OwnTeam } from '@platform/season/teams/portal';

import { applicantRequest } from '../src/applicant.ts';
import type { RulesPage } from '../src/components/checklists/load.ts';
import { loadOwnStatus, type OwnStatus } from '../src/components/application/load.ts';
import { loadCalendarPage } from '../src/components/events/load.ts';
import { ownDoor } from '../src/components/reveal/own-doors.ts';
import {
  loadTripParts,
  loadTripSeasons,
  type TripParts,
  type TripSeason,
} from '../src/components/trip-steps/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import Calendar from '../src/pages/calendar/index.astro';
import More from '../src/pages/more.astro';
import SeasonPage from '../src/pages/trip/[season].astro';
import Trip from '../src/pages/trip/index.astro';
import type { AppSettings } from '../src/settings.ts';

import { aContext, anOwn, anOwnPage, aPool, aSeason } from './support/own-status.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn() };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTripSeasons: vi.fn(), loadTripParts: vi.fn() };
});
vi.mock('../src/components/application/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnStatus: vi.fn() };
});
vi.mock('../src/components/events/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadCalendarPage: vi.fn() };
});
vi.mock('../src/components/reveal/own-doors.ts', () => ({ ownDoor: vi.fn() }));
vi.mock('../src/panel/season.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, ownFrame: () => Promise.resolve(undefined) };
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
  timeZone: 'Europe/Chisinau',
  state: 'preparation',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  travelDueOn: '2027-07-01',
  contributionDueOn: '2027-07-15',
  acceptedOn: '2026-11-21',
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
  trainingDay: '2026-07-10',
  startsOn: '2026-08-02',
  endsOn: '2026-08-13',
  evaluationDay: '2026-08-28',
  daysLeft: null,
  application: null,
  team: null,
};

const TRIP: OwnTrip = {
  application: 'application-a',
  season: SEASON.id,
  seasonSlug: SEASON.slug,
  seasonName: SEASON.name,
  state: 'preparation',
  startsOn: SEASON.startsOn,
  endsOn: SEASON.endsOn,
  open: true,
  travel: null,
  contribution: {
    expected: { amountMinor: 15_000, currency: 'EUR' },
    state: 'pending',
    note: null,
  },
};
const TRAVEL: NonNullable<OwnTrip['travel']> = {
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
};
const item = (key: string, text: string) => ({ key, text, lang: undefined });
const card = (id: string, tone: Card['tone'], title: string, items: Card['items']): Card => ({
  id,
  tone,
  title,
  titleLang: undefined,
  items,
});
const BAG = card('card-bag', 'bring', 'In your bag', [
  item('iexamplebr1', 'A water bottle'),
  item('iexamplebr2', 'A hat'),
]);
const ALWAYS = card('card-always', 'do', 'We always', [item('iexamplebr3', 'Stay in pairs')]);
const RULES: RulesPage = {
  own: {
    rules: { id: 'revision-c', number: 3, publishedAt: new Date('2027-05-20'), blocks: [] },
    acknowledgedAt: null,
    earlierAt: null,
  },
  parts: [
    { type: 'card', card: ALWAYS },
    { type: 'card', card: BAG },
  ],
  values: undefined,
};
const READ: RulesPage = {
  ...RULES,
  // Half past one in the night of the second of June where the organisation is.
  own: { ...RULES.own, acknowledgedAt: new Date('2027-06-01T22:30:00Z') },
};
const EVENT = {
  id: '5ca1e000-0000-4000-8000-0000000000e1',
  season: SEASON.id,
  kind: 'meeting',
  visibility: 'season',
  title: { en: 'Example Evening' },
  description: { en: 'We sing together.' },
  place: 'Example Hall',
  startsAt: new Date('2027-06-20T15:00:00Z'),
  endsAt: new Date('2027-06-20T16:00:00Z'),
  allDay: false,
  timeZone: 'Europe/Chisinau',
  cancelled: false,
  seasonName: SEASON.name,
  regionName: null,
} as unknown as OwnEvent;
const mate = (more: Partial<OwnTeam['roster'][number]>): OwnTeam['roster'][number] =>
  ({
    person: 'person-a',
    givenName: 'Pavel',
    familyName: 'Corn',
    function: 'member',
    phone: null,
    email: null,
    own: false,
    ...more,
  }) as OwnTeam['roster'][number];
const TEAM = {
  team: 'team-a',
  season: { id: SEASON.id, slug: SEASON.slug, name: SEASON.name, state: 'preparation' },
  name: 'Example Village',
  location: { name: 'Example Village', place: null },
  albumUrl: null,
  function: 'member',
  roster: [
    mate({ function: 'leader', phone: '+40700000001', email: 'pavel@example.org' }),
    mate({
      givenName: 'Ada',
      familyName: 'Reed',
      function: 'assistant_leader',
      email: 'ada@example.org',
    }),
    mate({ givenName: 'Tom', familyName: 'Field', phone: '+40700000002' }),
  ],
} as unknown as OwnTeam;

const PARTS: TripParts = {
  trip: TRIP,
  fetcher: undefined,
  list: {
    season: { id: SEASON.id, slug: SEASON.slug, name: SEASON.name, state: 'preparation' },
    own: RULES.own,
    cards: [BAG],
    ticked: ['iexamplebr1'],
  } as unknown as OwnChecklist,
  rules: RULES,
  surveys: [],
  events: [EVENT],
  team: undefined,
  after: undefined,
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

const seasonPage = (slug: string, query = '') =>
  open(SeasonPage, `/trip/${slug}?lang=en${query}`, slug);
/** The buttons that ask for something: the page's main action. */
const mainsOf = (html: string) => html.match(/rw-btn--primary/g) ?? [];
/** The part of the page with the id `id`, from its start to the start of the next part. */
function partOf(html: string, id: string): string {
  const from = html.search(new RegExp(`<section class="ts-part" id="${id}"`));
  if (from < 0) return '';
  const next = html.indexOf('<section class="ts-part"', from + 1);
  return html.slice(from, next < 0 ? undefined : next);
}
/** The parts of the page in the order they are drawn. */
const partsOf = (html: string) =>
  [...html.matchAll(/<section class="ts-part" id="([a-z]+)"/g)].map((found) => found[1]);

/** An application of the season, as its own page would be handed it. */
function applied(status: OwnView['status'], more: Partial<TripSeason> = {}): void {
  const season = aSeason({ slug: SEASON.slug, name: { en: 'Example Summer' } });
  vi.mocked(loadOwnStatus).mockResolvedValue({
    context: aContext({ season, pool: aPool(season, undefined) }),
    page: anOwnPage(anOwn({ status })),
    account: { state: 'none' },
  } as unknown as OwnStatus);
  vi.mocked(loadTripSeasons).mockResolvedValue([{ ...SEASON, ...more }]);
}
const given = (more: Partial<TripParts>) =>
  vi.mocked(loadTripParts).mockResolvedValue({ ...PARTS, ...more });

beforeEach(() => {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale: 'en',
    t,
  });
  vi.mocked(loadTripSeasons).mockReset();
  vi.mocked(loadTripSeasons).mockResolvedValue([SEASON, PAST]);
  vi.mocked(loadTripParts).mockReset();
  vi.mocked(loadTripParts).mockResolvedValue(PARTS);
  vi.mocked(loadOwnStatus).mockReset();
  vi.mocked(loadOwnStatus).mockResolvedValue(undefined);
  vi.mocked(ownDoor).mockReset();
  vi.mocked(ownDoor).mockResolvedValue(undefined);
});

describe('/trip', () => {
  test('leads on to the season the person goes to, in the language of the address', async () => {
    expect((await open(Trip, '/trip?lang=ro')).to).toBe('/trip/example-summer?lang=ro');
  });

  test('without a season it says so, with the way to the seasons', async () => {
    vi.mocked(loadTripSeasons).mockResolvedValue([]);
    const page = await open(Trip, '/trip');
    expect([page.status, page.to]).toEqual([200, undefined]);
    expect(page.html).toContain(t('applicationPage.own.empty'));
    expect(page.html).toContain('href="/apply"');
  });

  test('a reading that failed is a 500 and names no season', async () => {
    vi.mocked(loadTripSeasons).mockRejectedValue(new Error('example'));
    const page = await open(Trip, '/trip');
    expect([page.status, page.to]).toEqual([500, undefined]);
    expect(page.html).toContain(t('error.server.text'));
  });
});

describe('/trip/[season], for somebody who goes', () => {
  test('is one page in the order they need it, with the first thing missing as its one button', async () => {
    applied('accepted');
    const { status, html } = await seasonPage(SEASON.slug);
    expect(status).toBe(200);
    expect(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1]).toContain(t('portal.place.trip'));
    expect(html).toContain('Example Summer, 2');
    expect(partsOf(html)).toEqual(['dates', 'bring', 'rules', 'application']);
    expect(mainsOf(html)).toHaveLength(1);
    expect(html).toContain(t('portal.trip.addTravel'));
    expect(html).toContain('220 days left');
    expect(html).toContain('21 November');
    // What it leads to is on the page, not on pages beside it.
    for (const path of ['/calendar', '/travel', '/checklists', '/portal/tasks']) {
      expect(html, path).not.toContain(`href="${path}?lang=en"`);
    }
  });

  test('of several things to give, the first alone is a button, and the others are rows that lead on', async () => {
    given({
      surveys: [
        {
          survey: { id: 'survey-a', title: { en: 'Example Survey' }, closesOn: '2027-07-05' },
          open: true,
          state: 'none',
        },
      ] as unknown as TripParts['surveys'],
    });
    const { html } = await seasonPage(SEASON.slug);
    expect(mainsOf(html)).toHaveLength(1);
    expect(html).toContain(t('portal.trip.addTravel'));
    expect(html).toContain('Example Survey');
    expect(html).toContain('href="/surveys/survey-a?lang=en"');
  });

  test('each day the season promises is said once', async () => {
    const { html } = await seasonPage(SEASON.slug);
    expect(html.match(/By 1 July/g)).toHaveLength(1);
    expect(html.match(/by 15 July/g)).toHaveLength(1);
    expect(html.match(/150 EUR/g)).toHaveLength(1);
  });

  test('what was given has a part of its own, after the dates, and is missing no more', async () => {
    given({
      trip: { ...TRIP, travel: TRAVEL, contribution: { ...TRIP.contribution, state: 'paid' } },
      rules: READ,
    });
    const { html } = await seasonPage(SEASON.slug);
    expect(partsOf(html)).toEqual(['dates', 'travel', 'contribution', 'bring', 'rules']);
    expect(mainsOf(html)).toHaveLength(0);
    expect(partOf(html, 'travel')).toContain('You arrive on Friday 30 July, 16:40');
    expect(partOf(html, 'travel')).toContain('Example Airport, Plane, EX 210, Pickup needed');
    expect(partOf(html, 'travel')).toContain('href="/travel/example-summer?lang=en"');
    expect(partOf(html, 'contribution')).toContain(t('portal.today.have.given'));
    expect(partOf(html, 'contribution')).not.toContain(t('trip.own.contributionHint'));
  });

  // docs/slices/P1-24.md, 2.3, rule 10: which of them it was opens with a press, and the row is the same for everybody.
  test('a contribution with nothing left to give is the same closed row, whatever became of it', async () => {
    const rowOf = async (contribution: OwnTrip['contribution']) => {
      given({ trip: { ...TRIP, travel: TRAVEL, contribution }, rules: READ });
      const part = partOf((await seasonPage(SEASON.slug)).html, 'contribution');
      const summary = /<details\b[^>]*>\s*<summary[^]*?<\/summary>/.exec(part)?.[0] ?? '';
      expect(summary).toContain(t('portal.today.have.given'));
      expect(summary).not.toMatch(/<details\b[^>]*\bopen\b/);
      return { summary, rest: part.replace(summary, '') };
    };
    const { expected } = TRIP.contribution;
    const note = { en: 'Invented words of the team' } as OwnTrip['contribution']['note'];
    const paid = await rowOf({ expected, state: 'paid', note: null });
    const scholarship = await rowOf({ expected, state: 'scholarship', note });
    const waived = await rowOf({ expected, state: 'waived', note: null });
    const voluntary = await rowOf({ expected: null, state: 'pending', note: null });
    expect(new Set([paid, scholarship, waived, voluntary].map((each) => each.summary)).size).toBe(
      1,
    );
    expect(paid.rest).toContain('150 EUR');
    expect(scholarship.rest).toContain(t('trip.state.scholarship'));
    expect(scholarship.rest).toContain('Invented words of the team');
    expect(voluntary.rest).toContain(t('trip.contribution.voluntary'));
  });

  test('travel no longer changes once the season does not take it', async () => {
    given({ trip: { ...TRIP, open: false, travel: TRAVEL } });
    const travel = partOf((await seasonPage(SEASON.slug)).html, 'travel');
    expect(travel).not.toContain('/travel/example-summer');
    expect(travel).toContain(t('trip.own.closedHint'));
  });

  test('whoever fetches them stands there by a name, or without one while the teams are a secret', async () => {
    const words = async (fetcher: string | null | undefined) => {
      given({ trip: { ...TRIP, travel: TRAVEL }, fetcher });
      return partOf((await seasonPage(SEASON.slug)).html, 'travel');
    };
    const named = await words('Pavel Corn');
    expect(named).toContain('Pavel Corn');
    expect(named).toContain(t('arrivals.yours'));
    // Who comes says how they are met: the words of the form beside a name would say it twice, or otherwise.
    expect(named).not.toContain('Pickup needed');
    const secret = await words(null);
    expect(secret).toContain(t('arrivals.yours.team'));
    expect(secret).toContain(t('arrivals.yours.later'));
    const nobody = await words(undefined);
    expect(nobody).toContain('Pickup needed');
    expect(nobody).not.toContain(t('arrivals.yours'));
  });

  test('the rules: open with one confirmation while they are to be read, of the revision drawn', async () => {
    const rules = partOf((await seasonPage(SEASON.slug)).html, 'rules');
    expect(rules).toMatch(/<details[^>]* open/);
    expect(rules).toContain('Stay in pairs');
    expect(rules).toContain('name="revision" value="revision-c"');
    expect(rules).toMatch(
      /action="\/checklists\/rules\?season=example-summer&(?:amp;|#38;)?lang=en"/,
    );
    // What is ticked in its own part is not said again among the rules.
    expect(rules).not.toContain('A water bottle');
  });

  test('the rules, once read: closed, with the version and the day, and nothing to confirm', async () => {
    given({ rules: READ });
    const { html } = await seasonPage(SEASON.slug);
    const rules = partOf(html, 'rules');
    expect(rules).not.toMatch(/<details[^>]* open/);
    expect(rules).toContain(t('portal.trip.rulesRead', { number: '3', date: '2 June' }));
    expect(rules).not.toContain('<form');
    expect(html).not.toContain(t('checklists.rules.done'));
    expect((await seasonPage(SEASON.slug, '&done=acknowledged')).html).toContain(
      t('checklists.rules.done'),
    );
  });

  test('the confirmation is the main button once nothing before it is missing', async () => {
    given({ trip: undefined });
    const { html } = await seasonPage(SEASON.slug);
    expect(mainsOf(html)).toHaveLength(1);
    expect(partOf(html, 'rules')).toContain('rw-btn--primary');
  });

  test('what to bring is ticked where it stands, and says how much is ready', async () => {
    const bring = partOf((await seasonPage(SEASON.slug)).html, 'bring');
    expect(bring).toContain('1 of 2 ready');
    expect(bring).toContain(`action="/checklists/${SEASON.id}?lang=en"`);
    expect(bring).toContain('id="item-iexamplebr1"');
    expect(bring).not.toContain(t('tasks.board.waits'));
  });

  test('a date opens in place at the fragment a notice names, with the one way into the calendar', async () => {
    const dates = partOf((await seasonPage(SEASON.slug)).html, 'dates');
    expect(dates).toContain(`id="event-${EVENT.id}"`);
    expect(dates).toContain('Example Evening');
    expect(dates).toContain('We sing together.');
    expect(dates.match(/href="\/calendar\/feed\?lang=en"/g)).toHaveLength(1);
  });

  test('of a programme with the hours of many days six dates are drawn, and the others open under "See all"', async () => {
    const programme = Array.from({ length: 40 }, (_, index) => ({
      ...EVENT,
      id: `hour-${String(index)}`,
      startsAt: new Date(Date.UTC(2027, 7, 2 + Math.floor(index / 4), 6 + (index % 4))),
      endsAt: new Date(Date.UTC(2027, 7, 2 + Math.floor(index / 4), 7 + (index % 4))),
    }));
    given({ events: [EVENT, ...programme] });
    const dates = partOf((await seasonPage(SEASON.slug)).html, 'dates');
    const [drawn = '', later = ''] = dates.split('<details class="ts-later"');
    expect(drawn.match(/id="event-/g)).toHaveLength(6);
    expect(later.match(/id="event-/g)).toHaveLength(35);
    expect(later).toContain(t('portal.waiting.seeAll', { count: '41' }));
    // One more than six is no reason to fold: "See all" would take its place.
    given({ events: [EVENT, ...programme.slice(0, 6)] });
    expect((await seasonPage(SEASON.slug)).html).not.toContain('ts-later');
  });

  test('a date that was cancelled stands at its day among the others', async () => {
    const at = (id: string, day: string, cancelled = false) => ({
      ...EVENT,
      id,
      cancelled,
      startsAt: new Date(`${day}T15:00:00Z`),
      endsAt: new Date(`${day}T16:00:00Z`),
    });
    given({ events: [at('a', '2027-07-10'), at('b', '2027-07-18', true), at('c', '2027-08-02')] });
    const dates = partOf((await seasonPage(SEASON.slug)).html, 'dates');
    expect([...dates.matchAll(/id="event-([a-z])"/g)].map((found) => found[1])).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  test('the team is under the mission once it is open, and its door while it is not', async () => {
    const open = await seasonPage(SEASON.slug);
    expect(open.html).toMatch(/href="\/portal\/team\?season=example-summer&(?:amp;|#38;)?lang=en"/);
    expect(open.html).toContain('Example Village');
    vi.mocked(loadTripSeasons).mockResolvedValue([{ ...SEASON, team: null }]);
    vi.mocked(ownDoor).mockResolvedValue({
      id: SEASON.id,
      slug: SEASON.slug,
      timeZone: SEASON.timeZone,
      state: 'closed',
      opensAt: null,
      now: new Date(),
    } as unknown as Awaited<ReturnType<typeof ownDoor>>);
    const closed = await seasonPage(SEASON.slug);
    expect(closed.html).toContain(t('reveal.secret'));
    expect(closed.html).not.toContain('Example Village');
  });

  test('the contacts are who leads the team and who assists, each by the ways there are', async () => {
    expect(partsOf((await seasonPage(SEASON.slug)).html)).not.toContain('contacts');
    given({ team: TEAM });
    const contacts = partOf((await seasonPage(SEASON.slug)).html, 'contacts');
    expect(contacts).toContain('href="tel:+40700000001"');
    expect(contacts).toContain('href="mailto:ada@example.org"');
    expect(contacts).toContain('Ada Reed');
    expect(contacts).not.toContain('Tom Field');
    expect(contacts).not.toContain('+40700000002');
  });

  test('the seasons of theirs are chips by their year, the one drawn among them', async () => {
    const { html } = await seasonPage(SEASON.slug);
    expect(html).toContain(`href="/trip/${PAST.slug}?lang=en"`);
    const chips = /<[a-z]+ class="[^"]*ts-chips[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    expect(chips.replace(/<[^>]+>/g, ' ')).toMatch(/2027[\s\S]*2026/);
    // The seasons take a second line, or the one chosen would be out of sight in a row that scrolls sideways.
    expect(html).not.toContain('mp-chips--link');
  });

  test('a part that could not be read is left out, and the rest stands', async () => {
    given({ trip: undefined, list: undefined, rules: undefined });
    const { status, html } = await seasonPage(SEASON.slug);
    expect(status).toBe(200);
    expect(partsOf(html)).toEqual(['dates']);
  });
});

describe('/trip/[season], for anybody else', () => {
  test('somebody who waits reads their application, and is asked for nothing of the trip', async () => {
    applied('in_review', { team: null, application: { next: 'sent', sentOn: '2026-11-14' } });
    const { html } = await seasonPage(SEASON.slug);
    expect(html).toContain(t('applicationPage.sent.title'));
    expect(partsOf(html)).toEqual([]);
    expect(html).not.toContain(t('portal.trip.ready'));
    expect(loadTripParts).not.toHaveBeenCalled();
  });

  test('the years of somebody who came before stand under the title, above the application', async () => {
    applied('in_review');
    const waits = { ...SEASON, team: null, application: { next: 'sent', sentOn: '2026-11-14' } };
    vi.mocked(loadTripSeasons).mockResolvedValue([waits as TripSeason, PAST]);
    const { html } = await seasonPage(SEASON.slug);
    expect(html).toContain('ts-chips');
    expect(html.indexOf('ts-chips')).toBeLessThan(html.indexOf('own-sheet'));
  });

  test('a season that is over begins with their words and its thank-you, and asks for nothing more', async () => {
    given({
      team: { ...TEAM, albumUrl: 'https://photos.example.org/a' },
      after: {
        thanks: { title: { en: 'Thank you all' }, body: { en: 'Two weeks and many songs.' } },
        voice: undefined,
      },
      rules: READ,
      trip: undefined,
      events: [],
    });
    const { html } = await seasonPage(PAST.slug);
    expect(html.indexOf('Thank you all')).toBeGreaterThan(0);
    expect(html.indexOf('Thank you all')).toBeLessThan(html.indexOf(t('portal.trip.mission')));
    expect(html).not.toContain('days left');
    expect(partsOf(html)).toEqual(['open', 'bring', 'rules']);
    expect(partOf(html, 'open')).toContain('href="https://photos.example.org/a"');
    // The control: the season to come has none of it.
    expect((await seasonPage(SEASON.slug)).html).not.toContain('https://photos.example.org/a');
  });

  test('a season that is over still has the dates ahead, where the notice of an event leads', async () => {
    vi.mocked(loadTripSeasons).mockResolvedValue([{ ...SEASON, state: 'thanks' }, PAST]);
    given({ rules: READ });
    const { html } = await seasonPage(SEASON.slug);
    expect(partOf(html, 'dates')).toContain('Example Evening');
    expect(partOf(html, 'dates')).toContain(`id="event-${EVENT.id}"`);
    expect(partOf(html, 'dates')).toContain('href="/calendar/feed?lang=en"');
    // The control: with none ahead there is no part of them.
    given({ rules: READ, events: [] });
    expect(partsOf((await seasonPage(SEASON.slug)).html)).not.toContain('dates');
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

  test('a reading that failed is a 500 and names no season', async () => {
    vi.mocked(loadTripSeasons).mockRejectedValue(new Error('example'));
    const page = await seasonPage(SEASON.slug);
    expect(page.status).toBe(500);
    expect(page.html).not.toContain('Example Summer');
  });
});

describe('/calendar', () => {
  beforeEach(() => {
    vi.mocked(loadCalendarPage).mockReset();
    vi.mocked(loadCalendarPage).mockResolvedValue([EVENT]);
  });

  test('leads whoever goes to My trip, a season that says thank you included', async () => {
    expect((await open(Calendar, '/calendar?lang=ro')).to).toBe('/trip/example-summer?lang=ro');
    vi.mocked(loadTripSeasons).mockResolvedValue([{ ...SEASON, state: 'thanks' }]);
    expect((await open(Calendar, '/calendar')).to).toBe('/trip/example-summer');
    expect(loadCalendarPage).not.toHaveBeenCalled();
  });

  test('is a page of its own for whoever waits, and for whoever went and goes with none now', async () => {
    const waits = { ...SEASON, team: null, application: { next: 'sent', sentOn: '2026-11-14' } };
    for (const seasons of [[], [PAST], [waits as TripSeason, PAST]]) {
      vi.mocked(loadTripSeasons).mockResolvedValue(seasons);
      const page = await open(Calendar, '/calendar?lang=en');
      expect([page.status, page.to]).toEqual([200, undefined]);
      expect(page.html).toContain('Example Evening');
      // The place a notice of the event names (src/components/notifications/load.ts).
      expect(page.html).toContain(`id="event-${EVENT.id}"`);
    }
  });
});

test('/more leads to the start of the app (P1-23, 2)', async () => {
  expect((await open(More, '/more?lang=ro')).to).toBe('/?lang=ro');
});
