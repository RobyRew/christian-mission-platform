// The letter beside the words of an automatic email (src/components/email-templates/letter.ts; docs/slices/P1-22.md,
// section 3.9) is put together by its own small code, which the browser runs while somebody types. These tests hold it to
// what is sent: `renderPreview` and `renderLayout` of packages/email, for every email of the list in each language, with
// the standard words and with words somebody wrote; and the sentences with the days of a season to `promisesOf` of
// packages/apply. Every name and text is invented.
import { describe, expect, test } from 'vitest';

import { promisesOf } from '../../../packages/apply/src/promises.ts';
import { renderLayout } from '@platform/email/layout';
import {
  type TemplateKey,
  TEMPLATES,
  type TemplateValues,
} from '@platform/email/templates/catalogue';
import { renderPreview, type TemplateSettings } from '@platform/email/templates/render';
import type { Override } from '@platform/email/templates/store';
import { type Locale, LOCALES } from '@platform/i18n';

import {
  lacking,
  letterOf,
  plainOf,
  textOf,
  wordsIn,
} from '../src/components/email-templates/letter.ts';
import {
  defaultValues,
  lettersOf,
  overrideValues,
  promisedBy,
  sampleValues,
} from '../src/components/email-templates/load.ts';
import { listedKeys, ORGANISATION_LEVEL } from '../src/components/email-templates/paths.ts';
import type { Values } from '../src/components/staff/form.ts';

import { settingsSeason } from './support/season-settings-world.ts';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
  appOrigin: 'https://app.example.org',
};
/** Its days are far off, so that the sentences about them stand whatever today is. */
const SEASON = settingsSeason({
  answersOn: '2098-06-24',
  contributionDueOn: '2098-07-01',
  travelDueOn: '2098-07-20',
});
const KEYS = listedKeys(ORGANISATION_LEVEL);

/** The letter of `values` as the page draws it. */
function drawn(key: TemplateKey, locale: Locale, values: Values) {
  const { fill, defaults } = lettersOf(TEMPLATES[key], SEASON, SETTINGS)[locale];
  const letter = letterOf(
    wordsIn(locale, (name) => values[name] ?? '', defaults),
    fill,
  );
  return {
    subject: textOf(letter.subject),
    preheader: letter.preheader === undefined ? undefined : textOf(letter.preheader),
    plain: plainOf(letter, fill),
  };
}

/** The same email as it is sent, with the same people. */
function sent(key: TemplateKey, locale: Locale, override?: Override) {
  const values = sampleValues(TEMPLATES[key], locale, SEASON, SETTINGS.orgName);
  const { message, layout } = renderPreview(
    key,
    locale,
    values as unknown as TemplateValues<typeof key>,
    SETTINGS,
    override,
  );
  const { text } = renderLayout({
    ...layout,
    paragraphs: [...layout.paragraphs, ...promisedBy(SEASON, key, locale)],
  });
  return { subject: message.subject, preheader: layout.preheader, plain: text };
}

