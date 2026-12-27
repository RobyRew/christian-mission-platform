/**
 * What the address of a survey asks of its page (docs/slices/P1-22.md, 3.7): the sheet that lies over it, the people it
 * was sent to, one person's answers, what was said so far, the team the results are narrowed to. A page draws one sheet
 * at a time; a value that names nothing asks for nothing.
 */
import { normalId } from '@platform/core/access/scopes';
import { isLocale, type Locale } from '@platform/i18n';

import { ADD_PARAMETER, QUESTION_PARAMETER } from '../form-builder/paths.ts';
import type { Refusal } from './refusal.ts';

/** What a draft is changed in, each a sheet; an open survey has `day` alone. */
export const PARTS = ['words', 'who', 'day'] as const;
export type Part = (typeof PARTS)[number];

export interface SurveyView {
  /** The list beside the survey holds every season's. */
  every: boolean;
  part: Part | undefined;
  /** The key of the question whose sheet is open, and the type of one that is being added; `any` for its first step. */
  question: string | undefined;
  adds: string | undefined;
  /** The language it is seen in as those who answer it see it. */
  seen: Locale | undefined;
  /** Everybody it was sent to. */
  people: boolean;
  /** One person's answers, by the id of their assignment. */
  answer: string | undefined;
  /** What was said so far, under an open survey: read, and recorded, only when it is asked for. */
  said: boolean;
  /** The team of the results: an id, or `none` for the people of no team. */
  team: string | undefined;
}

export function viewOf(url: URL, locale: Locale): SurveyView {
  const get = (name: string): string | undefined => url.searchParams.get(name) ?? undefined;
  const part = get('change');
  const seen = get('see');
  const team = get('team');
  return {
    every: everySeason(url),
    part: PARTS.find((each) => each === part),
    question: get(QUESTION_PARAMETER),
    adds: get(ADD_PARAMETER),
    seen: seen === undefined ? undefined : isLocale(seen) ? seen : locale,
    people: get('asked') === 'all',
    answer: normalId(get('answer') ?? ''),
    said: get('said') === 'yes',
    team: team === 'none' ? 'none' : normalId(team ?? ''),
  };
}

/** The first step of a new question: its type is chosen in the sheet. */
export const ADDS_ANY = 'any';

const EVERY = 'every';

/** Whether the list holds every season's surveys. */
export const everySeason = (url: URL): boolean => url.searchParams.get('seasons') === EVERY;

/** The parameter that keeps it so in a link. */
export const everyParameter = (every: boolean): Record<string, string> =>
  every ? { seasons: EVERY } : {};

/**
 * The sheet a refused post opens: the one it was sent from, and for a send that lacks something the one that sets it. A
 * post refused for another reason is answered by a line on the page alone.
 */
export function refusedPart(
  form: URLSearchParams | undefined,
  refusal: Refusal | undefined,
): Part | undefined {
  if (form === undefined || refusal?.kind !== 'refused') return undefined;
  const { code, fields } = refusal;
  switch (form.get('action')) {
    case 'survey.save':
      return code === 'not_draft' || code === 'archived'
        ? undefined
        : PARTS.find((each) => each === form.get('part'));
    case 'survey.extend':
      return code === 'invalid' ? 'day' : undefined;
    case 'survey.open':
      if (code === 'no_audience' || code === 'secret_team') return 'who';
      return code === 'invalid' && fields.includes('closesOn') ? 'day' : undefined;
    default:
      return undefined;
  }
}
