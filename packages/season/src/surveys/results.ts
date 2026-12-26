/**
 * The results of a survey (docs/slices/P3-07.md; SUR-03), read by staff in a context made for
 * `surveys.manage` that reaches its season: per question (rating summaries, counts of choices, the texts with
 * their authors), per team, per respondent, and as a sheet. Answers are named (SUR-01): every read of them is
 * recorded as a read of personal data, and the sheet as an export (choice 9). A draft is its person's own
 * until sent (choice 7): only sent responses are read.
 *
 * Two more rules (docs/slices/P1-24.md, 2.3, rule 10). A question that fewer than three people of a group answered has
 * no average and no counts, for they would be the answers of those people; what each wrote is read by name. And whoever
 * was in a team themselves is given nothing that this team answered: it may be about them. The team is named instead.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import {
  type Definition,
  definitionSchema,
  type Question,
  type QuestionOf,
  textIn,
} from '@platform/forms/definition';
import { formatAnswer } from '@platform/forms/format';
import type { Answer, Answers } from '@platform/forms/validate';
import type { Locale } from '@platform/i18n';
import type { Cell, Sheet } from '@platform/sheet/sheet';

import { SurveyError } from './errors.ts';
import { getSurvey, type Survey } from './surveys.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** One person a survey was sent to, with their team and their response's state. */
export interface Respondent {
  assignment: string;
  person: string;
  givenName: string;
  familyName: string;
  team: string | null;
  teamName: string | null;
  /** They are in a team that is still a secret: all that is said of it here. */
  placed: boolean;
  invitedAt: Date | null;
  remindedAt: Date | null;
  /** `none` before a first save. */
  state: 'none' | 'draft' | 'sent';
  sentAt: Date | null;
}

interface RespondentRow {
  assignment: string;
  person: string;
  given_name: string;
  family_name: string;
  team: string | null;
  team_name: string | null;
  placed: boolean;
  invited_at: Date | null;
  reminded_at: Date | null;
  state: string | null;
  sent_at: Date | null;
}

/** The people a survey was sent to (`survey_respondents`), by family name. */
export async function readRespondents(client: Queryable, id: string): Promise<Respondent[]> {
  if (!isId(id)) return [];
  const rows = rowsOf<RespondentRow>(
    await client.query(
      `select assignment::text as assignment, person::text as person, given_name, family_name,
              team::text as team, team_name, placed, invited_at, reminded_at, state, sent_at
         from survey_respondents($1)`,
      [id],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'survey_respondents',
    filter: { survey: id },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    assignment: row.assignment,
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    team: row.team,
    teamName: row.team_name,
    placed: row.placed,
    invitedAt: row.invited_at,
    remindedAt: row.reminded_at,
    state: row.state === 'sent' || row.state === 'draft' ? row.state : 'none',
    sentAt: row.sent_at,
  }));
}

/** How many answers a sum needs: with fewer it says what one person answered. */
export const FEWEST_ANSWERS = 3;

/** The teams the context's person is or was in, read in their own context, for `ownTeams` of the reads below. */
export async function readersTeams(client: Queryable): Promise<string[]> {
  return rowsOf<{ team: string }>(
    await client.query('select team::text as team from own_teams()'),
  ).map((row) => row.team);
}

/** The people of a survey whose answers its reader is not given: those of the reader's own teams. */
function keptFrom(respondents: readonly Respondent[], ownTeams: readonly string[]): Respondent[] {
  const own = new Set(ownTeams);
  return respondents.filter((each) => each.team !== null && own.has(each.team));
}

/** A sent response: whose, its answers and its notes per day. */
export interface SentResponse {
  assignment: string;
  answers: Answers;
  days: Record<string, string>;
  sentAt: Date | null;
}

function answersOf(value: unknown): Answers {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return value as Answers;
}

function daysOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The sent responses of a survey, but for those of the assignments in `without`. */
async function sentResponses(
  client: Queryable,
  id: string,
  without: readonly string[],
): Promise<SentResponse[]> {
  return rowsOf<{ assignment_id: string; answers: unknown; days: unknown; sent_at: Date | null }>(
    await client.query(
      `select assignment_id::text as assignment_id, answers, days, sent_at
         from survey_response
        where survey_id = $1 and state = 'sent' and assignment_id <> all ($2::uuid[])
        order by sent_at, id`,
      [id, without],
    ),
  ).map((row) => ({
    assignment: row.assignment_id,
    answers: answersOf(row.answers),
    days: daysOf(row.days),
    sentAt: row.sent_at,
  }));
}

