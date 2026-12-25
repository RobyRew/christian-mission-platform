import { describe, expect, test } from 'vitest';

import {
  isKnownVariable,
  type Locale,
  minorToAmount,
  resolveText,
  type SeasonFacts,
  seasonValues,
  VARIABLE,
  variablesIn,
} from './variables.ts';

// docs/slices/P1-01.md, acceptance tests 2 to 4 (part 1), with decision 13.
//
// The expected strings are what Intl gives on Node 26 for these dates, hours and amounts. Romanian and
// Spanish currency strings put a no-break space (U+00A0) between the amount and the code.

const NBSP = ' ';
const REGIONS = ['east', 'west', 'americas'] as const;

const FACTS: SeasonFacts = {
  name: { en: 'Example Mission 2027', ro: 'Misiunea Example 2027' },
  registrationOpensOn: '2027-03-01',
  registrationClosesOn: '2027-06-12',
  trainingDay: '2027-07-04',
  startsOn: '2027-07-18',
  endsOn: '2027-07-24',
  evaluationDay: '2027-08-08',
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: '10:00',
  trainingHour: '09:30:00',
  trainingVenue: 'Sala Example',
  trainingAddress: 'Str. Example 1, Chișinău',
  costs: [
    {
      region: 'americas',
      amountMinor: 30000,
      currency: 'USD',
      note: { en: 'Flight included', ro: 'Zborul inclus', es: 'Vuelo incluido' },
    },
    { region: 'east', amountMinor: 15000, currency: 'JPY', note: null },
    {
      region: 'west',
      amountMinor: null,
      currency: null,
      note: { en: 'Voluntary amount', ro: 'Sumă voluntară', es: 'Cantidad voluntaria' },
    },
  ],
};

interface Expected {
  name: string;
  dates: Record<string, string>;
  weekdays: Record<string, string>;
  startHour: string;
  trainingHour: string;
  americas: string;
  americasNote: string;
  east: string;
  west: string;
}

const EXPECTED: Record<Locale, Expected> = {
  en: {
    name: 'Example Mission 2027',
    dates: {
      'season.registration_opens': '1 March 2027',
      'season.registration_closes': '12 June 2027',
      'season.training_day': '4 July 2027',
      'season.start': '18 July 2027',
      'season.end': '24 July 2027',
      'season.evaluation_day': '8 August 2027',
    },
    weekdays: {
      'season.registration_opens.weekday': 'Monday',
      'season.registration_closes.weekday': 'Saturday',
      'season.training_day.weekday': 'Sunday',
      'season.start.weekday': 'Sunday',
      'season.end.weekday': 'Saturday',
      'season.evaluation_day.weekday': 'Sunday',
    },
    startHour: '10:00',
    trainingHour: '9:30',
    americas: '$300',
    americasNote: 'Flight included',
    east: '¥15,000',
    west: 'Voluntary amount',
  },
  ro: {
    name: 'Misiunea Example 2027',
    dates: {
      'season.registration_opens': '1 martie 2027',
      'season.registration_closes': '12 iunie 2027',
      'season.training_day': '4 iulie 2027',
      'season.start': '18 iulie 2027',
      'season.end': '24 iulie 2027',
      'season.evaluation_day': '8 august 2027',
    },
    weekdays: {
      'season.registration_opens.weekday': 'luni',
      'season.registration_closes.weekday': 'sâmbătă',
      'season.training_day.weekday': 'duminică',
      'season.start.weekday': 'duminică',
      'season.end.weekday': 'sâmbătă',
      'season.evaluation_day.weekday': 'duminică',
    },
    startHour: '10:00',
    trainingHour: '9:30',
    americas: `300${NBSP}USD`,
    americasNote: 'Zborul inclus',
    east: `15.000${NBSP}JPY`,
    west: 'Sumă voluntară',
  },
  es: {
    // No Spanish name: the English one.
    name: 'Example Mission 2027',
    dates: {
      'season.registration_opens': '1 de marzo de 2027',
      'season.registration_closes': '12 de junio de 2027',
      'season.training_day': '4 de julio de 2027',
      'season.start': '18 de julio de 2027',
      'season.end': '24 de julio de 2027',
      'season.evaluation_day': '8 de agosto de 2027',
    },
    weekdays: {
      'season.registration_opens.weekday': 'lunes',
      'season.registration_closes.weekday': 'sábado',
      'season.training_day.weekday': 'domingo',
      'season.start.weekday': 'domingo',
      'season.end.weekday': 'sábado',
      'season.evaluation_day.weekday': 'domingo',
    },
    startHour: '10:00',
    trainingHour: '9:30',
    americas: `300${NBSP}US$`,
    americasNote: 'Vuelo incluido',
    east: `15.000${NBSP}JPY`,
    west: 'Cantidad voluntaria',
  },
};

const LOCALES: readonly Locale[] = ['en', 'ro', 'es'];

