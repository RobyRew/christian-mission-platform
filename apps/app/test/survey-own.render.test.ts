/**
 * The page of a survey sent to a person, drawn with the container API and no database: what they are told before the
 * first question of who reads what they write (docs/slices/P1-24.md, 2.3, rule 10).
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { OwnSurveyPage } from '@platform/season/surveys/own';
import { beforeEach, expect, test, vi } from 'vitest';

import { loadOwnSurvey } from '../src/components/surveys/load.ts';
import SurveyPage from '../src/pages/surveys/[survey].astro';

import { GOER, personOf, shellLocals } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  portalPerson: () => Promise.resolve(personOf(GOER)),
}));
vi.mock('../src/components/surveys/load.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadOwnSurvey: vi.fn(),
}));

const SURVEY = '5eed0307-0000-4000-8000-000000000001';
const QUESTION = 'How was the preparation?';

/** An evaluation at the end of a camp, which takes answers unless `more` says otherwise. */
function surveyOf(more: Partial<OwnSurveyPage> = {}): OwnSurveyPage {
  return {
    survey: {
      id: SURVEY,
      title: { en: 'End of the camp', ro: 'Sfârșitul taberei', es: 'Fin del campamento' },
      intro: {},
      state: 'open',
      closesOn: '2027-08-31',
    },
    definition: {
      version: 1,
      kind: 'survey',
      questions: [
        {
          key: 'prepared',
          type: 'long_text',
          label: {
            en: QUESTION,
            ro: 'Cum a fost pregătirea?',
            es: '¿Cómo fue la preparación?',
          },
          required: true,
        },
      ],
    },
    days: ['2027-08-02', '2027-08-03'],
    answers: {},
    notes: {},
    version: null,
    open: true,
    state: 'none',
    sentAt: null,
    ...more,
  } as unknown as OwnSurveyPage;
}

async function draw(locale: Locale = 'en'): Promise<string> {
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(SurveyPage, {
    request: new Request(`https://app.example.org/surveys/${SURVEY}?lang=${locale}`),
    routePattern: '/surveys/[survey]',
    params: { survey: SURVEY },
    locals: shellLocals(GOER),
    partial: false,
  } as Parameters<typeof container.renderToResponse>[1]);
  return (await response.text()).replace(/&#39;/g, '’').replace(/\s+/g, ' ');
}

beforeEach(() => {
  vi.mocked(loadOwnSurvey).mockReset().mockResolvedValue(surveyOf());
});

test.each(LOCALES)(
  '%s: whose name stands beside the answers is said before the first of them',
  async (locale) => {
    const markup = await draw(locale);
    const said = markup.indexOf(translator(locale)('survey.own.named').replace(/'/g, '’'));
    expect(said).toBeGreaterThan(-1);
    expect(said).toBeLessThan(markup.indexOf('<form method="post" action="/surveys'));
  },
);

test('it stands before the notes of the days too, and not beside answers that can no longer change', async () => {
  const named = translator('en')('survey.own.named');
  const markup = await draw();
  expect(markup.indexOf(named)).toBeLessThan(markup.indexOf(QUESTION));
  expect(markup).toContain('name="day.2027-08-02"');
  vi.mocked(loadOwnSurvey).mockResolvedValue(
    surveyOf({ state: 'sent', sentAt: new Date('2027-08-20T09:00:00Z') }),
  );
  const sent = await draw();
  expect(sent).toContain(QUESTION);
  expect(sent).not.toContain(named);
});