/** The questions a survey asks, as the engine reads them; none before it opens. */
async function askedDefinition(client: Queryable, survey: Survey): Promise<Definition | null> {
  if (survey.formDefinition === null) return null;
  const [row] = rowsOf<{ schema: unknown }>(
    await client.query(`select schema from form_definition where id = $1`, [survey.formDefinition]),
  );
  if (row === undefined) return null;
  const parsed = definitionSchema.safeParse(row.schema);
  return parsed.success ? parsed.data : null;
}

/** A count of one value of a question: a rating's value, an option's key, yes or no. */
export interface Tally {
  value: string;
  count: number;
}

/** What the results say of one question. */
export type QuestionResult =
  | {
      kind: 'rating';
      question: QuestionOf<'rating'>;
      answered: number;
      /** The mean of the answers, or null without one. */
      average: number | null;
      /** One count for each value of the scale, 1 first. */
      tallies: Tally[];
    }
  | { kind: 'choice'; question: Question; answered: number; tallies: Tally[] }
  | {
      kind: 'number';
      question: QuestionOf<'number'>;
      answered: number;
      average: number | null;
      least: number | null;
      most: number | null;
    }
  | {
      kind: 'text';
      question: Question;
      answered: number;
      texts: { assignment: string; text: string }[];
    }
  /** Too few answered for a sum of it. */
  | { kind: 'few'; question: Question; answered: number };

function given(answer: Answer | undefined): answer is Answer {
  if (answer === undefined) return false;
  if (typeof answer === 'string') return answer !== '';
  if (Array.isArray(answer)) return answer.length > 0;
  return true;
}

