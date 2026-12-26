/**
 * The words of the history (docs/slices/P1-22.md, section 3.9 and repair 11): a line as a sentence in the reader's
 * language, who acted, the day over the lines, and the choices of the filter named by the pages those things are on.
 */
import { PRIVATE_SUBJECTS } from '@platform/apply/staff/history';
import { siteDateLocale } from '@platform/content/dates';
import type { RecordActor } from '@platform/db/reports/audit';
import { type Locale, type MessageKey, plural, type Translate, translator } from '@platform/i18n';

import { roleName } from '../roles/words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { isMessageKey } from '../staff/words.ts';
import { NAMES_SHOWN, type What, WITH } from './acts.ts';
import type { Line } from './lines.ts';

/** The contexts without a person that somebody stands behind; every other one is the platform's own work. */
const SYSTEMS: Readonly<Record<string, MessageKey>> = {
  'applicant-code': 'history.who.applicant',
  'guardian-consent': 'history.who.guardian',
  'mail-unsubscribe': 'history.who.visitor',
  'newsletter-confirm': 'history.who.visitor',
  'role-invitation': 'history.who.invited',
};

/** Who acted: a person by name, someone the platform knows only by what they did, or the platform. */
export function whoText(t: Translate, actor: RecordActor): string {
  if (actor.system !== null) {
    return t(
      Object.hasOwn(SYSTEMS, actor.system)
        ? (SYSTEMS[actor.system] ?? 'history.who.platform')
        : 'history.who.platform',
    );
  }
  if (actor.givenName === null || actor.familyName === null) return t('audit.gone');
  return `${actor.givenName} ${actor.familyName}`;
}

/** A sentence cut where who acted stands, which a line draws bolder than the rest. */
export interface Sentence {
  before: string;
  who: string;
  after: string;
}

/** What no text holds, put where who acted goes. */
const WHO = '\u0000';

function thingText(t: Translate, what: What, form: 'of' | 'own', whom = ''): string | undefined {
  const key = `history.what.${what}.${form}`;
  return isMessageKey(key) ? t(key, { whom }) : undefined;
}

/** Texts in the language's own way of a list. */
function allText(locale: Locale, texts: readonly string[]): string {
  return new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(texts);
}

/** The people of a line, by name. */
function listText(locale: Locale, line: Line): string | undefined {
  const names = line.people.map((each) => each.name);
  if (names.length === 0) return undefined;
  // The rest, and who may not be named, are counted.
  const shown = names.slice(0, NAMES_SHOWN);
  const more = names.length - shown.length + line.unnamed;
  if (more === 0) return allText(locale, shown);
  return translator(locale)(plural(locale, 'history.names', more), {
    names: shown.join(', '),
    count: new Intl.NumberFormat(locale).format(more),
  });
}

/** What was opened with the thing of a line, in the order of its page. */
function withText(t: Translate, locale: Locale, line: Line): string | undefined {
  const parts = (WITH[line.what] ?? []).filter((each) => line.parts.includes(each));
  if (parts.length === 0) return undefined;
  return t('history.with', {
    parts: allText(
      locale,
      parts.map((each) => t(`history.part.${each}`)),
    ),
  });
}

/** A line as it is read: the sentence, and under it who it was about where the sentence does not say, and where. */
export interface LineText {
  sentence: Sentence;
  /** The names a sentence has no room for, a role's name, a season's, what was opened with it: a line each. */
  under: string[];
  /** How many times, from the second on; never of a search. */
  times: string | undefined;
}

export function lineText(t: Translate, locale: Locale, line: Line): LineText {
  const [first] = line.entries;
  const alone = line.unnamed === 0 && line.people.length === 1 ? line.people[0] : undefined;
  const own = line.own ? thingText(t, line.what, 'own') : undefined;
  const of =
    own === undefined && alone !== undefined
      ? thingText(t, line.what, 'of', alone.name)
      : undefined;
  const text = t(`history.did.${line.did}`, {
    who: WHO,
    what: own ?? of ?? t(`history.what.${line.what}`),
  });
  const [before = '', after = ''] = text.split(WHO);
  const under = [
    own === undefined && of === undefined ? listText(locale, line) : undefined,
    line.role === undefined
      ? undefined
      : roleName(t, line.role.key, new Map([[line.role.key, line.role.name ?? line.role.key]])),
    line.season,
    withText(t, locale, line),
  ];
  return {
    sentence: {
      before,
      who: first === undefined ? '' : whoText(t, first),
      after,
    },
    under: under.filter((each): each is string => each !== undefined),
    times:
      line.count < 2 || line.did === 'searched'
        ? undefined
        : t(plural(locale, 'history.times', line.count), {
            count: new Intl.NumberFormat(locale).format(line.count),
          }),
  };
}

/** The day of a moment in the organisation's zone, as `YYYY-MM-DD`. */
export function dayOf(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}

/** A day as the heading of its lines: today, yesterday, else the weekday and the date, with the year of another one. */
export function dayHeading(locale: Locale, day: string, now: Date): string {
  const t = translator(locale);
  const today = dayOf(now);
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (day === today) return t('finance.day.today');
  if (day === yesterday.toISOString().slice(0, 10)) return t('finance.day.yesterday');
  const text = new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  return `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`;
}

/** The hour and the minutes of a moment, on a clock of 24 hours. */
export function hourText(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}

/** A record's filter as it was written, a line for each name. */
export function filterLines(filter: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(filter).map(
    ([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`,
  );
}

/** A choice of the filter: the value the address holds, and the words of the page those things are on. */
export type Choice = readonly [value: string, label: MessageKey];

/** What the changes may be narrowed to: the start of the actions (`readAuditTrail`). */
export const CHANGE_CHOICES: readonly Choice[] = [
  ['application', 'panel.page.applications'],
  ['person', 'panel.place.people'],
  ['role', 'roles.title'],
  ['data', 'panel.page.requests'],
  ['team', 'panel.page.teams'],
  ['task', 'panel.page.tasks'],
  ['season', 'panel.page.seasons'],
  ['contribution', 'panel.page.contributions'],
  ['expense', 'panel.page.expenses'],
  ['announcement', 'panel.page.announcements'],
  ['campaign', 'panel.page.campaigns'],
  ['survey', 'panel.page.surveys'],
  ['contact', 'panel.page.inbox'],
  ['page', 'panel.page.pages'],
  ['resource', 'panel.page.resources'],
  ['event', 'panel.page.events'],
];

/** What the reads and the exports may be narrowed to: their subjects. */
export const READ_CHOICES: readonly Choice[] = [
  ['application', 'panel.page.applications'],
  [PRIVATE_SUBJECTS.medical, 'applications.group.health'],
  [PRIVATE_SUBJECTS.sensitive_answer, 'applications.group.sensitive'],
  ['emergency_contact', 'record.private.emergency'],
  [PRIVATE_SUBJECTS.guardian, 'applications.group.guardian'],
  [PRIVATE_SUBJECTS.pastor, 'applications.group.pastor'],
  [PRIVATE_SUBJECTS.note, 'applications.group.notes'],
  ['document', 'applications.detail.files'],
  ['person', 'panel.place.people'],
  ['data_request', 'panel.page.requests'],
  ['travel_details', 'panel.page.travel'],
  ['team_member', 'panel.page.teams'],
  ['contribution', 'panel.page.contributions'],
  ['expense', 'panel.page.expenses'],
  ['survey_response', 'panel.page.surveys'],
  ['contact_message', 'panel.page.inbox'],
];