describe('the letter reads as the email that is sent', () => {
  test.each(KEYS)('%s with the standard words, in the three languages', (key) => {
    for (const locale of LOCALES) {
      expect(drawn(key, locale, defaultValues(key))).toEqual(sent(key, locale));
    }
  });

  const written: Override = {
    key: 'guardian.consent_request',
    seasonId: null,
    subject: { en: 'A question about {season}', ro: 'O întrebare despre {season}' },
    preheader: { en: 'From {organisation}' },
    heading: { en: 'Hello {guardianName}', es: 'Hola, {guardianName}' },
    paragraphs: [
      { en: 'It is about {applicantName}.', ro: 'Este vorba despre {applicantName}.' },
      { en: 'Nothing happens without you.' },
    ],
    action: { en: 'Read it' },
    updatedAt: new Date('2027-05-20T08:15:00Z'),
  };
  const accepted: Override = {
    key: 'application.accepted',
    seasonId: null,
    heading: { en: 'Hello {givenName}' },
    paragraphs: [{ en: 'You have a place in {season}.', es: 'Tienes una plaza en {season}.' }],
    updatedAt: new Date('2027-05-20T08:15:00Z'),
  };

  test.each([written, accepted])(
    '$key with words somebody wrote, English where a translation is missing',
    (override) => {
      const { key } = override;
      for (const locale of LOCALES) {
        expect(drawn(key, locale, overrideValues(override))).toEqual(sent(key, locale, override));
      }
    },
  );

  test('a long name of the season is cut in the subject and whole in the letter, as in the email', () => {
    const long = 'A season with a very long name '.repeat(4).trim();
    const { fill, defaults } = lettersOf(
      TEMPLATES['application.accepted'],
      { ...SEASON, name: { en: long } },
      SETTINGS,
    ).en;
    const letter = letterOf(
      wordsIn('en', (name) => defaultValues('application.accepted')[name] ?? '', defaults),
      fill,
    );
    expect(textOf(letter.subject)).not.toContain(long);
    expect(textOf(letter.subject)).toContain('…');
    expect(plainOf(letter, fill)).toContain(long);
  });
});

describe('what a letter fills in', () => {
  test('stands apart from the words, and a name nobody knows stands as it was written', () => {
    const { fill, defaults } = lettersOf(TEMPLATES['application.accepted'], SEASON, SETTINGS).en;
    const values: Values = { 'heading.en': '{givenName}, hello {team}', 'paragraphs.0.en': 'Text' };
    const { heading } = letterOf(
      wordsIn('en', (name) => values[name] ?? '', defaults),
      fill,
    );
    expect(heading).toEqual([
      { text: 'Sam', filled: true },
      { text: ', hello {team}', filled: false },
    ]);
  });

  test('a language lacks what is written in English and not in it', () => {
    const values: Values = {
      'heading.en': 'Hello',
      'heading.ro': 'Bună',
      'paragraphs.0.en': 'Text',
      'paragraphs.1.es': 'Un texto que no está en inglés',
    };
    const given = (name: string): string => values[name] ?? '';
    expect(['en', 'ro', 'es'].map((each) => lacking(each, given))).toEqual([0, 1, 2]);
  });
});

describe('the days a season promises, in the letter as in the email', () => {
  /** Answers the statement of `promisesOf` from the days of a season, as Postgres does on `today`. */
  const answering = (season: typeof SEASON, today: string) => ({
    query: () => {
      const day = (value: string | null): string | null =>
        value !== null && value >= today ? value : null;
      const row = {
        answers: day(season.answersOn),
        contribution: day(season.contributionDueOn),
        travel: day(season.travelDueOn),
      };
      return Promise.resolve({ rows: [row], rowCount: 1 });
    },
  });

  test.each([
    ['all of them to come', SEASON, '2027-06-14'],
    ['one that has gone by', { ...SEASON, contributionDueOn: '2027-06-13' }, '2027-06-14'],
    ['one that is today', { ...SEASON, contributionDueOn: '2027-06-14' }, '2027-06-14'],
    ['none named', settingsSeason({ answersOn: null, contributionDueOn: null }), '2027-06-14'],
  ])('%s', async (_name, season, today) => {
    const now = new Date(`${today}T09:00:00Z`);
    for (const key of KEYS) {
      for (const locale of LOCALES) {
        const sentences = await promisesOf(answering(season, today), {
          key,
          season: season.id,
          locale,
        });
        expect(promisedBy(season, key, locale, now)).toEqual(sentences);
      }
    }
  });

  test('the confirmation of an application says by when the answer comes', () => {
    expect(promisedBy(SEASON, 'application.received', 'en')).toEqual([
      'You hear from us by 24 June 2098.',
    ]);
  });

  // docs/slices/P1-24.md, section 2, rule 1: an answer names no team, village or leader.
  test('an acceptance has no place for a team, a village or a leader', () => {
    expect(TEMPLATES['application.accepted'].holes).toEqual([
      'givenName',
      'season',
      'organisation',
    ]);
  });
});
