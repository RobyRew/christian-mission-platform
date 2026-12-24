/**
 * The field rules of the two forms (docs/slices/P1-09.md, decisions 6 and 7, "The pieces": `fields.ts`,
 * acceptance test 1), with the lead's rulings ("As built: part 1", 6): a phone with a character outside its
 * set and an address over 254 characters are `address`; a missing or blank route is `general`; a country is
 * one of the list exactly as listed; a site detail is `blank` only when the site is `other`.
 *
 * Every value is invented. The long values are Romanian words with their diacritics (one code point each in
 * NFC, two bytes in UTF-8), cut to the exact number of code points a limit allows.
 */
import { describe, expect, test } from 'vitest';

import { COUNTRIES } from '@platform/i18n/countries';

import { checkLocation, checkMessage, LIMITS, OTHER_COUNTRY } from '../src/fields.ts';

const ROUTES = ['general', 'director'] as const;

/** Invented Romanian words with every diacritic of the language, repeated as long as needed. */
const WORDS = 'Știință țărănească îndrăzneață, câmpie înflorită și pâine caldă ';

/** The code points of a text: every character here is one code point, none an emoji sequence. */
function pointsOf(text: string): string[] {
  return Array.from(text);
}

/** A one-line Romanian text of exactly `count` code points that ends with a letter. */
function romanian(count: number): string {
  const points: string[] = [];
  while (points.length < count) points.push(...pointsOf(WORDS));
  const text = points.slice(0, count);
  // A space or a comma at the end would be trimmed or read as a different text: end with a letter.
  text[count - 1] = 'ă';
  return text.join('');
}

/** A text of exactly `count` code points over several lines, each line a Romanian phrase. */
function romanianLines(count: number): string {
  const points = pointsOf(romanian(count));
  for (let index = 40; index < count - 1; index += 41) points[index] = '\n';
  return points.join('');
}

function codePoints(text: string): number {
  return pointsOf(text).length;
}

const MESSAGE = {
  name: 'Ioana Exemplescu',
  email: 'ioana.exemplescu@example.org',
  route: 'general',
  body: 'Bună ziua, aș dori să aflu mai multe despre tabăra de vară.',
};

const LOCATION = {
  name: 'Mihai Exemplaru',
  email: 'mihai.exemplaru@example.org',
  phone: '+40 (21) 555-01.23',
  country: 'RO',
  region: 'Exemplu de Sus',
  place: 'Satul Exemplu',
  site: 'school',
  siteDetail: '',
  aim: 'O săptămână de jocuri și povestiri pentru cei mici din sat.',
  reason: 'Școala are o curte mare și nu există nicio tabără în apropiere.',
};

function message(change: Record<string, string>): Record<string, string> {
  return { ...MESSAGE, ...change };
}

function location(change: Record<string, string>): Record<string, string> {
  return { ...LOCATION, ...change };
}

/** The input without the named keys, as a form posts when a field is missing. */
function without(input: Record<string, string>, ...keys: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !keys.includes(key)));
}

describe('test 1: the helpers of this file', () => {
  test('cut Romanian texts to the exact number of code points, diacritics counted once', () => {
    expect(codePoints(romanian(80))).toBe(80);
    expect(codePoints(romanianLines(4000))).toBe(4000);
    expect(romanian(80)).toMatch(/[șțăîâ]/u);
    expect(romanian(80).normalize('NFC')).toBe(romanian(80));
    expect(romanianLines(4000)).toContain('\n');
    expect(romanian(80).trim()).toBe(romanian(80));
  });
});

describe('test 1: LIMITS', () => {
  test('are the figures of decisions 6 and 7', () => {
    expect(LIMITS).toEqual({
      name: 80,
      body: [10, 4000],
      region: 80,
      place: 120,
      siteDetail: 200,
      aim: [10, 2000],
      reason: [10, 2000],
      phone: [6, 24],
    });
  });
});

