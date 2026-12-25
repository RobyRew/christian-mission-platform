// Acceptance tests 3 and 5 of docs/slices/P1-06.md: the season's facts by state (decision 9) and the
// contribution for the visitor's region (decision 10). And the four facts of the home page (docs/slices/P1-22.md, 3.14).
import { describe, expect, test } from 'vitest';

import { siteDateLocale } from '@platform/content/dates';
import type { Locale } from '@platform/i18n';
import type { PublicSeason, PublicSeasonCost } from '@platform/season/public';

import type { HomeState } from '../src/compose.ts';
import {
  contributionOf,
  dayInWords,
  dayRange,
  FACTS_MOST,
  homeFacts,
  seasonFacts,
} from '../src/facts.ts';

const LOCALES: readonly Locale[] = ['en', 'ro', 'es'];

const COSTS: PublicSeasonCost[] = [
  {
    region: 'europe',
    regionName: { en: 'Europe', ro: 'Europa', es: 'Europa' },
    amountMinor: 25_000,
    currency: 'EUR',
    note: null,
  },
  {
    region: 'americas',
    regionName: { en: 'The Americas', ro: 'Americile', es: 'Las Américas' },
    amountMinor: 30_000,
    currency: 'USD',
    note: null,
  },
  {
    region: 'moldova',
    regionName: { en: 'Moldova', ro: 'Moldova', es: 'Moldavia' },
    amountMinor: null,
    currency: null,
    note: {
      en: 'Covered by the local team',
      ro: 'Acoperită de echipa locală',
      es: 'Cubierta por el equipo local',
    },
  },
];

function season(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'summer-camps-2027',
    name: { en: 'Summer camps', ro: 'Tabere de vară', es: 'Campamentos de verano' },
    place: null,
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-05',
    endsOn: '2027-07-18',
    evaluationDay: '2027-08-01',
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    startsAt: new Date('2027-07-05T07:00:00Z'),
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: COSTS,
    ...overrides,
  };
}

/** The range of two calendar days as decision 9 names it: `formatRange`, long dates, in UTC. */
function intlRange(startsOn: string, endsOn: string, locale: Locale): string {
  // English is written as British English, day before month (concept C, D-44).
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).formatRange(new Date(`${startsOn}T00:00:00Z`), new Date(`${endsOn}T00:00:00Z`));
}

/** Every space Intl writes (narrow, thin, no-break) as a plain one, so a literal can be compared. */
function plain(value: string): string {
  return value.replace(/\s/g, ' ');
}

function money(amountMinor: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(amountMinor / 100);
}

const RANGES = {
  oneMonth: ['2027-07-05', '2027-07-18'],
  twoMonths: ['2027-06-28', '2027-07-10'],
  twoYears: ['2027-12-28', '2028-01-04'],
} as const;

