/**
 * The posts of the pages of surveys (docs/slices/P3-07.md), each run inside the page's transaction through
 * `@platform/season/surveys/*`, which refuses with a `SurveyError`. Each gives where to go and the word of
 * the line `?done=` shows there. Opening, closing and removing ask first: their first post answers with the
 * question, and the page draws a form that posts the same action with `confirm=yes` (P-97). A post that names
 * no action of its page is `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
import type { SendSettings } from '@platform/email/templates/render';
import { readAnswers } from '@platform/forms/form-data';
import { LOCALES } from '@platform/i18n';
import { SurveyError } from '@platform/season/surveys/errors';
import { ownSurvey, readNotes, saveOwnResponse } from '@platform/season/surveys/own';
import {
  closeSurvey,
  createSurvey,
  extendSurvey,
  openSurvey,
  readSurveyInput,
  refuseSecretTeams,
  remindSurvey,
  removeSurvey,
  saveSurvey,
} from '@platform/season/surveys/surveys';

import { UnknownAction, versionOf } from '../staff/form.ts';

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

/** The fields of a survey's form, read as `readSurveyInput` takes them. */
function surveyInput(form: URLSearchParams) {
  const texts = (field: string) =>
    Object.fromEntries(LOCALES.map((locale) => [locale, form.get(`${field}.${locale}`)]));
  return readSurveyInput({
    title: texts('title'),
    intro: texts('intro'),
    audience: {
      statuses: form.getAll('statuses'),
      teams: form.getAll('teams'),
      regions: form.getAll('regions'),
      roles: form.getAll('roles'),
      people: form.getAll('people'),
    },
    dailyNotes: form.get('dailyNotes'),
    closesOn: form.get('closesOn'),
  });
}

/**
 * A post of one survey's page: `survey.save`, `survey.save.open` (the draft saved, then the question before it
 * is sent), `survey.open`, `survey.remind`, `survey.extend`,
 * `survey.close` and `survey.remove`, each with the version read. `href` is the survey's address in the
 * portal, the button of its emails.
 */
export async function performSurveyAction(
  client: Queryable,
  options: { id: string; form: URLSearchParams; href: string; settings: SendSettings },
): Promise<Outcome> {
  const { id, form, href, settings } = options;
  const expected = versionOf(form);
  const confirmed = form.get('confirm') === 'yes';
  switch (form.get('action')) {
    case 'survey.save':
      await saveSurvey(client, { id, expected, values: surveyInput(form) });
      return { path: surveyPath(id), done: 'save' };
    case 'survey.save.open': {
      const values = surveyInput(form);
      // The send refuses a survey without its last day: said before the question, not after its answer.
      if (values.closesOn === null) throw new SurveyError('invalid', ['closesOn']);
      await refuseSecretTeams(client, id, values.audience);
      await saveSurvey(client, { id, expected, values });
      return { confirm: 'open' };
    }
    case 'survey.open': {
      if (!confirmed) return { confirm: 'open' };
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

/** The answers and notes a refused post of the portal's form held, to draw them again. */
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
