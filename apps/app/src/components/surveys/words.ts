/**
 * The words of the pages of surveys (docs/slices/P3-07.md; docs/slices/P1-22.md, 3.7): what a survey is on its row and
 * under its name, the three steps of its line, its questions, who answers it, how far a person is, what is still missing
 * before it is sent, a refusal, the fields at fault and the line after an action. Each is a message key of
 * `@platform/i18n`; a day is written in the season's time zone.
 */
import { siteDateLocale } from '@platform/content/dates';
import { dayIn } from '@platform/core/season/time';
import type { Definition, Question } from '@platform/forms/definition';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import type { Step } from '@platform/ui/dated-line';
import type { SurveyErrorCode } from '@platform/season/surveys/errors';
import type { Respondent, TeamResult } from '@platform/season/surveys/results';
import type { Survey, SurveyAudience } from '@platform/season/surveys/surveys';

import { countText } from '../applications/words.ts';
import { lackingLanguages } from '../form-builder/words.ts';
import { shortDay } from '../portal/words.ts';

/** Where a person's answers stand, in a cell of the file. */
export function respondentText(t: Translate, state: Respondent['state']): string {
  return t(`survey.respondent.${state}`);
}

/** Whether a survey takes answers now. */
export const takesAnswers = (survey: Pick<Survey, 'state' | 'ended'>): boolean =>
  survey.state === 'open' && !survey.ended;

type Zoned = Pick<Survey, 'timeZone'>;

/** The day of an instant where the season takes place, `YYYY-MM-DD`. */
function dayAt(survey: Zoned, at: Date): string {
  return dayIn(at, survey.timeZone) ?? at.toISOString().slice(0, 10);
}

/** The day of an instant as a sentence names it: "7 June". */
export function dayOfInstant(survey: Zoned, locale: Locale, at: Date): string {
  return shortDay(dayAt(survey, at), locale);
}

/** The hour of an instant where the season takes place: "08:05". */
function hourAt(survey: Zoned, locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: survey.timeZone,
  }).format(at);
}

