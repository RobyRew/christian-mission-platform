// A person's own words of a season (docs/slices/P1-23.md, section 7, step B, parcel B7): the card that Today, My trip and
// the page of the words share, and the four addresses of before that lead on. The pages are drawn with the container
// API and stand-ins of their loaders. Every name, id and answer is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { LOCALES, type Locale, translator } from '@platform/i18n';
import type { PastSeasonPage } from '@platform/season/thanks/past';
import type { OwnPage } from '@platform/showcase/own';
import type { Testimonial } from '@platform/showcase/testimonials';

import { applicantRequest } from '../src/applicant.ts';
import { loadOwn, loadOwnSeasons, ownRequest } from '../src/components/showcase/load.ts';
import { loadPastSeason } from '../src/components/thanks/load.ts';
import { loadTripSeasons, type TripSeason } from '../src/components/trip-steps/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import PastSeasonAddress from '../src/pages/portal/seasons/[season].astro';
import PastSeasonsAddress from '../src/pages/portal/seasons/index.astro';
import WordsPage from '../src/pages/portal/testimonials/[season].astro';
import WordsAddress from '../src/pages/portal/testimonials/index.astro';
import SurveysAddress from '../src/pages/surveys/index.astro';
import { loadSettings } from '../src/settings.ts';

import {
  all,
  type Element,
  formsOf,
  named,
  parse,
  valueIn,
  wordsOf,
} from './support/apply-page.ts';

vi.mock('../src/components/showcase/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwn: vi.fn(), loadOwnSeasons: vi.fn(), ownRequest: vi.fn() };
});
vi.mock('../src/components/thanks/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadPastSeason: vi.fn() };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTripSeasons: vi.fn() };
});
vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const SETTINGS = loadSettings({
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
const SEASON = '5eed0309-0000-4000-8000-000000000001';
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_author',
  verifiedEmail: undefined,
};

function missionary(): Actor {
  const who = PERSONAS.find((each) => each.name === 'missionary of season A');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no missionary');
  return actor;
}
const actor = missionary();

function sent(status: Testimonial['status'], more: Partial<Testimonial> = {}): Testimonial {
  return {
    id: '5eed0309-0000-4000-8000-0000000000a1',
    fromAuthor: true,
    season: null,
    name: 'Ilinca',
    quote: { en: 'We painted a school.' },
    originalLocale: 'en',
    place: null,
    photo: null,
    status,
    consent: null,
    namesPlace: false,
    publishedAt: null,
    version: 4,
    createdAt: new Date('2027-08-20T10:00:00Z'),
    updatedAt: new Date('2027-08-20T10:00:00Z'),
    ...more,
  };
}

const pageOf = (testimonial: Testimonial | null): OwnPage => ({
  season: { id: SEASON, name: { en: 'Summer Example' }, state: 'thanks' },
  testimonial,
  guardianConsent: false,
});

/** The page as the middleware answers it: where it leads, else its status and what it draws. */
async function answer(
  component: Parameters<AstroContainer['renderToResponse']>[0],
  options: { locale?: Locale; address?: string; season?: string; body?: string } = {},
): Promise<{ leads: string | undefined; status: number; page: Element }> {
  const { locale = 'en', address = '/', season, body } = options;
  const request = {
    session: SESSION,
    person: actor.person,
    email: undefined,
    locale,
    t: translator(locale),
  };
  vi.mocked(ownRequest).mockResolvedValue({ ...request, actor });
  vi.mocked(applicantRequest).mockResolvedValue(request);
  const locals: App.Locals = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(component, {
    request: new Request(
      new URL(address, APP_ORIGIN),
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(Buffer.byteLength(body)),
            },
            body,
          },
    ),
    ...(season === undefined ? {} : { params: { season } }),
    locals,
    partial: false,
  });
  return {
    leads: locals.seeOther,
    status: response.status,
    page: parse(await response.text()),
  };
}

const words = (testimonial: Testimonial | null, locale: Locale = 'en') => {
  vi.mocked(loadOwn).mockResolvedValue(pageOf(testimonial));
  return answer(WordsPage, { locale, address: `/portal/testimonials/${SEASON}`, season: SEASON });
};
const card = (page: Element): Element => {
  const [found] = all(page, (each) => each.attributes.get('id') === 'voice');
  if (found === undefined) throw new Error('The page draws no card of words');
  return found;
};
const titles = (page: Element): string[] =>
  all(page, (each) => each.tag === 'h1').map((each) => wordsOf(each));
const controls = (page: Element, id: string): Element[] =>
  all(page, (each) => each.attributes.get('id') === id);

beforeEach(() => {
  for (const each of [loadOwn, loadOwnSeasons, loadPastSeason, loadTripSeasons]) {
    vi.mocked(each).mockReset();
  }
});

