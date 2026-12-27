/**
 * What the two pages of surveys read before they are drawn (docs/slices/P1-23.md, sections 4 and 9; docs/slices/P1-22.md,
 * 3.7): the list, of the season in the frame or of every season, and one survey beside it. The page of a survey, and the
 * address its forms post to when a post is refused, read the same.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Locale } from '@platform/i18n';
import type { Survey } from '@platform/season/surveys/surveys';

import { placeOf } from '../../panel/nav.ts';
import { type FrameSeason, panelFrame } from '../../panel/season.ts';
import { withQuery } from '../staff/paths.ts';
import { type Choice, loadSurvey, loadSurveys, type SurveyPage } from './load.ts';
import { SURVEY_PATTERN, SURVEYS_PATH, surveyPath } from './paths.ts';
import { everyParameter, everySeason, type SurveyView, viewOf } from './view.ts';

export interface SurveyList {
  /** The surveys drawn, the newest first. */
  rows: readonly Survey[];
  /** Whether every season's are drawn, and whether there is more to see in another season than in this one. */
  every: boolean;
  others: boolean;
  /** The season in the frame; none before there is one. */
  season: FrameSeason | undefined;
  /** It is another than the one shown unasked: the links say it. */
  carried: boolean;
  /** The seasons a new survey may be of. */
  makes: readonly Choice[];
}

/**
 * The links of a list, and the form of a new survey over it (`to`), keep the season of the frame and whether every
 * season's are drawn.
 */
export function listPath(
  list: Pick<SurveyList, 'every' | 'season' | 'carried'>,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
  to: string = SURVEYS_PATH,
): string {
  const { every, season, carried } = list;
  return withQuery(to, url, {
    ...(season !== undefined && carried ? { season: season.id } : {}),
    ...everyParameter(every),
    ...parameters,
  });
}

/** The address of a survey, opened from a list that may hold every season's. Its own season is the frame's. */
export function rowPath(
  survey: string,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(surveyPath(survey), url, { ...everyParameter(everySeason(url)), ...parameters });
}

/** Where a form of a survey posts: the address keeps what the links of the page keep, and so does the way back. */
export function postPath(
  path: string,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(path, url, { ...everyParameter(everySeason(url)), ...parameters });
}

interface Asked {
  url: URL;
  locale: Locale;
}

async function listOf(
  locals: App.Locals,
  actor: Actor,
  place: { pattern: string; path: string; params: Readonly<Record<string, string>> },
  url: URL,
): Promise<SurveyList> {
  const { season, carried } = await panelFrame(
    locals,
    actor,
    placeOf(place.pattern, place.path, place.params),
    url,
  );
  const { surveys, seasons } = await loadSurveys(locals.services().pool, actor);
  const own = surveys.filter((survey) => season === undefined || survey.season === season.id);
  const every = everySeason(url);
  return {
    rows: every ? surveys : own,
    every,
    others: own.length < surveys.length,
    season,
    carried,
    makes: seasons,
  };
}

/** The list with nothing open. */
export async function readSurveyList(
  locals: App.Locals,
  actor: Actor,
  { url }: Pick<Asked, 'url'>,
): Promise<SurveyList> {
  return listOf(locals, actor, { pattern: SURVEYS_PATH, path: SURVEYS_PATH, params: {} }, url);
}

export interface SurveyScreen {
  page: SurveyPage;
  list: SurveyList;
  view: SurveyView;
}

/** One survey with its list; refuses with `not_found` a survey, or answers, the reader does not reach. */
export async function readSurveyScreen(
  locals: App.Locals,
  actor: Actor,
  id: string,
  { url, locale }: Asked,
): Promise<SurveyScreen> {
  const view = viewOf(url, locale);
  const page = await loadSurvey(locals.services().pool, actor, id, {
    locale,
    said: view.said,
    team: view.team,
    answer: view.answer,
  });
  const list = await listOf(
    locals,
    actor,
    { pattern: SURVEY_PATTERN, path: surveyPath(id), params: { survey: id } },
    url,
  );
  return { page, list, view };
}