describe('acceptance 3: dayRange', () => {
  test('is the range of calendar days Intl gives, in en, ro and es', () => {
    for (const locale of LOCALES) {
      for (const [startsOn, endsOn] of Object.values(RANGES)) {
        expect(dayRange(startsOn, endsOn, locale), `${locale} ${startsOn}`).toBe(
          intlRange(startsOn, endsOn, locale),
        );
      }
    }
  });

  test('names each day once and the year once within one month', () => {
    expect(plain(dayRange('2027-07-05', '2027-07-18', 'en'))).toBe('5 – 18 July 2027');
    expect(plain(dayRange('2027-07-05', '2027-07-18', 'ro'))).toBe('5–18 iulie 2027');
    expect(plain(dayRange('2027-07-05', '2027-07-18', 'es'))).toBe('5–18 de julio de 2027');
  });

  test('names both months and both years when the range crosses them', () => {
    expect(plain(dayRange('2027-06-28', '2027-07-10', 'ro'))).toBe('28 iunie – 10 iulie 2027');
    expect(plain(dayRange('2027-12-28', '2028-01-04', 'en'))).toBe(
      '28 December 2027 – 4 January 2028',
    );
  });

  test('counts calendar days, whatever the zone of the process', () => {
    // A day at midnight UTC read in a zone west of UTC would fall on the day before.
    expect(dayRange('2027-07-01', '2027-07-01', 'en')).not.toContain('June');
    expect(plain(dayRange('2027-07-01', '2027-07-02', 'en'))).toBe('1 – 2 July 2027');
  });

  test('writes the same days in a process whose zone is west of UTC', () => {
    const zone = process.env['TZ'];
    process.env['TZ'] = 'America/Los_Angeles';
    try {
      // The process reads its zone again: midnight UTC on 1 July is 30 June there.
      expect(new Date('2027-07-01T00:00:00Z').getDate()).toBe(30);
      expect(plain(dayRange('2027-07-01', '2027-07-02', 'en'))).toBe('1 – 2 July 2027');
      const facts = seasonFacts(
        season({ startsOn: '2027-07-01', endsOn: null, registrationClosesOn: '2027-06-01' }),
        'registration_open',
        'en',
      );
      expect(facts.map((fact) => plain(fact.value))).toEqual(['1 July 2027', '1 June 2027']);
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });
});

describe('acceptance 3: seasonFacts', () => {
  test('gives "When" as the range of the season, in en, ro and es', () => {
    for (const locale of LOCALES) {
      for (const [startsOn, endsOn] of Object.values(RANGES)) {
        const when = seasonFacts(season({ startsOn, endsOn }), 'preparation', locale).find(
          (fact) => fact.key === 'when',
        );
        expect(when?.value, `${locale} ${startsOn}`).toBe(intlRange(startsOn, endsOn, locale));
        expect(when?.label.length ?? 0, locale).toBeGreaterThan(0);
      }
    }
  });

  test('gives "Registration opens" only in announced', () => {
    expect(seasonFacts(season(), 'announced', 'en').map((fact) => fact.key)).toEqual([
      'when',
      'registration_opens',
    ]);
    for (const state of ['registration_open', 'preparation', 'in_mission'] as const) {
      expect(
        seasonFacts(season(), state, 'en').map((fact) => fact.key),
        state,
      ).not.toContain('registration_opens');
    }
  });

  test('gives "Apply by" only in registration_open', () => {
    expect(seasonFacts(season(), 'registration_open', 'en').map((fact) => fact.key)).toEqual([
      'when',
      'apply_by',
    ]);
    for (const state of ['announced', 'preparation', 'in_mission'] as const) {
      expect(
        seasonFacts(season(), state, 'en').map((fact) => fact.key),
        state,
      ).not.toContain('apply_by');
    }
  });

  test('gives only "When" in preparation and in_mission, and nothing in thanks', () => {
    expect(seasonFacts(season(), 'preparation', 'en').map((fact) => fact.key)).toEqual(['when']);
    expect(seasonFacts(season(), 'in_mission', 'en').map((fact) => fact.key)).toEqual(['when']);
    expect(seasonFacts(season(), 'thanks', 'en')).toEqual([]);
  });

  test('never gives the contribution, which contributionOf gives', () => {
    for (const state of ['announced', 'registration_open', 'preparation', 'in_mission'] as const) {
      expect(
        seasonFacts(season(), state, 'en').map((fact) => fact.key),
        state,
      ).not.toContain('contribution');
    }
  });

  test('writes the day of registration_opens and apply_by in the language of the page', () => {
    for (const locale of LOCALES) {
      const month = (day: string) =>
        new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
          new Date(`${day}T00:00:00Z`),
        );
      const opens = seasonFacts(season(), 'announced', locale).find(
        (fact) => fact.key === 'registration_opens',
      );
      expect(opens?.value, locale).toContain('15');
      expect(opens?.value, locale).toContain('2027');
      expect(opens?.value.toLowerCase(), locale).toContain(month('2027-01-15').toLowerCase());
      const by = seasonFacts(season(), 'registration_open', locale).find(
        (fact) => fact.key === 'apply_by',
      );
      expect(by?.value, locale).toContain('31');
      expect(by?.value.toLowerCase(), locale).toContain(month('2027-05-31').toLowerCase());
    }
  });

  // docs/slices/P1-22.md, P-297: the age the season says, asked before applying.
  test('gives "Who can come" from the season, in announced and registration_open alone', () => {
    type Shown = Extract<HomeState, PublicSeason['state']>;
    const who = (state: Shown, statedAge: number | null, locale: Locale = 'en') =>
      seasonFacts(season({ state, statedAge }), state, locale).find(({ key }) => key === 'who');
    expect(who('announced', null)).toBeUndefined();
    expect(who('preparation', 16)).toBeUndefined();
    expect(who('in_mission', 16)).toBeUndefined();
    const minors = { en: /^Under 18/, ro: /^Sub 18/, es: /^Si tienes menos de 18/ };
    const from = { en: 'From 16 years', ro: 'De la 16 ani', es: 'A partir de 16 años' };
    for (const locale of LOCALES) {
      const fact = who('registration_open', 16, locale);
      expect(plain(fact?.value ?? ''), locale).toBe(from[locale]);
      expect(fact?.note, locale).toMatch(minors[locale]);
    }
    // A mission of adults asks no parent.
    expect(who('announced', 18)).toEqual({
      key: 'who',
      label: 'Who can come',
      value: 'From 18 years',
    });
  });

  test('leaves out a fact whose day is missing', () => {
    expect(
      seasonFacts(season({ startsOn: null }), 'preparation', 'en').map((fact) => fact.key),
    ).not.toContain('when');
    expect(seasonFacts(season({ startsOn: null, endsOn: null }), 'in_mission', 'en')).toEqual([]);
    expect(
      seasonFacts(season({ registrationOpensOn: null }), 'announced', 'en').map((fact) => fact.key),
    ).toEqual(['when']);
    expect(
      seasonFacts(season({ registrationClosesOn: null }), 'registration_open', 'en').map(
        (fact) => fact.key,
      ),
    ).toEqual(['when']);
  });

  test('never shows a dash or "to be announced"', () => {
    const missing = season({
      startsOn: null,
      endsOn: null,
      registrationOpensOn: null,
      registrationClosesOn: null,
    });
    for (const locale of LOCALES) {
      for (const state of [
        'announced',
        'registration_open',
        'preparation',
        'in_mission',
      ] as const) {
        for (const subject of [season(), missing, season({ endsOn: null })]) {
          for (const fact of seasonFacts(subject, state, locale)) {
            expect(fact.value.trim(), `${locale} ${state} ${fact.key}`).not.toBe('');
            expect(fact.value, `${locale} ${state} ${fact.key}`).not.toMatch(/^\s*[-–—]+\s*$/);
            expect(fact.value, `${locale} ${state} ${fact.key}`).not.toMatch(
              /announced|anunțat|anuntat|anunciar|tba|tbd/i,
            );
            expect(fact.label, `${locale} ${state} ${fact.key}`).not.toMatch(/[{}]/);
          }
        }
      }
    }
  });
});

