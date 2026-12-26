/**
 * What the pages of surveys read (docs/slices/P3-07.md), each in one transaction: the staff pages under the
 * context of `surveys.manage`, whose reach the database holds (`survey_manage`); the portal's in the person's
 * own context. The rules are `@platform/season/surveys/*`; nothing here decides access beyond saying which
 * seasons the form of a new survey offers, which the database holds again at the post.
 */
import { type Actor, plainContext } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import { SurveyError } from '@platform/season/surveys/errors';
import {
  ownSurvey,
  type OwnSurvey,
  type OwnSurveyPage,
  ownSurveys,
} from '@platform/season/surveys/own';
import {
  type Respondent,
  readersTeams,
  readRespondents,
  respondentAnswers,
  type RespondentAnswers,
  surveyResults,
  type SurveyResults,
} from '@platform/season/surveys/results';
import {
  type AudienceMember,
  getSurvey,
  listSurveys,
  type Pickable,
  type PickableTeam,
  readAudienceMembers,
  readPeople,
  readTeams,
  type Survey,
  surveyQuestions,
  type SurveyQuestions,
  unsupportedQuestions,
} from '@platform/season/surveys/surveys';
import type { Definition } from '@platform/forms/definition';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

/** A season or a region a form offers. */
export interface Choice {
  id: string;
  name: Record<string, string>;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function namesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The seasons that are not archived, the latest start first. */
async function openSeasons(client: Queryable): Promise<Choice[]> {
  return rowsOf<{ id: string; name: unknown }>(
    await client.query(
      `select id::text as id, name from season where state <> 'archived'
        order by starts_on desc nulls last, slug`,
    ),
  ).map((row) => ({ id: row.id, name: namesOf(row.name) }));
}

/** Every region, in its order. */
async function regionsOf(client: Queryable): Promise<Choice[]> {
  return rowsOf<{ id: string; name: unknown }>(
    await client.query(`select id::text as id, name from region order by position, key`),
  ).map((row) => ({ id: row.id, name: namesOf(row.name) }));
}

export interface SurveysPage {
  surveys: Survey[];
  /** The seasons a new survey may be of: those the actor holds `surveys.manage` in, not archived. */
  seasons: Choice[];
}

/** The surveys the actor reads, and the seasons the form of a new one offers. */
export async function loadSurveys(pool: pg.Pool, actor: Actor): Promise<SurveysPage> {
  const context = plainContext(actor, 'surveys.manage');
  const organisation = context.permissions.includes('surveys.manage');
  return asStaff(pool, actor, 'surveys.manage', async (client) => ({
    surveys: await listSurveys(client),
    seasons: (await openSeasons(client)).filter(
      (season) => organisation || context.seasons.includes(season.id),
    ),
  }));
}

export interface SurveyPage {
  survey: Survey;
  questions: SurveyQuestions;
  /** The keys of the questions a survey cannot ask (choice 2). */
  unsupported: string[];
  teams: PickableTeam[];
  regions: Choice[];
  /** For a draft: everyone in the season, to pick from, and whom the audience reaches now. */
  people: Pickable[];
  audience: AudienceMember[];
  /** For a draft: the villages, teams and leaders its words name that are still a secret (P1-24, rule 6). */
  secrets: SecretName[];
}

/** The texts of a definition: its labels, hints and choices in each language, and the keys beside them. */
function textsOf(definition: Definition | undefined): string[] {
  const texts: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === 'string') texts.push(value);
    else if (typeof value === 'object' && value !== null) Object.values(value).forEach(collect);
  };
  collect(definition?.questions);
  return texts;
}

/** One survey, what its form offers and, for a draft, whom it would reach; `not_found` when not there. */
export async function loadSurvey(pool: pg.Pool, actor: Actor, id: string): Promise<SurveyPage> {
  return asStaff(pool, actor, 'surveys.manage', async (client) => {
    const survey = await getSurvey(client, id);
    if (survey === null) throw new SurveyError('not_found');
    const questions = await surveyQuestions(client, survey);
    const draft = survey.state === 'draft';
    return {
      survey,
      questions,
      unsupported: questions.asked === null ? [] : unsupportedQuestions(questions.asked.definition),
      teams: draft ? await readTeams(client, id) : [],
      regions: draft ? await regionsOf(client) : [],
      people: draft ? await readPeople(client, id) : [],
      audience: draft ? await readAudienceMembers(client, id) : [],
      secrets: draft
        ? await findSecrets(client, survey.season, [
            ...Object.values(survey.title),
            ...Object.values(survey.intro),
            ...textsOf(questions.asked?.definition),
          ])
        : [],
    };
  });
}

/** The teams of the reader, whose answers they are not given: read in their own context, as no context of staff says it. */
export async function loadReadersTeams(pool: pg.Pool, actor: Actor): Promise<string[]> {
  return asOwn(pool, actor.person, readersTeams);
}

/** The results of a survey, narrowed to a team when the address names one of its own. */
export async function loadResults(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  options: { team: string | null; locale: Locale },
): Promise<SurveyResults> {
  const ownTeams = await loadReadersTeams(pool, actor);
  return asStaff(pool, actor, 'surveys.manage', (client) =>
    surveyResults(client, id, { ...options, ownTeams }),
  );
}

export interface RespondentsPage {
  survey: Survey;
  respondents: Respondent[];
}

export async function loadRespondents(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<RespondentsPage> {
  return asStaff(pool, actor, 'surveys.manage', async (client) => {
    const survey = await getSurvey(client, id);
    if (survey === null) throw new SurveyError('not_found');
    return { survey, respondents: await readRespondents(client, id) };
  });
}

export async function loadRespondent(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  assignment: string,
): Promise<RespondentAnswers> {
  const ownTeams = await loadReadersTeams(pool, actor);
  return asStaff(pool, actor, 'surveys.manage', (client) =>
    respondentAnswers(client, id, assignment, ownTeams),
  );
}

/** The surveys sent to the person, in their own context. */
export async function loadOwnSurveys(pool: pg.Pool, person: string): Promise<OwnSurvey[]> {
  return asOwn(pool, person, (client) => ownSurveys(client, person));
}

/** One survey sent to the person, in their own context; `not_found` when it is not theirs. */
export async function loadOwnSurvey(
  pool: pg.Pool,
  person: string,
  id: string,
): Promise<OwnSurveyPage> {
  return asOwn(pool, person, (client) => ownSurvey(client, person, id));
}
