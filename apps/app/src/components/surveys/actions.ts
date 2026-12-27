/**
 * The posts of the pages of surveys (docs/slices/P3-07.md; docs/slices/P1-22.md, 3.7), each run inside the page's
 * transaction through `@platform/season/surveys/*`, which refuses with a `SurveyError`. Each gives where to go and the
 * word of the line `?done=` shows there. A draft is changed one part at a time, and what the post does not name stays as
 * it is saved. Opening, closing and removing ask first: their first post answers with the question, and the page draws a
 * form that posts the same action with `confirm=yes` (P-97). Sending asks the questions the person saw: a draft of them
 * is published in the same transaction. A post that names no action of its page is `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
import type { SendSettings } from '@platform/email/templates/render';
import { FormError } from '@platform/forms/errors';
import { readAnswers } from '@platform/forms/form-data';
import { LOCALES } from '@platform/i18n';
import { SurveyError } from '@platform/season/surveys/errors';
import { ownSurvey, readNotes, saveOwnResponse } from '@platform/season/surveys/own';
import {
  closeSurvey,
  createSurvey,
  extendSurvey,
  getSurvey,
  openSurvey,
  readAudienceMembers,
  readSurveyInput,
  refuseSecretTeams,
  remindSurvey,
  removeSurvey,
  saveSurvey,
  type Survey,
  type SurveyInput,
  unsupportedQuestions,
} from '@platform/season/surveys/surveys';
import type pg from 'pg';

import { performPost } from '../form-builder/actions.ts';
import { loadQuestions } from '../form-builder/load.ts';
import { ArchivedSeason, QuestionFaults } from '../form-builder/refusal.ts';
import { UnknownAction, versionOf } from '../staff/form.ts';

import { askingOf } from './asking.ts';
import { ownSurveyPath, SURVEYS_PATH, surveyPath } from './paths.ts';

/** Where a post leads, and the word of its line; or the question to ask before it is done. */
export type Outcome =
  | { path: string; done: string; counts?: { people: number; emailed: number } }
  | { confirm: 'open' | 'close' | 'remove' };

/** The post of the list of surveys: `survey.create` with a season, a title and how it starts. */
export async function performSurveysAction(
  client: Queryable,
  form: URLSearchParams,
  person: string,
): Promise<Outcome> {
  if (form.get('action') !== 'survey.create') throw new UnknownAction();
  const id = await createSurvey(client, {
    season: form.get('season') ?? '',
    title: form.get('title'),
    starter: form.get('starter'),
    person,
  });
  return { path: surveyPath(id), done: 'create' };
}

/**
 * The draft with one part of it changed: its words (`words`), who answers it (`who`), its last day (`day`) or whether it
 * takes a note for each day of the mission (`notes`). The rest is read from the row, at the version the save checks.
 */
function changedPart(survey: Survey, form: URLSearchParams): SurveyInput {
  const part = form.get('part');
  if (part !== 'words' && part !== 'who' && part !== 'day' && part !== 'notes') {
    throw new UnknownAction();
  }
  const texts = (field: string) =>
    Object.fromEntries(LOCALES.map((locale) => [locale, form.get(`${field}.${locale}`)]));
  return readSurveyInput({
    title: part === 'words' ? texts('title') : survey.title,
    intro: part === 'words' ? texts('intro') : survey.intro,
    audience:
      part === 'who'
        ? {
            statuses: form.getAll('statuses'),
            teams: form.getAll('teams'),
            regions: form.getAll('regions'),
            roles: form.getAll('roles'),
            people: form.getAll('people'),
          }
        : survey.audience,
    dailyNotes: part === 'notes' ? form.get('dailyNotes') : survey.dailyNotes ? 'yes' : 'no',
    closesOn: part === 'day' ? form.get('closesOn') : survey.closesOn,
  });
}

/** What the send would refuse is said before it asks, not after the answer. */
async function readyToOpen(
  client: pg.PoolClient,
  id: string,
  expected: number | null,
): Promise<void> {
  const survey = await getSurvey(client, id);
  if (survey === null) throw new SurveyError('not_found');
  if (survey.state !== 'draft') throw new SurveyError('not_draft');
  if (survey.version !== expected) throw new SurveyError('stale');
  if (survey.seasonState === 'archived') throw new SurveyError('archived');
  const page = await loadQuestions(client, survey.season, 'survey');
  const asking = page === null ? null : askingOf(page);
  if (asking === null || asking.definition.questions.length === 0) {
    throw new SurveyError('no_questions');
  }
  if (unsupportedQuestions(asking.definition).length > 0) {
    throw new SurveyError('unsupported_question');
  }
  if (survey.closesOn === null || survey.ended) throw new SurveyError('invalid', ['closesOn']);
  await refuseSecretTeams(client, id, survey.audience);
  if ((await readAudienceMembers(client, id)).length === 0) throw new SurveyError('no_audience');
}

/**
 * Publishes the draft of the season's questions the person was asked about, with the record the builder keeps of it.
 * Questions changed since the question was drawn refuse the send as `stale`: nobody sends what they have not seen.
 */