describe('acceptance 2: variablesIn', () => {
  test('2: finds {season.start}, {cost.americas.note} and {season.start.weekday}, each once, in order', () => {
    const text =
      'Starts {season.start}; cost {cost.americas.note}. On {season.start.weekday}, ' +
      'again {season.start} and {cost.americas.note}.';
    expect(variablesIn(text)).toEqual([
      'season.start',
      'cost.americas.note',
      'season.start.weekday',
    ]);
  });

  test('2: finds nothing in { season }, {Season.start}, {a.b.c.d} or a { b', () => {
    expect(variablesIn('{ season }')).toEqual([]);
    expect(variablesIn('{Season.start}')).toEqual([]);
    expect(variablesIn('{a.b.c.d}')).toEqual([]);
    expect(variablesIn('a { b')).toEqual([]);
    expect(variablesIn('{ season } {Season.start} {a.b.c.d} a { b')).toEqual([]);
  });

  test('2: a name with no dot and one with two dots are variables', () => {
    expect(variablesIn('{cost} and {a.b.c}')).toEqual(['cost', 'a.b.c']);
  });

  test('2: VARIABLE is a global expression', () => {
    expect(VARIABLE.flags).toContain('g');
  });

  test('2: isKnownVariable knows the names of decision 13 and the regions given', () => {
    for (const name of [
      'season.name',
      'season.year',
      'season.start',
      'season.start.weekday',
      'season.evaluation_day.weekday',
      'season.start_hour',
      'season.training_hour',
      'season.training_venue',
      'season.training_address',
      'cost',
      'cost.note',
      'cost.americas',
      'cost.americas.note',
      'contact',
      'contact.east',
    ]) {
      expect(isKnownVariable(name, REGIONS), name).toBe(true);
    }
    for (const name of ['season.unknown', 'season.name.weekday', 'cost.mars', 'contact.mars']) {
      expect(isKnownVariable(name, REGIONS), name).toBe(false);
    }
  });
});

describe('acceptance 3: seasonValues', () => {
  for (const locale of LOCALES) {
    const expected = EXPECTED[locale];

    test(`3 (${locale}): each date and weekday by the locale`, () => {
      const values = seasonValues(FACTS, locale);
      for (const [name, value] of Object.entries(expected.dates)) {
        expect(values.get(name), name).toBe(value);
      }
      for (const [name, value] of Object.entries(expected.weekdays)) {
        expect(values.get(name), name).toBe(value);
      }
    });

    test(`3 (${locale}): the name, the year, the hours, the venue and address as typed`, () => {
      const values = seasonValues(FACTS, locale);
      expect(values.get('season.name')).toBe(expected.name);
      expect(values.get('season.year')).toBe('2027');
      expect(values.get('season.start_hour')).toBe(expected.startHour);
      expect(values.get('season.training_hour')).toBe(expected.trainingHour);
      expect(values.get('season.training_venue')).toBe('Sala Example');
      expect(values.get('season.training_address')).toBe('Str. Example 1, Chișinău');
    });

    test(`3 (${locale}): cost.<region> from minor units, and the note when there is no amount`, () => {
      const values = seasonValues(FACTS, locale);
      expect(values.get('cost.americas')).toBe(expected.americas);
      expect(values.get('cost.americas.note')).toBe(expected.americasNote);
      // JPY has no fraction digits: 15000 minor units are 15000 yen.
      expect(values.get('cost.east')).toBe(expected.east);
      expect(values.has('cost.east.note')).toBe(false);
      expect(values.get('cost.west')).toBe(expected.west);
      expect(values.get('cost.west.note')).toBe(expected.west);
    });
  }

  test('3: 30000 USD is $300 in en, without the zeros of a whole amount', () => {
    expect(seasonValues(FACTS, 'en').get('cost.americas')).toBe('$300');
  });

  test('3: an amount that is not whole keeps its fraction', () => {
    const [cost] = FACTS.costs;
    if (cost === undefined) throw new Error('The facts have no cost');
    const values = seasonValues(
      { ...FACTS, costs: [{ ...cost, region: 'east', amountMinor: 30_050, currency: 'USD' }] },
      'en',
    );
    expect(values.get('cost.east')).toBe('$300.50');
  });

  test('3: cost and cost.note follow the region given, and are absent without one', () => {
    const americas = seasonValues(FACTS, 'en', { region: 'americas' });
    expect(americas.get('cost')).toBe('$300');
    expect(americas.get('cost.note')).toBe('Flight included');

    const west = seasonValues(FACTS, 'es', { region: 'west' });
    expect(west.get('cost')).toBe('Cantidad voluntaria');
    expect(west.get('cost.note')).toBe('Cantidad voluntaria');

    const none = seasonValues(FACTS, 'en');
    expect(none.has('cost')).toBe(false);
    expect(none.has('cost.note')).toBe(false);
  });

  test('3: no contact without contacts', () => {
    const values = seasonValues(FACTS, 'en', { region: 'east' });
    expect([...values.keys()].filter((name) => name.startsWith('contact'))).toEqual([]);
  });

  test('3: with contacts, contact.<region> and contact for the region given', () => {
    const values = seasonValues(
      { ...FACTS, contacts: [{ region: 'east', name: 'Sam Example' }] },
      'en',
      { region: 'east' },
    );
    expect(values.get('contact.east')).toBe('Sam Example');
    expect(values.get('contact')).toBe('Sam Example');
    expect(values.has('contact.west')).toBe(false);
  });

  test('3: a date, hour or text that is not set has no value', () => {
    const values = seasonValues(
      { ...FACTS, trainingDay: null, trainingHour: null, trainingVenue: null },
      'en',
    );
    expect(values.has('season.training_day')).toBe(false);
    expect(values.has('season.training_day.weekday')).toBe(false);
    expect(values.has('season.training_hour')).toBe(false);
    expect(values.has('season.training_venue')).toBe(false);
    expect(values.get('season.start')).toBe('18 July 2027');
  });

  // docs/slices/P1-22.md, P-297: what a season promises, and the age it says.
  test('3: the days a season promises and its stated age, each with no value while it is empty', () => {
    const names = [
      'season.answers_by',
      'season.contribution_due',
      'season.travel_due',
      'season.answers_by.weekday',
      'season.age',
    ];
    for (const name of names) {
      expect(isKnownVariable(name, REGIONS), name).toBe(true);
      expect(seasonValues(FACTS, 'en').has(name), name).toBe(false);
    }
    const promised = {
      ...FACTS,
      answersOn: '2027-06-10',
      contributionDueOn: '2027-06-30',
      travelDueOn: '2027-07-01',
      statedAge: 21,
    };
    const said = (locale: 'en' | 'ro' | 'es') =>
      names.map((name) => seasonValues(promised, locale).get(name));
    expect(said('en')).toEqual([
      '10 June 2027',
      '30 June 2027',
      '1 July 2027',
      'Thursday',
      '21 years',
    ]);
    expect(said('ro')).toEqual([
      '10 iunie 2027',
      '30 iunie 2027',
      '1 iulie 2027',
      'joi',
      '21 de ani',
    ]);
    expect(said('es').at(-1)).toBe('21 años');
    expect(isKnownVariable('season.lowest_age', REGIONS)).toBe(false);
  });

  test('3: minorToAmount counts by the currency fraction digits', () => {
    expect(minorToAmount(30000, 'USD')).toBe(300);
    expect(minorToAmount(15000, 'JPY')).toBe(15000);
    expect(minorToAmount(1234, 'KWD')).toBeCloseTo(1.234, 10);
    expect(minorToAmount(0, 'EUR')).toBe(0);
  });
});

