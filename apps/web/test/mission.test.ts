/**
 * The facts of the Mission page's season section and the packing list of Get involved
 * (docs/slices/P1-07.md, decisions 7 and 10; acceptance tests 6 and 7): `missionFacts` and `packingCards`,
 * pure functions given a season, its values and a published page.
 */
import { describe, expect, test } from 'vitest';

import type { Block, RuleCard } from '@platform/content/blocks';
import type { PublishedPage } from '@platform/content/public';
import { seasonValues } from '@platform/core/season/variables';
import { LOCALES, type Locale, translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import { factsOf, type PublicSeason } from '@platform/season/public';

import { packingCards } from '../src/content-page.ts';
import { missionFacts } from '../src/mission.ts';

function season(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    slug: 'willowmere-summer-2027',
    name: {
      en: 'Willowmere Summer Season',
      ro: 'Sezonul de vară Willowmere',
    },
    place: null,
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-11',
    endsOn: '2027-07-25',
    evaluationDay: '2027-09-05',
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: '10:00',
    startsAt: new Date('2027-07-11T07:00:00Z'),
    trainingVenue: 'Hall of the Example Church',
    trainingAddress: '12 Meadow Lane, Exampletown, example.org',
    trainingHour: '09:30',
    hero: null,
    words: null,
    costs: [
      {
        region: 'north',
        regionName: { en: 'North', ro: 'Nord', es: 'Norte' },
        amountMinor: 25000,
        currency: 'EUR',
        note: { en: 'Travel included', ro: 'Cu transport inclus' },
      },
      {
        region: 'south',
        regionName: { en: 'South', ro: 'Sud' },
        amountMinor: null,
        currency: null,
        note: { en: 'Ask your coordinator', es: 'Pregunta a tu coordinador' },
      },
      {
        region: 'east',
        regionName: { en: 'East' },
        amountMinor: 18050,
        currency: 'EUR',
        note: null,
      },
      {
        region: 'west',
        regionName: { en: 'West', ro: 'Vest' },
        amountMinor: null,
        currency: null,
        note: null,
      },
    ],
    ...overrides,
  };
}

function valuesFor(featured: PublicSeason, locale: Locale) {
  return seasonValues(factsOf(featured), locale);
}

/** The value of `name` in `values`, which the season of the test always gives. */
function valueOf(values: ReadonlyMap<string, string>, name: string): string {
  const value = values.get(name);
  if (value === undefined) throw new Error(`the season gives no ${name}`);
  return value;
}

const DAYS = [
  ['mission.date.registrationOpens', 'season.registration_opens'],
  ['mission.date.registrationCloses', 'season.registration_closes'],
  ['mission.date.trainingDay', 'season.training_day'],
  ['mission.date.start', 'season.start'],
  ['mission.date.end', 'season.end'],
  ['mission.date.evaluationDay', 'season.evaluation_day'],
] as const;

