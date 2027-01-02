/**
 * What is pure in the pages of what was sent (docs/slices/P1-12.md, part 3): the day a moment falls on in the
 * season's zone, the status of a failure by its code, and what the sentences say in each language (rulings
 * 75, 77 and 78). The pages are read over HTTP in application.integration.test.ts.
 */
import { describe, expect, test } from 'vitest';

import {
  LOCALES,
  type Locale,
  type MessageKey,
  translate,
} from '../../../packages/i18n/src/index.ts';
import { dayOfMoment } from '../src/components/application/days.ts';
import { failureStatus } from '../src/components/application/failure.ts';

describe('the day of a moment', () => {
  test("is the one it falls on in the season's zone", () => {
    const moment = '2026-03-04T23:30:00.000Z';
    expect(dayOfMoment(moment, 'en', 'UTC')).toBe('4 March 2026');
    expect(dayOfMoment(moment, 'en', 'Pacific/Kiritimati')).toBe('5 March 2026');
    expect(dayOfMoment('2026-03-04T03:30:00.000Z', 'en', 'America/Lima')).toBe('3 March 2026');
  });

  test('a text that is no moment gives no day', () => {
    expect(dayOfMoment('', 'en', 'UTC')).toBe('');
  });
});

describe('the status of a failure', () => {
  const failure = (code?: string): Error =>
    Object.assign(new Error('An invented failure'), code === undefined ? {} : { code });

  test.each(['ECONNREFUSED', '08006', '53300', '57P01'])('%s is 503', (code) => {
    expect(failureStatus(failure(code))).toBe(503);
  });

  test('a fault of the statement, and a failure without a code, are 500', () => {
    expect(failureStatus(failure('23505'))).toBe(500);
    expect(failureStatus(failure())).toBe(500);
  });
});

describe('what the sentences say, in each language', () => {
  /** Fails unless each text of `keys` holds the words of its language. */
  function expectWords(keys: readonly MessageKey[], words: Readonly<Record<Locale, RegExp>>): void {
    for (const locale of LOCALES) {
      for (const key of keys)
        expect(translate(locale, key), `${key} in ${locale}`).toMatch(words[locale]);
    }
  }

  test('ruling 78: the decision is told by email too, and nothing is said of when', () => {
    const keys = ['applicationPage.next.submitted'] as const;
    expectWords(keys, { en: /email/, ro: /email/, es: /correo/ });
    // The public site may say a term, which this service does not hold: "no set date" stood against it.
    expectWords(keys, {
      en: /^(?!.*\bdate\b)/,
      // `\b` ends no word at a letter such as "ă".
      ro: /^(?!.*\bdat[ăe](?!\p{L}))/u,
      es: /^(?!.*\bfecha\b)/,
    });
  });

  test('the form says no duration, which the public site says in its own words', () => {
    expectWords(['applyOne.lead'], {
      en: /^(?!.*minute)/i,
      ro: /^(?!.*minut)/i,
      es: /^(?!.*minuto)/i,
    });
  });

  test('ruling 78: a withdrawal is put right by the team, before it and after it', () => {
    expectWords(['applicationPage.withdraw.warning', 'applicationPage.next.withdrawn'], {
      en: /the team/,
      ro: /echipa|echipei/,
      es: /el equipo|al equipo/,
    });
  });

  test('rulings 75 and 78: wherever there may be no email, the team asks by phone or on paper', () => {
    expectWords(
      [
        'applicationPage.guardian.notAsked',
        'applicationPage.guardian.noEmail',
        'applicationPage.guardian.undelivered',
        'applicationPage.guardian.limitAll',
        'applicationPage.guardian.limitRefused',
        'applicationPage.done.noEmail',
      ],
      { en: /by phone or on paper/, ro: /la telefon sau pe hârtie/, es: /por teléfono o en papel/ },
    );
  });

  test('ruling 77: the rules have one name on the form, the status page and the page of the guardian', () => {
    expectWords(
      [
        'apply.field.consents.conduct.label',
        'applyOne.field.rules',
        'applyPage.consent.conduct.title',
        'applyPage.consent.conduct.title',
        'applicationPage.rules',
        'guardian.rules.title',
        'guardian.rules.link',
        'consent.guardian_rules.text',
      ],
      {
        en: /participation rules/i,
        ro: /regulile de participare/i,
        es: /normas de participación/i,
      },
    );
  });
});