describe('acceptance 4: resolveText', () => {
  test('4: replaces every variable, each time it appears', () => {
    const values = new Map([
      ['season.name', 'Example Mission 2027'],
      ['season.start', '18 July 2027'],
    ]);
    expect(
      resolveText('{season.name} starts on {season.start}. See you on {season.start}!', values),
    ).toBe('Example Mission 2027 starts on 18 July 2027. See you on 18 July 2027!');
  });

  test('4: a text with no variable is given back as it is, other braces included', () => {
    const values = new Map([['season.name', 'Example Mission 2027']]);
    expect(resolveText('Plain text', values)).toBe('Plain text');
    expect(resolveText('a { b {Season.start} { season } {season.name}', values)).toBe(
      'a { b {Season.start} { season } Example Mission 2027',
    );
  });

  test('4: null when one variable has no value', () => {
    const values = new Map([['season.name', 'Example Mission 2027']]);
    expect(resolveText('{season.name} starts on {season.start}', values)).toBeNull();
    expect(resolveText('{cost}', seasonValues(FACTS, 'en'))).toBeNull();
  });

  test('4: a value holding {, * or < is written as given and never resolved again', () => {
    const values = new Map([
      ['season.name', 'Example Mission 2027'],
      ['season.training_venue', '{season.name} *Hall* <b>Example</b> {cost.mars}'],
    ]);
    expect(resolveText('At {season.training_venue}.', values)).toBe(
      'At {season.name} *Hall* <b>Example</b> {cost.mars}.',
    );
  });

  test('4: a typed value from seasonValues is not resolved again', () => {
    const values = seasonValues({ ...FACTS, trainingVenue: 'Hall {season.year} <i>' }, 'en');
    expect(resolveText('Venue: {season.training_venue}', values)).toBe(
      'Venue: Hall {season.year} <i>',
    );
  });
});

// Added by the lead after the mutation checks of part 1 (docs/slices/P1-01.md, ruling 22): a season without
// a start hour starts at 10:00 (A-16), and `{season.start_hour}` says so, as the start instant counts it.
describe('the start hour of a season without one', () => {
  test.each(['en', 'ro', 'es'] as const)('is 10:00 in %s', (locale) => {
    const given = seasonValues({ ...FACTS, startHour: '10:00' }, locale).get('season.start_hour');
    expect(given).toBeDefined();
    expect(seasonValues({ ...FACTS, startHour: null }, locale).get('season.start_hour')).toBe(
      given,
    );
  });
});
