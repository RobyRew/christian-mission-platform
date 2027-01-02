// The page of an application after it was sent (docs/slices/P1-23.md, sections 7 and 10, step B, parcel B7), drawn with
// the container API from invented data: its title, its one button of each state, "What you wrote" with "Change" until an
// answer is told, the parent of somebody under 18, the short second part of somebody accepted, and what a season
// leaves behind. No name, address or answer here is anybody's.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { OwnView } from '@platform/apply/application';
import { SECOND_CARDS } from '@platform/apply/second';
import { LOCALES, type Locale, translator } from '@platform/i18n';

import { loadAfter } from '../src/components/application/after.ts';
import AfterCamp from '../src/components/application/AfterCamp.astro';
import StatusView from '../src/components/application/StatusView.astro';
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
import {
  aContext,
  anOwn,
  anOwnPage,
  aPool,
  aSeason,
  asked,
  aTrip,
  dayFrom,
} from './support/own-status.ts';

vi.mock('../src/components/application/after.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadAfter: vi.fn() };
});

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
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

type Component = Parameters<AstroContainer['renderToString']>[0];

async function render(component: Component, props: Record<string, unknown>): Promise<Element> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(component, {
    props,
    request: new Request('https://app.example.org/apply/summer-camps-2027'),
    locals: { settings: SETTINGS, access: { session: undefined } } as unknown as App.Locals,
  });
  return parse(markup);
}

interface Options {
  own?: Partial<OwnView>;
  season?: Parameters<typeof aSeason>[0];
  trip?: ReturnType<typeof aTrip>;
  locale?: Locale;
  address?: string;
  several?: boolean;
  headed?: boolean;
  outcome?: unknown;
  account?: Record<string, unknown>;
}

function status(options: Options = {}): Promise<Element> {
  const season = aSeason(options.season);
  const { locale = 'en', address, several = false, trip, headed, outcome } = options;
  return render(StatusView, {
    context: aContext({
      season,
      locale,
      pool: aPool(season, trip),
      ...(address === undefined ? {} : { address }),
    }),
    page: anOwnPage(anOwn(options.own), { several }),
    account: options.account ?? { state: 'none' },
    ...(headed === undefined ? {} : { headed }),
    ...(outcome === undefined ? {} : { outcome }),
  });
}

const get = (element: Element, name: string): string => element.attributes.get(name) ?? '';
const words = (element: Element | undefined): string =>
  element === undefined ? '' : wordsOf(element).trim();
const tag = (page: Element, name: string): Element[] => all(page, (each) => each.tag === name);
const byId = (page: Element, id: string): Element | undefined =>
  all(page, (each) => get(each, 'id') === id)[0];
const hrefs = (page: Element): string[] => tag(page, 'a').map((each) => get(each, 'href'));
const edits = (page: Element): string[] =>
  hrefs(page).filter((href) => /[?&](?:edit|step)=/.test(href));
/** What the page posts of the application; the way out of the device, a form of its own, left out. */
const posts = (page: Element): string[] =>
  formsOf(page)
    .map((form) => valueIn(form, 'action') ?? '')
    .filter((action) => action !== 'leave-device');

beforeEach(() => {
  vi.mocked(loadAfter).mockReset();
});

