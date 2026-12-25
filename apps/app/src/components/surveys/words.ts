/**
 * The words of the pages of surveys (docs/slices/P3-07.md): a state, a respondent's state, a refusal, the
 * fields at fault and the line after an action, each a message key of `@platform/i18n`.
 */
import type { Translate, MessageKey } from '@platform/i18n';
import type { SurveyErrorCode } from '@platform/season/surveys/errors';
import type { Respondent, TeamResult } from '@platform/season/surveys/results';
import type { Survey } from '@platform/season/surveys/surveys';

/** A survey's state in words: an open survey whose closing day passed is said to have ended. */
export function stateText(t: Translate, survey: Pick<Survey, 'state' | 'ended'>): string {
  if (survey.state === 'open' && survey.ended) return t('survey.state.ended');
  return t(`survey.state.${survey.state}`);
}

/** The tone of a state's badge: the word says the state, the tone only adds a dot. */
export function stateTone(survey: Pick<Survey, 'state' | 'ended'>): 'neutral' | 'ok' | 'info' {
  if (survey.state === 'open') return survey.ended ? 'neutral' : 'ok';
  return survey.state === 'draft' ? 'info' : 'neutral';
}

/** Where a person's answers stand. */
export function respondentText(t: Translate, state: Respondent['state']): string {
  return t(`survey.respondent.${state}`);
}

export function respondentTone(state: Respondent['state']): 'neutral' | 'ok' | 'warn' {
  if (state === 'sent') return 'ok';
  return state === 'draft' ? 'warn' : 'neutral';
}

/** The team beside a person: its name once it is out, and before that only whether they are in one. */
export function teamText(t: Translate, of: Pick<Respondent, 'teamName' | 'placed'>): string {
  return of.teamName ?? t(of.placed ? 'survey.page.placed' : 'survey.page.noTeam');
}

/** A line of the results by team: with somebody of a secret team in it, it is that of the others. */
export function teamLineText(t: Translate, of: Pick<TeamResult, 'name' | 'secret'>): string {
  return of.name ?? t(of.secret ? 'survey.page.others' : 'survey.page.noTeam');
}

const REFUSALS: Readonly<Record<SurveyErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'survey.refused.not_found',
  invalid: 'survey.refused.invalid',
  stale: 'survey.refused.stale',
  not_draft: 'survey.refused.not_draft',
  not_open: 'survey.refused.not_open',
  archived: 'survey.refused.archived',
  no_questions: 'survey.refused.no_questions',
  unsupported_question: 'survey.refused.unsupported_question',
  no_audience: 'survey.refused.no_audience',
  secret_team: 'survey.refused.secret_team',
  closed: 'survey.refused.closed',
  sent: 'survey.refused.sent',
  too_soon: 'survey.refused.too_soon',
  answers: 'survey.refused.answers',
  form: 'survey.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: SurveyErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name; a text of one language is named by its field. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  title: 'survey.field.title',
  intro: 'survey.field.intro',
  closesOn: 'survey.field.closesOn',
  season: 'survey.field.season',
  starter: 'survey.field.starter',
  statuses: 'campaign.audience.statuses',
  teams: 'campaign.audience.teams',
  regions: 'campaign.audience.regions',
  roles: 'campaign.audience.roles',
  people: 'campaign.audience.people',
  day: 'survey.field.days',
};

/** A field of a refusal in words with what is wrong with it, or its name alone. */
export function fieldText(t: Translate, field: string): string {
  const name = field.split('.')[0] ?? field;
  const key = FIELDS[name];
  const label = key === undefined ? field : t(key);
  return name === 'closesOn' ? `${label}: ${t('survey.fault.closesOn')}` : label;
}

/** The fields of a refusal in words, each once, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  const keys = fields
    .map((field) => FIELDS[field.split('.')[0] ?? field])
    .filter((key): key is MessageKey => key !== undefined);
  return [...new Set(keys)].map((key) => t(key)).join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  create: 'survey.done.create',
  save: 'survey.done.save',
  open: 'survey.done.open',
  remind: 'survey.done.remind',
  close: 'survey.done.close',
  extend: 'survey.done.extend',
  remove: 'survey.done.remove',
  'response.save': 'survey.done.responseSave',
  'response.send': 'survey.done.responseSend',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
