/**
 * What a season promises, in the emails (docs/slices/P1-22.md, P-297): the paragraphs that follow a template's own
 * words, and the age in the notice of an open registration. Each is said once, and not at all when the season
 * leaves it empty.
 */
import type { SeasonFacts } from '@platform/core/season/variables';
import { type Locale, LOCALES } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { noticeWords } from '../src/campaigns/newsletter.ts';
import { TEMPLATES } from '../src/templates/catalogue.ts';
import { prepareMessage, type TemplateSettings } from '../src/templates/render.ts';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  appOrigin: 'https://app.example.org',
};

const FACTS: SeasonFacts = {
  name: { en: 'Example Summer' },
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: null,
  startsOn: '2027-07-05',
  endsOn: '2027-07-18',
  evaluationDay: null,
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  trainingHour: null,
  trainingVenue: null,
  trainingAddress: null,
  costs: [],
};

/** How many times `text` stands in `body`. */
const times = (body: string, text: string): number => body.split(text).length - 1;

describe('the paragraphs after a template', () => {
  const values = Object.fromEntries(
    TEMPLATES['application.accepted'].holes.map((hole) => [hole, 'Example']),
  ) as Parameters<typeof prepareMessage<'application.accepted'>>[1]['values'];

  const messageWith = (after?: readonly string[]) =>
    prepareMessage(
      { query: () => Promise.resolve({ rows: [], rowCount: 0 }) },
      {
        key: 'application.accepted',
        recipient: 'person@example.org',
        locale: 'en',
        values,
        action: { href: 'https://app.example.org/apply/status' },
        ...(after === undefined ? {} : { after }),
      },
      SETTINGS,
    );

  test('stand once in the text and once in the HTML, escaped, before the button', async () => {
    const message = await messageWith(['The contribution is due by 30 June <2027>.']);
    const bare = await messageWith();
    expect(times(message.text, 'The contribution is due by 30 June <2027>.')).toBe(1);
    expect(times(message.html, 'The contribution is due by 30 June &lt;2027&gt;.')).toBe(1);
    expect(message.html.indexOf('The contribution is due')).toBeLessThan(
      message.html.indexOf('https://app.example.org/apply/status'),
    );
    expect(await messageWith([])).toEqual(bare);
    expect(bare.text).not.toContain('due by');
  });
});

describe('the notice of an open registration', () => {
  const said = (statedAge: number | null, locale: Locale) =>
    noticeWords('registration_open', { ...FACTS, statedAge }, locale).paragraphs;

  test('names the age the season says, in a sentence of its own', () => {
    expect(said(16, 'en').at(-1)).toBe('People of 16 years and over can come.');
    expect(said(16, 'ro').at(-1)?.replace(/\s/g, ' ')).toBe('Pot veni cei de la 16 ani în sus.');
    expect(said(21, 'ro').at(-1)).toContain('21 de ani');
    expect(said(16, 'es').at(-1)).toContain('16 años');
  });

  test('has no such sentence for a season that says none', () => {
    for (const locale of LOCALES) {
      expect(said(null, locale), locale).toHaveLength(said(16, locale).length - 1);
      expect(said(null, locale).join(' '), locale).not.toMatch(/\{|years|ani\b|años/);
    }
  });
});
