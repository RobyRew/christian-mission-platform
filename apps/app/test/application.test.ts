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
    expect(dayOfMoment(moment, 'en', 'UTC')).toBe('March 4, 2026');
    expect(dayOfMoment(moment, 'en', 'Pacific/Kiritimati')).toBe('March 5, 2026');
    expect(dayOfMoment('2026-03-04T03:30:00.000Z', 'en', 'America/Lima')).toBe('March 3, 2026');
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

  test('ruling 78: a draft that cannot be sent is deleted ninety days after registration closes', () => {
    const days = { en: /deleted 90 days/, ro: /șterge la 90 de zile/, es: /elimina 90 días/ };
    expectWords(['applicationPage.send.closed', 'applicationPage.refused.closed'], days);
  });

  test('ruling 78: the decision is told by email too, and no date is promised', () => {
    const keys = ['applicationPage.next.submitted', 'applicationPage.next.in_review'] as const;
    expectWords(keys, { en: /email/, ro: /email/, es: /correo/ });
    expectWords(keys, { en: /no set date/, ro: /Nu există o dată/, es: /No hay una fecha/ });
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
        'applicationPage.done.noEmail',
      ],
      { en: /by phone or on paper/, ro: /la telefon sau pe hârtie/, es: /por teléfono o en papel/ },
    );
  });

  test('ruling 77: the rules have one name on the step, the status page and the page of the guardian', () => {
    expectWords(
      [
        'apply.field.consents.conduct.label',
        'applyPage.consent.conduct.title',
        'applyPage.consent.conduct',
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