function numberOf(answer: Answer): number | null {
  if (typeof answer === 'number') return Number.isFinite(answer) ? answer : null;
  if (typeof answer !== 'string') return null;
  const value = Number(answer.trim().replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** What one question's answers come to, among `responses`. */
export function questionResult(
  question: Question,
  responses: readonly SentResponse[],
  locale: Locale,
): QuestionResult {
  const answers = responses
    .map((response) => ({
      assignment: response.assignment,
      answer: response.answers[question.key],
    }))
    .filter((entry): entry is { assignment: string; answer: Answer } => given(entry.answer));
  switch (question.type) {
    case 'rating': {
      const values = answers
        .map((entry) => numberOf(entry.answer))
        .filter((value): value is number => value !== null);
      const tallies = Array.from({ length: question.scale }, (_, index) => ({
        value: String(index + 1),
        count: values.filter((value) => value === index + 1).length,
      }));
      return { kind: 'rating', question, answered: values.length, average: mean(values), tallies };
    }
    case 'number': {
      const values = answers
        .map((entry) => numberOf(entry.answer))
        .filter((value): value is number => value !== null);
      return {
        kind: 'number',
        question,
        answered: values.length,
        average: mean(values),
        least: values.length === 0 ? null : Math.min(...values),
        most: values.length === 0 ? null : Math.max(...values),
      };
    }
    case 'single_choice':
    case 'multiple_choice': {
      const chosen = answers.flatMap((entry) =>
        Array.isArray(entry.answer) ? entry.answer : [String(entry.answer)],
      );
      return {
        kind: 'choice',
        question,
        answered: answers.length,
        tallies: question.options.map((option) => ({
          value: option.key,
          count: chosen.filter((key) => key === option.key).length,
        })),
      };
    }
    case 'yes_no':
      return {
        kind: 'choice',
        question,
        answered: answers.length,
        tallies: [
          { value: 'yes', count: answers.filter((entry) => entry.answer === true).length },
          { value: 'no', count: answers.filter((entry) => entry.answer === false).length },
        ],
      };
    default:
      return {
        kind: 'text',
        question,
        answered: answers.length,
        texts: answers.map((entry) => ({
          assignment: entry.assignment,
          text: formatAnswer(question, entry.answer, locale),
        })),
      };
  }
}

/** The result, or only how many answered when they are too few for a sum. The texts stand beside their names. */
export function summed(result: QuestionResult): QuestionResult {
  if (result.kind === 'text' || result.answered === 0 || result.answered >= FEWEST_ANSWERS) {
    return result;
  }
  return { kind: 'few', question: result.question, answered: result.answered };
}

/** One team's line of the results: its people, who sent, and the mean of each rating question. */
export interface TeamResult {
  /** The team's id, or null for the people in no team, and for those whose team is still a secret. */
  team: string | null;
  name: string | null;
  /** Somebody of a secret team is among them, so the line does not say "no team". */
  secret: boolean;
  people: number;
  sent: number;
  /** By the key of each rating question, in their order; null where too few answered. */
  averages: (number | null)[];
  /** The reader is or was in it, and is given none of its answers. */
  own: boolean;
}

export interface SurveyResults {
  survey: Survey;
  definition: Definition | null;
  respondents: Respondent[];
  /** The team the results are narrowed to, when one is asked; `none` for the people in no team. */
  team: string | null;
  sent: number;
  questions: QuestionResult[];
  teams: TeamResult[];
}

/**
 * A survey's results, narrowed to one team (its id, or `none`) when `team` names one of the survey's: per
 * question, and per team over every response. Not there is `not_found`. `ownTeams` are the reader's (`readersTeams`):
 * their answers are not read, and the results cannot be narrowed to them.
 */
export async function surveyResults(
  client: Queryable,
  id: string,
  options: { team: string | null; locale: Locale; ownTeams: readonly string[] },
): Promise<SurveyResults> {
  const survey = await getSurvey(client, id);
  if (survey === null) throw new SurveyError('not_found');
  const definition = await askedDefinition(client, survey);
  const respondents = await readRespondents(client, id);
  const kept = keptFrom(respondents, options.ownTeams);
  const responses =
    definition === null
      ? []
      : await sentResponses(
          client,
          id,
          kept.map((each) => each.assignment),
        );
  await recordAccess(client, {
    kind: 'read',
    subject: 'survey_response',
    filter: options.team === null ? { survey: id } : { survey: id, team: options.team },
    rowCount: responses.length,
  });
  const teamOf = new Map(respondents.map((each) => [each.assignment, each.team ?? 'none']));
  const own = new Set(kept.map((each) => each.team));
  const known = new Set(
    respondents.filter((each) => !own.has(each.team)).map((each) => each.team ?? 'none'),
  );
  const team = options.team !== null && known.has(options.team) ? options.team : null;
  const chosen =
    team === null
      ? responses
      : responses.filter((response) => teamOf.get(response.assignment) === team);
  const questions = (definition?.questions ?? []).map((question) =>
    summed(questionResult(question, chosen, options.locale)),
  );

  const ratings = (definition?.questions ?? []).filter(
    (question): question is QuestionOf<'rating'> => question.type === 'rating',
  );
  const groups = new Map<string, TeamResult>();
  for (const each of respondents) {
    const key = each.team ?? 'none';
    const group = groups.get(key) ?? {
      team: each.team,
      name: each.teamName,
      secret: false,
      people: 0,
      sent: 0,
      averages: [],
      own: own.has(each.team),
    };
    group.people += 1;
    group.secret ||= each.placed;
    if (each.state === 'sent') group.sent += 1;
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    const theirs = responses.filter((response) => teamOf.get(response.assignment) === key);
    group.averages = ratings.map((question) => {
      const result = summed(questionResult(question, theirs, options.locale));
      return result.kind === 'rating' ? result.average : null;
    });
  }
  const sorted = [...groups.values()].sort((a, b) =>
    a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name),
  );
  // While every team is a secret there is nothing to tell apart: the results are those of everybody.
  const teams = sorted.every((group) => group.team === null && group.secret) ? [] : sorted;
  return {
    survey,
    definition,
    respondents,
    team,
    sent: chosen.length,
    questions,
    teams,
  };
}

/** One respondent's answers and notes, by the assignment's id. */
export interface RespondentAnswers {
  survey: Survey;
  definition: Definition | null;
  respondent: Respondent;
  /** Null before they are sent, and for somebody of the reader's own team. */
  response: SentResponse | null;
  /** The respondent is of a team the reader is or was in, whose answers the reader is not given. */
  own: boolean;
}

export async function respondentAnswers(
  client: Queryable,
  id: string,
  assignment: string,
  ownTeams: readonly string[],
): Promise<RespondentAnswers> {
  const survey = await getSurvey(client, id);
  if (survey === null || !isId(assignment)) throw new SurveyError('not_found');
  const respondents = await readRespondents(client, id);
  const respondent = respondents.find((each) => each.assignment === assignment.toLowerCase());
  if (respondent === undefined) throw new SurveyError('not_found');
  const definition = await askedDefinition(client, survey);
  if (keptFrom([respondent], ownTeams).length > 0) {
    return { survey, definition, respondent, response: null, own: true };
  }
  const [row] = rowsOf<{ answers: unknown; days: unknown; sent_at: Date | null }>(
    await client.query(
      `select answers, days, sent_at from survey_response
        where survey_id = $1 and assignment_id = $2 and state = 'sent'`,
      [id, respondent.assignment],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'survey_response',
    filter: { survey: id, assignment: respondent.assignment },
    rowCount: row === undefined ? 0 : 1,
  });
  return {
    survey,
    definition,
    respondent,
    own: false,
    response:
      row === undefined
        ? null
        : {
            assignment: respondent.assignment,
            answers: answersOf(row.answers),
            days: daysOf(row.days),
            sentAt: row.sent_at,
          },
  };
}

/** The words of a sheet, in the reader's language. */
export interface SheetWords {
  sheet: string;
  familyName: string;
  givenName: string;
  team: string;
  stateHead: string;
  state: (state: Respondent['state']) => string;
  sentAt: string;
  /** The heading of a day's note column. */
  day: (day: string) => string;
}

/** The mission days a survey's notes may be for, first to last. */
export function missionDays(survey: Pick<Survey, 'startsOn' | 'endsOn' | 'dailyNotes'>): string[] {
  if (!survey.dailyNotes || survey.startsOn === null || survey.endsOn === null) return [];
  const days: string[] = [];
  const last = Date.parse(`${survey.endsOn}T00:00:00Z`);
  for (
    let at = Date.parse(`${survey.startsOn}T00:00:00Z`);
    at <= last && days.length < 62;
    at += 86_400_000
  ) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/**
 * The survey as a sheet: one row per person it was sent to, with their team, state and moment of sending,
 * every question's answer as `formatAnswer` writes it, and each mission day's note. Narrowed to one team (its
 * id, or `none` for the people in no team) when `team` names one of the survey's, as `surveyResults` is; a
 * team the survey does not have gives every team, as the results page does. Recorded as an export of
 * personal data (choice 9), with the team in its filter. The people of the reader's own teams (`ownTeams`) stand in it
 * without their answers.
 *
 * docs/hardening.md, review H4, P3-07.4: the sheet held every team whatever the results page showed, so the
 * download of a page narrowed to one team gave the named answers and notes of every team. `team` is that
 * page's team, and the sheet gives which team it holds (`team`, null for every team).
 */
export async function resultsSheet(
  client: Queryable,
  id: string,
  options: {
    locale: Locale;
    words: SheetWords;
    team?: string | null | undefined;
    ownTeams: readonly string[];
  },
): Promise<{ survey: Survey; sheet: Sheet; team: string | null }> {
  const survey = await getSurvey(client, id);
  if (survey === null) throw new SurveyError('not_found');
  const definition = await askedDefinition(client, survey);
  const everyone = await readRespondents(client, id);
  const asked = options.team ?? null;
  const team =
    asked !== null && everyone.some((each) => (each.team ?? 'none') === asked) ? asked : null;
  const respondents =
    team === null ? everyone : everyone.filter((each) => (each.team ?? 'none') === team);
  const responses =
    definition === null
      ? []
      : await sentResponses(
          client,
          id,
          keptFrom(everyone, options.ownTeams).map((each) => each.assignment),
        );
  const byAssignment = new Map(responses.map((response) => [response.assignment, response]));
  const { words, locale } = options;
  const questions = definition?.questions ?? [];
  const days = missionDays(survey);
  const text = (value: string): Cell => (value === '' ? null : { type: 'text', value });
  const rows: Cell[][] = respondents.map((each) => {
    const response = byAssignment.get(each.assignment);
    return [
      text(each.familyName),
      text(each.givenName),
      text(each.teamName ?? ''),
      text(words.state(each.state)),
      each.sentAt === null ? null : { type: 'date', value: each.sentAt.toISOString().slice(0, 10) },
      ...questions.map((question) => {
        const answer = response?.answers[question.key];
        if (!given(answer)) return null;
        if (question.type === 'rating' || question.type === 'number') {
          const value = numberOf(answer);
          if (value !== null) return { type: 'number', value } satisfies Cell;
        }
        return text(formatAnswer(question, answer, locale));
      }),
      ...days.map((day) => text(response?.days[day] ?? '')),
    ];
  });
  await recordAccess(client, {
    kind: 'export',
    subject: 'survey_response',
    filter: team === null ? { survey: id } : { survey: id, team },
    rowCount: rows.length,
  });
  return {
    survey,
    team,
    sheet: {
      name: words.sheet,
      columns: [
        { header: words.familyName, width: 20 },
        { header: words.givenName, width: 20 },
        { header: words.team, width: 24 },
        { header: words.stateHead, width: 14 },
        { header: words.sentAt, width: 14 },
        ...questions.map((question) => ({ header: textIn(question.label, locale), width: 30 })),
        ...days.map((day) => ({ header: words.day(day), width: 30 })),
      ],
      rows,
    },
  };
}