describe('acceptance 5: contributionOf', () => {
  test("detected: the region's amount from minor units, and the others in the regions' order", () => {
    expect(contributionOf(season(), 'americas', 'en')).toEqual({
      detected: { region: 'americas', name: 'The Americas', value: '$300' },
      others: [
        { region: 'europe', name: 'Europe', value: money(25_000, 'EUR', 'en') },
        { region: 'moldova', name: 'Moldova', value: 'Covered by the local team' },
      ],
    });
  });

  test("detected: the region's note when it has no amount, in the page's language", () => {
    expect(contributionOf(season(), 'moldova', 'ro')).toEqual({
      detected: { region: 'moldova', name: 'Moldova', value: 'Acoperită de echipa locală' },
      others: [
        { region: 'europe', name: 'Europa', value: money(25_000, 'EUR', 'ro') },
        { region: 'americas', name: 'Americile', value: money(30_000, 'USD', 'ro') },
      ],
    });
  });

  test('writes an amount as the language of the page writes it', () => {
    const value = contributionOf(season(), 'europe', 'es').detected?.value ?? '';
    expect(value).toBe(money(25_000, 'EUR', 'es'));
    expect(plain(value)).toBe('250 €');
  });

  test("not detected: every region, in the regions' order", () => {
    expect(contributionOf(season(), null, 'en')).toEqual({
      detected: null,
      others: [
        { region: 'europe', name: 'Europe', value: '€250' },
        { region: 'americas', name: 'The Americas', value: '$300' },
        { region: 'moldova', name: 'Moldova', value: 'Covered by the local team' },
      ],
    });
  });

  test('not detected when the season has no cost for the region', () => {
    const result = contributionOf(season(), 'asia', 'en');
    expect(result.detected).toBeNull();
    expect(result.others.map((other) => other.region)).toEqual(['europe', 'americas', 'moldova']);
  });
});