describe('test 6: missionFacts', () => {
  test.each(LOCALES)('lists the six days in the order of decision 7 in %s', (locale) => {
    const featured = season();
    const values = valuesFor(featured, locale);
    const facts = missionFacts(featured, locale, values);
    expect(facts.dates).toEqual(
      DAYS.map(([label, name]) => ({ label, value: valueOf(values, name) })),
    );
  });

  test('writes the dates as seasonValues does in each locale', () => {
    const featured = season();
    const written = LOCALES.map((locale) => {
      const facts = missionFacts(featured, locale, valuesFor(featured, locale));
      const start = facts.dates.find(({ label }) => label === 'mission.date.start');
      const expected = new Intl.DateTimeFormat(siteDateLocale(locale), {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(2027, 6, 11)));
      expect(start?.value, locale).toBe(expected);
      return start?.value;
    });
    expect(new Set(written).size).toBe(LOCALES.length);
  });

  test('omits a missing day and keeps the order of the others', () => {
    const featured = season({ trainingDay: null, evaluationDay: null });
    const values = valuesFor(featured, 'en');
    const facts = missionFacts(featured, 'en', values);
    expect(facts.dates.map(({ label }) => label)).toEqual([
      'mission.date.registrationOpens',
      'mission.date.registrationCloses',
      'mission.date.start',
      'mission.date.end',
    ]);
    expect(facts.dates.map(({ value }) => value)).toEqual([
      valueOf(values, 'season.registration_opens'),
      valueOf(values, 'season.registration_closes'),
      valueOf(values, 'season.start'),
      valueOf(values, 'season.end'),
    ]);
  });

  test("gives the season's name in the locale, or in English", () => {
    const featured = season();
    expect(missionFacts(featured, 'ro', valuesFor(featured, 'ro')).name).toBe(
      'Sezonul de vară Willowmere',
    );
    expect(missionFacts(featured, 'en', valuesFor(featured, 'en')).name).toBe(
      'Willowmere Summer Season',
    );
    expect(missionFacts(featured, 'es', valuesFor(featured, 'es')).name).toBe(
      'Willowmere Summer Season',
    );
  });

  test('gives the venue, the address and the hour of the training', () => {
    const featured = season();
    const values = valuesFor(featured, 'en');
    expect(missionFacts(featured, 'en', values).training).toEqual({
      venue: 'Hall of the Example Church',
      address: '12 Meadow Lane, Exampletown, example.org',
      hour: valueOf(values, 'season.training_hour'),
    });
  });

  test('gives only the training details the season has', () => {
    const featured = season({ trainingAddress: null, trainingHour: null });
    const training = missionFacts(featured, 'en', valuesFor(featured, 'en')).training;
    expect(training).toEqual({ venue: 'Hall of the Example Church' });
    expect(training?.address).toBeUndefined();
    expect(training?.hour).toBeUndefined();
  });

  test('gives no training details for a season without any', () => {
    const featured = season({ trainingVenue: null, trainingAddress: null, trainingHour: null });
    expect(missionFacts(featured, 'en', valuesFor(featured, 'en')).training).toBeNull();
  });

  test.each(LOCALES)(
    'lists the costs in the regions order, omitting a cost without value, in %s',
    (locale) => {
      const featured = season();
      const values = valuesFor(featured, locale);
      const facts = missionFacts(featured, locale, values);
      expect(facts.costs.map(({ region }) => region)).toEqual(['north', 'south', 'east']);
      expect(facts.costs.map(({ value }) => value)).toEqual([
        valueOf(values, 'cost.north'),
        valueOf(values, 'cost.south'),
        valueOf(values, 'cost.east'),
      ]);
    },
  );

  test('writes the amounts as seasonValues does in each locale', () => {
    const featured = season();
    const written = LOCALES.map((locale) => {
      const north = missionFacts(featured, locale, valuesFor(featured, locale)).costs[0];
      const expected = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'EUR',
        trailingZeroDisplay: 'stripIfInteger',
      }).format(250);
      expect(north?.value, locale).toBe(expected);
      return north?.value;
    });
    expect(written[0]).toContain('250');
    expect(new Set(written).size).toBeGreaterThan(1);
  });

  test('gives a note only beside an amount', () => {
    const featured = season();
    const [north, south, east] = missionFacts(featured, 'ro', valuesFor(featured, 'ro')).costs;
    // An amount and a note: the note beneath, in the locale.
    expect(north?.note).toBe('Cu transport inclus');
    // A note without an amount is the cost's value, never a note beside it.
    expect(south?.value).toBe('Ask your coordinator');
    expect(south?.note).toBeUndefined();
    // An amount without a note.
    expect(east?.note).toBeUndefined();
  });

  test('gives the note in English where the locale lacks one', () => {
    const featured = season();
    const [north, south] = missionFacts(featured, 'es', valuesFor(featured, 'es')).costs;
    expect(north?.note).toBe('Travel included');
    expect(south?.value).toBe('Pregunta a tu coordinador');
  });

  test("gives the region's name in the locale or English", () => {
    const featured = season();
    const names = (locale: Locale) =>
      missionFacts(featured, locale, valuesFor(featured, locale)).costs.map(
        ({ regionName }) => regionName,
      );
    expect(names('en')).toEqual(['North', 'South', 'East']);
    expect(names('ro')).toEqual(['Nord', 'Sud', 'East']);
    expect(names('es')).toEqual(['Norte', 'South', 'East']);
  });

  test('gives no cost for a season without costs', () => {
    const featured = season({ costs: [] });
    expect(missionFacts(featured, 'en', valuesFor(featured, 'en')).costs).toEqual([]);
  });
});