describe('one page, whose title is the state', () => {
  test('somebody who withdrew reads it once, as the title', async () => {
    const page = await status({
      own: { status: 'withdrawn' },
      address: '/apply/summer-camps-2027?withdrawn=1',
    });
    expect(tag(page, 'h1').map(words)).toEqual([
      translator('en')('applicationPage.state.withdrawn'),
    ]);
    expect(all(page, (each) => get(each, 'role') === 'status')).toEqual([]);
  });

  test('has one title, over the sea of its season, and none where the frame draws it', async () => {
    const page = await status();
    expect(tag(page, 'h1').map(words)).toEqual(['We have what you wrote']);
    const [sky] = all(page, (each) => /\bown-sky\b/.test(get(each, 'class')));
    expect(sky === undefined ? '' : get(sky, 'aria-hidden')).toBe('true');
    expect(tag(await status({ headed: false }), 'h1')).toEqual([]);
  });

  test('right after sending it is the same page, with the line that says so', async () => {
    const sent = await status({ address: '/apply/summer-camps-2027?sent=1' });
    const t = translator('en');
    expect(tag(sent, 'h1').map(words)).toEqual([t('applicationPage.state.sent')]);
    const said = all(sent, (each) => get(each, 'role') === 'status').map(words);
    expect(said).toEqual([t('applicationPage.done.sent')]);
    // An address kept from that day does not say it again once the application is another.
    const later = await status({
      address: '/apply/summer-camps-2027?sent=1',
      own: { status: 'waitlisted' },
    });
    expect(all(later, (each) => get(each, 'role') === 'status')).toEqual([]);
  });

  test('the calendar is offered for a day still to come, never for the closed registration alone', async () => {
    const calendars = async (season: Options['season']) =>
      hrefs(await status({ own: { status: 'accepted' }, season, trip: aTrip() })).filter((href) =>
        href.startsWith('/apply/summer-camps-2027/dates.ics'),
      ).length;
    const past = { state: 'preparation', registrationClosesOn: dayFrom(-3) } as const;
    expect(await calendars(past)).toBe(1);
    const none = { trainingDay: null, startsOn: null, endsOn: null, evaluationDay: null };
    expect(await calendars({ ...past, ...none })).toBe(0);
  });

  test.each(LOCALES)('%s: no button has more than 18 letters', async (locale) => {
    const pages = [
      await status({ locale }),
      await status({ locale, own: asked(4) }),
      await status({
        locale,
        own: { status: 'accepted' },
        season: { state: 'preparation' },
        trip: aTrip(),
      }),
    ];
    const labels = pages.flatMap((page) =>
      all(page, (each) => /\bown-btn\b/.test(get(each, 'class'))).map(words),
    );
    expect(labels.length).toBeGreaterThan(6);
    expect(labels.filter((label) => label.length > 18)).toEqual([]);
  });
});

describe('what was written', () => {
  test('stands in four groups with "Change" until an answer is told, and without it from then on', async () => {
    const waiting = await status();
    const groups = tag(waiting, 'details').map((each) => words(tag(each, 'strong')[0]));
    expect(groups).toEqual(['About you', 'Your church', 'How you help', 'What you agreed to']);
    expect(edits(waiting)).toHaveLength(1);
    for (const state of ['waitlisted', 'accepted', 'declined', 'withdrawn'] as const) {
      expect(edits(await status({ own: { status: state } })), state).toEqual([]);
    }
  });

  // P1-24, 2.3, rule 10: a "Change" that goes away would tell the day on which somebody of the office opened it.
  test('is the same page once the answers can no longer be changed here', async () => {
    // Without the tokens of its forms, which are new with every page.
    const read = async (own: Partial<OwnView>) => {
      const page = await status({ own });
      return [words(page), hrefs(page), posts(page), tag(page, 'button').map(words)];
    };
    for (const own of [{}, asked(4)] as Partial<OwnView>[]) {
      expect(await read({ ...own, editable: false })).toEqual(await read(own));
    }
  });

  test('is one row, closed, where the page asks for something else first', async () => {
    const page = await status({ own: asked(4) });
    const folds = tag(page, 'details');
    expect(folds).toHaveLength(1);
    expect(folds.map((each) => each.attributes.has('open'))).toEqual([false]);
    expect(words(folds[0])).toContain('How you help');
  });

  test('nothing that was given sealed is drawn, whatever the application holds', async () => {
    const PRIVATE = 'Invented private answer';
    for (const state of ['submitted', 'accepted'] as const) {
      const page = await status({
        own: {
          ...asked(4),
          status: state,
          medical: { hasNeeds: 'yes', allergies: PRIVATE },
          sensitive: { burden: PRIVATE },
        },
        season: state === 'accepted' ? { state: 'preparation' } : {},
        trip: aTrip(),
      });
      expect(words(page), state).not.toContain(PRIVATE);
    }
  });
});

