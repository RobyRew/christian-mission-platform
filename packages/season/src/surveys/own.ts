/**
 * A person's own surveys in the portal (docs/slices/P3-07.md; SUR-01, SUR-02), in their own context, which is
 * made for no permission: the database gives the surveys sent to them, their assignment and their response,
 * and refuses the rest (`survey_assigned`, `survey_response_own`, `survey_response_guard`). A response is a
 * draft, saved as often as wanted, until the person sends it (choice 7); its notes are one per mission day
 * (choice 8).
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { type Definition, definitionSchema } from '@platform/forms/definition';
import { charCount, normaliseText } from '@platform/forms/text';
import { type Answers, validateAnswers } from '@platform/forms/validate';

import { refusing, SurveyError } from './errors.ts';
import { missionDays } from './results.ts';
import { SURVEY_SELECT, type Survey, surveyOf } from './surveys.ts';

/** The longest note of a day (`survey_days_form`). */
export const NOTE_LONGEST = 2000;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** A survey sent to the person, with what became of their answers. */
export interface OwnSurvey {
  survey: Survey;
  assignment: string;
  /**
   * Whether it takes answers now: open, its closing day not passed, and its season not archived (the
   * database refuses a response of an archived season since 0069, `survey_response_closed`).
   */
  open: boolean;
  /** `none` before a first save. */
  state: 'none' | 'draft' | 'sent';
  sentAt: Date | null;
}

interface OwnRow {
  assignment: string;
  response_state: string | null;
  response_sent_at: Date | null;
}

function ownOf(row: unknown): OwnSurvey {
  const own = row as OwnRow;
  const survey = surveyOf(row);
  return {
    survey,
    assignment: own.assignment,
    open: survey.state === 'open' && !survey.ended && survey.seasonState !== 'archived',
    state:
      own.response_state === 'sent' || own.response_state === 'draft' ? own.response_state : 'none',
    sentAt: own.response_sent_at,
  };
}

/** The select of a survey of the person, with their assignment and their response. */
const OWN_SELECT = SURVEY_SELECT.replace(
  'select s.id::text as id,',
  `select a.id::text as assignment, r.state as response_state, r.sent_at as response_sent_at,
          s.id::text as id,`,
).concat(`
    join survey_assignment a on a.survey_id = s.id and a.person_id = $1
    left join survey_response r on r.assignment_id = a.id`);

/** The surveys sent to `person`: the open ones first, then by closing day, latest first. */
export async function ownSurveys(client: Queryable, person: string): Promise<OwnSurvey[]> {
  if (!isId(person)) return [];
  return rowsOf(
    await client.query(
      `${OWN_SELECT} order by (s.state = 'open') desc, s.closes_on desc nulls last, s.created_at desc`,
      [person],
    ),
  ).map(ownOf);
}

/** One survey sent to the person, its questions, the days of its notes and what they saved. */
export interface OwnSurveyPage extends OwnSurvey {
  definition: Definition;
  /** The mission days a note may be for; none when the survey takes no notes. */
  days: string[];
  answers: Answers;
  notes: Record<string, string>;
  /** The response's version, for the next save. */
  version: number | null;
}

/** One survey of the person, or `not_found` for one that is not theirs or not sent. */
export async function ownSurvey(
  client: Queryable,
  person: string,
  id: string,
): Promise<OwnSurveyPage> {
  if (!isId(person) || !isId(id)) throw new SurveyError('not_found');
  const [row] = rowsOf(await client.query(`${OWN_SELECT} where s.id = $2`, [person, id]));
  if (row === undefined) throw new SurveyError('not_found');
  const own = ownOf(row);
  const [form] = rowsOf<{ schema: unknown }>(
    await client.query(`select schema from form_definition where id = $1`, [
      own.survey.formDefinition,
    ]),
  );
  const parsed = definitionSchema.safeParse(form?.schema);
  if (!parsed.success) throw new SurveyError('not_found');
  const [response] = rowsOf<{ answers: unknown; days: unknown; version: number }>(
    await client.query(
      `select answers, days, version from survey_response where assignment_id = $1`,
      [own.assignment],
    ),
  );
  const answers =
    typeof response?.answers === 'object' && response.answers !== null
      ? (response.answers as Answers)
      : {};
  const notes: Record<string, string> = {};
  if (typeof response?.days === 'object' && response.days !== null) {
    for (const [day, text] of Object.entries(response.days)) {
      if (typeof text === 'string') notes[day] = text;
    }
  }
  return {
    ...own,
    definition: parsed.data,
    days: missionDays(own.survey),
    answers,
    notes,
    version: response?.version ?? null,
  };
}

/** The notes of a form, one per mission day; an empty one is none. `invalid` names each day at fault. */
export function readNotes(
  days: readonly string[],
  given: (day: string) => string | null,
): Record<string, string> {
  const notes: Record<string, string> = {};
  const faults: string[] = [];
  for (const day of days) {
    const value = given(day);
    if (value === null || value === '') continue;
    const normal = normaliseText(value, true);
    if (!('text' in normal) || charCount(normal.text) > NOTE_LONGEST) {
      faults.push(`day.${day}`);
      continue;
    }
    if (normal.text !== '') notes[day] = normal.text;
  }
  if (faults.length > 0) throw new SurveyError('invalid', faults);
  return notes;
}

/**
 * Saves the person's answers and notes as a draft, or sends them (`send`), at the version they read (`null`
 * before a first save). The answers pass the questions as a draft (anything given is checked) or, to send,
 * whole (every required question answered); faults are `answers`. A survey that takes no answers now is
 * `closed`; a response sent already is `sent`.
 */
export async function saveOwnResponse(
  client: Queryable,
  input: {
    person: string;
    survey: string;
    answers: unknown;
    notes: Record<string, string>;
    send: boolean;
    expected: number | null;
  },
): Promise<'saved' | 'sent'> {
  const page = await ownSurvey(client, input.person, input.survey);
  if (page.state === 'sent') throw new SurveyError('sent');
  if (!page.open) throw new SurveyError('closed');
  if (page.version !== input.expected) throw new SurveyError('stale');
  const checked = validateAnswers(page.definition, input.answers, input.send ? 'submit' : 'draft');
  if (!checked.ok) throw new SurveyError('answers', [], checked.errors);
  const state = input.send ? 'sent' : 'draft';
  const answers = JSON.stringify(checked.answers);
  const notes = JSON.stringify(input.notes);
  if (page.version === null) {
    await refusing(async () =>
      client.query(
        `insert into survey_response (survey_id, season_id, assignment_id, person_id, form_definition_id,
                                      answers, days, state)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
        [
          page.survey.id,
          page.survey.season,
          page.assignment,
          input.person,
          page.survey.formDefinition,
          answers,
          notes,
          state,
        ],
      ),
    );
  } else {
    const changed = await refusing(async () =>
      client.query(
        `update survey_response
            set answers = $2::jsonb, days = $3::jsonb, state = $4, version = version + 1
          where assignment_id = $1 and version = $5
          returning id`,
        [page.assignment, answers, notes, state, page.version],
      ),
    );
    if (rowsOf(changed).length !== 1) throw new SurveyError('stale');
  }
  if (input.send) {
    await recordChange(client, {
      action: 'survey_response.send',
      entity: 'survey',
      entityId: page.survey.id,
      fields: ['answers', 'days', 'state'],
    });
  }
  return state === 'sent' ? 'sent' : 'saved';
}