/** A day with its weekday: "Sunday 20 June". */
export function longDay(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The first and the last day of the answers: "1–20 June". */
function rangeText(locale: Locale, from: string, to: string): string {
  const format = new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const [start, end] = [from, to].map((day) => new Date(`${day}T00:00:00Z`));
  return start === undefined || end === undefined || start > end
    ? shortDay(to, locale)
    : format.formatRange(start, end);
}

/** What a row of the list says under the name of a survey: a draft, or how many answered. */
export function rowText(t: Translate, locale: Locale, survey: Survey): string {
  return survey.state === 'draft' ? t('survey.state.draft') : countedText(t, locale, survey);
}

/** What stands at the end of the row: the last day of one that takes answers, or that it takes none. */
export function rowEnd(t: Translate, locale: Locale, survey: Survey): string | undefined {
  if (survey.state === 'draft') return undefined;
  return takesAnswers(survey) && survey.closesOn !== null
    ? t('survey.list.until', { day: shortDay(survey.closesOn, locale) })
    : t('survey.state.closed');
}

export function countedText(
  t: Translate,
  locale: Locale,
  { sent, people }: Pick<Survey, 'sent' | 'people'>,
): string {
  return t('survey.list.counts', {
    sent: countText(locale, sent),
    people: countText(locale, people),
  });
}

/** Everyone in the season, or everyone accepted: the two audiences that have a name of their own. */
function named(audience: SurveyAudience): 'all' | 'accepted' | undefined {
  const { statuses, teams, regions, roles, people } = audience;
  if (teams.length + regions.length + roles.length + people.length > 0) return undefined;
  if (statuses.length === 0) return 'all';
  return statuses.length === 1 && statuses[0] === 'accepted' ? 'accepted' : undefined;
}

/** Who answers a draft: the audience by its name, or what was ticked, and how many people that is now. */
export function whoText(
  t: Translate,
  locale: Locale,
  { audience, ticked, people }: { audience: SurveyAudience; ticked: string[]; people: number },
): string {
  const name = named(audience);
  const who =
    name === undefined
      ? new Intl.ListFormat(siteDateLocale(locale), { type: 'unit', style: 'long' }).format(ticked)
      : t(`survey.who.${name}`);
  return t(plural(locale, 'survey.who.count', people), { who, count: countText(locale, people) });
}

/** The sentence under a survey's name: who saw it, when it was sent and to whom, when it closed. */
export function aboutText(t: Translate, locale: Locale, survey: Survey): string {
  if (survey.state === 'draft') return t('survey.about.draft');
  const last = survey.closesOn === null ? undefined : longDay(locale, survey.closesOn);
  if (survey.state === 'closed') {
    const day = survey.closedAt === null ? last : longDay(locale, dayAt(survey, survey.closedAt));
    return day === undefined ? t('survey.state.closed') : t('survey.about.closed', { day });
  }
  if (survey.ended && last !== undefined) return t('survey.about.ended', { day: last });
  if (survey.openedAt === null) return countedText(t, locale, survey);
  const day = longDay(locale, dayAt(survey, survey.openedAt));
  const name = named(survey.audience);
  return name === undefined
    ? t(plural(locale, 'survey.about.sent', survey.people), {
        day,
        count: countText(locale, survey.people),
      })
    : t(`survey.about.sent.${name}`, { day });
}

/** The three steps of a survey, each with what it holds. */
export function stepsOf(t: Translate, locale: Locale, survey: Survey, questions: number): Step[] {
  const draft = survey.state === 'draft';
  const takes = takesAnswers(survey);
  const until =
    survey.closesOn === null
      ? undefined
      : t('survey.list.until', { day: shortDay(survey.closesOn, locale) });
  const count = countText(locale, questions);
  const last = survey.closedAt === null ? survey.closesOn : dayAt(survey, survey.closedAt);
  return [
    {
      name: t('survey.step.questions'),
      state: draft ? 'now' : 'done',
      when: !draft
        ? t(plural(locale, 'survey.line.questions', questions), { count })
        : questions === 0
          ? t('survey.line.none')
          : t('survey.line.soFar', { count }),
    },
    {
      name: t('survey.step.answers'),
      state: draft ? 'next' : takes ? 'now' : 'done',
      when:
        draft || takes || survey.openedAt === null || last === null
          ? until
          : rangeText(locale, dayAt(survey, survey.openedAt), last),
    },
    {
      name: t('survey.step.results'),
      state: draft || takes ? 'next' : 'done',
      when:
        draft || takes
          ? undefined
          : t('survey.line.share', {
              sent: countText(locale, survey.sent),
              people: countText(locale, survey.people),
            }),
    },
  ];
}

/** What kind of answer a question takes, in the words of whoever asks it. */
export function askText(t: Translate, question: Question): string {
  switch (question.type) {
    case 'rating':
      return t('survey.type.rating', { scale: String(question.scale) });
    case 'single_choice':
      return t('survey.type.choice', { count: String(question.options.length) });
    case 'multiple_choice':
      return t('survey.type.several', { count: String(question.options.length) });
    case 'number':
      return t('survey.type.number');
    case 'date':
      return t('survey.type.day');
    case 'yes_no':
      return t('questions.type.yes_no');
    case 'file':
      return t('questions.type.file');
    case 'short_text':
    case 'long_text':
      return t('survey.type.text');
  }
}

/** The first question that lacks a language, and which. */
export function lackText(t: Translate, definition: Definition | undefined): string | undefined {
  const [first] = (definition?.questions ?? []).flatMap((question, index) => {
    const lacks = definition === undefined ? [] : lackingLanguages(definition, question.key);
    return lacks.length === 0 ? [] : [{ place: String(index + 1), lacks }];
  });
  if (first === undefined) return undefined;
  const { place, lacks } = first;
  const [language] = lacks;
  return lacks.length > 1 || language === undefined
    ? t('survey.strip.lacks', { place })
    : t(`survey.strip.lacks.${language}`, { place });
}

/** The first thing that keeps a draft from being sent, or that its readers would miss. */
export function missingText(
  t: Translate,
  {
    definition,
    unsupported,
    survey,
    people,
  }: {
    definition: Definition | undefined;
    unsupported: readonly string[];
    survey: Pick<Survey, 'closesOn' | 'ended'>;
    people: number;
  },
): string | undefined {
  const questions = definition?.questions ?? [];
  if (questions.length === 0) return t('survey.strip.noQuestions');
  const refused = questions.findIndex((question) => unsupported.includes(question.key));
  if (refused >= 0) return t('survey.strip.unsupported', { place: String(refused + 1) });
  if (survey.closesOn === null) return t('survey.strip.noDay');
  if (survey.ended) return t('survey.strip.pastDay');
  if (people === 0) return t('survey.strip.nobody');
  return lackText(t, definition);
}

/** How far a person is who was asked: when they answered, or what was done to reach them. */
export function personText(
  t: Translate,
  locale: Locale,
  survey: Zoned,
  person: Pick<Respondent, 'state' | 'sentAt' | 'invitedAt' | 'remindedAt'>,
): string {
  const day = (at: Date): string => dayOfInstant(survey, locale, at);
  if (person.state === 'sent') {
    return person.sentAt === null
      ? t('survey.respondent.sent')
      : t('survey.person.sent', { day: day(person.sentAt) });
  }
  const began = person.state === 'draft';
  if (person.invitedAt === null) {
    return t(began ? 'survey.person.beganUnasked' : 'survey.person.unasked');
  }
  if (person.remindedAt !== null) {
    return t(began ? 'survey.person.beganReminded' : 'survey.person.reminded', {
      day: day(person.remindedAt),
    });
  }
  return began
    ? t('survey.person.began')
    : t('survey.person.asked', { day: day(person.invitedAt) });
}

/** How long a reminder keeps the next one waiting, as `remindSurvey` holds it (docs/slices/P3-07.md, choice 5). */
const REMINDER_GAP_MS = 20 * 60 * 60 * 1000;

/** When the next reminder may go, while the last one keeps it waiting. */
export function nextReminder(survey: Pick<Survey, 'remindedAt'>, now: Date): Date | undefined {
  if (survey.remindedAt === null) return undefined;
  const next = new Date(survey.remindedAt.getTime() + REMINDER_GAP_MS);
  return next > now ? next : undefined;
}

/** What the strip of a survey that takes answers says beside its step. */
export function remindedText(t: Translate, locale: Locale, survey: Survey, now: Date): string {
  if (survey.remindedAt === null) return t('survey.strip.never');
  const next = nextReminder(survey, now);
  if (next === undefined) {
    return t('survey.strip.reminded', { day: dayOfInstant(survey, locale, survey.remindedAt) });
  }
  return dayAt(survey, next) === dayAt(survey, now)
    ? t('survey.strip.waitHour', { time: hourAt(survey, locale, next) })
    : t('survey.strip.wait', { time: hourAt(survey, locale, survey.remindedAt) });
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
  questions: 'survey.step.questions',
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
const DONE = {
  create: 'survey.done.create',
  save: 'survey.done.save',
  open: 'survey.done.open',
  remind: 'survey.done.remind',
  close: 'survey.done.close',
  extend: 'survey.done.extend',
  remove: 'survey.done.remove',
  'response.save': 'survey.done.responseSave',
  'response.send': 'survey.done.responseSend',
} as const satisfies Readonly<Record<string, MessageKey>>;

export type Done = keyof typeof DONE;

/**
 * The line of `?done=`, or nothing for a value that is none of `may`: what can have been done to what the page shows. An
 * address that was kept, or that somebody else wrote, tells nobody that their answers were sent while they are not.
 */
export function doneText(
  t: Translate,
  value: string | null,
  may: readonly Done[],
): string | undefined {
  const done = may.find((each) => each === value);
  return done === undefined ? undefined : t(DONE[done]);
}

/** What was done to the questions of the season; `open-draft` opens the sheet and says nothing. */
const QUESTION_DONE = ['add', 'update', 'move', 'remove', 'discard'] as const;

/** What can have been done to a survey, by the state it is in. A survey that was removed has no page. */
const DONE_IN: Readonly<Record<Survey['state'], readonly Done[]>> = {
  draft: ['create', 'save'],
  open: ['open', 'remind', 'extend'],
  closed: ['close'],
};

/**
 * The line of a survey's page after a post: what was done to it, or to the questions of a draft, and for a survey that
 * was sent or whose people were reminded, how many it reaches and how many of them by email.
 */
export function doneLines(
  t: Translate,
  url: URL,
  survey: Pick<Survey, 'state'>,
): { done: string; then?: string } | undefined {
  const value = url.searchParams.get('done');
  const asked = survey.state === 'draft' ? QUESTION_DONE.find((each) => each === value) : undefined;
  if (asked !== undefined) return { done: t(`questions.done.${asked}`) };
  const done = doneText(t, value, DONE_IN[survey.state]);
  if (done === undefined) return undefined;
  const count = (name: string): string | undefined => {
    const text = url.searchParams.get(name);
    return text !== null && /^[0-9]{1,6}$/.test(text) ? text : undefined;
  };
  const people = count('people');
  const emailed = count('emailed');
  return (value !== 'open' && value !== 'remind') || people === undefined || emailed === undefined
    ? { done }
    : { done, then: t('survey.done.sentCounts', { people, emailed }) };
}