function card(tone: RuleCard['tone'], title: string, key: string): RuleCard {
  return { tone, title: { en: title }, items: [{ key, text: { en: `${title}: one item` } }] };
}

function rulesPage(blocks: Block[]): PublishedPage {
  return {
    key: 'rules',
    publishedAt: new Date('2026-11-30T10:00:00Z'),
    blocks,
    skipped: [],
    images: new Map(),
  };
}

describe('the rows of the dates and the large facts', () => {
  const NOW = new Date('2027-06-01T09:00:00Z');
  /** A day of the registration, which ends on 31 May. */
  const OPEN = new Date('2027-05-20T09:00:00Z');

  test('a row per day in the order of the calendar, short, the year only where it is not the season’s', () => {
    const featured = season({ registrationOpensOn: '2026-11-01' });
    const { rows } = missionFacts(featured, 'en', valuesFor(featured, 'en'), NOW);
    expect(rows.map(({ day }) => day)).toEqual([
      '2026-11-01',
      '2027-05-31',
      '2027-06-20',
      '2027-07-11',
      '2027-07-25',
      '2027-09-05',
    ]);
    expect(rows[0]?.value).toBe('1 Nov 2026');
    expect(rows[1]?.value).toBe('31 May');
  });

  // docs/slices/P1-22.md, P-297: the days a season promises stand among the others, each only when there is one.
  test('the days a season promises are rows of their own, and an empty one is none', () => {
    const labels = (featured: PublicSeason) =>
      missionFacts(featured, 'en', valuesFor(featured, 'en'), OPEN).rows.map(({ label }) => label);
    const promised = season({
      answersOn: '2027-06-10',
      contributionDueOn: '2027-06-30',
      travelDueOn: '2027-07-01',
    });
    expect(labels(promised)).toEqual([
      'Registration opens',
      translate('en', 'home.facts.applyBy'),
      'All answers sent',
      'Training day',
      'Contribution due',
      'Travel details due',
      ...labels(season()).slice(-3),
    ]);
    expect(labels(season())).not.toContain('All answers sent');
  });

  test('the age is a large fact until applications close, with what a minor needs under it', () => {
    const who = (state: PublicSeason['state'], statedAge: number | null) => {
      const featured = season({ state, statedAge });
      return missionFacts(featured, 'en', valuesFor(featured, 'en'), OPEN).large.find(
        ({ key }) => key === 'who',
      );
    };
    expect(who('registration_open', 16)).toMatchObject({
      value: 'From 16 years',
      note: translate('en', 'home.facts.minors'),
    });
    expect(who('announced', 21)).toMatchObject({ value: 'From 21 years' });
    expect(who('announced', 21)).not.toHaveProperty('note');
    expect(who('preparation', 16)).toBeUndefined();
    expect(who('registration_open', null)).toBeUndefined();
  });

  test('the days gone by are past, and one alone is next', () => {
    const featured = season();
    const { rows } = missionFacts(featured, 'en', valuesFor(featured, 'en'), NOW);
    expect(rows.map(({ past }) => past)).toEqual([true, true, false, false, false, false]);
    expect(rows.filter(({ next }) => next === true).map(({ day }) => day)).toEqual(['2027-06-20']);
    const over = missionFacts(featured, 'en', valuesFor(featured, 'en'), new Date('2028-01-01'));
    expect(over.rows.some(({ next }) => next === true)).toBe(false);
  });

  test('the hour and the place stand on the training day and on no other', () => {
    const featured = season();
    const { rows } = missionFacts(featured, 'en', valuesFor(featured, 'en'), NOW);
    const detailed = rows.filter(({ detail }) => detail !== undefined);
    expect(detailed.map(({ day }) => day)).toEqual(['2027-06-20']);
    expect(detailed[0]?.detail).toContain('Hall of the Example Church');
    expect(detailed[0]?.detail).toHaveLength(3);
    const bare = season({ trainingVenue: null, trainingAddress: null, trainingHour: null });
    expect(
      missionFacts(bare, 'en', valuesFor(bare, 'en'), NOW).rows.some(
        ({ detail }) => detail !== undefined,
      ),
    ).toBe(false);
  });

  test('the last day to apply has one name while applications are open, and its own afterwards', () => {
    const labelIn = (state: PublicSeason['state'], now = OPEN) => {
      const featured = season({ state });
      const { rows } = missionFacts(featured, 'en', valuesFor(featured, 'en'), now);
      return rows.find(({ day }) => day === featured.registrationClosesOn)?.label;
    };
    expect(labelIn('registration_open')).toBe(translate('en', 'home.facts.applyBy'));
    expect(labelIn('preparation')).toBe(translate('en', 'mission.date.registrationCloses'));
    // From the day after the last one too, before anybody has moved the season on.
    expect(labelIn('registration_open', NOW)).toBe(labelIn('preparation'));
  });

  test('the large facts follow the state, and the contribution ends when the mission begins', () => {
    const of = (state: PublicSeason['state'], now = OPEN) => {
      const featured = season({ state });
      const facts = missionFacts(featured, 'en', valuesFor(featured, 'en'), now);
      return [facts.large.map(({ key }) => key), facts.contributes];
    };
    expect(of('announced')).toEqual([['when', 'registration_opens'], true]);
    expect(of('registration_open')).toEqual([['when', 'apply_by'], true]);
    expect(of('preparation')).toEqual([['when'], true]);
    // The day after the last one names no day to apply by, though the season was not moved on.
    expect(of('registration_open', NOW)).toEqual([['when'], true]);
    expect(of('in_mission')).toEqual([['when'], false]);
    expect(of('thanks')).toEqual([[], false]);
  });
});

