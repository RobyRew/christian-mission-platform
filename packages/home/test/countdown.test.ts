// Acceptance test 6 of docs/slices/P1-06.md: the countdown's figures, its sentence in the right plural form,
// and the start line in the season's zone (decision 8). Acceptance test 5 of docs/slices/P1-S2.md, for its part
// here: `startTime`, the hour and the zone the key dates share with the start line.
import { describe, expect, test } from 'vitest';

import { siteDateLocale } from '@platform/content/dates';
import { LOCALES, MESSAGES, translate, type Locale, type MessageKey } from '@platform/i18n';

import { countdownView, startLine, startTime } from '../src/countdown.ts';

/**
 * 10:00 in Bucharest on 5 July 2027 (summer time, UTC+3), a fixed instant. The hour a start day with no
 * start hour gives (A-16) is computed by the database and tested there (P1-01 test 16) and in the page's
 * integration test (test 22), not here (ruling 11).
 */
const STARTS_AT = new Date('2027-07-05T07:00:00Z');

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The moment that leaves `days`, `hours`, `minutes` and `seconds` until `STARTS_AT`. */
function before(days: number, hours = 0, minutes = 0, seconds = 0): Date {
  return new Date(
    STARTS_AT.getTime() - (days * DAY + hours * HOUR + minutes * MINUTE + seconds * SECOND),
  );
}

/** The form of `count` the messages hold: `.one`, `.few` or `.other` (a form they lack falls to `.other`). */
function formOf(locale: Locale, count: number): 'one' | 'few' | 'other' {
  const category = new Intl.PluralRules(locale).select(count);
  return category === 'one' || category === 'few' ? category : 'other';
}

function sentenceTemplate(locale: Locale, form: 'one' | 'few' | 'other'): string {
  const text = MESSAGES[locale][`home.countdown.sentence.${form}` as MessageKey];
  expect(text, `${locale} home.countdown.sentence.${form}`).toBeTypeOf('string');
  return text ?? '';
}

/** The sentence's text with every hole filled by the day count. */
function sentenceFor(locale: Locale, count: number): string {
  return sentenceTemplate(locale, formOf(locale, count)).replace(/\{\w+\}/g, String(count));
}

/** The zone's name as decision 8 has the server write it, at `instant`. */
function zoneName(locale: Locale, timeZone: string, instant: Date): string {
  const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'shortOffset' })
    .formatToParts(instant)
    .find((piece) => piece.type === 'timeZoneName');
  return part?.value ?? '';
}

describe('acceptance 6: countdownView, the figures', () => {
  test('gives days, hours, minutes and seconds as remaining gives them, the small units padded', () => {
    const view = countdownView(STARTS_AT, before(100, 3, 4, 5), 'en');
    expect(view).toMatchObject({ days: '100', hours: '03', minutes: '04', seconds: '05' });
  });

  test('pads nothing that already has two digits', () => {
    const view = countdownView(STARTS_AT, before(42, 23, 59, 58), 'ro');
    expect(view).toMatchObject({ days: '42', hours: '23', minutes: '59', seconds: '58' });
  });

  test('gives zeros, padded, when only part of a second is left', () => {
    const view = countdownView(STARTS_AT, new Date(STARTS_AT.getTime() - 400), 'es');
    expect(view).toMatchObject({ days: '0', hours: '00', minutes: '00', seconds: '00' });
  });

  test('counts elapsed time, so a moment between seconds rounds down', () => {
    const view = countdownView(STARTS_AT, new Date(before(1, 0, 0, 1).getTime() - 999), 'en');
    expect(view).toMatchObject({ days: '1', hours: '00', minutes: '00', seconds: '01' });
  });

  test('makes the day box as wide as the digits shown', () => {
    expect(countdownView(STARTS_AT, before(5), 'en')?.dayDigits).toBe(1);
    expect(countdownView(STARTS_AT, before(42), 'en')?.dayDigits).toBe(2);
    expect(countdownView(STARTS_AT, before(100), 'en')?.dayDigits).toBe(3);
    expect(countdownView(STARTS_AT, before(999, 23), 'en')?.dayDigits).toBe(3);
    expect(countdownView(STARTS_AT, before(1_000), 'en')?.dayDigits).toBe(4);
  });

  test('is null at the instant and past it', () => {
    expect(countdownView(STARTS_AT, STARTS_AT, 'en')).toBeNull();
    expect(countdownView(STARTS_AT, new Date(STARTS_AT.getTime() + 1), 'ro')).toBeNull();
    expect(countdownView(STARTS_AT, new Date(STARTS_AT.getTime() + 3 * DAY), 'es')).toBeNull();
  });
});