describe('test 1: checkMessage accepts what decision 6 allows', () => {
  test('takes a plain message and gives its fields', () => {
    expect(checkMessage(MESSAGE, ROUTES)).toEqual({ fields: MESSAGE });
  });

  test('takes the longest Romanian name (80) and body (4,000, several lines) at their limits', () => {
    const name = romanian(80);
    const body = romanianLines(4000);
    expect(checkMessage(message({ name, body }), ROUTES)).toEqual({
      fields: { ...MESSAGE, name, body },
    });
  });

  test('takes a body of 10 code points, the shortest allowed', () => {
    const body = romanian(10);
    expect(checkMessage(message({ body }), ROUTES)).toEqual({ fields: { ...MESSAGE, body } });
  });

  test('takes a listed route other than general', () => {
    expect(checkMessage(message({ route: 'director' }), ROUTES)).toEqual({
      fields: { ...MESSAGE, route: 'director' },
    });
  });

  test('reads a missing or blank route as general', () => {
    const general = { fields: { ...MESSAGE, route: 'general' } };
    expect(checkMessage(without(MESSAGE, 'route'), ROUTES)).toEqual(general);
    expect(checkMessage(message({ route: '' }), ROUTES)).toEqual(general);
    expect(checkMessage(message({ route: '   ' }), ROUTES)).toEqual(general);
  });

  test('lower-cases an address with capitals, which then passes', () => {
    expect(checkMessage(message({ email: 'Ioana.Exemplescu@Example.ORG' }), ROUTES)).toEqual({
      fields: MESSAGE,
    });
  });

  test('keeps a lone "<" that starts no tag: "a < b"', () => {
    expect(checkMessage(message({ name: 'a < b', body: 'Cât face a < b, oare?' }), ROUTES)).toEqual(
      { fields: { ...MESSAGE, name: 'a < b', body: 'Cât face a < b, oare?' } },
    );
  });

  test('trims the ends of each text', () => {
    expect(
      checkMessage(
        message({ name: '  Ioana Exemplescu ', body: `\n ${MESSAGE.body}  \n` }),
        ROUTES,
      ),
    ).toEqual({ fields: MESSAGE });
  });
});

describe('test 1: checkMessage refuses what decision 6 does not allow', () => {
  test('a name or a body one code point over its limit', () => {
    expect(checkMessage(message({ name: romanian(81) }), ROUTES)).toEqual({
      errors: [{ field: 'name', code: 'too_long' }],
    });
    expect(checkMessage(message({ body: romanianLines(4001) }), ROUTES)).toEqual({
      errors: [{ field: 'body', code: 'too_long' }],
    });
  });

  test('a body of 9 code points', () => {
    expect(checkMessage(message({ body: romanian(9) }), ROUTES)).toEqual({
      errors: [{ field: 'body', code: 'too_short' }],
    });
  });

  test.each(['name', 'email', 'body'])('a blank or missing %s', (field) => {
    const blank = { errors: [{ field, code: 'blank' }] };
    expect(checkMessage(message({ [field]: '' }), ROUTES)).toEqual(blank);
    expect(checkMessage(message({ [field]: ' \n ' }), ROUTES)).toEqual(blank);
    expect(checkMessage(without(MESSAGE, field), ROUTES)).toEqual(blank);
  });

  test('the start of a tag', () => {
    expect(checkMessage(message({ name: 'Ioana <b>Exemplescu</b>' }), ROUTES)).toEqual({
      errors: [{ field: 'name', code: 'markup' }],
    });
    expect(
      checkMessage(message({ body: 'Bună ziua, <b>vă rog</b> să-mi scrieți.' }), ROUTES),
    ).toEqual({ errors: [{ field: 'body', code: 'markup' }] });
  });

  test('a control character', () => {
    expect(checkMessage(message({ name: 'Ioana\u0007Exemplescu' }), ROUTES)).toEqual({
      errors: [{ field: 'name', code: 'control_character' }],
    });
    expect(checkMessage(message({ body: `${MESSAGE.body}\u0000` }), ROUTES)).toEqual({
      errors: [{ field: 'body', code: 'control_character' }],
    });
  });

  test('a line break in the name, which is one line', () => {
    expect(checkMessage(message({ name: 'Ioana\nExemplescu' }), ROUTES)).toEqual({
      errors: [{ field: 'name', code: 'control_character' }],
    });
  });

  test('a direction control', () => {
    expect(checkMessage(message({ name: 'Ioana ‮Exemplescu' }), ROUTES)).toEqual({
      errors: [{ field: 'name', code: 'control_character' }],
    });
    expect(checkMessage(message({ body: `${MESSAGE.body} ⁦text⁩` }), ROUTES)).toEqual({
      errors: [{ field: 'body', code: 'control_character' }],
    });
  });

  test('an address with a letter outside ASCII', () => {
    expect(checkMessage(message({ email: 'ioană@example.org' }), ROUTES)).toEqual({
      errors: [{ field: 'email', code: 'address' }],
    });
    // The Kelvin sign lower-cases to an ASCII "k": it is refused, not folded into another address.
    expect(checkMessage(message({ email: 'Kate@example.org' }), ROUTES)).toEqual({
      errors: [{ field: 'email', code: 'address' }],
    });
  });

  test('an address out of form', () => {
    for (const email of ['ioana.example.org', 'ioana@', '@example.org', 'ioana @example.org']) {
      expect(checkMessage(message({ email }), ROUTES), email).toEqual({
        errors: [{ field: 'email', code: 'address' }],
      });
    }
  });

  test('an address over 254 characters, and takes one of 254', () => {
    const domain = '@example.org';
    const longest = `${'a'.repeat(254 - domain.length)}${domain}`;
    expect(longest).toHaveLength(254);
    expect(checkMessage(message({ email: longest }), ROUTES)).toEqual({
      fields: { ...MESSAGE, email: longest },
    });
    expect(checkMessage(message({ email: `a${longest}` }), ROUTES)).toEqual({
      errors: [{ field: 'email', code: 'address' }],
    });
  });

  test('a route that is not listed', () => {
    for (const route of ['treasurer', 'location', 'General']) {
      expect(checkMessage(message({ route }), ROUTES), route).toEqual({
        errors: [{ field: 'route', code: 'choice' }],
      });
    }
  });

  test('names each field at fault together', () => {
    const result = checkMessage(
      { name: '', email: 'nu-este-adresa', route: 'x', body: 'scurt' },
      ROUTES,
    );
    expect('errors' in result).toBe(true);
    if (!('errors' in result)) return;
    expect([...result.errors].sort((a, b) => a.field.localeCompare(b.field))).toEqual([
      { field: 'body', code: 'too_short' },
      { field: 'email', code: 'address' },
      { field: 'name', code: 'blank' },
      { field: 'route', code: 'choice' },
    ]);
  });
});

