// docs/hardening.md, review H4, P3-07.4: the results page of a survey narrows its questions to one team
// (`?team=`), and its download held every team of the survey (export.ts read no team) under a button that read
// "Download" alone. The download's link now carries the page's team, and on a survey of more than one team its
// button names what the file holds: the page's team, or every team.
//
// The page is drawn with the container API and a stand-in of its loader. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import type { SurveyResults } from '@platform/season/surveys/results';

import { loadResults } from '../src/components/surveys/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ResultsPage from '../src/pages/admin/surveys/[survey]/results.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/surveys/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadResults: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const SURVEY = '5eed0307-0000-4000-8000-000000000001';
const TEAM_A = '5eed0307-0000-4000-8000-0000000000a1';
const TEAM_B = '5eed0307-0000-4000-8000-0000000000b1';

function coordinator(): Actor {
  const who = PERSONAS.find((each) => each.name === 'coordinator of the organisation');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no coordinator');
  return actor;
}

/** The results of a closed survey of two teams, narrowed to `team`. */
function resultsOf(team: string | null): SurveyResults {
  return {
    survey: {
      id: SURVEY,
      seasonSlug: 'season-example',
      title: { en: 'End of mission' },
      state: 'closed',
      people: 4,
      sent: 3,
    },
    definition: { questions: [] },
    respondents: [],
    team,
    sent: team === null ? 3 : 1,
    questions: [],
    teams: [
      { team: TEAM_A, name: 'Team Lantern', people: 2, sent: 1, averages: [], own: false },
      { team: TEAM_B, name: 'Team Harbour', people: 2, sent: 2, averages: [], own: false },
    ],
  } as unknown as SurveyResults;
}

/** The session of the reader. */
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

async function draw(query: string): Promise<string> {
  const actor = coordinator();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(ResultsPage, {
    request: new Request(new URL(`/admin/surveys/${SURVEY}/results${query}`, APP_ORIGIN), {
      headers: new Headers({ 'accept-language': 'en' }),
    }),
    params: { survey: SURVEY },
    locals,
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
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  };
}

const t = translator('en');

beforeEach(() => {
  vi.mocked(loadResults).mockReset();
});

describe("the download of a survey's results holds the page's team (P3-07.4)", () => {
  test('on a page narrowed to one team, the download asks for that team and names it', async () => {
    vi.mocked(loadResults).mockResolvedValue(resultsOf(TEAM_A));

    const link = exportLink(await draw(`?team=${TEAM_A}`));

    expect(new URL(link.href, APP_ORIGIN).searchParams.get('team')).toBe(TEAM_A);
    expect(link.words).toBe(`${t('survey.button.export')} (Team Lantern)`);
  });

  test('on the page of people in no team, the download asks for them and says so', async () => {
    vi.mocked(loadResults).mockResolvedValue(resultsOf('none'));

    const link = exportLink(await draw('?team=none'));

    expect(new URL(link.href, APP_ORIGIN).searchParams.get('team')).toBe('none');
    expect(link.words).toBe(`${t('survey.button.export')} (${t('survey.page.noTeam')})`);
  });

  test('on the page of every team, the download asks for no team and says it holds every team', async () => {
    vi.mocked(loadResults).mockResolvedValue(resultsOf(null));

    const link = exportLink(await draw(''));

    expect(new URL(link.href, APP_ORIGIN).searchParams.has('team')).toBe(false);
    expect(link.words).toBe(`${t('survey.button.export')} (${t('survey.results.allTeams')})`);
  });
});

describe('the results while teams are a secret (docs/slices/P1-24.md, rule 5)', () => {
  test('the people of a secret team stand with the others, on a line that names neither', async () => {
    const results = resultsOf(null);
    vi.mocked(loadResults).mockResolvedValue({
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
    const results = resultsOf(null);
    vi.mocked(loadResults).mockResolvedValue({
      ...results,
      teams: results.teams.map((each) => ({ ...each, own: each.team === TEAM_B })),
    });
    const markup = await draw('');
    expect(markup).toContain(t('survey.results.own', { team: 'Team Harbour' }));
    expect(markup).not.toContain(`team=${TEAM_B}`);
    expect(markup).not.toContain(t('survey.results.own', { team: 'Team Lantern' }));
  });

  test('a question that too few answered is said so, without a figure of what they answered', async () => {
    const question = { key: 'work', type: 'rating', scale: 5, label: { en: 'The work' } };
    vi.mocked(loadResults).mockResolvedValue({
      ...resultsOf(TEAM_A),
      questions: [{ kind: 'few', question, answered: 1 }],
    } as unknown as SurveyResults);
    const markup = await draw(`?team=${TEAM_A}`);
    expect(markup).toContain(t('survey.results.few'));
    expect(markup).not.toContain('Average');
    expect(markup).not.toContain('rp-chart');
  });
});