describe('test 7: packingCards', () => {
  const firstBring = card('bring', 'Clothes', 'iclothes001');
  const secondBring = card('bring', 'Documents', 'idocument01');
  const thirdBring = card('bring', 'Bedding', 'ibedding001');

  test('gives the bring cards of every rule_cards block of the page, in order', () => {
    const page = rulesPage([
      {
        key: 'bcards00001',
        type: 'rule_cards',
        cards: [
          card('do', 'Permitted', 'ipermit0001'),
          firstBring,
          card('note', 'Dress', 'idress00001'),
        ],
      },
      { key: 'brich000001', type: 'rich_text', body: { en: 'An invented paragraph.' } },
      {
        key: 'bcards00002',
        type: 'rule_cards',
        heading: { en: 'More' },
        cards: [secondBring, card('dont', 'Not permitted', 'inotperm001'), thirdBring],
      },
    ]);
    expect(packingCards(page)).toEqual([firstBring, secondBring, thirdBring]);
  });

  test('gives none for a page whose rule_cards hold no bring card', () => {
    const page = rulesPage([
      {
        key: 'bcards00001',
        type: 'rule_cards',
        cards: [
          card('do', 'Permitted', 'ipermit0001'),
          card('dont', 'Not permitted', 'inotperm001'),
        ],
      },
    ]);
    expect(packingCards(page)).toEqual([]);
  });

  test('gives none for a page without a rule_cards block', () => {
    const page = rulesPage([
      { key: 'brich000001', type: 'rich_text', body: { en: 'An invented paragraph.' } },
    ]);
    expect(packingCards(page)).toEqual([]);
    expect(packingCards(rulesPage([]))).toEqual([]);
  });

  test('gives none for null', () => {
    expect(packingCards(null)).toEqual([]);
  });
});