describe('test 1: checkLocation accepts what decision 7 allows', () => {
  test('takes a plain proposal and gives its fields, the phone as typed', () => {
    const result = checkLocation(LOCATION);
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields).toMatchObject({
      name: LOCATION.name,
      email: LOCATION.email,
      phone: '+40 (21) 555-01.23',
      country: 'RO',
      region: LOCATION.region,
      place: LOCATION.place,
      site: 'school',
      aim: LOCATION.aim,
      reason: LOCATION.reason,
    });
    expect(result.fields.siteDetail).toBeUndefined();
  });

  test('takes the longest Romanian values at each limit', () => {
    const values = {
      name: romanian(80),
      region: romanian(80),
      place: romanian(120),
      site: 'other',
      siteDetail: romanian(200),
      aim: romanianLines(2000),
      reason: romanianLines(2000),
      phone: '+40 (21) 555 01 23 45 67',
    };
    expect(values.phone).toHaveLength(24);
    const result = checkLocation(location(values));
    expect(result).toEqual({
      fields: { ...LOCATION, ...values },
    });
  });

  test('takes the shortest aim and reason (10) and phone (6)', () => {
    const values = { aim: romanian(10), reason: romanian(10), phone: '555012' };
    const result = checkLocation(location(values));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields).toMatchObject(values);
  });

  test('takes a proposal without its optional phone, region and site detail', () => {
    const result = checkLocation(without(LOCATION, 'phone', 'region', 'siteDetail'));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields.phone).toBeUndefined();
    expect(result.fields.region).toBeUndefined();
    expect(result.fields.siteDetail).toBeUndefined();
    expect(result.fields.place).toBe(LOCATION.place);
  });

  test('trims the phone and stores it otherwise as typed', () => {
    const result = checkLocation(location({ phone: '  +40 21 555 0123 ' }));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields.phone).toBe('+40 21 555 0123');
  });

  test.each(['school', 'church', 'yard'])('takes the site %s without a description', (site) => {
    const result = checkLocation(location({ site, siteDetail: '' }));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields.site).toBe(site);
  });

  test('takes every country of COUNTRIES, as listed', () => {
    for (const country of COUNTRIES) {
      const result = checkLocation(location({ country }));
      expect('fields' in result, country).toBe(true);
    }
  });

  test('lower-cases an address with capitals, which then passes', () => {
    const result = checkLocation(location({ email: 'Mihai.Exemplaru@EXAMPLE.org' }));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields.email).toBe('mihai.exemplaru@example.org');
  });

  test('keeps "a < b" in the aim', () => {
    const aim = 'Mai mulți cei mici: a < b, dar b < c.';
    const result = checkLocation(location({ aim }));
    expect('fields' in result).toBe(true);
    if (!('fields' in result)) return;
    expect(result.fields.aim).toBe(aim);
  });
});