describe('acceptance 6: countdownView, the sentence', () => {
  test('Romanian holds three different forms', () => {
    const forms = new Set([
      sentenceTemplate('ro', 'one'),
      sentenceTemplate('ro', 'few'),
      sentenceTemplate('ro', 'other'),
    ]);
    expect(forms.size).toBe(3);
  });

  test('is in the right plural form for 1, 2, 19, 20, 21 and 100 days in ro', () => {
    const expected = { 1: 'one', 2: 'few', 19: 'few', 20: 'other', 21: 'other', 100: 'other' };
    for (const [count, form] of Object.entries(expected)) {
      const days = Number(count);
      expect(formOf('ro', days)).toBe(form);
      const sentence = countdownView(STARTS_AT, before(days, 5), 'ro')?.sentence;
      expect(sentence, `ro ${count}`).toBe(sentenceFor('ro', days));
      expect(sentence, `ro ${count}`).toContain(count);
    }
  });

  test('is in the right plural form for 1 and 2 days in en and es', () => {
    for (const locale of ['en', 'es'] as const) {
      expect(sentenceTemplate(locale, 'one'), locale).not.toBe(sentenceTemplate(locale, 'other'));
      const one = countdownView(STARTS_AT, before(1, 5), locale)?.sentence;
      const two = countdownView(STARTS_AT, before(2, 5), locale)?.sentence;
      expect(one, `${locale} 1`).toBe(sentenceFor(locale, 1));
      expect(two, `${locale} 2`).toBe(sentenceFor(locale, 2));
      expect(two, `${locale} 2`).toContain('2');
    }
  });

  test('changes with the day count only, not with the hours, minutes or seconds', () => {
    const one = countdownView(STARTS_AT, before(20, 1, 2, 3), 'ro')?.sentence;
    const other = countdownView(STARTS_AT, before(20, 22, 58, 1), 'ro')?.sentence;
    expect(one).toBe(other);
    expect(countdownView(STARTS_AT, before(21, 1), 'ro')?.sentence).not.toBe(one);
  });
});

describe('acceptance 6: startLine', () => {
  test("names the season's zone, in en, ro and es", () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const line = startLine(STARTS_AT, 'Europe/Bucharest', locale);
      const zone = zoneName(locale, 'Europe/Bucharest', STARTS_AT);
      expect(zone, locale).toBe('GMT+3');
      expect(line, locale).toContain(zone);
    }
  });

  test("writes the start's hour in the season's zone: 07:00 UTC in July as 10:00 in Bucharest", () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const line = startLine(STARTS_AT, 'Europe/Bucharest', locale);
      expect(line, locale).toContain('10:00');
    }
  });

  test("writes the day and the month of the start in the season's zone", () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const month = new Intl.DateTimeFormat(locale, {
        month: 'long',
        timeZone: 'Europe/Bucharest',
      }).format(STARTS_AT);
      const line = startLine(STARTS_AT, 'Europe/Bucharest', locale);
      expect(line.toLowerCase(), locale).toContain(month.toLowerCase());
      expect(line, locale).toMatch(/\b5\b/);
    }
  });

  test('follows the zone it is given, not the zone of the server', () => {
    const line = startLine(STARTS_AT, 'America/Mexico_City', 'ro');
    expect(line).toContain(zoneName('ro', 'America/Mexico_City', STARTS_AT));
    expect(line).toContain('GMT-6');
    expect(line).toMatch(/\b0?1:00\b/);
    expect(line).not.toContain('10:00');
  });

  test("writes the day of the season's zone when it differs from the day in UTC", () => {
    // 22:30 UTC on 4 July is 01:30 on 5 July in Bucharest.
    const late = new Date('2027-07-04T22:30:00Z');
    const line = startLine(late, 'Europe/Bucharest', 'en');
    expect(line).toMatch(/\b5\b/);
    expect(line).not.toMatch(/\b4\b/);
    expect(line).toMatch(/\b0?1:30\b/);
  });
});

describe('P1-S2, decision 7: startTime', () => {
  test("gives 10:00 and GMT+3 for 07:00 UTC in July in the season's zone, in en, ro and es", () => {
    for (const locale of LOCALES) {
      const { time, zone } = startTime(STARTS_AT, 'Europe/Bucharest', locale);
      expect(time, locale).toMatch(/^10:00(\s?AM)?$/);
      expect(zone, locale).toBe('GMT+3');
    }
  });

  test('gives the offset at the instant, not a fixed one: 10:00 in January is GMT+2', () => {
    const winter = new Date('2027-01-11T08:00:00Z');
    for (const locale of LOCALES) {
      const { time, zone } = startTime(winter, 'Europe/Bucharest', locale);
      expect(time, locale).toContain('10:00');
      expect(zone, locale).toBe('GMT+2');
    }
  });

  test('follows the zone it is given', () => {
    const { time, zone } = startTime(STARTS_AT, 'America/Mexico_City', 'ro');
    expect(time).toMatch(/^0?1:00$/);
    expect(zone).toBe('GMT-6');
  });

  test('gives the time and the zone the start line writes, which keeps its text', () => {
    for (const locale of LOCALES) {
      for (const timeZone of ['Europe/Bucharest', 'America/Mexico_City']) {
        const date = new Intl.DateTimeFormat(siteDateLocale(locale), {
          dateStyle: 'long',
          timeZone,
        }).format(STARTS_AT);
        expect(startLine(STARTS_AT, timeZone, locale), `${locale} ${timeZone}`).toBe(
          translate(locale, 'home.countdown.startsZone', {
            date,
            ...startTime(STARTS_AT, timeZone, locale),
          }),
        );
      }
    }
    // The line as it was before `startTime`, written out.
    expect(startLine(STARTS_AT, 'Europe/Bucharest', 'en').replace(/\s/g, ' ')).toBe(
      'Starts 5 July 2027 at 10:00 (GMT+3)',
    );
    expect(startLine(STARTS_AT, 'Europe/Bucharest', 'ro')).toBe(
      'Începe pe 5 iulie 2027, la ora 10:00 (GMT+3)',
    );
  });
});