async function publishAsked(
  client: pg.PoolClient,
  id: string,
  form: URLSearchParams,
  person: string,
): Promise<void> {
  const survey = await getSurvey(client, id);
  if (survey === null) throw new SurveyError('not_found');
  const page = await loadQuestions(client, survey.season, 'survey');
  const asking = page === null ? null : askingOf(page);
  if (asking === null) throw new SurveyError('no_questions');
  if (form.get('questions') !== asking.names) throw new SurveyError('stale');
  if (!asking.drafted) return;
  const [draft = '', expected = ''] = asking.names.split(':');
  try {
    await performPost(client, {
      season: survey.season,
      form: new URLSearchParams({ action: 'publish', draft, expected, confirm: 'yes' }),
      personId: person,
      kind: 'survey',
    });
  } catch (error) {
    if (error instanceof ArchivedSeason) throw new SurveyError('archived');
    if (error instanceof FormError) throw new SurveyError('stale');
    if (error instanceof QuestionFaults) throw new SurveyError('invalid', ['questions']);
    throw error;
  }
}

/**
 * A post of one survey's page: `survey.save` with the part it changes, `survey.open`, `survey.remind`, `survey.extend`,
 * `survey.close` and `survey.remove`, each with the version read. `href` is the survey's address for whoever answers it,
 * the button of its emails.
 */
export async function performSurveyAction(
  client: pg.PoolClient,
  options: {
    id: string;
    form: URLSearchParams;
    person: string;
    href: string;
    settings: SendSettings;
  },
): Promise<Outcome> {
  const { id, form, person, href, settings } = options;
  const expected = versionOf(form);
  const confirmed = form.get('confirm') === 'yes';
  switch (form.get('action')) {
    case 'survey.save': {
      const survey = await getSurvey(client, id);
      if (survey === null) throw new SurveyError('not_found');
      if (survey.state !== 'draft') throw new SurveyError('not_draft');
      await saveSurvey(client, { id, expected, values: changedPart(survey, form) });
      return { path: surveyPath(id), done: 'save' };
    }
    case 'survey.open': {
      if (!confirmed) {
        await readyToOpen(client, id, expected);
        return { confirm: 'open' };
      }
      await publishAsked(client, id, form, person);
      const sent = await openSurvey(client, { id, expected, href, settings });
      return {
        path: surveyPath(id),
        done: 'open',
        counts: { people: sent.people, emailed: sent.emailed },
      };
    }
    case 'survey.remind': {
      const sent = await remindSurvey(client, { id, expected, href, settings });
      return {
        path: surveyPath(id),
        done: 'remind',
        counts: { people: sent.people, emailed: sent.emailed },
      };
    }
    case 'survey.extend':
      await extendSurvey(client, { id, expected, closesOn: form.get('closesOn') });
      return { path: surveyPath(id), done: 'extend' };
    case 'survey.close':
      if (!confirmed) return { confirm: 'close' };
      await closeSurvey(client, { id, expected });
      return { path: surveyPath(id), done: 'close' };
    case 'survey.remove':
      if (!confirmed) return { confirm: 'remove' };
      await removeSurvey(client, { id, expected });
      return { path: SURVEYS_PATH, done: 'remove' };
    default:
      throw new UnknownAction();
  }
}

/** The answers of a posted form, as the engine reads a form's fields (`q.<key>`). */
function postedAnswers(form: URLSearchParams, definition: Parameters<typeof readAnswers>[0]) {
  const data = new FormData();
  for (const [name, value] of form) data.append(name, value);
  return readAnswers(definition, data);
}

/**
 * The person's post of a survey, in their own context: `response.save` keeps a draft, `response.send` sends
 * it, both with the version read (none before a first save). Both lead back to the survey, which then says when it was
 * sent: the list a sent response led to stands on Today, which names only what is still to answer.
 */
export async function performOwnSurveyAction(
  client: Queryable,
  options: { person: string; id: string; form: URLSearchParams },
): Promise<Outcome> {
  const { person, id, form } = options;
  const action = form.get('action');
  if (action !== 'response.save' && action !== 'response.send') throw new UnknownAction();
  const page = await ownSurvey(client, person, id);
  const expectedText = form.get('expected') ?? '';
  const expected = expectedText === '' ? null : versionOf(form);
  if (expectedText !== '' && expected === null) throw new SurveyError('stale');
  const notes = readNotes(page.days, (day) => form.get(`day.${day}`));
  const result = await saveOwnResponse(client, {
    person,
    survey: id,
    answers: postedAnswers(form, page.definition),
    notes,
    send: action === 'response.send',
    expected,
  });
  return {
    path: ownSurveyPath(id),
    done: result === 'sent' ? 'response.send' : 'response.save',
  };
}

/** The answers and notes a refused post of the form of whoever answers held, to draw them again. */
export function postedResponse(
  form: URLSearchParams,
  definition: Parameters<typeof readAnswers>[0],
  days: readonly string[],
): { answers: Record<string, unknown>; notes: Record<string, string> } {
  const notes: Record<string, string> = {};
  for (const day of days) {
    const value = form.get(`day.${day}`);
    if (value !== null && value !== '') notes[day] = value;
  }
  return { answers: postedAnswers(form, definition), notes };
}