describe('the foot', () => {
  test('has a question to us, and the withdrawal while the application may be withdrawn', async () => {
    const page = await status();
    expect(hrefs(page).some((href) => /^https:\/\/example\.org\/about\?.*#write$/.test(href))).toBe(
      true,
    );
    expect(posts(page)).toEqual(['withdraw']);
    for (const state of ['declined', 'withdrawn'] as const) {
      expect(posts(await status({ own: { status: state } })), state).toEqual([]);
    }
  });

  // P1-24, 2.3, rule 10: the number of the row rises when somebody of the office opens the application.
  test('no form carries the version of the row, only the one the person was told of', async () => {
    const own = { ...asked(9), version: 41, toldVersion: 3 };
    const forms = formsOf(await status({ own })).filter(
      (form) => valueIn(form, 'expected') !== undefined,
    );
    expect(forms.map((form) => [valueIn(form, 'action'), valueIn(form, 'expected')])).toEqual([
      ['ask', '3'],
      ['withdraw', '3'],
    ]);
  });

  test('a withdrawal asks first, and its question takes the place of the button', async () => {
    const page = await status({
      outcome: { view: 'status', status: 200, refusal: undefined, asking: 'withdraw' },
    });
    const forms = formsOf(page).filter((form) => valueIn(form, 'action') === 'withdraw');
    expect(forms.map((form) => valueIn(form, 'confirm'))).toEqual(['yes']);
    expect(byId(page, 'withdraw-question')).toBeDefined();
  });
});

describe('somebody under 18 who waits for a parent', () => {
  const t = translator('en');

  test('reads when they were asked, and has "Ask again" and "Change the address"', async () => {
    const page = await status({ own: asked(4) });
    expect(words(page)).toContain('4 days ago');
    expect(posts(page)).toContain('ask');
    expect(edits(page).filter((href) => href.endsWith('#section-guardian'))).toHaveLength(1);
  });

  test('once the limit of asking is reached there is no "Ask again", and the reason stands there', async () => {
    const own = asked(1);
    const page = await status({
      own: {
        ...own,
        guardian: { ...own.guardian, canAsk: false, limit: 'day' } as OwnView['guardian'],
      },
    });
    expect(posts(page)).toEqual(['withdraw']);
    expect(words(page)).toContain(t('applicationPage.guardian.limit'));
  });

  // docs/hardening.md, H7: a no is asked about again under the details it was given to.
  test('after a no the same parent is asked again, and the card leads to no other address', async () => {
    const own = asked(4, { outcome: 'declined' });
    const guardian = { ...own.guardian, refused: true } as OwnView['guardian'];
    const page = await status({ own: { ...own, guardian } });
    expect(tag(page, 'h1').map(words)).toEqual([t('applicationPage.state.refused')]);
    expect(posts(page)).toContain('ask');
    expect(edits(page).filter((href) => href.endsWith('#section-guardian'))).toEqual([]);
  });

  test('once the details were changed after a no there is no "Ask again", and the reason leads to the team', async () => {
    const own = asked(4, { outcome: 'declined' });
    const guardian = {
      ...own.guardian,
      refused: true,
      canAsk: false,
      limit: 'refused',
    } as OwnView['guardian'];
    const page = await status({ own: { ...own, guardian } });
    expect(posts(page)).toEqual(['withdraw']);
    expect(edits(page).filter((href) => href.endsWith('#section-guardian'))).toEqual([]);
    expect(words(page)).toContain(t('applicationPage.guardian.limitRefused'));
    expect(words(page).split(t('applicationPage.question'))).toHaveLength(
      words(await status({ own })).split(t('applicationPage.question')).length + 1,
    );
  });

  test('the parent is not named: their name, address and phone are private answers', async () => {
    const page = await status({ own: asked(4) });
    expect(words(byId(page, 'guardian'))).toBe(t('applicationPage.parent'));
    const mails = words(page).match(/\S+@\S+/g) ?? [];
    expect(mails.filter((each) => !each.startsWith('nadia@'))).toEqual([]);
  });

  test('the way to change the address stays, also once somebody of the office opened the application', async () => {
    const own = asked(4);
    expect(edits(await status({ own: { ...own, editable: false } }))).toEqual(
      edits(await status({ own })),
    );
    expect(edits(await status({ own }))).not.toEqual([]);
  });
});

describe('a yes of a parent that is still missing', () => {
  const t = translator('en');

  test('can be asked for again on the waiting list too, and its heading says what became of it', async () => {
    const page = await status({ own: { ...asked(4), status: 'waitlisted' } });
    expect(tag(page, 'h1').map(words)).toEqual([t('portal.next.waitlisted')]);
    expect(words(byId(page, 'guardian'))).toBe(t('applicationPage.state.parent'));
    expect(posts(page)).toContain('ask');
    expect(edits(page)).toEqual([]);
  });

  test('taken back after somebody was accepted, it is told to them', async () => {
    const own = asked(4);
    const refused = {
      ...own.guardian,
      canAsk: false,
      refused: true,
    } as unknown as OwnView['guardian'];
    const page = await status({
      own: { ...own, status: 'accepted', guardian: refused },
      season: { state: 'preparation' },
      trip: aTrip(),
    });
    expect(words(byId(page, 'guardian'))).toBe(t('applicationPage.state.refused'));
    expect(posts(page)).not.toContain('ask');
    // Whoever said no was asked already.
    expect(byId(page, 'asks')).toBeUndefined();
  });

  test('once given there is no card of it in any state', async () => {
    const own = asked(4);
    const given = { ...own.guardian, consentGiven: true } as OwnView['guardian'];
    for (const state of ['submitted', 'in_review', 'waitlisted', 'accepted'] as const) {
      const page = await status({ own: { ...own, status: state, guardian: given } });
      expect(byId(page, 'guardian'), state).toBeUndefined();
    }
  });

  test('says nothing of a day an address was given on, where there is none', async () => {
    const own = asked(4);
    const day = t('applicationPage.parentGiven', { date: '' }).trim();
    expect(words(await status({ own }))).toContain(day);
    const missing = { complete: false, at: new Date().toISOString() };
    const without: Partial<OwnView>[] = [
      { ...own, parts: { medical: null, pastor: null, guardian: missing } },
      { ...own, guardian: { ...own.guardian, request: null } as OwnView['guardian'] },
    ];
    for (const each of without) {
      const page = await status({ own: each });
      expect(tag(page, 'h1').map(words)).toEqual([t('applicationPage.state.unreached')]);
      expect(words(page)).not.toContain(day);
    }
  });
});

describe('a season that is over and was never answered', () => {
  test('gives no way to change what was written, no day and no card of a parent', async () => {
    for (const own of [{}, asked(4), { status: 'waitlisted' }] as Partial<OwnView>[]) {
      const page = await status({ own, season: { state: 'archived', startsOn: dayFrom(-200) } });
      expect(tag(page, 'h1').map(words)).toEqual([translator('en')('applicationPage.state.ended')]);
      expect(edits(page)).toEqual([]);
      expect(posts(page)).toEqual(['withdraw']);
      expect(hrefs(page).filter((href) => href.includes('dates.ics'))).toEqual([]);
    }
  });
});

describe('an account', () => {
  const account = { state: 'open', href: '/auth/sign-in?returnTo=%2Fapplications' };
  const offered = async (state: OwnView['status'], more: Record<string, unknown> = account) =>
    byId(await status({ own: { status: state }, account: more }), 'one-account') !== undefined;

  test('is offered to whoever waits or comes, and to nobody who has no place', async () => {
    for (const state of ['submitted', 'in_review', 'waitlisted', 'accepted'] as const) {
      expect(await offered(state), state).toBe(true);
    }
    for (const state of ['declined', 'withdrawn'] as const) {
      expect(await offered(state), state).toBe(false);
    }
  });

  test('is no more spoken of as something for once they are accepted, to whoever is', async () => {
    const t = translator('en');
    const said = async (state: OwnView['status']) =>
      words(
        all(
          await status({ own: { status: state }, account }),
          (each) => get(each, 'aria-labelledby') === 'one-account',
        )[0],
      );
    expect(await said('submitted')).toContain(t('applyOne.account.text'));
    expect(await said('accepted')).toContain(t('applicationPage.account'));
    expect(await said('accepted')).not.toContain(t('applyOne.account.text'));
  });

  test('the tie somebody signed in for stands there whatever the state is', async () => {
    expect(await offered('declined', { state: 'tie', handle: 'nadia.example' })).toBe(true);
    expect(await offered('submitted', { state: 'none' })).toBe(false);
  });
});

describe('the second part of somebody accepted', () => {
  const accepted: Options = {
    own: { status: 'accepted' },
    season: { state: 'preparation' },
    trip: aTrip(),
  };

  test('is four cards, of which the travel is open and takes an answer', async () => {
    const page = await status(accepted);
    const cards = SECOND_CARDS.map((card) => byId(page, `second-${card}`));
    expect(cards.map((card) => card?.tag)).toEqual(['div', 'div', 'div', 'details']);
    expect(cards.map((card) => card?.attributes.has('open'))).toEqual([false, false, false, true]);
    const travel = formsOf(page).filter((form) => valueIn(form, 'action') === 'travel');
    expect(travel).toHaveLength(1);
    expect(travel.flatMap((form) => named(form, 'transport')).length).toBeGreaterThan(2);
  });

  test('the cards that take no answer say the day it was given and not what was given', async () => {
    const page = await status(accepted);
    for (const card of ['tshirt', 'emergency', 'health'] as const) {
      const drawn = byId(page, `second-${card}`);
      expect(words(drawn), card).toMatch(/\d{4}$/);
      expect(words(drawn), card).not.toContain('Ruth');
      expect(drawn === undefined ? [] : tag(drawn, 'form'), card).toEqual([]);
    }
  });

  test('a refused post is drawn with what was typed and each fault at its field', async () => {
    const page = await status({
      ...accepted,
      outcome: {
        view: 'status',
        status: 422,
        refusal: { code: 'failed' },
        cause: 'travel',
        travel: {
          typed: { values: { arrivalOn: '', arrivalPlace: 'Example Station' }, version: 2 },
          faults: ['arrivalOn', 'transport'],
        },
      },
    });
    const [form] = formsOf(page).filter((each) => valueIn(each, 'action') === 'travel');
    expect(form === undefined ? '' : valueIn(form, 'arrivalPlace')).toBe('Example Station');
    // The version it was typed over goes with it, not the one saved meanwhile.
    expect(form === undefined ? '' : valueIn(form, 'travelVersion')).toBe('2');
    expect(words(byId(page, 'travel-transport-fault'))).toBe(
      translator('en')('trip.fault.transport'),
    );
    expect(all(page, (each) => get(each, 'role') === 'alert')).toHaveLength(1);
  });

  test('details that changed meanwhile are drawn open, as they are now and with their version', async () => {
    const page = await status({
      ...accepted,
      trip: aTrip({
        travel: {
          transport: 'train',
          meeting: 'own_way',
          arrivalOn: '2027-08-01',
          arrivalTime: null,
          arrivalPlace: 'Saved Station',
          departureOn: '2027-08-14',
          departureTime: null,
          departurePlace: null,
          details: null,
          special: null,
          version: 5,
          updatedAt: new Date(),
        } as unknown as NonNullable<ReturnType<typeof aTrip>['travel']>,
      }),
      outcome: {
        view: 'status',
        status: 409,
        refusal: { code: 'stale' },
        travel: { faults: [] },
      },
    });
    expect(byId(page, 'second-travel')?.attributes.has('open')).toBe(true);
    const [form] = formsOf(page).filter((each) => valueIn(each, 'action') === 'travel');
    expect(form === undefined ? '' : valueIn(form, 'arrivalPlace')).toBe('Saved Station');
    expect(form === undefined ? '' : valueIn(form, 'travelVersion')).toBe('5');
  });

  test('"You have given everything" is said when nothing is missing, not when the team still asks', async () => {
    const t = translator('en');
    const travel = {
      transport: 'train',
      meeting: 'own_way',
      arrivalOn: '2027-08-01',
      departureOn: '2027-08-14',
      version: 1,
      updatedAt: new Date(),
    } as unknown as NonNullable<ReturnType<typeof aTrip>['travel']>;
    const all = words(await status({ ...accepted, trip: aTrip({ travel }) }));
    expect(all).toContain(t('applicationPage.second.done'));
    const page = await status({
      ...accepted,
      own: { status: 'accepted', parts: { medical: null, pastor: null, guardian: null } },
      trip: aTrip({ travel }),
    });
    expect(words(byId(page, 'second-health'))).toContain(t('applicationPage.second.toTeam'));
    expect(words(page)).not.toContain(t('applicationPage.second.done'));
  });

  test('takes nothing any more once the season has begun', async () => {
    const page = await status({
      ...accepted,
      season: { state: 'in_mission', startsOn: dayFrom(-1), endsOn: dayFrom(10) },
      trip: aTrip({ open: false, state: 'in_mission' }),
    });
    expect(posts(page)).not.toContain('travel');
    // Nothing is asked "before you come" of somebody who is there; the contribution is still waited for.
    expect(byId(page, 'second')).toBeUndefined();
    expect(byId(page, 'owed')).toBeDefined();
  });

  test('nobody who is not accepted has it', async () => {
    for (const state of ['submitted', 'in_review', 'waitlisted', 'declined'] as const) {
      const page = await status({ own: { status: state }, trip: aTrip() });
      expect(byId(page, 'second'), state).toBeUndefined();
      expect(posts(page), state).not.toContain('travel');
    }
  });
});

describe('what a season leaves behind', () => {
  const thanks = {
    title: { en: 'We gave what we had' },
    body: { en: 'Thank you for every song.\n\nThe village still sings.' },
  };
  const over: Options = {
    own: { status: 'accepted' },
    season: {
      state: 'thanks',
      startsOn: dayFrom(-20),
      endsOn: dayFrom(-9),
      evaluationDay: dayFrom(11),
    },
  };

  test('is the thank-you, the day of looking back and the pictures, and the second part no more', async () => {
    vi.mocked(loadAfter).mockResolvedValue({ thanks, voice: undefined });
    const page = await status(over);
    expect(tag(page, 'h1').map(words)).toEqual(['Thank you, Nadia']);
    expect(words(page)).toContain('The village still sings.');
    expect(tag(page, 'time').map((each) => get(each, 'datetime'))).toContain(dayFrom(11));
    expect(hrefs(page).some((href) => href.includes('example.org/gallery?season='))).toBe(true);
    expect(byId(page, 'second')).toBeUndefined();
    expect(posts(page)).toEqual([]);
  });

  test('somebody with the code of an email alone is not asked for words, which need an account', async () => {
    vi.mocked(loadAfter).mockResolvedValue({ thanks: null, voice: undefined });
    expect(byId(await status(over), 'voice')).toBeUndefined();
    const [asker] = vi.mocked(loadAfter).mock.calls.map(([, who]) => who.actor);
    expect(asker).toBeUndefined();
  });

  test('a day of looking back that has gone by is not named', async () => {
    const page = await render(AfterCamp, {
      season: aSeason({ state: 'thanks', evaluationDay: dayFrom(-2) }),
      thanks: null,
      voice: undefined,
      locale: 'en',
      url: new URL('https://app.example.org/'),
    });
    expect(tag(page, 'time')).toEqual([]);
    expect(hrefs(page)).toHaveLength(1);
  });

  test('a thank-you the team wrote in English alone is marked as such on a page in another language', async () => {
    const page = await render(AfterCamp, {
      season: aSeason({ state: 'thanks' }),
      thanks,
      voice: undefined,
      locale: 'ro',
      url: new URL('https://app.example.org/'),
    });
    const [prose] = all(page, (each) => /\bown-prose\b/.test(get(each, 'class')));
    expect(prose === undefined ? '' : get(prose, 'lang')).toBe('en');
  });
});
