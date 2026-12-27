/**
 * What the pages of surveys read (docs/slices/P3-07.md; docs/slices/P1-22.md, 3.7), each in one transaction: the staff
 * pages under the context of `surveys.manage`, whose reach the database holds (`survey_manage`); the answering page in
 * the person's own context. The rules are `@platform/season/surveys/*`; nothing here decides access beyond saying which
 * seasons the form of a new survey offers, which the database holds again at the post. Whom a survey was sent to, what
 * they answered and what one of them answered are each recorded as a read, so each is read only for the page that draws
 * it.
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
  readersTeams,
  readRespondents,
  type Respondent,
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
  unsupportedQuestions,
} from '@platform/season/surveys/surveys';
import type { Definition } from '@platform/forms/definition';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { loadQuestions, type QuestionsPage } from '../form-builder/load.ts';
import { type Asking, askingOf } from './asking.ts';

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
  /** What it asks: the version it was sent with, or for a draft what it would ask now; nothing before there is one. */
  asks: Asking | null;
  /** The keys of the questions a survey cannot ask (choice 2). */
  unsupported: string[];
  /** For a draft: the season's survey questions, as the builder changes them. */
  questions: QuestionsPage | null;
  /** For a draft: what its audience may pick, everyone in the season among it, and whom it reaches now. */
  teams: PickableTeam[];
  regions: Choice[];
  people: Pickable[];
  audience: AudienceMember[];
  /** For a draft: the villages, teams and leaders its words name that are still a secret (P1-24, rule 6). */
  secrets: SecretName[];
  /** Once it was sent: everybody it was sent to, and how far each is. */
  respondents: Respondent[];
  /** What was said: of a survey that takes no answers any more, and of one that does when it is asked for. */
  results: SurveyResults | undefined;
  /** One person's answers, when the address names them. */
  answer: RespondentAnswers | undefined;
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

/** The teams of the reader, whose answers they are not given: read in their own context, as no context of staff says it. */
export async function loadReadersTeams(pool: pg.Pool, actor: Actor): Promise<string[]> {
  return asOwn(pool, actor.person, readersTeams);
}

/** What the page of a survey asks for beside the survey. */
export interface SurveyAsked {
  locale: Locale;
  /** What was said so far, of a survey that still takes answers. */
  said: boolean;
  team: string | undefined;
  /** The assignment of the one whose answers are open. */
  answer: string | undefined;
}

/** One survey with what its state shows; `not_found` when it, or the answers asked for, is not there. */
export async function loadSurvey(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  asked: SurveyAsked,
): Promise<SurveyPage> {
  const ownTeams = await loadReadersTeams(pool, actor);
  return asStaff(pool, actor, 'surveys.manage', async (client) => {
    const survey = await getSurvey(client, id);
    if (survey === null) throw new SurveyError('not_found');
    const none = { teams: [], regions: [], people: [], audience: [], secrets: [] };
    if (survey.state === 'draft') {
      const questions = await loadQuestions(client, survey.season, 'survey');
      const asks = questions === null ? null : askingOf(questions);
      return {
        survey,
        asks,
        unsupported: asks === null ? [] : unsupportedQuestions(asks.definition),
        questions,
        teams: await readTeams(client, id),
        regions: await regionsOf(client),
        people: await readPeople(client, id),
        audience: await readAudienceMembers(client, id),
        secrets: await findSecrets(client, survey.season, [
          ...Object.values(survey.title),
          ...Object.values(survey.intro),
          ...textsOf(asks?.definition),
        ]),
        respondents: [],
        results: undefined,
        answer: undefined,
      };
    }
    const { asked: version } = await surveyQuestions(client, survey);
    const takes = survey.state === 'open' && !survey.ended;
    const results =
      takes && !asked.said
        ? undefined
        : await surveyResults(client, id, {
            team: asked.team ?? null,
            locale: asked.locale,
            ownTeams,
          });
    return {
      ...none,
      survey,
      asks:
        version === null
          ? null
          : { definition: version.definition, drafted: false, names: version.id },
      unsupported: [],
      questions: null,
      respondents: results?.respondents ?? (await readRespondents(client, id)),
      results,
      answer:
        asked.answer === undefined
          ? undefined
          : await respondentAnswers(client, id, asked.answer, ownTeams),
    };
  });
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