describe('the form of five steps: one text, and a country of a chip or of the list', () => {
  test('a proposal without a reason is taken, and has none', () => {
    for (const input of [without(LOCATION, 'reason'), location({ reason: '  ' })]) {
      const result = checkLocation(input);
      expect('fields' in result).toBe(true);
      if (!('fields' in result)) return;
      expect(result.fields.aim).toBe(LOCATION.aim);
      expect('reason' in result.fields).toBe(false);
    }
  });

  test('a reason of a form drawn before is still taken whole', () => {
    const result = checkLocation(LOCATION);
    expect('fields' in result && result.fields.reason).toBe(LOCATION.reason);
  });

  test('another country is the one of the list, held to the same rule', () => {
    const other = (countryOther: string) =>
      checkLocation(location({ country: OTHER_COUNTRY, countryOther }));
    const taken = other('DE');
    expect('fields' in taken && taken.fields.country).toBe('DE');
    expect(other('')).toEqual({ errors: [{ field: 'country', code: 'blank' }] });
    expect(other('ZZ')).toEqual({ errors: [{ field: 'country', code: 'choice' }] });
  });

  test('the list says nothing while a chip is chosen', () => {
    const result = checkLocation(location({ country: 'RO', countryOther: 'DE' }));
    expect('fields' in result && result.fields.country).toBe('RO');
  });

  test('the faults come in the order the form asks', () => {
    const result = checkLocation({ site: 'other' });
    expect('errors' in result && result.errors.map((error) => error.field)).toEqual([
      'siteDetail',
      'country',
      'place',
      'aim',
      'name',
      'email',
    ]);
  });
});

describe('test 1: checkLocation refuses what decision 7 does not allow', () => {
  test.each([
    ['name', 81],
    ['region', 81],
    ['place', 121],
    ['aim', 2001],
    ['reason', 2001],
  ] as const)('a %s one code point over its limit', (field, count) => {
    expect(checkLocation(location({ [field]: romanian(count) }))).toEqual({
      errors: [{ field, code: 'too_long' }],
    });
  });

  test('a site description one code point over its limit', () => {
    expect(checkLocation(location({ site: 'other', siteDetail: romanian(201) }))).toEqual({
      errors: [{ field: 'siteDetail', code: 'too_long' }],
    });
  });

  test('an aim or a reason of 9 code points', () => {
    expect(checkLocation(location({ aim: romanian(9) }))).toEqual({
      errors: [{ field: 'aim', code: 'too_short' }],
    });
    expect(checkLocation(location({ reason: romanian(9) }))).toEqual({
      errors: [{ field: 'reason', code: 'too_short' }],
    });
  });

  test('a phone of 5 or of 25 characters', () => {
    expect(checkLocation(location({ phone: '55501' }))).toEqual({
      errors: [{ field: 'phone', code: 'too_short' }],
    });
    expect(checkLocation(location({ phone: '+40 (21) 555 01 23 45 678' }))).toEqual({
      errors: [{ field: 'phone', code: 'too_long' }],
    });
  });

  test('a phone with a letter or another character outside its set', () => {
    for (const phone of ['+40 21 555 O123', '021 555 0123 ext', '021/555/0123', '021 555 0123#']) {
      expect(checkLocation(location({ phone })), phone).toEqual({
        errors: [{ field: 'phone', code: 'address' }],
      });
    }
  });

  test.each(['name', 'email', 'country', 'place', 'site', 'aim'])(
    'a blank or missing %s',
    (field) => {
      const blank = { errors: [{ field, code: 'blank' }] };
      expect(checkLocation(location({ [field]: '' }))).toEqual(blank);
      expect(checkLocation(without(LOCATION, field))).toEqual(blank);
    },
  );

  test('site other without a description, blank or missing', () => {
    const blank = { errors: [{ field: 'siteDetail', code: 'blank' }] };
    expect(checkLocation(location({ site: 'other', siteDetail: '' }))).toEqual(blank);
    expect(checkLocation(location({ site: 'other', siteDetail: '   ' }))).toEqual(blank);
    expect(checkLocation(without(location({ site: 'other' }), 'siteDetail'))).toEqual(blank);
  });

  test('a site that is not one of the four', () => {
    for (const site of ['castle', 'School', 'OTHER']) {
      expect(checkLocation(location({ site })), site).toEqual({
        errors: [{ field: 'site', code: 'choice' }],
      });
    }
  });

  test('a country not in COUNTRIES, or not written as listed', () => {
    for (const country of ['XK', 'EU', 'YU', 'ZZ', 'ro', 'Ro', 'ROU', 'Romania']) {
      expect(COUNTRIES).not.toContain(country);
      expect(checkLocation(location({ country })), country).toEqual({
        errors: [{ field: 'country', code: 'choice' }],
      });
    }
  });

  test('an address with a letter outside ASCII', () => {
    expect(checkLocation(location({ email: 'mihaî@example.org' }))).toEqual({
      errors: [{ field: 'email', code: 'address' }],
    });
  });

  test('the start of a tag, a control character and a direction control', () => {
    expect(checkLocation(location({ place: 'Satul <i>Exemplu</i>' }))).toEqual({
      errors: [{ field: 'place', code: 'markup' }],
    });
    expect(checkLocation(location({ region: 'Exemplu\u001bSus' }))).toEqual({
      errors: [{ field: 'region', code: 'control_character' }],
    });
    expect(checkLocation(location({ reason: `${LOCATION.reason}‭` }))).toEqual({
      errors: [{ field: 'reason', code: 'control_character' }],
    });
  });
});