describe('homeFacts', () => {
  const NOW = new Date('2027-03-01T10:00:00Z');
  const own = (label: string, value: string, note = '') => ({ label, value, note });
  const given = (
    subject: PublicSeason | null,
    options: Partial<Parameters<typeof homeFacts>[0]> = {},
  ) =>
    homeFacts({
      season: subject,
      state: subject === null ? 'none' : (subject.state as HomeState),
      locale: 'en',
      now: NOW,
      costs: true,
      own: [],
      ...options,
    });

  test('are when, where, who can come and what it costs, and never more than four', () => {
    const facts = given(season({ place: { en: 'Villages' }, statedAge: 16 }), {
      own: [own('Language', 'Two languages'), own('Teams', 'Eight people')],
    });
    expect(facts.map(({ key }) => key)).toEqual(['when', 'where', 'who', 'cost']);
    expect(facts).toHaveLength(FACTS_MOST);
  });

  test('give the places the season leaves to the editor’s own facts, in their order', () => {
    const extra = [own('Language', 'Two languages', 'One is enough'), own('Teams', 'Eight people')];
    const facts = given(season({ statedAge: null }), { own: extra });
    expect(facts.map(({ key, label }) => [key, label])).toEqual([
      ['when', 'When'],
      ['cost', 'What it costs'],
      ['own', 'Language'],
      ['own', 'Teams'],
    ]);
    // A line of its own, or none: the component then draws the label under the value.
    expect(facts.map(({ note }) => note).slice(2)).toEqual(['One is enough', undefined]);
    expect(given(null, { costs: false, own: extra }).map(({ label }) => label)).toEqual([
      'Language',
      'Teams',
    ]);
  });

  test('say where once: the season’s place, with the editor’s words for it under it', () => {
    const where = (subject: PublicSeason, words: ReturnType<typeof own>[]) =>
      given(subject, { own: words }).filter(({ label }) => label === 'Where');
    const placed = season({ place: { en: 'Villages' } });
    expect(where(placed, [own('where', 'Five villages', 'In one of them')])).toEqual([
      { key: 'where', label: 'Where', value: 'Villages', note: 'In one of them' },
    ]);
    expect(where(placed, [own('Where', 'Five villages')])).toEqual([
      { key: 'where', label: 'Where', value: 'Villages', note: 'Five villages' },
    ]);
    expect(where(season(), [own('Where', 'Five villages')])).toEqual([
      { key: 'where', label: 'Where', value: 'Five villages' },
    ]);
    expect(where(season(), [])).toEqual([]);
  });

  test('name the training day under the dates until it has passed', () => {
    const note = (now: Date) => given(season(), { now })[0]?.note;
    expect(note(NOW)).toBe('Training together on 20 June');
    // The day itself still counts, in the season's zone; it ends in Bucharest at 21:00 UTC.
    expect(note(new Date('2027-06-20T20:59:00Z'))).toBe('Training together on 20 June');
    expect(note(new Date('2027-06-20T21:01:00Z'))).toBeUndefined();
    expect(given(season({ trainingDay: null }))[0]?.note).toBeUndefined();
  });

  test('ask nobody’s age once applications are over, nor anything when the season is', () => {
    const aged = { statedAge: 16 };
    expect(given(season({ ...aged, state: 'preparation' })).map(({ key }) => key)).toEqual([
      'when',
      'cost',
    ]);
    expect(given(season({ ...aged, state: 'thanks' }), { costs: false })).toEqual([]);
  });
});

describe('dayInWords', () => {
  test('writes the year of a day that is far away alone, and nothing for no day', () => {
    const now = new Date('2027-01-10T10:00:00Z');
    expect(dayInWords('2027-05-31', 'en', now)).toBe('31 May');
    expect(dayInWords('2028-05-31', 'en', now)).toBe('31 May 2028');
    expect(dayInWords('2027-05-31', 'ro', now)).toBe('31 mai');
    expect(dayInWords('2027-05-31', 'es', now)).toBe('31 de mayo');
    expect(dayInWords(null, 'en', now)).toBeNull();
  });
});
