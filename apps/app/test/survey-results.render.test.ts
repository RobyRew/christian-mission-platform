// docs/hardening.md, review H4, P3-07.4: the results of a survey are narrowed to one team (`?team=`), and its
// download held every team of the survey (export.ts read no team) under a button that read "Download" alone. The
// download's link carries the page's team, and on a survey of more than one team its button names what the file holds:
// the page's team, or every team. The results stand on the page of the survey (docs/slices/P1-22.md, 3.7).
//
// The page is drawn with the container API and a stand-in of its loader. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';
import { summed, type SurveyResults } from '@platform/season/surveys/results';

import { loadSurvey, loadSurveys } from '../src/components/surveys/load.ts';
import SurveyPage from '../src/pages/messages/surveys/[survey].astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import type * as PersonModule from '../src/portal/person.ts';
import { DIRECTOR, personOf, shellLocals } from './support/shell-world.ts';
import {
  ANSWERED,
  CLOSED,
  DEFINITION,
  HARBOUR,
  LANTERN,
  resultsOf,
  sentPage,
  SURVEY,
} from './support/surveys-world.ts';

vi.mock('../src/components/surveys/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadSurvey: vi.fn(), loadSurveys: vi.fn() };
});
vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WaitingModule>();
  return { ...actual, readWaits: () => Promise.resolve(undefined) };
});
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonModule>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});

const APP_ORIGIN = 'https://app.example.org';

const holds = (results: SurveyResults): void => {
  vi.mocked(loadSurvey).mockResolvedValue(sentPage(CLOSED, { results }));
};

async function draw(query: string): Promise<string> {
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(SurveyPage, {
    request: new Request(new URL(`/messages/surveys/${SURVEY}${query}`, APP_ORIGIN), {
      headers: new Headers({ 'accept-language': 'en' }),
    }),
    params: { survey: SURVEY },
    locals: shellLocals(DIRECTOR),
    partial: false,
  });
  return response.text();
}

/** The link to the survey's export: its address and its words. */
function exportLink(markup: string): { href: string; words: string } {
  const found = new RegExp(
    `<a\\b[^>]*href="(/admin/surveys/${SURVEY}/export[^"]*)"[^>]*>([^]*?)</a>`,
  ).exec(markup);
  if (found === null) throw new Error('The page draws no download');
  return {
    href: (found[1] ?? '').replaceAll('&amp;', '&'),
    words: (found[2] ?? '')
      .replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  };
}

const t = translator('en');

beforeEach(() => {
  vi.mocked(loadSurveys).mockResolvedValue({ surveys: [CLOSED], seasons: [] });
});

describe("the download of a survey's results holds the page's team (P3-07.4)", () => {
  test('on a page narrowed to one team, the download asks for that team and names it', async () => {
    holds(resultsOf(CLOSED, LANTERN));

    const link = exportLink(await draw(`?team=${LANTERN}`));

    expect(new URL(link.href, APP_ORIGIN).searchParams.get('team')).toBe(LANTERN);
    expect(link.words).toBe(`${t('survey.button.export')} (Team Lantern)`);
  });

  test('on the page of people in no team, the download asks for them and says so', async () => {
    holds(resultsOf(CLOSED, 'none'));

    const link = exportLink(await draw('?team=none'));

    expect(new URL(link.href, APP_ORIGIN).searchParams.get('team')).toBe('none');
    expect(link.words).toBe(`${t('survey.button.export')} (${t('survey.page.noTeam')})`);
  });

  test('on the page of every team, the download asks for no team and says it holds every team', async () => {
    holds(resultsOf(CLOSED));

    const link = exportLink(await draw(''));

    expect(new URL(link.href, APP_ORIGIN).searchParams.has('team')).toBe(false);
    expect(link.words).toBe(`${t('survey.button.export')} (${t('survey.results.allTeams')})`);
  });
});

describe('the results while teams are a secret (docs/slices/P1-24.md, rule 5)', () => {
  test('the people of a secret team stand with the others, on a line that names neither', async () => {
    const results = resultsOf(CLOSED);
    holds({
      ...results,
      teams: [
        ...results.teams.slice(0, 1),
        { team: null, name: null, secret: true, people: 2, sent: 2, averages: [], own: false },
      ],
    });
    const markup = await draw('');
    expect(markup).toContain('Team Lantern');
    expect(markup).toContain(t('survey.page.others'));
    expect(markup).not.toContain(t('survey.page.noTeam'));
  });
});

describe('answers that would say who gave them (docs/slices/P1-24.md, 2.3, rule 10)', () => {
  test('the team of the reader is named with a sentence, and there is no way to narrow to it', async () => {
    const results = resultsOf(CLOSED);
    holds({
      ...results,
      teams: results.teams.map((each) => ({ ...each, own: each.team === HARBOUR })),
    });
    const markup = await draw('');
    expect(markup).toContain(t('survey.results.own', { team: 'Team Harbour' }));
    expect(markup).not.toContain(`team=${HARBOUR}`);
    expect(markup).not.toContain(t('survey.results.own', { team: 'Team Lantern' }));
  });

  test('a question that too few answered is said so, without a figure of what they answered', async () => {
    const results = resultsOf(CLOSED, LANTERN);
    holds({ ...results, questions: results.questions.map(summed) });
    const markup = await draw(`?team=${LANTERN}`);
    expect(markup).toContain(t('survey.results.few'));
    expect(markup).not.toContain('Average');
    expect(markup).not.toContain('rp-chart');
  });

  test('what one person of the reader’s own team answered is not drawn, and the sheet says why', async () => {
    const { ANA } = ANSWERED;
    vi.mocked(loadSurvey).mockResolvedValue(
      sentPage(CLOSED, {
        results: resultsOf(CLOSED),
        answer: {
          survey: CLOSED,
          definition: DEFINITION,
          respondent: ANA,
          response: null,
          own: true,
        },
      }),
    );
    const markup = await draw(`?answer=${ANA.assignment}`);
    expect(markup).toContain(t('survey.response.own'));
    expect(markup).not.toContain(t('survey.response.notSent'));
  });
});
