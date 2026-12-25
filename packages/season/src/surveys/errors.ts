/**
 * The refusals of surveys (docs/slices/P3-07.md). A message names its code and the fields at fault, never a
 * value a person sent: this error can reach a log.
 *
 * - `not_found`: no such survey, or none the context reaches; a response that is not the person's.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the row changed since the page was drawn.
 * - `not_draft`: what changes only while a survey is a draft was asked of one that was sent.
 * - `not_open`: a reminder or a closing asked of a survey that is not open.
 * - `archived`: a survey of an archived season does not change.
 * - `no_questions`: the season has no published survey questions to ask.
 * - `unsupported_question`: the questions hold a sensitive or a file question (choice 2).
 * - `no_audience`: the audience reaches nobody.
 * - `secret_team`: the audience names a team that is still a secret (docs/slices/P1-24.md, 2.3).
 * - `closed`: the survey takes no answers now.
 * - `sent`: the response was sent and does not change.
 * - `too_soon`: a reminder went out less than 20 hours ago (choice 5).
 * - `answers`: the answers do not pass the questions; the page draws each fault at its question.
 */
import type { AnswerError } from '@platform/forms/validate';

export const SURVEY_ERROR_CODES = [
  'not_found',
  'invalid',
  'stale',
  'not_draft',
  'not_open',
  'archived',
  'no_questions',
  'unsupported_question',
  'no_audience',
  'secret_team',
  'closed',
  'sent',
  'too_soon',
  'answers',
] as const;

export type SurveyErrorCode = (typeof SURVEY_ERROR_CODES)[number];

export class SurveyError extends Error {
  readonly code: SurveyErrorCode;
  readonly fields: readonly string[];
  /** The faults of the answers, for `answers`: the question's key and the engine's code. */
  readonly answers: readonly AnswerError[];

  constructor(
    code: SurveyErrorCode,
    fields: readonly string[] = [],
    answers: readonly AnswerError[] = [],
  ) {
    super(`Survey ${code}${fields.length > 0 ? ` (${fields.join(', ')})` : ''}`);
    this.name = 'SurveyError';
    this.code = code;
    this.fields = fields;
    this.answers = answers;
  }
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/**
 * The refusal each named guard of 0049_surveys.sql (and 0069_surveys_campaigns.sql) stands for, with the
 * fields at fault where the guard names one. Four guards of 0049 had no entry here (docs/hardening.md,
 * P3-07.5) and fell to the generic check, `invalid` with the guard's name as its field.
 */
const GUARDS: Readonly<Record<string, { code: SurveyErrorCode; fields?: readonly string[] }>> = {
  survey_not_draft: { code: 'not_draft' },
  survey_archived: { code: 'archived' },
  survey_state: { code: 'not_open' },
  survey_fixed: { code: 'not_draft' },
  survey_questions: { code: 'no_questions' },
  survey_assignment_open: { code: 'not_open' },
  team_audience_secret: { code: 'secret_team', fields: ['teams'] },
  // The people of a survey are fixed when it opens: an assignment keeps its survey, person and team.
  survey_assignment_fixed: { code: 'not_draft' },
  // An assignment names a person of the survey's audience (0069): one who left it since the page was read.
  survey_assignment_audience: { code: 'stale' },
  survey_response_sent: { code: 'sent' },
  survey_response_closed: { code: 'closed' },
  survey_response_assignment: { code: 'not_found' },
  survey_response_version: { code: 'stale' },
  // A response is never removed: it stays as it was written.
  survey_response_kept: { code: 'sent' },
  // A response keeps its survey, its person and its version: written against another, the page is stale.
  survey_response_fixed: { code: 'stale' },
  // A note for a day that is not a mission day of a survey that takes them.
  survey_response_days: { code: 'invalid', fields: ['days'] },
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard of
 * 0049 by its name, another check (`invalid`, with the constraint's name as its field), two writes of one
 * response at once (`stale`), a foreign key or row security (`not_found`: what the context does not reach is
 * not there for it), a value the database cannot read (`invalid`). The driver's message is never passed on.
 */
export function surveyRefusalOf(error: unknown): SurveyError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514': {
      const known = Object.hasOwn(GUARDS, name) ? GUARDS[name] : undefined;
      return known === undefined
        ? new SurveyError('invalid', name === '' ? [] : [name])
        : new SurveyError(known.code, known.fields);
    }
    case '23505':
      return new SurveyError('stale');
    case '23503':
    case '42501':
      return new SurveyError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new SurveyError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `SurveyError`; anything else is thrown on as it
 * came. The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw surveyRefusalOf(error) ?? error;
  }
}