describe('the words a person writes of a season', () => {
  test('before any are sent: one field, the name they are shown under, and one button', async () => {
    const { page } = await words(null);
    expect(titles(page)).toEqual(['Write your words']);
    const forms = formsOf(card(page));
    expect(forms).toHaveLength(1);
    const [form] = forms;
    if (form === undefined) return;
    expect(named(form, 'action').map(({ value }) => value)).toEqual(['own.send']);
    expect(valueIn(form, 'expected')).toBe('');
    expect(form.element.attributes.get('action')).toContain(`/portal/testimonials/${SEASON}`);
  });

  test('the switch that agrees to the site is off at first, also over words that were agreed to before', async () => {
    const consent = {
      givenBy: 'self',
      means: 'online',
      recordedAt: new Date('2027-08-20T10:00:00Z'),
    } as unknown as Testimonial['consent'];
    for (const testimonial of [null, sent('pending', { consent })]) {
      const [control] = controls((await words(testimonial)).page, 'own-consent');
      expect(control?.attributes.has('checked')).toBe(false);
      expect(control?.attributes.has('required')).toBe(true);
    }
  });

  test('the switch says what it agrees to: the site, the name, the season and the place', async () => {
    for (const locale of LOCALES) {
      const { page } = await words(null, locale);
      const [control] = controls(page, 'own-consent');
      const named = control?.attributes.get('aria-labelledby') ?? '';
      expect(named, locale).toBe('own-site own-name');
      const [site] = controls(page, 'own-site');
      expect(site === undefined ? '' : wordsOf(site), locale).toBe(
        translator(locale)('after.site'),
      );
      const [what] = controls(page, control?.attributes.get('aria-describedby') ?? '');
      expect(what === undefined ? '' : wordsOf(what), locale).toBe(
        translator(locale)('after.siteWith'),
      );
    }
  });

  test('while they wait they stand there as written, and may be changed, given a picture or taken back', async () => {
    const { page } = await words(sent('pending'));
    expect(titles(page)).toEqual(['Your words']);
    expect(wordsOf(card(page))).toContain('We painted a school.');
    const actions = formsOf(card(page)).flatMap((form) =>
      named(form, 'action').map(({ value }) => value),
    );
    expect(actions).toEqual(['own.send', 'own.withdraw']);
    expect(controls(page, 'own-file')).toHaveLength(1);
    for (const form of formsOf(card(page))) expect(valueIn(form, 'expected')).toBe('4');
  });

  test('on the site they may only be taken back, and declined or taken back nothing is asked any more', async () => {
    const posts = async (status: Testimonial['status']) =>
      formsOf(card((await words(sent(status))).page)).flatMap((form) =>
        named(form, 'action').map(({ value }) => value),
      );
    expect(await posts('published')).toEqual(['own.withdraw']);
    expect(await posts('declined')).toEqual([]);
    expect(await posts('withdrawn')).toEqual([]);
  });

  test('sent without the agreement they are refused, and drawn again as they were typed', async () => {
    vi.mocked(loadOwn).mockResolvedValue(pageOf(null));
    const { status, leads, page } = await answer(WordsPage, {
      address: `/portal/testimonials/${SEASON}`,
      season: SEASON,
      body: new URLSearchParams({
        action: 'own.send',
        expected: '',
        quote: 'We painted a school.',
        name: 'Ilinca',
        locale: 'en',
      }).toString(),
    });
    expect([status, leads]).toEqual([422, undefined]);
    const [field] = controls(page, 'own-quote');
    expect(field === undefined ? '' : wordsOf(field)).toBe('We painted a school.');
    const [fault] = controls(page, 'own-consent-fault');
    expect(fault === undefined ? '' : wordsOf(fault)).toBe('Turn this on to send your words.');
  });
});

describe('the addresses of before lead on in one step', () => {
  const trip = { id: SEASON, slug: 'summer-example' } as unknown as TripSeason;
  const season = { id: SEASON, name: { en: 'Summer Example' }, state: 'thanks', status: null };

  test('the testimonials to the words in that season of My trip, in the language of the address', async () => {
    vi.mocked(loadOwnSeasons).mockResolvedValue([season]);
    vi.mocked(loadTripSeasons).mockResolvedValue([trip]);
    const { leads } = await answer(WordsAddress, { address: '/portal/testimonials?lang=ro' });
    expect(leads).toBe('/trip/summer-example?lang=ro#voice');
  });

  test('to the page of the words for whoever has no such trip, and to My trip for whoever may write of none', async () => {
    vi.mocked(loadOwnSeasons).mockResolvedValue([season]);
    vi.mocked(loadTripSeasons).mockResolvedValue([]);
    expect((await answer(WordsAddress)).leads).toBe(`/portal/testimonials/${SEASON}`);
    vi.mocked(loadOwnSeasons).mockResolvedValue([]);
    expect((await answer(WordsAddress)).leads).toBe('/trip');
  });

  test('a failure of the reading is told as one, and leads nowhere', async () => {
    vi.mocked(loadOwnSeasons).mockRejectedValue(new Error('An invented failure'));
    const { status, leads } = await answer(WordsAddress);
    expect([status, leads]).toEqual([500, undefined]);
  });

  test('the past seasons to My trip, and one of them to that season', async () => {
    expect((await answer(PastSeasonsAddress, { address: '/portal/seasons' })).leads).toBe('/trip');
    vi.mocked(loadPastSeason).mockResolvedValue({
      season: { slug: 'summer-example' } as unknown as PastSeasonPage,
      actor: undefined,
    });
    const { leads } = await answer(PastSeasonAddress, {
      address: `/portal/seasons/${SEASON}`,
      season: SEASON,
    });
    expect(leads).toBe('/trip/summer-example');
  });

  test('a season the person took no part in is 404, and its short name is not told', async () => {
    vi.mocked(loadPastSeason).mockResolvedValue({ season: null, actor: undefined });
    const { status, leads } = await answer(PastSeasonAddress, {
      address: `/portal/seasons/${SEASON}`,
      season: SEASON,
    });
    expect([status, leads]).toEqual([404, undefined]);
  });

  test('the surveys to Today, which names the ones to answer', async () => {
    expect((await answer(SurveysAddress, { address: '/surveys?lang=es' })).leads).toBe('/?lang=es');
  });
});
